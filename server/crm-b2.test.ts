import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CrmActor } from "../shared/crm.ts";
import { CrmError, CrmManager } from "./crm.ts";
import { createCrmRoutes } from "./routes/crm.ts";
import type { RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";
import { availableTools } from "./drivers/agents-catalog.ts";
import { catalogProfileFromEnv } from "./drivers/agents-catalog-profile.ts";
import { callTool, type ToolCallContext } from "./drivers/agents-call.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const DAY = 86_400_000;
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const ADMIN: CrmActor = { id: "admin-1", role: "admin", kind: "person", name: "Admin" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-b2-"));
  let now = NOW;
  const manager = new CrmManager({ file: join(dir, "crm.db"), filesDir: join(dir, "files"), now: () => now });
  return {
    crm: manager,
    setNow: (value: number) => { now = value; return now; },
  };
}

function pipelineOf(crm: CrmManager, ws = "default") {
  return crm.listPipelines(ws).find((item) => item.isDefault)!;
}

function tool(crm: CrmManager, name: string, args: Record<string, unknown>, actor: CrmActor = OWNER, ws = "default") {
  return crm.tool(ws, { tool: name, args }, actor);
}

function routeSetup(crm: CrmManager, actor: CrmActor = OWNER) {
  const route = createCrmRoutes({
    crm: () => crm,
    bot: (id) => (id === "bot-1" ? { id: "bot-1", name: "Bestie" } : undefined),
    ownsThread: (botId, threadId) => botId === "bot-1" && threadId === "thread-1",
    actorForTool: () => ({ ...actor }),
  });
  return async (payload: Record<string, unknown>) => {
    const calls: Array<{ status: number; body: unknown }> = [];
    const ctx = {
      path: "/api/internal/crm-tool",
      method: "POST",
      url: new URL("http://local/api/internal/crm-tool"),
      auth: { kind: "loopback", scopes: ["admin", "client"] } as unknown as RequestAuth,
      json: ((_res: unknown, status: number, body: unknown) => { calls.push({ status, body }); }) as RouteContext["json"],
      readBody: async () => payload,
      res: {},
      req: { headers: {} },
    } as unknown as RouteContext;
    const out = await route(ctx);
    return { out, call: calls[0] };
  };
}

describe("B2 CRM tools", () => {
  it("searches leads, persons, organisations, products and quotes with filters and paged small results", () => {
    const { crm, setNow } = setup();
    const p = pipelineOf(crm);
    const stages = p.stages;
    const person = crm.saveContact("default", null, { name: "Ada Search", email: "ada@search.test", tags: ["vip"], source: "web" }, OWNER);
    const company = crm.saveCompany("default", null, { name: "Search Co", domain: "search.test", tags: ["vip"], source: "web" }, OWNER);
    crm.saveProduct("default", null, { name: "Search Widget", sku: "SW-1", price: "10" }, OWNER);
    crm.saveQuote("default", null, { subject: "Search Quote", contactId: person.id, items: [{ name: "Line", quantity: 1, unitPrice: "10" }] }, OWNER);
    setNow(NOW - 30 * DAY);
    const oldStage = stages[0]!;
    const oldDeal = crm.saveDeal("default", null, { title: "Old Rotten Search", contactId: person.id, companyId: company.id, ownerId: OWNER.id, pipelineId: p.id, stageId: oldStage.id, source: "web", tags: ["vip"], amount: "100" }, OWNER);
    setNow(NOW);
    crm.saveDeal("default", null, { title: "Fresh Search", contactId: person.id, ownerId: OWNER.id, pipelineId: p.id, stageId: stages[1]!.id, source: "referral", tags: ["cold"] }, OWNER);

    const all = tool(crm, "crm_search", { query: "Search", limit: 3 });
    expect(all.ok).toBe(true);
    const results = all.results as Array<Record<string, unknown>>;
    expect(results.length).toBeLessThanOrEqual(3);
    expect(all.limit).toBe(3);
    expect(all.total).toBeGreaterThanOrEqual(5);
    expect(all.hasMore).toBe(true);
    for (const row of results) {
      expect(row).toHaveProperty("id");
      expect(row).toHaveProperty("name");
      expect(row).toHaveProperty("stage");
      expect(row).toHaveProperty("owner");
    }
    const types = new Set(results.map((row) => row.type));
    expect(types.size).toBeGreaterThan(1);
    const everything = tool(crm, "crm_search", { query: "Search", limit: 10 });
    const allResults = everything.results as Array<Record<string, unknown>>;
    expect(new Set(allResults.map((row) => row.type))).toEqual(new Set(["lead", "person", "organisation", "product", "quote"]));

    const webLeads = tool(crm, "crm_search", { query: "Search", type: "lead", source: "web", tags: "vip", ownerId: OWNER.id });
    expect((webLeads.results as Array<Record<string, unknown>>).map((row) => row.id)).toEqual([oldDeal.id]);
    const byStage = tool(crm, "crm_search", { query: "Search", type: "lead", stage: stages[1]!.id });
    expect((byStage.results as Array<Record<string, unknown>>)).toHaveLength(1);
    expect((byStage.results as Array<Record<string, unknown>>)[0]!.stage).toBe(stages[1]!.name);
    const rotten = tool(crm, "crm_search", { query: "Search", type: "lead", rottenOnly: true });
    expect((rotten.results as Array<Record<string, unknown>>).map((row) => row.id)).toEqual([oldDeal.id]);
    const dated = tool(crm, "crm_search", { query: "Search", type: "lead", dateFrom: "2026-11-20", dateTo: "2026-11-30" });
    expect((dated.results as Array<Record<string, unknown>>).map((row) => row.id)).toEqual([oldDeal.id]);
    const page2 = tool(crm, "crm_search", { query: "Search", limit: 2, page: 2 });
    expect(page2.page).toBe(2);
    expect((page2.results as unknown[]).length).toBe(2);

    // Aliases run the same handler and keep the legacy result keys.
    const lookup = tool(crm, "crm_lookup", { query: "Search" });
    expect(lookup.contacts).toEqual((tool(crm, "crm_search", { query: "Search", type: "person", limit: 5 }) as { results: unknown[] }).results.slice(0, 5));
    expect(tool(crm, "crm_list_pipelines", {}).pipelines).toHaveLength(1);

    // Missing minimum / rights checks.
    crm.saveRole("default", null, { name: "Search only leads", permissions: ["leads.view"], memberIds: [MEMBER.id] }, OWNER);
    expect(() => tool(crm, "crm_search", { type: "person", query: "Ada" }, MEMBER)).toThrow(/Missing right: persons\.view/);
    expect(() => tool(crm, "crm_search", { type: "planet" }, MEMBER)).toThrow(/type must be/);
    expect(() => tool(crm, "crm_create", { type: "lead", name: "No contact method" }, OWNER)).toThrow(/email or a phone/);
    expect(() => tool(crm, "crm_create", { type: "person" }, OWNER)).toThrow(/needs a name/);
    expect(() => tool(crm, "crm_create", { type: "organisation", domain: "x.test" }, OWNER)).toThrow(/needs a name/);
    expect(() => tool(crm, "crm_create", { type: "product", sku: "X" }, OWNER)).toThrow(/needs a name/);
    expect(() => tool(crm, "crm_create", {}, OWNER)).toThrow(/needs type/);
  });

  it("creates with duplicate detection, createAnyway, lead minimum and audit rows with tool and user", () => {
    const { crm } = setup();
    const lead = tool(crm, "crm_create", { type: "lead", name: "Create Lead", email: "lead@create.test", amount: 250 });
    expect(lead.ok).toBe(true);
    expect(lead.duplicate).toBe(false);
    expect(lead.type).toBe("lead");
    const leadRecord = lead.record as { id: string; contactId: string; title: string; amount: number };
    expect(leadRecord.title).toBe("Create Lead");
    expect(leadRecord.contactId).toBeTruthy();
    const contact = crm.getContact("default", leadRecord.contactId).contact;
    expect(contact.email).toBe("lead@create.test");

    const duplicateLead = tool(crm, "crm_create", { type: "lead", name: "Create Lead", email: "lead@create.test" });
    expect(duplicateLead.duplicate).toBe(true);
    expect(duplicateLead.id).toBe(leadRecord.id);
    const copyLead = tool(crm, "crm_create", { type: "lead", name: "Create Lead", email: "lead@create.test", createAnyway: true });
    expect(copyLead.duplicate).toBe(false);
    expect(copyLead.id).not.toBe(leadRecord.id);

    const person = tool(crm, "crm_create", { type: "person", name: "Dup Person", email: "dup@person.test", phone: "082 555 0101", ownerId: "attacker" });
    expect(person.ok).toBe(true);
    const personRecord = person.record as { id: string; ownerId: string };
    expect(personRecord.ownerId).toBe(OWNER.id);
    const duplicatePerson = tool(crm, "crm_create", { type: "person", name: "Another Name", email: "dup@person.test" });
    expect(duplicatePerson.duplicate).toBe(true);
    expect(duplicatePerson.id).toBe(personRecord.id);
    const dupAgain = tool(crm, "crm_create", { type: "person", name: "Copy Person", email: "dup@person.test", createAnyway: true });
    expect(dupAgain.duplicate).toBe(false);
    expect(dupAgain.id).not.toBe(personRecord.id);

    const org = tool(crm, "crm_create", { type: "organisation", name: "Dup Org", domain: "dup.test" });
    expect(org.duplicate).toBe(false);
    const dupOrg = tool(crm, "crm_create", { type: "organisation", name: "Dup Org", domain: "dup.test" });
    expect(dupOrg.duplicate).toBe(true);
    expect(dupOrg.id).toBe(org.id);
    const copyOrg = tool(crm, "crm_create", { type: "organisation", name: "Dup Org", domain: "dup.test", createAnyway: true });
    expect(copyOrg.duplicate).toBe(false);

    const product = tool(crm, "crm_create", { type: "product", name: "Dup Product", sku: "DP-1", price: 12 });
    expect(product.duplicate).toBe(false);
    const dupProduct = tool(crm, "crm_create", { type: "product", name: "Duplicate Name", sku: "dp-1" });
    expect(dupProduct.duplicate).toBe(true);
    expect(dupProduct.id).toBe(product.id);

    // Legacy save aliases route through the same create/update handlers.
    const legacyContact = tool(crm, "crm_save_contact", { name: "Legacy Contact", email: "legacy@contact.test" });
    expect(legacyContact.ok).toBe(true);
    expect(legacyContact.type).toBe("person");
    const updatedLegacy = tool(crm, "crm_save_contact", { id: (legacyContact.contact as { id: string }).id, title: "CTO" });
    expect((updatedLegacy.contact as { title: string }).title).toBe("CTO");

    const timeline = crm.timeline("default", "deal", leadRecord.id, OWNER);
    expect(timeline.some((entry) => entry.kind === "audit" && entry.body === "tool:crm_create" && entry.actorId === OWNER.id && entry.title.includes("crm_create"))).toBe(true);
  });

  it("updates fields and custom attributes with type checks", () => {
    const { crm } = setup();
    crm.saveAttribute("default", null, { entity: "person", label: "Tier", key: "tier", type: "select", options: ["Gold", "Silver"] }, OWNER);
    crm.saveAttribute("default", null, { entity: "lead", label: "Score", key: "score", type: "number" }, OWNER);
    const created = tool(crm, "crm_create", { type: "person", name: "Update Me", email: "update@me.test" });
    const personId = String(created.id);
    const updated = tool(crm, "crm_update", { type: "person", id: personId, title: "Head of Sales", attributes: { tier: "Gold" }, ownerId: "attacker", workspaceId: "elsewhere" });
    expect(updated.ok).toBe(true);
    const record = updated.record as { title: string; ownerId: string; attributes?: Record<string, string> };
    expect(record.title).toBe("Head of Sales");
    expect(record.ownerId).toBe(OWNER.id);
    expect(record.attributes?.tier).toBe("Gold");
    expect(crm.getContact("default", personId).contact.attributes?.tier).toBe("Gold");
    expect(() => tool(crm, "crm_update", { type: "person", id: personId, attributes: { tier: "Bronze" } }, OWNER)).toThrow(/Choose one of the options/);

    const lead = tool(crm, "crm_create", { type: "lead", name: "Update Lead", email: "updatelead@test.dev" });
    const leadId = String(lead.id);
    expect(() => tool(crm, "crm_update", { type: "lead", id: leadId, attributes: { score: "not a number" } }, OWNER)).toThrow(CrmError);
    const leadUpdated = tool(crm, "crm_update", { type: "lead", id: leadId, title: "Renamed Lead", amount: 99, attributes: { score: 5 } }, OWNER);
    expect((leadUpdated.record as { title: string; amount: number; attributes?: Record<string, string> }).title).toBe("Renamed Lead");
    expect((leadUpdated.record as { attributes?: Record<string, string> }).attributes?.score).toBe("5");
    expect(() => tool(crm, "crm_update", { type: "lead", title: "No id" }, OWNER)).toThrow(/needs the record id/);
    expect(() => tool(crm, "crm_update", { type: "person", id: "missing-record" }, OWNER)).toThrow(/not found/i);
    crm.saveRole("default", null, { name: "Read leads only", permissions: ["leads.view"], memberIds: [MEMBER.id] }, OWNER);
    expect(() => tool(crm, "crm_update", { type: "person", id: personId, name: "Blocked" }, MEMBER)).toThrow(/Missing right/);
  });

  it("moves leads to real pipeline stages and refuses closed moves for non-admins", () => {
    const { crm } = setup();
    const p = pipelineOf(crm);
    const stages = p.stages;
    const other = crm.createPipeline("default", { name: "Second pipeline" }, ADMIN);
    const lead = tool(crm, "crm_create", { type: "lead", name: "Move Lead", email: "move@lead.test" });
    const leadId = String(lead.id);
    const moved = tool(crm, "crm_move_stage", { leadId, stageId: stages[1]!.id });
    expect(moved.ok).toBe(true);
    expect(moved.stage).toBe(stages[1]!.name);
    expect(crm.getDeal("default", leadId).deal.stageId).toBe(stages[1]!.id);
    const aliasMoved = tool(crm, "crm_move_deal_stage", { dealId: leadId, stageId: stages[2]!.id });
    expect(aliasMoved).toMatchObject({ ok: true, stage: stages[2]!.name });
    expect(() => tool(crm, "crm_move_deal_stage", {})).toThrow(/needs leadId and stageId/);
    expect(() => tool(crm, "crm_move_stage", { leadId, stageId: other.stages[0]!.id })).toThrow(/stage in this pipeline/i);
    expect(() => tool(crm, "crm_move_stage", { leadId, stageId: "not-a-real-stage" })).toThrow(/stage in this pipeline/i);
    const won = tool(crm, "crm_move_stage", { leadId, stageId: p.stages.find((s) => s.name === "Won")!.id, wonLostReason: "Won it" });
    expect((won.deal as { outcome: string }).outcome).toBe("won");
    expect(() => tool(crm, "crm_move_stage", { leadId, stageId: stages[0]!.id }, MEMBER)).toThrow(/closed lead/i);
    expect(crm.getDeal("default", leadId).deal.stageId).toBe(p.stages.find((s) => s.name === "Won")!.id);
    const reopened = tool(crm, "crm_move_stage", { leadId, stageId: stages[0]!.id }, ADMIN);
    expect((reopened.deal as { outcome: string }).outcome).toBe("");
    expect(crm.timeline("default", "deal", leadId, OWNER).some((entry) => entry.body === "tool:crm_move_stage" && entry.actorId === ADMIN.id)).toBe(true);

    const lost = tool(crm, "crm_mark_lost", { leadId, reason: "Too expensive" });
    expect(lost.ok).toBe(true);
    expect(crm.getDeal("default", leadId).deal.outcome).toBe("lost");
    expect(() => tool(crm, "crm_move_stage", { leadId, stageId: stages[1]!.id }, MEMBER)).toThrow(/closed lead/i);
    expect(crm.getDeal("default", leadId).deal.stageId).not.toBe(stages[1]!.id);
  });

  it("logs activities and booked meetings with participants, time, place, reminder and done state", () => {
    const { crm } = setup();
    const p = pipelineOf(crm);
    const person = crm.saveContact("default", null, { name: "Call Person", email: "call@person.test" }, OWNER);
    const lead = tool(crm, "crm_create", { type: "lead", name: "Call Lead", email: "call@lead.test" });
    const leadId = String(lead.id);
    const startsAt = new Date(Date.UTC(2026, 11, 24, 9, 0)).toISOString();
    const reminderAt = new Date(Date.UTC(2026, 11, 24, 8, 30)).toISOString();
    const call = tool(crm, "crm_log_activity", {
      kind: "call", title: "Discovery call", leadId, contactId: person.id,
      body: "Talked about the rollout", participants: [person.id, "Alex Client"],
      startsAt, location: "Phone", reminderAt, completed: true,
    });
    expect(call.ok).toBe(true);
    const activity = call.activity as { id: string; kind: string; startsAt: number; completedAt: number | null; location: string; reminderAt: number; participants: unknown[] };
    expect(activity.kind).toBe("call");
    expect(activity.startsAt).toBe(Date.parse(startsAt));
    expect(activity.location).toBe("Phone");
    expect(activity.reminderAt).toBe(Date.parse(reminderAt));
    expect(activity.completedAt).toBeTruthy();
    expect(activity.participants.length).toBe(2);
    expect(crm.getDeal("default", leadId).timeline.some((entry) => entry.kind === "activity" && entry.title.includes("Discovery call"))).toBe(true);
    expect(crm.timeline("default", "deal", leadId, OWNER).some((entry) => entry.body === "tool:crm_log_activity" && entry.actorId === OWNER.id)).toBe(true);
    expect(() => tool(crm, "crm_log_activity", { kind: "fax", title: "Bad", leadId })).toThrow(/needs kind/);
    expect(() => tool(crm, "crm_log_activity", { kind: "call", leadId })).toThrow(/needs kind and title/);

    const legacyNote = tool(crm, "crm_add_note", { recordType: "deal", recordId: leadId, body: "Legacy note" });
    expect((legacyNote.note as { authorId: string; body: string }).authorId).toBe(OWNER.id);
    const mainNote = tool(crm, "crm_log_activity", { kind: "note", title: "Note", leadId, body: "Main note" });
    expect((mainNote.note as { authorId: string }).authorId).toBe(OWNER.id);

    const meetingStart = new Date(Date.UTC(2026, 11, 25, 14, 0)).toISOString();
    const meeting = tool(crm, "crm_book_meeting", {
      title: "Booked demo", startsAt: meetingStart, lengthMinutes: 45, location: "https://meet.example/room",
      attendees: [person.id], leadId, reminderAt,
    });
    expect(meeting.ok).toBe(true);
    const booked = meeting.activity as { kind: string; startsAt: number; endsAt: number; location: string; participants: unknown[] };
    expect(booked.kind).toBe("meeting");
    expect(booked.startsAt).toBe(Date.parse(meetingStart));
    expect(booked.endsAt).toBe(Date.parse(meetingStart) + 45 * 60_000);
    expect(booked.location).toBe("https://meet.example/room");
    expect(booked.participants).toHaveLength(1);
    expect(crm.getDeal("default", leadId).activity.some((entry) => entry.action === "tool:crm_book_meeting" && entry.summary.includes("Booked demo"))).toBe(true);
    expect(() => tool(crm, "crm_book_meeting", { title: "No time", location: "Room" })).toThrow(/startsAt/);
    expect(() => tool(crm, "crm_book_meeting", { title: "No place", startsAt: meetingStart })).toThrow(/place or link/);
    expect(() => tool(crm, "crm_book_meeting", { startsAt: meetingStart, location: "Room" })).toThrow(/needs a title/);
    expect(p.stages.length).toBeGreaterThan(0);
  });

  it("logs sent mail on timelines without sending, marks replies and moves the reply stage", () => {
    const { crm } = setup();
    const p = pipelineOf(crm);
    const replyStage = p.stages[1]!;
    crm.updatePipeline("default", p.id, { replyStageId: replyStage.id }, ADMIN);
    expect(crm.listPipelines("default")[0]!.replyStageId).toBe(replyStage.id);

    const person = crm.saveContact("default", null, { name: "Mail Person", email: "mail@person.test" }, OWNER);
    const lead = tool(crm, "crm_create", { type: "lead", name: "Mail Lead", email: "mail@lead.test" });
    const leadId = String(lead.id);
    const mail = tool(crm, "crm_log_mail", { leadId, subject: "Proposal", body: "Please see the attached proposal.", threadKey: "thread-123" });
    expect(mail.ok).toBe(true);
    expect(mail.threadKey).toBe("thread-123");
    expect(String(mail.threadLink)).toContain("thread-123");
    const dealTimeline = crm.getDeal("default", leadId).timeline;
    expect(dealTimeline.some((entry) => entry.kind === "mail" && entry.title.includes("Proposal"))).toBe(true);
    const contactTimeline = crm.getContact("default", crm.getDeal("default", leadId).deal.contactId!).timeline;
    expect(contactTimeline.some((entry) => entry.kind === "mail" && entry.title.includes("Proposal"))).toBe(true);
    expect(crm.timeline("default", "deal", leadId, OWNER).some((entry) => entry.body === "tool:crm_log_mail" && entry.actorId === OWNER.id)).toBe(true);
    expect(() => tool(crm, "crm_log_mail", { leadId })).toThrow(/needs a subject/);
    expect(() => tool(crm, "crm_log_mail", { subject: "No target" })).toThrow(/needs a contactId or leadId/);

    const repliedAt = Date.UTC(2026, 11, 23, 15, 45);
    const reply = tool(crm, "crm_mark_reply", { leadId, repliedAt: new Date(repliedAt).toISOString() });
    expect(reply.ok).toBe(true);
    expect(reply.repliedAt).toBe(repliedAt);
    expect(crm.getDeal("default", leadId).deal.stageId).toBe(replyStage.id);
    expect((reply.movedStage as { id: string }).id).toBe(replyStage.id);
    expect(crm.timeline("default", "deal", leadId, OWNER).some((entry) => entry.body === "tool:crm_mark_reply" && entry.actorId === OWNER.id)).toBe(true);

    const personReply = tool(crm, "crm_mark_reply", { contactId: person.id, repliedAt: new Date(repliedAt + 1000).toISOString() });
    expect(personReply.ok).toBe(true);
    expect(personReply.recordType).toBe("person");
    expect(personReply.repliedAt).toBe(repliedAt + 1000);
    expect(crm.getContact("default", person.id).timeline.some((entry) => entry.body === "tool:crm_mark_reply")).toBe(true);
    expect(() => tool(crm, "crm_mark_reply", {})).toThrow(/needs a leadId or contactId/);
    expect(() => tool(crm, "crm_mark_reply", { leadId, repliedAt: "not-a-date" })).toThrow(/valid reply time/);
  });

  it("marks lost with a required reason and requires three touches for the third-touch reason", () => {
    const { crm } = setup();
    const lead = tool(crm, "crm_create", { type: "lead", name: "Lost Lead", email: "lost@lead.test" });
    const leadId = String(lead.id);
    expect(() => tool(crm, "crm_mark_lost", { leadId })).toThrow(/needs a reason/);
    expect(() => tool(crm, "crm_mark_lost", { leadId, reason: "   " })).toThrow(/needs a reason/);
    expect(() => tool(crm, "crm_mark_lost", { reason: "No lead" })).toThrow(/needs leadId/);
    expect(() => tool(crm, "crm_mark_lost", { leadId, reason: "after third touch" })).toThrow(/three touches/);
    tool(crm, "crm_log_activity", { kind: "call", title: "Touch 1", leadId, completed: true });
    tool(crm, "crm_log_activity", { kind: "call", title: "Touch 2", leadId, completed: true });
    expect(() => tool(crm, "crm_mark_lost", { leadId, reason: "after third touch" })).toThrow(/three touches/);
    tool(crm, "crm_log_activity", { kind: "call", title: "Touch 3", leadId, completed: true });
    const lost = tool(crm, "crm_mark_lost", { leadId, reason: "after third touch" });
    expect(lost.ok).toBe(true);
    expect(lost.touches).toBe(3);
    const deal = crm.getDeal("default", leadId).deal;
    expect(deal.outcome).toBe("lost");
    expect(deal.wonLostReason).toBe("after third touch");
    expect(crm.timeline("default", "deal", leadId, OWNER).some((entry) => entry.body === "tool:crm_mark_lost" && entry.actorId === OWNER.id)).toBe(true);
  });

  it("enforces A8 rights for tools, acts through the user actor and ignores caller workspace", async () => {
    const { crm } = setup();
    crm.saveRole("default", null, { name: "Leads viewer", permissions: ["leads.view"], memberIds: [MEMBER.id] }, OWNER);
    expect(() => tool(crm, "crm_create", { type: "person", name: "Blocked" }, MEMBER)).toThrow(/Missing right: persons\.create/);
    expect(() => tool(crm, "crm_update", { type: "lead", id: "some-lead", title: "Nope" }, MEMBER)).toThrow(/Missing right: leads\.edit/);
    expect(() => tool(crm, "crm_move_stage", { leadId: "some-lead", stageId: "some-stage" }, MEMBER)).toThrow(/Missing right: leads\.edit/);
    expect(() => tool(crm, "crm_log_activity", { kind: "call", title: "No rights" }, MEMBER)).toThrow(/Missing right: activities\.create/);
    expect(() => tool(crm, "crm_log_mail", { subject: "No rights" }, MEMBER)).toThrow(/Missing/);
    expect(() => tool(crm, "crm_mark_reply", { contactId: "some-contact" }, MEMBER)).toThrow(/Missing right: persons\.edit/);
    expect(() => tool(crm, "crm_mark_lost", { leadId: "some-lead", reason: "No" }, MEMBER)).toThrow(/Missing right: leads\.edit/);
    expect(() => tool(crm, "crm_book_meeting", { title: "No", startsAt: new Date(NOW).toISOString(), location: "Room" }, MEMBER)).toThrow(/Missing right: activities\.create/);

    const denied = await routeSetup(crm, MEMBER)({
      fromBotId: "bot-1", fromThreadId: "thread-1", actorKind: "worker", workspaceId: "attacker-workspace",
      tool: "crm_create", args: { type: "lead", name: "Route blocked", email: "blocked@route.test" },
    });
    expect(denied.call?.body).toMatchObject({ ok: false });
    expect(String((denied.call?.body as { error: string }).error)).toMatch(/Missing right/);

    const allowed = await routeSetup(crm, OWNER)({
      fromBotId: "bot-1", fromThreadId: "thread-1", actorKind: "worker", workspaceId: "attacker-workspace",
      tool: "crm_create", args: { type: "lead", name: "Route allowed", email: "allowed@route.test", ownerId: "attacker" },
    });
    expect(allowed.call?.body).toMatchObject({ ok: true });
    const created = allowed.call?.body as { id: string; record: { contactId: string } };
    const deal = crm.getDeal("default", created.id).deal;
    expect(deal.title).toBe("Route allowed");
    expect(deal.ownerId).toBe(OWNER.id);
    expect(crm.getDeal("default", created.id).activity.some((entry) => entry.action === "tool:crm_create" && entry.actorId === OWNER.id && entry.actorKind === "person")).toBe(true);
    expect(crm.listDeals("attacker-workspace").items).toHaveLength(0);
  });

  it("routes every new tool through the shared agent CRM path and validates its schema", async () => {
    const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
    const context = {
      botId: "bot-1", threadId: "thread-1", externalRuntime: false, sharedComputers: false, crm: true,
      client: {
        api: async (path: string, init?: { body?: string }) => {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          sent.push({ path, body });
          return { ok: true, results: [{ id: "r-1", name: "Ada", stage: "New", owner: "owner" }], total: 1, limit: 5, page: 1, hasMore: false, id: "r-1", type: body.tool === "crm_create" ? "lead" : undefined, duplicate: false, record: { id: "r-1" }, activity: { id: "a-1", kind: "call", title: "Call" }, threadKey: "t-1", mail: { subject: "Hello" }, recordType: "lead", time: "2026-12-23T12:00:00.000Z", reason: "Gone", stage: "Contacted", deal: { title: "Lead" } };
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    } as unknown as ToolCallContext;
    const calls: Array<[string, Record<string, unknown>]> = [
      ["crm_search", { query: "Ada" }],
      ["crm_create", { type: "lead", name: "Ada", email: "ada@example.com" }],
      ["crm_update", { type: "lead", id: "r-1", title: "Ada 2" }],
      ["crm_move_stage", { leadId: "r-1", stageId: "s-2" }],
      ["crm_log_activity", { kind: "call", title: "Call", leadId: "r-1" }],
      ["crm_log_mail", { leadId: "r-1", subject: "Hello", threadKey: "t-1" }],
      ["crm_mark_reply", { leadId: "r-1" }],
      ["crm_mark_lost", { leadId: "r-1", reason: "Gone" }],
      ["crm_book_meeting", { title: "Demo", startsAt: "2026-12-24T09:00:00Z", location: "Room" }],
    ];
    for (const [name, args] of calls) {
      const result = await callTool(name, args, context);
      expect(result.isError, name).not.toBe(true);
    }
    expect(sent).toHaveLength(calls.length);
    for (const [index, [name]] of calls.entries()) {
      expect(sent[index]!.path).toBe("/api/internal/crm-tool");
      expect(sent[index]!.body).toMatchObject({ fromBotId: "bot-1", fromThreadId: "thread-1", workspaceId: "default", tool: name });
    }
    // Input bounds are held before any call leaves the engine.
    const before = sent.length;
    const tooLong = await callTool("crm_search", { query: "x".repeat(201) }, context);
    expect(tooLong.isError).toBe(true);
    expect(sent.length).toBe(before);
    const alias = await callTool("crm_lookup", { query: "Ada" }, context);
    expect(alias.isError).not.toBe(true);
    expect(sent.at(-1)!.body).toMatchObject({ tool: "crm_lookup" });
  });

  it("hides all CRM tools when the gate is off and returns a clear error on direct calls", async () => {
    const on = catalogProfileFromEnv({ OMB_BOT_ID: "bot-1", OMB_CRM_ENABLED: "1" });
    const listed = availableTools(on).map((entry) => entry.name);
    for (const name of ["crm_search", "crm_create", "crm_update", "crm_move_stage", "crm_log_activity", "crm_log_mail", "crm_mark_reply", "crm_mark_lost", "crm_book_meeting", "crm_lookup", "crm_list_pipelines", "crm_save_contact", "crm_save_company", "crm_save_deal", "crm_move_deal_stage", "crm_add_note"]) {
      expect(listed).toContain(name);
    }
    const off = catalogProfileFromEnv({ OMB_BOT_ID: "bot-1", OMB_CRM_ENABLED: "0" });
    expect(availableTools(off).some((entry) => entry.name.startsWith("crm_"))).toBe(false);
    const context = {
      botId: "bot-1", threadId: "thread-1", externalRuntime: false, sharedComputers: false, crm: false,
      client: { api: async () => ({}), apiResponse: async () => ({ ok: false, status: 404, body: {} }) },
    } as unknown as ToolCallContext;
    const result = await callTool("crm_search", { query: "Ada" }, context);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/CRM is not enabled/);

    const route = createCrmRoutes({ crm: () => null });
    const calls: Array<{ status: number; body: unknown }> = [];
    const ctx = {
      path: "/api/internal/crm-tool", method: "POST", url: new URL("http://local/api/internal/crm-tool"),
      auth: { kind: "loopback", scopes: ["admin", "client"] } as unknown as RequestAuth,
      json: ((_res: unknown, status: number, body: unknown) => { calls.push({ status, body }); }) as RouteContext["json"],
      readBody: async () => ({ fromBotId: "bot-1", tool: "crm_search", args: {} }), res: {}, req: { headers: {} },
    } as unknown as RouteContext;
    await route(ctx);
    expect(calls[0]?.status).toBe(404);
    expect(calls[0]?.body).toMatchObject({ error: "The CRM is not available on this engine." });
  });
});
