import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CRM_DEFAULT_STAGES,
  CRM_EXPORT_FORMAT,
  normalizeDomain,
  parseCsv,
  parseMoneyInput,
  toCsv,
  validateContactInput,
  validateDealInput,
  validateNoteInput,
  type CrmActor,
} from "../shared/crm.ts";
import { CrmError, CrmManager } from "./crm.ts";
import { createCrmRoutes } from "./routes/crm.ts";
import { PASS, type RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const ADMIN: CrmActor = { id: "admin-1", role: "admin", kind: "person", name: "Admin" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };
const OTHER: CrmActor = { id: "member-2", role: "member", kind: "person", name: "Other" };
const AGENT: CrmActor = { id: "agent:bot-1", role: "member", kind: "agent", name: "Worker" };

function manager() {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-"));
  let now = NOW;
  const created = new CrmManager({ file: join(dir, "crm.db"), now: () => now });
  return {
    manager: created,
    tick: (ms = 1) => {
      now += ms;
      return now;
    },
  };
}

function defaultPipelineOf(crm: CrmManager, workspaceId: string) {
  return crm.listPipelines(workspaceId).find((pipeline) => pipeline.isDefault)!;
}

function mail(overrides: Record<string, unknown> = {}) {
  return {
    mailbox: "me@example.com",
    folder: "INBOX",
    uid: 42,
    threadKey: "thread:root-1",
    subject: "Hello there",
    lastAt: NOW,
    name: "Stranger",
    email: "Stranger@Example.com",
    ...overrides,
  };
}

describe("CRM model", () => {
  it("parses and writes CSV with quotes, commas and newlines", () => {
    const rows = parseCsv('\ufeffname,note\r\n"Ada, Lovelace","line one\nline ""two"""\r\n');
    expect(rows).toEqual([
      ["name", "note"],
      ["Ada, Lovelace", 'line one\nline "two"'],
    ]);
    const csv = toCsv([["name", "note"], ['Ada, "A"', "x\ny"]]);
    expect(csv).toBe('name,note\n"Ada, ""A""","x\ny"\n');
    expect(parseCsv(csv)).toEqual([
      ["name", "note"],
      ['Ada, "A"', "x\ny"],
    ]);
  });

  it("validates inputs, money, domains and secrets", () => {
    expect(parseMoneyInput("1,250.5")).toBe(125050);
    expect(parseMoneyInput("abc")).toBeNull();
    expect(parseMoneyInput("-1")).toBeNull();
    expect(normalizeDomain("https://www.Example.com/path?x=1")).toBe("example.com");
    expect(normalizeDomain("not a domain")).toBe("");
    expect(validateContactInput({ name: "", email: "" }).ok).toBe(false);
    const contact = validateContactInput({
      name: " Ada ",
      email: "ADA@Example.com",
      emails: ["ada@example.com", "ada@other.com"],
      phones: ["+27 11 555 0100"],
      tags: "vip, VIP; lead",
    });
    expect(contact.ok).toBe(true);
    if (contact.ok) {
      expect(contact.value.email).toBe("ada@example.com");
      expect(contact.value.emails).toEqual(["ada@other.com"]);
      expect(contact.value.tags).toEqual(["vip", "lead"]);
    }
    const deal = validateDealInput({
      title: "Website",
      amount: "1250.50",
      pipelineId: "pipe-1",
      stageId: "stage-1",
    });
    expect(deal.ok && deal.value.amount).toBe(125050);
    expect(deal.ok && deal.value.currency).toBe("ZAR");
    expect(validateDealInput({ title: "Bad", amount: "12.345", pipelineId: "p", stageId: "s" }).ok).toBe(false);
    expect(validateNoteInput({ body: "api_key=sk-1234567890abcdefghijklmnop" }).ok).toBe(false);
    expect(validateNoteInput({ body: "Key lives at vault:abc-123" }).ok).toBe(true);
  });
});

describe("CRM manager", () => {
  it("adds a stranger's mail to the CRM in one action and can undo it", () => {
    const { manager: crm } = manager();
    const ws = "ws-1";
    expect(crm.mailLookup(ws, { mailbox: "me@example.com", threadKey: "thread:root-1", email: "stranger@example.com" })).toEqual({
      linked: [],
      matches: [],
    });
    expect(crm.listContacts(ws).total).toBe(0);
    const added = crm.addToCrmFromMail(ws, mail(), MEMBER);
    expect(added.createdContact).toBe(true);
    expect(added.contact.email).toBe("stranger@example.com");
    expect(added.contact.ownerId).toBe(MEMBER.id);
    expect(added.contact.source).toBe("mail");
    expect(added.undo).toEqual({ contactId: added.contact.id, linkId: added.link.id, createdContact: true });
    const detail = crm.getContact(ws, added.contact.id);
    expect(detail.mailLinks).toHaveLength(1);
    expect(detail.mailLinks[0]).toMatchObject({ mailbox: "me@example.com", threadKey: "thread:root-1", uid: 42, folder: "INBOX" });
    const lookup = crm.mailLookup(ws, { mailbox: "me@example.com", threadKey: "thread:root-1", email: "stranger@example.com" });
    expect(lookup.linked.map((c) => c.id)).toEqual([added.contact.id]);
    expect(lookup.matches.map((c) => c.id)).toEqual([added.contact.id]);
    expect(() => crm.undoMailAdd(ws, added.undo, OTHER)).toThrow(CrmError);
    const undone = crm.undoMailAdd(ws, added.undo, MEMBER);
    expect(undone).toEqual({ ok: true, removedContact: true });
    expect(crm.listContacts(ws).total).toBe(0);
    expect(crm.mailLookup(ws, { mailbox: "me@example.com", threadKey: "thread:root-1", email: "stranger@example.com" })).toEqual({
      linked: [],
      matches: [],
    });
  });

  it("links an existing email without creating a second contact, and refuses stale undo", () => {
    const { manager: crm } = manager();
    const ws = "ws-1";
    const existing = crm.saveContact(ws, null, { name: "Stranger", email: "stranger@example.com" }, MEMBER);
    const added = crm.addToCrmFromMail(ws, mail(), MEMBER);
    expect(added.createdContact).toBe(false);
    expect(added.contact.id).toBe(existing.id);
    expect(crm.listContacts(ws).total).toBe(1);
    expect(crm.getContact(ws, existing.id).mailLinks).toHaveLength(1);
    expect(crm.undoMailAdd(ws, added.undo, MEMBER)).toEqual({ ok: true, removedContact: false });
    expect(crm.listContacts(ws).total).toBe(1);
    expect(crm.getContact(ws, existing.id).mailLinks).toHaveLength(0);

    const fresh = crm.addToCrmFromMail(ws, mail({ email: "new@example.com", threadKey: "thread:root-2" }), MEMBER);
    expect(fresh.createdContact).toBe(true);
    crm.saveContact(ws, fresh.contact.id, { title: "Buyer" }, MEMBER);
    expect(() => crm.undoMailAdd(ws, fresh.undo, MEMBER)).toThrow(/changed/);
    expect(crm.listContacts(ws, { q: "new@example.com" }).total).toBe(1);
  });

  it("keeps records workspace private, shares contacts and companies only when an admin opts in", () => {
    const { manager: crm } = manager();
    const a = "ws-a";
    const b = "ws-b";
    const contact = crm.saveContact(a, null, { name: "Ada", email: "ada@example.com" }, MEMBER);
    const company = crm.saveCompany(a, null, { name: "Analytical Engines", domain: "engines.example" }, MEMBER);
    expect(() => crm.saveContact(a, contact.id, { scope: "organisation" }, MEMBER)).toThrow(CrmError);
    expect(() => crm.saveCompany(a, company.id, { scope: "organisation" }, MEMBER)).toThrow(CrmError);
    expect(crm.listContacts(b).total).toBe(0);
    expect(crm.listCompanies(b).total).toBe(0);

    const shared = crm.saveContact(a, contact.id, { scope: "organisation" }, ADMIN);
    expect(shared.scope).toBe("organisation");
    const sharedCompany = crm.saveCompany(a, company.id, { scope: "organisation" }, ADMIN);
    expect(sharedCompany.scope).toBe("organisation");
    expect(crm.listContacts(b).total).toBe(1);
    expect(crm.listCompanies(b).total).toBe(1);
    expect(crm.getContact(b, contact.id).contact.name).toBe("Ada");
    expect(crm.getCompany(b, company.id).company.name).toBe("Analytical Engines");
    expect(() => crm.saveContact(b, contact.id, { title: "Hacked" }, ADMIN)).toThrow(/workspace/);
    expect(() => crm.removeContact(b, contact.id, ADMIN)).toThrow(CrmError);

    const deal = crm.saveDeal(b, null, { title: "Private B deal", contactId: contact.id, companyId: company.id }, MEMBER);
    expect(deal.workspaceId).toBe(b);
    expect(crm.listDeals(a).total).toBe(0);
    expect(crm.getContact(b, contact.id).deals.map((d) => d.id)).toEqual([deal.id]);
    expect(crm.getContact(a, contact.id).deals).toHaveLength(0);
    const note = crm.addNote(b, { recordType: "deal", recordId: deal.id, body: "Private B note" }, MEMBER);
    expect(crm.listNotes(a).total).toBe(0);
    expect(() => crm.getDeal(a, deal.id)).toThrow(CrmError);
    expect(() => crm.updateNote(b, note.id, { body: "Changed by agent" }, AGENT)).toThrow(CrmError);
  });

  it("limits agents and workers to create, update, notes and stage moves", () => {
    const { manager: crm } = manager();
    const ws = "ws-1";
    const contact = crm.saveContact(ws, null, { name: "Agent Contact", email: "agent@example.com" }, AGENT);
    expect(contact.createdBy).toBe(AGENT.id);
    expect(contact.source).toBe("agent");
    expect(contact.ownerId).toBeNull();
    expect(() => crm.saveContact(ws, null, { name: "Scoped", scope: "organisation" }, AGENT)).toThrow(/scope/);
    expect(() => crm.saveContact(ws, contact.id, { ownerId: OWNER.id }, AGENT)).toThrow(/owners/);
    expect(() => crm.saveCompany(ws, null, { name: "X", scope: "organisation" }, AGENT)).toThrow(/scope/);
    const company = crm.saveCompany(ws, null, { name: "Agent Co" }, AGENT);
    expect(company.name).toBe("Agent Co");
    const deal = crm.saveDeal(ws, null, { title: "Agent Deal", amount: 100, contactId: contact.id, companyId: company.id }, AGENT);
    expect(deal.amount).toBe(10000);
    expect(() => crm.saveDeal(ws, null, { title: "Owner Deal", ownerId: OWNER.id }, AGENT)).toThrow(/owners/);
    const pipeline = defaultPipelineOf(crm, ws);
    const moved = crm.moveDealStage(ws, deal.id, { stageId: pipeline.stages[2]!.id }, AGENT);
    expect(moved.stageId).toBe(pipeline.stages[2]!.id);
    expect(crm.getDeal(ws, deal.id).activity[0]).toMatchObject({ action: "stage_move", actorKind: "agent" });
    expect(crm.addNote(ws, { recordType: "deal", recordId: deal.id, body: "Called today" }, AGENT).authorId).toBe(AGENT.id);
    expect(() => crm.addNote(ws, { recordType: "deal", recordId: deal.id, body: "api_key=sk-1234567890abcdefghijklmnop" }, AGENT)).toThrow(CrmError);
    expect(() => crm.removeContact(ws, contact.id, AGENT)).toThrow(/owner or admin/);
    expect(() => crm.removeCompany(ws, company.id, AGENT)).toThrow(/owner or admin/);
    expect(() => crm.removeDeal(ws, deal.id, AGENT)).toThrow(/owner or admin/);
    expect(() => crm.createPipeline(ws, "Agent pipeline", AGENT)).toThrow(/owner or admin/);
    expect(() => crm.addStage(ws, pipeline.id, "Agent stage", AGENT)).toThrow(/owner or admin/);
    expect(() => crm.exportJson(ws, false, AGENT)).toThrow(/owner or admin/);
    expect(() => crm.exportCsv(ws, "contacts", {}, AGENT)).toThrow(/owner or admin/);
    expect(() => crm.previewImport(ws, "contacts", "name\nA", AGENT)).toThrow(/owner or admin/);
    expect(() => crm.commitImport(ws, "contacts", "name\nA", "skip", AGENT)).toThrow(/owner or admin/);
    expect(() => crm.importJson(ws, { format: CRM_EXPORT_FORMAT, version: 1, workspaces: {} }, AGENT)).toThrow(/owner or admin/);
    expect(() => crm.addToCrmFromMail(ws, mail(), AGENT)).toThrow(/people/);
    expect(() => crm.undoMailAdd(ws, {}, AGENT)).toThrow(/people/);
  });

  it("manages several pipelines, stages and the default", () => {
    const { manager: crm } = manager();
    const ws = "ws-1";
    const initial = crm.state(ws, OWNER);
    expect(initial.pipelines).toHaveLength(1);
    expect(initial.pipelines[0]!.isDefault).toBe(true);
    expect(initial.pipelines[0]!.stages.map((s) => s.name)).toEqual([...CRM_DEFAULT_STAGES]);
    const deals = crm.listDeals(ws);
    expect(deals.total).toBe(0);

    expect(() => crm.createPipeline(ws, "Support", MEMBER)).toThrow(/owner or admin/);
    expect(() => crm.removePipeline(ws, initial.pipelines[0]!.id, ADMIN)).toThrow(/Move or delete|at least/);
    const support = crm.createPipeline(ws, "Support", OWNER);
    expect(support.isDefault).toBe(false);
    expect(crm.state(ws, OWNER).pipelines).toHaveLength(2);
    expect(() => crm.createPipeline(ws, "support", OWNER)).toThrow(/already exists/);

    const renamedPipeline = crm.updatePipeline(ws, support.id, "Renewals", OWNER);
    expect(renamedPipeline.name).toBe("Renewals");
    const withStage = crm.addStage(ws, support.id, "Triage", ADMIN);
    expect(withStage.stages.at(-1)!.name).toBe("Triage");
    expect(() => crm.addStage(ws, support.id, "triage", ADMIN)).toThrow(/already exists/);
    const triage = withStage.stages.at(-1)!;
    const renamedStage = crm.renameStage(ws, triage.id, "Intake", ADMIN);
    expect(renamedStage.stages.some((s) => s.name === "Intake")).toBe(true);
    const reversed = [...renamedStage.stages].reverse().map((s) => s.id);
    const reordered = crm.reorderStages(ws, support.id, reversed, ADMIN);
    expect(reordered.stages.map((s) => s.id)).toEqual(reversed);
    expect(reordered.stages.map((s) => s.position)).toEqual(reversed.map((_, i) => i));
    expect(() => crm.reorderStages(ws, support.id, reversed.slice(1), ADMIN)).toThrow(CrmError);

    const deal = crm.saveDeal(ws, null, { title: "Renewal", pipelineId: support.id, stageId: triage.id }, MEMBER);
    const board = crm.board(ws, { pipelineId: support.id });
    expect(board.pipeline.id).toBe(support.id);
    expect(board.stages.find((s) => s.stageId === triage.id)).toMatchObject({ count: 1, totalAmount: 0 });
    expect(() => crm.removeStage(ws, triage.id, ADMIN)).toThrow(/Move or delete/);
    expect(() => crm.removePipeline(ws, support.id, ADMIN)).toThrow(/Move or delete/);
    const defaultPipeline = defaultPipelineOf(crm, ws);
    const moved = crm.moveDealStage(ws, deal.id, { stageId: defaultPipeline.stages[1]!.id, pipelineId: defaultPipeline.id }, AGENT);
    expect(moved.pipelineId).toBe(defaultPipeline.id);
    expect(crm.removeStage(ws, triage.id, ADMIN).stages.some((s) => s.id === triage.id)).toBe(false);
    expect(crm.removeDeal(ws, deal.id, ADMIN)).toEqual({ ok: true });

    const defaulted = crm.setDefaultPipeline(ws, support.id, ADMIN);
    expect(defaulted.isDefault).toBe(true);
    expect(crm.state(ws, OWNER).pipelines.find((p) => p.id === defaultPipeline.id)!.isDefault).toBe(false);
    expect(crm.removePipeline(ws, defaultPipeline.id, ADMIN)).toEqual({ ok: true });
    expect(() => crm.removePipeline(ws, support.id, ADMIN)).toThrow(/at least one/);
  });

  it("moves a deal between stages and keeps an audit trail", () => {
    const { manager: crm, tick } = manager();
    const ws = "ws-1";
    const pipeline = defaultPipelineOf(crm, ws);
    const deal = crm.saveDeal(ws, null, { title: "Big deal", amount: "5000", currency: "usd" }, MEMBER);
    expect(deal.amount).toBe(500000);
    expect(deal.currency).toBe("USD");
    tick(10);
    const moved = crm.moveDealStage(ws, deal.id, { stageId: pipeline.stages[3]!.id }, AGENT);
    expect(moved.revision).toBe(2);
    const detail = crm.getDeal(ws, deal.id);
    expect(detail.activity[0]).toMatchObject({ action: "stage_move", actorId: AGENT.id, summary: `${pipeline.stages[0]!.name} → ${pipeline.stages[3]!.name}` });
    expect(detail.pipeline?.stages.map((s) => s.id)).toContain(moved.stageId);
    expect(() => crm.moveDealStage(ws, deal.id, { stageId: "missing" }, AGENT)).toThrow(CrmError);
    expect(crm.moveDealStage(ws, deal.id, { stageId: moved.stageId }, AGENT).stageId).toBe(moved.stageId);
    const board = crm.board(ws);
    expect(board.stages.find((s) => s.stageId === moved.stageId)?.totalAmount).toBe(500000);
    expect(crm.state(ws, OWNER).counts).toMatchObject({ deals: 1, openDeals: 1, openValue: 500000 });
    const won = crm.moveDealStage(ws, deal.id, { stageId: pipeline.stages[4]!.id, wonLostReason: "Signed contract" }, MEMBER);
    expect(won.stageId).toBe(pipeline.stages[4]!.id);
    expect(crm.state(ws, OWNER).counts).toMatchObject({ openDeals: 0, openValue: 0, wonValue: 500000 });
  });

  it("paginates and searches a few dozen contacts", () => {
    const { manager: crm } = manager();
    const ws = "ws-1";
    crm.saveCompany(ws, null, { name: "Acme Inc", domain: "acme.example" }, MEMBER);
    const company = crm.listCompanies(ws, { q: "acme" }).items[0]!;
    for (let i = 0; i < 55; i += 1) {
      crm.saveContact(ws, null, { name: `Contact ${i}`, email: `contact${i}@example.com`, companyId: company.id, tags: i === 7 ? ["vip"] : [] }, MEMBER);
    }
    const first = crm.listContacts(ws, { page: 1, limit: 20 });
    expect(first.total).toBe(55);
    expect(first.items).toHaveLength(20);
    expect(first.hasMore).toBe(true);
    const last = crm.listContacts(ws, { page: 3, limit: 20 });
    expect(last.items).toHaveLength(15);
    expect(last.hasMore).toBe(false);
    expect(crm.listContacts(ws, { q: "contact 42" }).items[0]!.email).toBe("contact42@example.com");
    expect(crm.listContacts(ws, { q: "acme" }).total).toBe(55);
    expect(crm.listContacts(ws, { q: "vip" }).total).toBe(1);
    expect(crm.listContacts(ws, { limit: 9999 }).limit).toBe(100);
  });

  it("previews, commits and exports CSV, and round-trips JSON without mail links", () => {
    const { manager: crm, tick } = manager();
    const ws = "ws-1";
    const contactsCsv = [
      "name,email,phone,title,status,tags,scope",
      'Ada Lovelace,ada@example.com,+27 11 555 0100,Mathematician,lead,"vip; founder",workspace',
      "Bad Row,not-an-email,,,lead,,",
      "Ada Again,ada@example.com,,,customer,,",
      "Grace Hopper,grace@example.com,,Admiral,customer,,",
    ].join("\n");
    const preview = crm.previewImport(ws, "contacts", contactsCsv, ADMIN);
    expect(preview).toMatchObject({ type: "contacts", rows: 4, valid: 3, invalid: 1, duplicates: 1 });
    expect(preview.sample[1]!.errors.length).toBeGreaterThan(0);
    expect(preview.sample[2]!.duplicate).toBe(true);
    const committed = crm.commitImport(ws, "contacts", contactsCsv, "skip", ADMIN);
    expect(committed).toMatchObject({ imported: 2, updated: 0, skipped: 1, invalid: 1 });
    expect(committed.errors[0]!.line).toBe(3);
    expect(crm.listContacts(ws, { q: "ada@example.com" }).items[0]).toMatchObject({ name: "Ada Lovelace", status: "lead" });

    const updateCsv = "name,email,phone,status\nAda Updated,ada@example.com,+27 11 555 0199,customer\n";
    expect(crm.commitImport(ws, "contacts", updateCsv, "skip", ADMIN)).toMatchObject({ imported: 0, updated: 0, skipped: 1 });
    expect(crm.commitImport(ws, "contacts", updateCsv, "update", ADMIN)).toMatchObject({ imported: 0, updated: 1 });
    expect(crm.listContacts(ws, { q: "ada@example.com" }).items[0]).toMatchObject({ name: "Ada Updated", status: "customer", phones: ["+27 11 555 0199"] });

    const companiesCsv = "name,domain,website,phone\nGlobex,globex.example,https://globex.example,+1 555\nGlobex Copy,globex.example,,\n";
    expect(crm.previewImport(ws, "companies", companiesCsv, ADMIN)).toMatchObject({ rows: 2, valid: 2, duplicates: 1 });
    expect(crm.commitImport(ws, "companies", companiesCsv, "skip", ADMIN)).toMatchObject({ imported: 1, skipped: 1 });
    const globex = crm.listCompanies(ws, { q: "globex" }).items[0]!;
    expect(globex).toMatchObject({ name: "Globex", domain: "globex.example", website: "https://globex.example" });

    const dealsCsv = [
      "title,amount,currency,pipeline,stage,contact_email,company,close_date",
      'Website,1250.50,ZAR,Sales pipeline,Qualified,ada@example.com,Globex,2027-01-31',
      "Bad Deal,abc,ZAR,,New,missing@example.com,,",
    ].join("\n");
    expect(crm.previewImport(ws, "deals", dealsCsv, ADMIN)).toMatchObject({ rows: 2, valid: 1, invalid: 1 });
    expect(crm.commitImport(ws, "deals", dealsCsv, "skip", ADMIN)).toMatchObject({ imported: 1, invalid: 1 });
    const deal = crm.listDeals(ws).items[0]!;
    expect(deal).toMatchObject({ title: "Website", amount: 125050, currency: "ZAR", closeDate: "2027-01-31", contactId: crm.listContacts(ws, { q: "ada@example.com" }).items[0]!.id, companyId: globex.id });
    expect(crm.board(ws).totalAmount).toBe(125050);

    expect(() => crm.commitImport(ws, "deals", "title\nToo Many", "skip", MEMBER)).toThrow(/owner or admin/);
    expect(() => crm.previewImport(ws, "deals", "x".repeat(11 * 1024 * 1024), ADMIN)).toThrow(/10 MB/);

    const exportedCsv = crm.exportCsv(ws, "contacts", { q: "ada" }, ADMIN);
    expect(exportedCsv.filename).toMatch(/^crm-contacts-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(exportedCsv.count).toBe(1);
    expect(exportedCsv.csv).toContain("Ada Updated,ada@example.com");
    const dealsCsvExport = crm.exportCsv(ws, "deals", {}, ADMIN);
    expect(dealsCsvExport.csv).toContain("Website,1250.50,ZAR,Sales pipeline,Qualified,ada@example.com,Globex,2027-01-31");
    expect(() => crm.exportCsv(ws, "contacts", {}, MEMBER)).toThrow(/owner or admin/);

    // Add a note and a mail link so JSON import can drop links and remap notes.
    crm.addNote(ws, { recordType: "contact", recordId: deal.contactId!, body: "Met at a conference" }, ADMIN);
    crm.addNote(ws, { recordType: "deal", recordId: deal.id, body: "Budget approved" }, ADMIN);
    crm.addToCrmFromMail(ws, mail({ email: "ada@example.com", threadKey: "thread:ada" }), ADMIN);
    const exported = crm.exportJson(ws, false, OWNER);
    expect(exported.format).toBe(CRM_EXPORT_FORMAT);
    expect(exported.workspaces[ws]!.mailLinks).toHaveLength(1);
    expect(exported.workspaces[ws]!.notes).toHaveLength(2);
    expect(() => crm.exportJson(ws, true, MEMBER)).toThrow(/owner or admin/);

    tick(100);
    const copy = crm.importJson("ws-copy", { data: exported, targetWorkspace: "ws-copy" }, ADMIN);
    expect(copy).toMatchObject({ contacts: 2, companies: 1, deals: 1, notes: 2, pipelines: 1 });
    const copiedContact = crm.listContacts("ws-copy", { q: "ada@example.com" }).items[0]!;
    expect(copiedContact.id).not.toBe(deal.contactId);
    expect(copiedContact.workspaceId).toBe("ws-copy");
    const copiedDeal = crm.listDeals("ws-copy").items[0]!;
    expect(copiedDeal.id).not.toBe(deal.id);
    expect(copiedDeal.contactId).toBe(copiedContact.id);
    const copiedCompany = crm.listCompanies("ws-copy").items[0]!;
    expect(copiedDeal.companyId).toBe(copiedCompany.id);
    expect(copiedDeal.pipelineId).not.toBe(deal.pipelineId);
    const copiedDetail = crm.getDeal("ws-copy", copiedDeal.id);
    expect(copiedDetail.contact?.email).toBe("ada@example.com");
    expect(copiedDetail.notes.map((n) => n.body)).toEqual(["Budget approved"]);
    const copiedContactDetail = crm.getContact("ws-copy", copiedContact.id);
    expect(copiedContactDetail.notes.map((n) => n.body)).toEqual(["Met at a conference"]);
    expect(copiedContactDetail.mailLinks).toHaveLength(0);
    expect(crm.exportJson("ws-copy", false, OWNER).workspaces["ws-copy"]!.mailLinks).toHaveLength(0);

    // Importing again skips existing emails and domains.
    const again = crm.importJson("ws-copy", { data: exported, targetWorkspace: "ws-copy" }, ADMIN);
    expect(again.contacts).toBe(0);
    expect(again.deals).toBe(1);
    expect(again.skipped).toBeGreaterThan(0);
    expect(() => crm.importJson("ws-copy", { format: "other" }, ADMIN)).toThrow(CrmError);
    expect(() => crm.importJson("ws-copy", { data: exported }, MEMBER)).toThrow(/owner or admin/);
  });
});

describe("CRM routes", () => {
  function routeSetup() {
    const { manager: crm } = manager();
    const route = createCrmRoutes({
      crm: () => crm,
      actorFor: (auth: RequestAuth) => (auth.kind === "loopback" ? OWNER : MEMBER),
      bot: (id) => (id === "bot-1" ? { id: "bot-1", name: "Bestie" } : undefined),
      ownsThread: (botId, threadId) => botId === "bot-1" && threadId === "thread-1",
    });
    const call = async (
      method: string,
      path: string,
      payload?: unknown,
      auth: RequestAuth = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth,
    ) => {
      const calls: Array<{ status: number; body: unknown }> = [];
      const json = ((_res: unknown, status: number, body: unknown) => {
        calls.push({ status, body });
      }) as RouteContext["json"];
      const ctx = {
        path: new URL(`http://local${path}`).pathname,
        method,
        url: new URL(`http://local${path}`),
        auth,
        json,
        readBody: async () => payload,
        res: {},
        req: {},
      } as unknown as RouteContext;
      const out = await route(ctx);
      return { out, call: calls[0], calls };
    };
    const memberAuth = { kind: "session", session: { id: "s-1" }, via: "cookie", scopes: [] } as unknown as RequestAuth;
    return { crm, call, memberAuth };
  }

  it("serves CRUD, mail quick-add, pipelines, export and import with role checks", async () => {
    const { call, memberAuth } = routeSetup();
    expect((await call("GET", "/api/other")).out).toBe(PASS);
    const state = await call("GET", "/api/crm?workspace=ws-1");
    expect(state.call?.status).toBe(200);
    expect((state.call?.body as { crm: { pipelines: unknown[] } }).crm.pipelines).toHaveLength(1);

    const created = await call("POST", "/api/crm/contacts?workspace=ws-1", { name: "Ada", email: "ada@example.com" }, memberAuth);
    expect(created.call?.status).toBe(201);
    const contact = (created.call?.body as { contact: { id: string } }).contact;
    const listed = await call("GET", "/api/crm/contacts?workspace=ws-1&q=ada", undefined, memberAuth);
    expect((listed.call?.body as { list: { total: number } }).list.total).toBe(1);

    const deniedDelete = await call("DELETE", `/api/crm/contacts/${contact.id}?workspace=ws-1`, undefined, memberAuth);
    expect(deniedDelete.call?.status).toBe(403);
    const deniedScope = await call("PATCH", `/api/crm/contacts/${contact.id}?workspace=ws-1`, { scope: "organisation" }, memberAuth);
    expect(deniedScope.call?.status).toBe(403);
    const deniedPipeline = await call("POST", "/api/crm/pipelines?workspace=ws-1", { name: "Support" }, memberAuth);
    expect(deniedPipeline.call?.status).toBe(403);
    const deniedExport = await call("GET", "/api/crm/export?workspace=ws-1", undefined, memberAuth);
    expect(deniedExport.call?.status).toBe(403);

    const mailAdd = await call("POST", "/api/crm/mail/add?workspace=ws-1", mail({ threadKey: "thread:r" }), memberAuth);
    expect(mailAdd.call?.status).toBe(201);
    const addBody = mailAdd.call?.body as { createdContact: boolean; undo: { contactId: string; linkId: string; createdContact: boolean } };
    expect(addBody.createdContact).toBe(true);
    const lookup = await call("GET", "/api/crm/mail/lookup?workspace=ws-1&mailbox=me@example.com&threadKey=thread:r&email=stranger@example.com", undefined, memberAuth);
    expect((lookup.call?.body as { lookup: { linked: unknown[] } }).lookup.linked).toHaveLength(1);
    const undone = await call("POST", "/api/crm/mail/undo?workspace=ws-1", addBody.undo, memberAuth);
    expect(undone.call?.body).toEqual({ ok: true, removedContact: true });

    const pipelineCreated = await call("POST", "/api/crm/pipelines?workspace=ws-1", { name: "Support" });
    expect(pipelineCreated.call?.status).toBe(201);
    const pipeline = (pipelineCreated.call?.body as { pipeline: { id: string; stages: { id: string }[] } }).pipeline;
    const addedStage = await call("POST", `/api/crm/pipelines/${pipeline.id}/stages?workspace=ws-1`, { name: "Triage" });
    expect(addedStage.call?.status).toBe(201);
    const stagesWithTriage = (addedStage.call?.body as { pipeline: { stages: { id: string }[] } }).pipeline.stages;
    const order = await call("PUT", `/api/crm/pipelines/${pipeline.id}/stages/order?workspace=ws-1`, { stageIds: [...stagesWithTriage].reverse().map((s) => s.id) });
    expect(order.call?.status).toBe(200);
    const renamed = await call("PATCH", `/api/crm/stages/${pipeline.stages[0]!.id}?workspace=ws-1`, { name: "Fresh" });
    expect(renamed.call?.status).toBe(200);
    const defaulted = await call("POST", `/api/crm/pipelines/${pipeline.id}/default?workspace=ws-1`);
    expect((defaulted.call?.body as { pipeline: { isDefault: boolean } }).pipeline.isDefault).toBe(true);

    const dealCreated = await call("POST", "/api/crm/deals?workspace=ws-1", { title: "Deal", amount: 100, pipelineId: pipeline.id, stageId: pipeline.stages[1]!.id }, memberAuth);
    expect(dealCreated.call?.status).toBe(201);
    const deal = (dealCreated.call?.body as { deal: { id: string } }).deal;
    const moved = await call("POST", `/api/crm/deals/${deal.id}/stage?workspace=ws-1`, { stageId: pipeline.stages[2]!.id }, memberAuth);
    expect((moved.call?.body as { deal: { stageId: string } }).deal.stageId).toBe(pipeline.stages[2]!.id);
    const board = await call("GET", `/api/crm/board?workspace=ws-1&pipelineId=${pipeline.id}`, undefined, memberAuth);
    expect((board.call?.body as { board: { stages: unknown[] } }).board.stages).toHaveLength(7);
    const detail = await call("GET", `/api/crm/deals/${deal.id}?workspace=ws-1`, undefined, memberAuth);
    expect((detail.call?.body as { detail: { activity: unknown[] } }).detail.activity.length).toBeGreaterThanOrEqual(2);

    const noteCreated = await call("POST", "/api/crm/notes?workspace=ws-1", { recordType: "deal", recordId: deal.id, body: "Follow up" }, memberAuth);
    expect(noteCreated.call?.status).toBe(201);
    const note = (noteCreated.call?.body as { note: { id: string } }).note;
    const noteUpdated = await call("PATCH", `/api/crm/notes/${note.id}?workspace=ws-1`, { pinned: true }, memberAuth);
    expect((noteUpdated.call?.body as { note: { pinned: boolean } }).note.pinned).toBe(true);
    const noteDeleted = await call("DELETE", `/api/crm/notes/${note.id}?workspace=ws-1`, undefined, memberAuth);
    expect(noteDeleted.call?.status).toBe(200);

    const preview = await call("POST", "/api/crm/import/preview?workspace=ws-1", { type: "contacts", csv: "name,email\nNew,new@example.com\n" });
    expect((preview.call?.body as { preview: { valid: number } }).preview.valid).toBe(1);
    const committed = await call("POST", "/api/crm/import/commit?workspace=ws-1", { type: "contacts", csv: "name,email\nNew,new@example.com\n", duplicate: "skip" });
    expect((committed.call?.body as { result: { imported: number } }).result.imported).toBe(1);
    const exported = await call("GET", "/api/crm/export?workspace=ws-1");
    expect((exported.call?.body as { export: { format: string } }).export.format).toBe(CRM_EXPORT_FORMAT);
    const exportedCsv = await call("GET", "/api/crm/export/csv?workspace=ws-1&type=contacts");
    expect((exportedCsv.call?.body as { csv: string }).csv).toContain("new@example.com");

    const contactDeleted = await call("DELETE", `/api/crm/contacts/${contact.id}?workspace=ws-1`);
    expect(contactDeleted.call?.status).toBe(200);
    expect((await call("GET", "/api/crm/missing?workspace=ws-1")).call?.status).toBe(404);
  });

  it("forces local and internal tool callers to member-level agents", async () => {
    const { call, crm } = routeSetup();
    const pipeline = crm.listPipelines("default")[0]!;
    const saved = await call("POST", "/api/crm/tool", {
      workspaceId: "default",
      tool: "crm_save_contact",
      args: { name: "Tool Contact", email: "tool@example.com", scope: "organisation", ownerId: "owner" },
    });
    expect(saved.call?.status).toBe(200);
    const savedBody = saved.call?.body as { ok: boolean; contact: { id: string; createdBy: string; scope: string; ownerId: string | null } };
    expect(savedBody.ok).toBe(true);
    expect(savedBody.contact).toMatchObject({ createdBy: "agent:local", scope: "workspace", ownerId: null });

    const deal = await call("POST", "/api/crm/tool", {
      workspaceId: "default",
      tool: "crm_save_deal",
      args: { title: "Tool deal", contactId: savedBody.contact.id },
    });
    const createdDeal = (deal.call?.body as { deal: { id: string; stageId: string } }).deal;
    expect(createdDeal.stageId).toBe(pipeline.stages[0]!.id);

    const moved = await call("POST", "/api/crm/tool", {
      workspaceId: "default",
      tool: "crm_move_deal_stage",
      args: { dealId: createdDeal.id, stageId: pipeline.stages[1]!.id },
    });
    expect(moved.call?.body).toMatchObject({ ok: true, stage: pipeline.stages[1]!.name });
    const pipelines = await call("POST", "/api/crm/tool", { workspaceId: "default", tool: "crm_list_pipelines", args: {} });
    expect((pipelines.call?.body as { pipelines: unknown[] }).pipelines).toHaveLength(1);
    const lookup = await call("POST", "/api/crm/tool", { workspaceId: "default", tool: "crm_lookup", args: { query: "Tool Contact" } });
    expect((lookup.call?.body as { contacts: unknown[] }).contacts).toHaveLength(1);
    const noted = await call("POST", "/api/crm/tool", {
      workspaceId: "default",
      tool: "crm_add_note",
      args: { recordType: "deal", recordId: createdDeal.id, body: "Tool note" },
    });
    expect((noted.call?.body as { note: { authorId: string } }).note.authorId).toBe("agent:local");
    const bad = await call("POST", "/api/crm/tool", { workspaceId: "default", tool: "crm_delete_contact", args: {} });
    expect((bad.call?.body as { ok: boolean; error: string }).ok).toBe(false);
    const badScope = await call("POST", "/api/crm/tool", {
      workspaceId: "default",
      tool: "crm_save_contact",
      args: { name: "Nope", scope: "organisation" },
    });
    expect((badScope.call?.body as { ok: boolean }).ok).toBe(true);

    // Internal route: bots are checked and forced to member agents.
    const unknown = await call("POST", "/api/internal/crm-tool", { fromBotId: "missing", tool: "crm_list_pipelines", args: {} });
    expect(unknown.call?.status).toBe(200);
    expect((unknown.call?.body as { ok: boolean }).ok).toBe(false);
    const wrongThread = await call("POST", "/api/internal/crm-tool", { fromBotId: "bot-1", fromThreadId: "other", tool: "crm_list_pipelines", args: {} });
    expect((wrongThread.call?.body as { ok: boolean }).ok).toBe(false);
    const internal = await call("POST", "/api/internal/crm-tool", {
      fromBotId: "bot-1",
      fromThreadId: "thread-1",
      workspaceId: "default",
      tool: "crm_move_deal_stage",
      args: { dealId: createdDeal.id, stageId: pipeline.stages[2]!.id },
    });
    expect(internal.call?.body).toMatchObject({ ok: true });
    expect(crm.getDeal("default", createdDeal.id).activity.some((entry) => entry.action === "stage_move" && entry.actorId === "agent:bot-1" && entry.actorKind === "agent")).toBe(true);
    expect(crm.getDeal("default", createdDeal.id).deal.stageId).toBe(pipeline.stages[2]!.id);
  });
});
