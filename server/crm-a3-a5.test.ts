import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { CRM_MAX_FILE_BYTES, CRM_SCHEMA_VERSION, type CrmActor } from "../shared/crm.ts";
import { CrmError, CrmManager } from "./crm.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const DAY = 86_400_000;
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const ADMIN: CrmActor = { id: "admin-1", role: "admin", kind: "person", name: "Admin" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };
const OTHER: CrmActor = { id: "member-2", role: "member", kind: "person", name: "Other" };
const AGENT: CrmActor = { id: "agent:bot-1", role: "member", kind: "agent", name: "Worker" };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-a345-"));
  let now = NOW;
  const filesDir = join(dir, "files");
  const manager = new CrmManager({ file: join(dir, "crm.db"), filesDir, now: () => now });
  return {
    dir,
    filesDir,
    manager,
    tick: (ms = 1) => {
      now += ms;
      return now;
    },
    set: (value: number) => {
      now = value;
      return now;
    },
  };
}

function pipelineOf(crm: CrmManager, ws = "ws-1") {
  return crm.listPipelines(ws).find((pipeline) => pipeline.isDefault)!;
}

describe("CRM schema v3 migration", () => {
  it("upgrades a v2 database in place and keeps deals and pipelines", () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-crm-v2-to-v3-"));
    const file = join(dir, "crm.db");
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE crm_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO crm_meta (key, value) VALUES ('schema_version', '2');
      CREATE TABLE crm_pipelines (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
        is_default INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL, updated_by TEXT NOT NULL, created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1, deleted_at INTEGER
      );
      CREATE TABLE crm_deals (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
        amount INTEGER, currency TEXT NOT NULL DEFAULT 'ZAR', close_date TEXT, contact_id TEXT,
        company_id TEXT, owner_id TEXT, pipeline_id TEXT NOT NULL, stage_id TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'person', search_text TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL, updated_by TEXT NOT NULL, created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1, deleted_at INTEGER
      );
      INSERT INTO crm_pipelines (id, workspace_id, name, is_default, created_by, updated_by, created_at, updated_at)
      VALUES ('legacy-pipe', 'ws-1', 'Legacy', 1, 'owner', 'owner', ${NOW}, ${NOW});
      INSERT INTO crm_deals (id, workspace_id, title, pipeline_id, stage_id, search_text, created_by, updated_by, created_at, updated_at)
      VALUES ('deal-1', 'ws-1', 'Old lead', 'legacy-pipe', 'legacy-stage', 'old lead', 'owner', 'owner', ${NOW}, ${NOW});
    `);
    old.close();
    const crm = new CrmManager({ file, now: () => NOW });
    const check = new DatabaseSync(file);
    expect(Number((check.prepare("SELECT value FROM crm_meta WHERE key = 'schema_version'").get() as { value: string }).value)).toBe(CRM_SCHEMA_VERSION);
    const dealColumns = (check.prepare("PRAGMA table_info(crm_deals)").all() as { name: string }[]).map((row) => row.name);
    for (const column of ["tags", "stage_entered_at", "last_activity_at", "lead_type", "outcome"]) expect(dealColumns).toContain(column);
    const pipelineColumns = (check.prepare("PRAGMA table_info(crm_pipelines)").all() as { name: string }[]).map((row) => row.name);
    expect(pipelineColumns).toContain("rotten_days");
    const tables = (check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name);
    for (const table of ["crm_deal_history", "crm_relations", "crm_activities", "crm_activity_relations", "crm_files"]) expect(tables).toContain(table);
    check.close();
    expect(crm.listDeals("ws-1").items[0]).toMatchObject({ title: "Old lead", rotten: false });
    expect(crm.listPipelines("ws-1")[0]).toMatchObject({ name: "Legacy", rottenDays: 14 });
    crm.close();
  });
});

describe("A3 leads and pipelines", () => {
  it("moves cards on the Kanban board, requires a won/lost reason and records stage and value history", () => {
    const { manager: crm, tick } = setup();
    const ws = "ws-1";
    const pipeline = pipelineOf(crm);
    const deal = crm.saveDeal(
      ws,
      null,
      {
        title: "Big lead",
        amount: "5000",
        currency: "usd",
        ownerId: MEMBER.id,
        source: "referral",
        type: "new_business",
        closeDate: "2027-01-15",
        tags: ["hot", "retainer"],
        description: "Needs a proposal",
        products: [{ name: "Consulting", quantity: 2, price: "750", currency: "usd" }],
      },
      OWNER,
    );
    expect(deal).toMatchObject({
      source: "referral",
      leadType: "new_business",
      closeDate: "2027-01-15",
      ownerId: MEMBER.id,
      tags: ["hot", "retainer"],
      outcome: "",
      rotten: false,
    });
    expect(deal.products[0]).toMatchObject({ name: "Consulting", quantity: 2, price: 75000, currency: "USD", total: 150000 });

    const board = crm.board(ws, { pipelineId: pipeline.id });
    expect(board.stages[0]!.deals.map((item) => item.id)).toEqual([deal.id]);
    expect(board.stages[0]!.deals[0]!.tags).toEqual(["hot", "retainer"]);

    tick(10);
    const moved = crm.moveDealStage(ws, deal.id, { stageId: pipeline.stages[2]!.id }, MEMBER);
    expect(moved.stageId).toBe(pipeline.stages[2]!.id);
    expect(moved.lastActivityAt).toBe(NOW + 10);
    expect(() => crm.moveDealStage(ws, deal.id, { stageId: pipeline.stages[4]!.id }, MEMBER)).toThrow(/reason/i);
    tick(10);
    const won = crm.moveDealStage(ws, deal.id, { stageId: pipeline.stages[4]!.id, wonLostReason: "Signed" }, MEMBER);
    expect(won).toMatchObject({ outcome: "won", wonLostReason: "Signed", closedAt: NOW + 20 });
    expect(crm.listDeals(ws, { outcome: "won" }).items.map((item) => item.id)).toEqual([deal.id]);

    tick(10);
    crm.saveDeal(ws, deal.id, { amount: "6200", ownerId: OTHER.id }, OWNER);
    const detail = crm.getDeal(ws, deal.id);
    expect(detail.history.map((entry) => entry.kind)).toEqual(expect.arrayContaining(["stage", "outcome", "value", "owner"]));
    expect(detail.history.find((entry) => entry.kind === "value" && entry.toValue.includes("62"))).toBeTruthy();
    expect(detail.history.find((entry) => entry.kind === "owner" && entry.toValue === OTHER.id)).toBeTruthy();
    expect(detail.timeline.some((entry) => entry.kind === "history")).toBe(true);
    expect(crm.listDeals(ws, { ownerId: OTHER.id }).items.map((item) => item.id)).toEqual([deal.id]);
    expect(crm.listDeals(ws, { tags: "retainer" }).items.map((item) => item.id)).toEqual([deal.id]);
    expect(crm.listDeals(ws, { q: "retainer" }).total).toBe(1);
  });

  it("handles lost leads, keeps closed dates and lets only admins reopen", () => {
    const { manager: crm, tick } = setup();
    const ws = "ws-1";
    const pipeline = pipelineOf(crm);
    const deal = crm.saveDeal(ws, null, { title: "Lost lead", amount: "100" }, MEMBER);
    tick(5);
    const lost = crm.moveDealStage(ws, deal.id, { stageId: pipeline.stages[5]!.id, wonLostReason: "Budget cut" }, MEMBER);
    expect(lost.outcome).toBe("lost");
    expect(lost.closedAt).toBe(NOW + 5);
    expect(() => crm.moveDealStage(ws, deal.id, { stageId: pipeline.stages[1]!.id }, MEMBER)).toThrow(CrmError);
    tick(5);
    const reopened = crm.moveDealStage(ws, deal.id, { stageId: pipeline.stages[1]!.id }, ADMIN);
    expect(reopened).toMatchObject({ outcome: "", wonLostReason: "", closedAt: null });
    const history = crm.getDeal(ws, deal.id).history;
    expect(history.some((entry) => entry.kind === "reopen" && entry.actorId === ADMIN.id)).toBe(true);
  });

  it("flags rotten leads, filters them and never marks them lost automatically", () => {
    const { manager: crm, tick } = setup();
    const ws = "ws-1";
    const deal = crm.saveDeal(ws, null, { title: "Slow lead", amount: "250" }, MEMBER);
    tick(15 * DAY);
    expect(crm.getDeal(ws, deal.id).deal.rotten).toBe(true);
    expect(crm.listDeals(ws, { rotten: "1" }).items.map((item) => item.id)).toEqual([deal.id]);
    expect(crm.board(ws, { rotten: "true" }).stages[0]!.deals[0]!.rotten).toBe(true);
    expect(crm.getDeal(ws, deal.id).deal.outcome).toBe("");
    crm.createActivity(ws, { kind: "call", title: "Check in", recordType: "deal", recordId: deal.id }, MEMBER);
    expect(crm.getDeal(ws, deal.id).deal.rotten).toBe(false);
    expect(crm.listDeals(ws, { rotten: "true" }).total).toBe(0);
    const custom = crm.createPipeline(ws, { name: "Enterprise", rottenDays: "30" }, ADMIN);
    expect(custom.rottenDays).toBe(30);
    const updated = crm.updatePipeline(ws, custom.id, { name: "Enterprise", rottenDays: 21 }, ADMIN);
    expect(updated).toMatchObject({ name: "Enterprise", rottenDays: 21 });
  });

  it("stores per-user card and grid fields and enforces role rules", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const saved = crm.savePreferences(ws, MEMBER, {
      cards: { deals: { fields: ["amount", "owner", "rotten", "nope"] } },
      grids: { deals: { columns: ["title", "stage", "rotten"], sort: "amount", dir: "desc", pageSize: 25 } },
    });
    expect(saved.cards?.deals?.fields).toEqual(["amount", "owner", "rotten"]);
    expect(saved.grids.deals?.columns).toEqual(["title", "stage", "rotten"]);
    expect(crm.getPreferences(ws, OTHER).cards?.deals?.fields).not.toEqual(saved.cards?.deals?.fields);
    expect(() => crm.createPipeline(ws, "Member pipe", MEMBER)).toThrow(CrmError);
    expect(() => crm.saveDeal(ws, null, { title: "Agent owned", ownerId: MEMBER.id }, AGENT)).toThrow(/owner/i);
    expect(() => crm.removeDeal(ws, "missing", MEMBER)).toThrow(CrmError);
  });

  it("lists thousands of leads quickly with filters", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const pipeline = pipelineOf(crm);
    for (let i = 0; i < 1200; i += 1) {
      crm.saveDeal(ws, null, { title: `Lead ${i}`, amount: String(i + 1), ownerId: i % 2 ? MEMBER.id : OTHER.id, tags: i % 100 === 0 ? ["bulk"] : [] }, OWNER);
    }
    const started = Date.now();
    const page = crm.listDeals(ws, { page: 2, limit: 50, ownerId: MEMBER.id, sort: "amount", dir: "desc" });
    const board = crm.board(ws, { pipelineId: pipeline.id, ownerId: OTHER.id });
    expect(Date.now() - started).toBeLessThan(2500);
    expect(page.total).toBe(600);
    expect(page.items).toHaveLength(50);
    expect(page.items[0]!.amount!).toBeGreaterThanOrEqual(page.items[1]!.amount!);
    expect(board.stages[0]!.count).toBe(600);
    expect(board.stages[0]!.hasMore).toBe(true);
    expect(crm.listDeals(ws, { tags: "bulk", ownerId: OTHER.id }).total).toBe(12);
  });
});

describe("A4 contacts and timeline", () => {
  it("stores work/home emails and numbers, job title, addresses and owner", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const company = crm.saveCompany(ws, null, { name: "Acme", domain: "acme.example", address: "1 Main Rd", city: "Cape Town", country: "South Africa" }, MEMBER);
    expect(company).toMatchObject({ address: "1 Main Rd", city: "Cape Town", country: "South Africa" });
    const contact = crm.saveContact(
      ws,
      null,
      {
        name: "Ada Lovelace",
        title: "CTO",
        ownerId: MEMBER.id,
        companyId: company.id,
        address: "2 Side St",
        city: "Cape Town",
        state: "WC",
        country: "South Africa",
        postcode: "8001",
        tags: ["vip"],
        methods: [
          { kind: "email", label: "work", value: "ada@acme.example", primary: true },
          { kind: "email", label: "home", value: "ada@home.example", primary: false },
          { kind: "phone", label: "work", value: "+27 21 555 0100", primary: true },
          { kind: "phone", label: "home", value: "+27 21 555 0199", primary: false },
        ],
      },
      MEMBER,
    );
    expect(contact.email).toBe("ada@acme.example");
    expect(contact.methods).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "email", label: "work", value: "ada@acme.example", primary: true }),
        expect.objectContaining({ kind: "email", label: "home", value: "ada@home.example", primary: false }),
        expect.objectContaining({ kind: "phone", label: "home", value: "+27 21 555 0199", primary: false }),
      ]),
    );
    expect(contact).toMatchObject({ title: "CTO", ownerId: MEMBER.id, postcode: "8001", state: "WC", city: "Cape Town" });
    expect(crm.getContact(ws, contact.id).contact.methods.map((method) => method.label)).toEqual(expect.arrayContaining(["work", "home"]));
  });

  it("links people and organisations, finds duplicates and keeps shared records read-only", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const other = "ws-2";
    const company = crm.saveCompany(ws, null, { name: "Acme", domain: "acme.example", phone: "+27 11 555 0100" }, MEMBER);
    const person = crm.saveContact(ws, null, { name: "Grace Hopper", email: "grace@acme.example", companyId: company.id }, MEMBER);
    const second = crm.saveContact(ws, null, { name: "Grace Hopper", email: "grace@navy.example", phones: ["+27 11 555 0199"] }, MEMBER);
    const relation = crm.saveRelation(ws, { recordType: "contact", recordId: person.id, relatedType: "company", relatedId: company.id, relation: "Works at" }, MEMBER);
    expect(relation).toMatchObject({ name: "Acme", relation: "Works at" });
    expect(crm.listRelations(ws, "contact", person.id).map((item) => item.relatedId)).toContain(company.id);
    expect(() => crm.saveRelation(ws, { recordType: "contact", recordId: person.id, relatedType: "contact", relatedId: person.id }, MEMBER)).toThrow(CrmError);

    const duplicateContacts = crm.checkDuplicates(ws, { type: "contact", email: "grace@acme.example" });
    expect(duplicateContacts.matches.map((match) => match.id)).toEqual([person.id]);
    expect(crm.checkDuplicates(ws, { type: "contact", email: "grace@acme.example", excludeId: person.id }).matches).toEqual([]);
    expect(crm.checkDuplicates(ws, { type: "contact", phone: "555 0199" }).matches.map((match) => match.id)).toEqual([second.id]);
    expect(crm.checkDuplicates(ws, { type: "company", domain: "acme.example" }).matches.map((match) => match.id)).toContain(company.id);

    const shared = crm.saveContact(ws, person.id, { scope: "organisation" }, OWNER);
    expect(shared.scope).toBe("organisation");
    expect(() => crm.saveContact(ws, person.id, { scope: "workspace" }, MEMBER)).toThrow(CrmError);
    const visible = crm.getContact(other, person.id);
    expect(visible.contact.scope).toBe("organisation");
    expect(visible.timeline.every((entry) => entry.recordId === person.id)).toBe(true);
    expect(crm.listContacts(other, { q: "grace" }).total).toBe(1);
    expect(() => crm.saveContact(other, person.id, { title: "Hacker" }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveCompany(ws, company.id, { scope: "organisation" }, MEMBER)).toThrow(CrmError);
    const orgCompany = crm.saveCompany(ws, company.id, { scope: "organisation" }, ADMIN);
    expect(orgCompany.scope).toBe("organisation");
    expect(crm.listRelations(other, "company", company.id)).toEqual([]);
    expect(crm.listRelations(ws, "company", company.id).length).toBeGreaterThanOrEqual(1);
  });

  it("builds one ordered timeline per person, company and lead with workspace privacy", () => {
    const { manager: crm, tick } = setup();
    const ws = "ws-1";
    const other = "ws-2";
    const company = crm.saveCompany(ws, null, { name: "Timeline Co" }, MEMBER);
    const person = crm.saveContact(ws, null, { name: "Tim Person", email: "tim@example.com", companyId: company.id }, MEMBER);
    const lead = crm.saveDeal(ws, null, { title: "Timeline lead", contactId: person.id, companyId: company.id, amount: "100" }, MEMBER);
    tick(5);
    crm.addNote(ws, { recordType: "contact", recordId: person.id, body: "Private call notes" }, MEMBER);
    tick(5);
    crm.createActivity(ws, { kind: "meeting", title: "Kickoff", startsAt: new Date(NOW + DAY).toISOString(), recordType: "contact", recordId: person.id, relations: [{ recordType: "company", recordId: company.id }, { recordType: "deal", recordId: lead.id }] }, MEMBER);
    tick(5);
    crm.saveFile(ws, { recordType: "company", recordId: company.id, name: "brief.txt", mime: "text/plain", dataBase64: Buffer.from("hello").toString("base64") }, MEMBER);
    tick(5);
    crm.moveDealStage(ws, lead.id, { stageId: pipelineOf(crm).stages[1]!.id }, MEMBER);
    tick(5);
    crm.saveContact(ws, person.id, { scope: "organisation" }, OWNER);
    crm.saveCompany(ws, company.id, { scope: "organisation" }, OWNER);

    for (const [type, id] of [["contact", person.id], ["company", company.id], ["deal", lead.id]] as const) {
      const timeline = crm.timeline(ws, type, id, MEMBER);
      const times = timeline.map((entry) => entry.at);
      expect(times).toEqual([...times].sort((a, b) => b - a));
      expect(timeline.length).toBeGreaterThan(0);
    }
    const contactTimeline = crm.timeline(ws, "contact", person.id, MEMBER);
    expect(contactTimeline.map((entry) => entry.kind)).toEqual(expect.arrayContaining(["note", "activity"]));
    expect(crm.timeline(ws, "company", company.id, MEMBER).map((entry) => entry.kind)).toEqual(expect.arrayContaining(["file", "activity"]));
    const leadTimeline = crm.timeline(ws, "deal", lead.id, MEMBER);
    expect(leadTimeline.map((entry) => entry.kind)).toEqual(expect.arrayContaining(["history", "activity"]));

    crm.addNote(ws, { recordType: "contact", recordId: person.id, body: "Home workspace secret" }, OWNER);
    const otherTimeline = crm.getContact(other, person.id).timeline;
    expect(otherTimeline.some((entry) => entry.kind === "note")).toBe(false);
    expect(() => crm.timeline(other, "deal", lead.id, MEMBER)).toThrow(CrmError);
    expect(() => crm.saveContact(other, person.id, { title: "Hijack" }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveFile(other, { recordType: "contact", recordId: person.id, name: "x.txt", mime: "text/plain", dataBase64: "aGk=" }, MEMBER)).toThrow(CrmError);
  });
});

describe("A5 activities and files", () => {
  it("schedules calls, meetings, lunches and notes with participants and reminders", () => {
    const { manager: crm, tick } = setup();
    const ws = "ws-1";
    const contact = crm.saveContact(ws, null, { name: "Meeting Person", email: "meet@example.com" }, MEMBER);
    const deal = crm.saveDeal(ws, null, { title: "Meeting lead" }, MEMBER);
    const start = NOW + DAY;
    tick(1000);
    const call = crm.createActivity(
      ws,
      {
        kind: "call",
        title: "Discovery call",
        body: "Ask about budget",
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + 3600_000).toISOString(),
        location: "Zoom",
        reminderAt: new Date(start - 600_000).toISOString(),
        ownerId: MEMBER.id,
        participants: [{ type: "contact", id: contact.id }, { type: "user", id: OTHER.id, name: "Other" }],
        recordType: "deal",
        recordId: deal.id,
      },
      MEMBER,
    );
    expect(call).toMatchObject({ kind: "call", title: "Discovery call", location: "Zoom", startsAt: start, ownerId: MEMBER.id, completedAt: null });
    expect(call.participants).toEqual(expect.arrayContaining([{ type: "contact", id: contact.id, name: "Meeting Person" }, { type: "user", id: OTHER.id, name: "Other" }]));
    expect(call.relations).toEqual([expect.objectContaining({ recordType: "deal", recordId: deal.id, title: "Meeting lead" })]);
    expect(() => crm.createActivity(ws, { kind: "meeting", title: "Bad times", startsAt: new Date(start).toISOString(), endsAt: new Date(start - 1000).toISOString() }, MEMBER)).toThrow(CrmError);
    expect(() => crm.createActivity(ws, { kind: "lunch", title: "", startsAt: new Date(start).toISOString() }, MEMBER)).toThrow(CrmError);

    const lunch = crm.createActivity(ws, { kind: "lunch", title: "Client lunch", startsAt: new Date(start + 2 * DAY).toISOString(), ownerId: MEMBER.id }, MEMBER);
    const note = crm.createActivity(ws, { kind: "note", title: "Call summary", body: "Positive", completed: true }, MEMBER);
    expect(note.completedAt).toBeTruthy();
    const planned = crm.listActivities(ws, { view: "planned" });
    expect(planned.items.map((item) => item.id)).toEqual([call.id, lunch.id]);
    expect(crm.listActivities(ws, { view: "recent" }).items.map((item) => item.id)).toContain(note.id);
    expect(crm.listActivities(ws, { kind: "lunch" }).items.map((item) => item.id)).toEqual([lunch.id]);
    expect(crm.listActivities(ws, { from: new Date(start + DAY).toISOString(), to: new Date(start + 3 * DAY).toISOString() }).items.map((item) => item.id)).toEqual([lunch.id]);

    const beforeReminder = crm.listNotifications(ws, MEMBER).items.length;
    tick(DAY);
    const afterReminder = crm.listNotifications(ws, MEMBER);
    expect(afterReminder.items.length).toBe(beforeReminder + 1);
    expect(afterReminder.items[0]).toMatchObject({ kind: "activity_reminder", recordType: "activity", recordId: call.id });
    expect(crm.listNotifications(ws, MEMBER).items.length).toBe(afterReminder.items.length);
    expect(crm.listNotifications(ws, OTHER).items.some((item) => item.kind === "activity_reminder" && item.recordId === call.id)).toBe(true);

    tick(60_000);
    const completed = crm.updateActivity(ws, call.id, { completed: true }, OTHER);
    expect(completed.completedAt).toBe(start + 61_000);
    expect(crm.listActivities(ws, { view: "planned" }).items.map((item) => item.id)).not.toContain(call.id);
    expect(crm.listActivities(ws, { view: "recent" }).items.map((item) => item.id).sort()).toEqual([note.id, call.id].sort());
    const reopened = crm.updateActivity(ws, call.id, { completed: false, reminderAt: new Date(NOW + 5 * DAY).toISOString() }, OTHER);
    expect(reopened.completedAt).toBeNull();
    const updated = crm.updateActivity(ws, call.id, { title: "Discovery call v2", participants: [{ type: "contact", id: contact.id }, { type: "contact", id: contact.id }] }, OTHER);
    expect(updated.title).toBe("Discovery call v2");
    expect(updated.participants).toHaveLength(1);
    expect(crm.getDeal(ws, deal.id).timeline.some((entry) => entry.kind === "activity")).toBe(true);
  });

  it("enforces activity permissions and record link rules", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const other = "ws-2";
    const mine = crm.createActivity(ws, { kind: "call", title: "Mine" }, OWNER);
    const theirs = crm.createActivity(ws, { kind: "meeting", title: "Theirs" }, MEMBER);
    expect(() => crm.removeActivity(ws, mine.id, MEMBER)).toThrow(CrmError);
    expect(() => crm.removeActivity(ws, theirs.id, OTHER)).toThrow(CrmError);
    expect(() => crm.removeActivity(ws, theirs.id, AGENT)).toThrow(CrmError);
    expect(crm.removeActivity(ws, theirs.id, MEMBER)).toEqual({ ok: true });
    expect(crm.removeActivity(ws, mine.id, ADMIN)).toEqual({ ok: true });
    expect(() => crm.createActivity(ws, { kind: "call", title: "Forbidden link", recordType: "contact", recordId: "missing" }, MEMBER)).toThrow(CrmError);
    const company = crm.saveCompany(ws, null, { name: "Link Co" }, MEMBER);
    const deal = crm.saveDeal(ws, null, { title: "Link lead" }, MEMBER);
    const linked = crm.createActivity(ws, { kind: "meeting", title: "Account chat", recordType: "company", recordId: company.id, relations: [{ recordType: "deal", recordId: deal.id }, { recordType: "company", recordId: company.id }] }, MEMBER);
    expect(linked.relations.map((item) => item.recordType)).toEqual(["company", "deal"]);
    expect(linked.relations[0]!.title).toBe("Link Co");
    const shared = crm.saveCompany(ws, null, { name: "Shared Co" }, OWNER);
    crm.saveCompany(ws, shared.id, { scope: "organisation" }, OWNER);
    expect(() => crm.createActivity(other, { kind: "call", title: "Link shared", recordType: "company", recordId: shared.id }, MEMBER)).toThrow(CrmError);
    const otherActivity = crm.createActivity(other, { kind: "call", title: "Agent other" }, AGENT);
    expect(otherActivity.ownerId).toBeNull();
    expect(() => crm.updateActivity(other, otherActivity.id, { ownerId: "x" }, AGENT)).toThrow(CrmError);
  });

  it("stores files with type and size limits and uploader or admin delete rules", () => {
    const { manager: crm, filesDir } = setup();
    const ws = "ws-1";
    const deal = crm.saveDeal(ws, null, { title: "Files lead" }, MEMBER);
    const file = crm.saveFile(ws, { recordType: "deal", recordId: deal.id, name: "../../proposal.pdf", mime: "application/pdf", dataBase64: Buffer.from("%PDF-1.4 test").toString("base64") }, MEMBER);
    expect(file).toMatchObject({ recordType: "deal", recordId: deal.id, name: "proposal.pdf", mime: "application/pdf", size: 13, uploadedBy: MEMBER.id });
    expect(existsSync(join(filesDir, ws, file.id))).toBe(true);
    expect(crm.listFiles(ws, "deal", deal.id).map((item) => item.id)).toEqual([file.id]);
    expect(crm.getDeal(ws, deal.id).timeline.some((entry) => entry.kind === "file")).toBe(true);
    expect(() => crm.saveFile(ws, { recordType: "deal", recordId: deal.id, name: "script.exe", mime: "application/x-msdownload", dataBase64: "aGk=" }, MEMBER)).toThrow(/PDF|file/i);
    expect(() => crm.saveFile(ws, { recordType: "deal", recordId: deal.id, name: "empty.txt", mime: "text/plain", dataBase64: "" }, MEMBER)).toThrow(CrmError);
    const big = Buffer.alloc(CRM_MAX_FILE_BYTES + 1, 65).toString("base64");
    expect(() => crm.saveFile(ws, { recordType: "deal", recordId: deal.id, name: "big.txt", mime: "text/plain", dataBase64: big }, MEMBER)).toThrow(/MB/i);
    expect(() => crm.removeFile(ws, file.id, OTHER)).toThrow(CrmError);
    expect(crm.removeFile(ws, file.id, OWNER)).toEqual({ ok: true });
    expect(existsSync(join(filesDir, ws, file.id))).toBe(false);
    const activity = crm.createActivity(ws, { kind: "file", title: "Upload docs" }, MEMBER);
    const attached = crm.saveFile(ws, { recordType: "activity", recordId: activity.id, name: "notes.txt", mime: "text/plain", dataBase64: Buffer.from("notes").toString("base64") }, MEMBER);
    expect(crm.listActivities(ws, { kind: "file" }).items[0]!.files.map((item) => item.id)).toEqual([attached.id]);
    expect(crm.removeFile(ws, attached.id, MEMBER)).toEqual({ ok: true });
  });
});
