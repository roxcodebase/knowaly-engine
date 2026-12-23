import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CrmActor } from "../shared/crm.ts";
import { CrmError, CrmManager, type CrmDocumentExtractor } from "./crm.ts";
import { createCrmRoutes } from "./routes/crm.ts";
import type { RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };

function setup(extractor?: CrmDocumentExtractor) {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-a10-"));
  let now = NOW;
  const manager = new CrmManager({
    file: join(dir, "crm.db"),
    filesDir: join(dir, "files"),
    now: () => now,
    documentExtractor: extractor,
  });
  return { manager, setNow: (value: number) => { now = value; } };
}

function defaultStages(crm: CrmManager, ws = "ws-1") {
  return crm.listPipelines(ws).find((item) => item.isDefault)!;
}

function routeSetup(crm: CrmManager) {
  const route = createCrmRoutes({
    crm: () => crm,
    actorFor: (auth: RequestAuth) => (auth.kind === "loopback" ? OWNER : { ...MEMBER }),
  });
  return async (method: string, path: string, payload?: unknown, owner = false) => {
    const calls: Array<{ status: number; body: unknown }> = [];
    const ctx = {
      path: new URL(`http://local${path}`).pathname,
      method,
      url: new URL(`http://local${path}`),
      auth: (owner ? { kind: "loopback", scopes: ["admin", "client"] } : { kind: "session", session: { id: "s-1" }, via: "cookie", scopes: [] }) as unknown as RequestAuth,
      json: ((_res: unknown, status: number, body: unknown) => { calls.push({ status, body }); }) as RouteContext["json"],
      readBody: async () => payload,
      res: {},
      req: { headers: {} },
    } as unknown as RouteContext;
    const out = await route(ctx);
    return { out, call: calls[0] };
  };
}

describe("A10 dashboard", () => {
  it("counts server-side cards and charts with a date range and per-user scope", () => {
    const { manager: crm, setNow } = setup();
    const ws = "ws-1";
    const p = defaultStages(crm, ws);
    const stages = p.stages;
    const member: CrmActor = { ...MEMBER };
    const person = crm.saveContact(ws, null, { name: "Quote person", email: "quote@example.com" }, OWNER);

    setNow(Date.UTC(2026, 11, 10, 9, 0));
    crm.saveDeal(ws, null, { title: "Owner open", amount: "100", currency: "ZAR", pipelineId: p.id, stageId: stages[0]!.id, ownerId: OWNER.id }, OWNER);
    setNow(Date.UTC(2026, 11, 12, 9, 0));
    crm.saveDeal(ws, null, { title: "Member open", amount: "50", currency: "ZAR", pipelineId: p.id, stageId: stages[1]!.id, ownerId: member.id }, OWNER);
    setNow(Date.UTC(2026, 11, 15, 9, 0));
    crm.saveDeal(ws, null, { title: "Owner won", amount: "200", currency: "ZAR", pipelineId: p.id, stageId: stages.find((s) => s.name === "Won")!.id, ownerId: OWNER.id, wonLostReason: "Signed" }, OWNER);
    setNow(Date.UTC(2026, 11, 21, 9, 0));
    const q1 = crm.saveQuote(ws, null, { subject: "Owner quote", contactId: person.id, items: [{ name: "Line", quantity: 1, unitPrice: "10" }], ownerId: OWNER.id }, OWNER);
    crm.setQuoteStatus(ws, q1.id, "sent", OWNER);
    crm.setQuoteStatus(ws, q1.id, "accepted", OWNER);
    setNow(Date.UTC(2026, 11, 22, 9, 0));
    const q2 = crm.saveQuote(ws, null, { subject: "Member quote", contactId: person.id, items: [{ name: "Line", quantity: 1, unitPrice: "10" }], ownerId: member.id }, OWNER);
    crm.setQuoteStatus(ws, q2.id, "sent", OWNER);
    setNow(NOW);
    crm.createActivity(ws, { kind: "meeting", title: "Owner due", startsAt: NOW, ownerId: OWNER.id }, OWNER);
    crm.createActivity(ws, { kind: "call", title: "Member due", startsAt: NOW, ownerId: member.id }, OWNER);

    const all = crm.dashboard(ws, { from: "2026-12-01", to: "2026-12-23", scope: "workspace" }, OWNER);
    expect(all.cards.openLeads).toBe(2);
    expect(all.cards.pipelineValue).toBe(15000);
    expect(all.cards.leadsWonThisMonth).toBe(1);
    expect(all.cards.quotesSent).toBe(2);
    expect(all.cards.quotesAccepted).toBe(1);
    expect(all.cards.activitiesDueToday).toBe(2);
    expect(all.charts.leadsByStage.reduce((sum, item) => sum + item.count, 0)).toBe(3);
    expect(all.charts.leadsBySource.reduce((sum, item) => sum + item.count, 0)).toBe(3);
    expect(all.charts.wonLostByMonth).toEqual([{ month: "2026-12", won: 20000, lost: 0 }]);
    expect(all.charts.activitiesByType.map((item) => item.kind).sort()).toEqual(["call", "meeting"]);

    const mine = crm.dashboard(ws, { from: "2026-12-01", to: "2026-12-23", scope: "mine" }, OWNER);
    expect(mine.cards.openLeads).toBe(1);
    expect(mine.cards.pipelineValue).toBe(10000);
    expect(mine.cards.leadsWonThisMonth).toBe(1);
    expect(mine.cards.quotesSent).toBe(1);
    expect(mine.cards.quotesAccepted).toBe(1);
    expect(mine.cards.activitiesDueToday).toBe(1);

    const later = crm.dashboard(ws, { from: "2026-12-20", to: "2026-12-23", scope: "workspace" }, OWNER);
    expect(later.cards.openLeads).toBe(0);
    expect(later.cards.pipelineValue).toBe(0);
    expect(later.cards.quotesSent).toBe(2);
    expect(later.charts.leadsByStage).toEqual([]);
    expect(later.charts.wonLostByMonth).toEqual([]);

    expect(() => crm.dashboard(ws, { from: "2026-12-23", to: "2026-12-01" }, OWNER)).toThrow(/start date/i);
    const pdf = crm.dashboardPdf(ws, { from: "2026-12-01", to: "2026-12-23", scope: "workspace" }, OWNER);
    expect(pdf.mime).toBe("application/pdf");
    const decoded = Buffer.from(pdf.dataBase64, "base64").toString("latin1");
    expect(decoded.startsWith("%PDF-1.4")).toBe(true);
    expect(decoded).toContain("Open leads: 2");
    expect(decoded).toContain("Leads by stage");
    expect(decoded).toContain("Won and lost value by month");
  });

  it("obeys A8 view rights per section and rejects a member with no view rights", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    crm.saveDeal(ws, null, { title: "Visible lead", amount: "10" }, OWNER);
    crm.createActivity(ws, { kind: "meeting", title: "Due", startsAt: NOW }, OWNER);
    const role = crm.saveRole(ws, null, { name: "Leads only", permissions: ["leads.view"], memberIds: [MEMBER.id] }, OWNER);
    const limited = crm.dashboard(ws, { from: "2026-12-01", to: "2026-12-23", scope: "workspace" }, MEMBER);
    expect(limited.cards.openLeads).toBe(1);
    expect(limited.cards.quotesSent).toBe(0);
    expect(limited.cards.activitiesDueToday).toBe(0);
    crm.saveRole(ws, role.id, { name: "Leads only", permissions: [], memberIds: [MEMBER.id] }, OWNER);
    expect(() => crm.dashboard(ws, {}, MEMBER)).toThrow(CrmError);
  });
});

describe("A10 mapped CSV import", () => {
  it("maps columns and custom attributes, previews mapped rows and detects duplicates on email, phone and name", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    crm.saveContact(ws, null, { name: "Ada Lovelace", email: "ada@example.com", phones: ["555-0100"] }, OWNER);
    crm.saveAttribute(ws, null, { entity: "person", label: "Tier", key: "tier", type: "text" }, OWNER);
    const csv = [
      "Full name,Email,Phone,Tier",
      "Ada Lovelace,ada@example.com,555-0100,Gold",
      "Grace Hopper,grace@example.com,555-0100,Silver",
      "Bad Row,not-an-email,,Bronze",
    ].join("\n");
    const mapping = { "0": "name", "1": "email", "2": "phone", "3": "custom:tier" };
    const plan = crm.planImport(ws, { entity: "persons", csv, mapping }, OWNER);
    expect(plan.columns).toEqual(["Full name", "Email", "Phone", "Tier"]);
    expect(plan.mapping).toEqual(mapping);
    expect(plan.sample).toHaveLength(3);
    expect(plan.sample[0]!.mapped.name).toBe("Ada Lovelace");
    expect(plan.sample[0]!.attributes.tier).toBe("Gold");
    expect(plan.sample[0]!.duplicateField).toBe("email");
    expect(plan.sample[0]!.action).toBe("skip");
    expect(plan.sample[1]!.duplicateField).toBe("phone");
    expect(plan.sample[1]!.duplicateOf).toBeTruthy();
    expect(plan.sample[1]!.action).toBe("skip");
    expect(plan.sample[2]!.errors.length).toBeGreaterThan(0);
    expect(plan.sample[2]!.action).toBe("invalid");
    expect(plan.summary).toEqual({ rows: 3, wouldCreate: 0, wouldSkip: 2, invalid: 1, duplicates: 2 });

    const dry = crm.planImport(ws, { entity: "persons", csv, mapping, choices: { "3": "create" } }, OWNER);
    expect(dry.sample[1]!.action).toBe("create");
    expect(dry.summary.wouldCreate).toBe(1);
    expect(dry.summary.wouldSkip).toBe(1);
    expect(crm.listContacts(ws).total).toBe(1);

    expect(() => crm.planImport(ws, { entity: "persons", csv, mapping: { "0": "name", "1": "email", "2": "custom:missing" } }, OWNER)).toThrow(/Unknown import target/i);
  });

  it("runs the real import with per-row skip/create choices, validation and custom attributes", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    crm.saveContact(ws, null, { name: "Ada Lovelace", email: "ada@example.com", phones: ["555-0100"] }, OWNER);
    crm.saveAttribute(ws, null, { entity: "person", label: "Tier", key: "tier", type: "text" }, OWNER);
    const csv = [
      "Full name,Email,Phone,Tier",
      "Grace Hopper,grace@example.com,555-0100,Silver",
      "Katherine Johnson,katherine@example.com,555-0200,Gold",
      "Bad Row,not-an-email,,Bronze",
    ].join("\n");
    const mapping = { "0": "name", "1": "email", "2": "phone", "3": "custom:tier" };
    const skipped = crm.commitImportV2(ws, { entity: "persons", csv, mapping }, OWNER);
    expect(skipped.imported).toBe(1);
    expect(skipped.skipped).toBe(1);
    expect(skipped.invalid).toBe(1);
    expect(skipped.results.map((row) => row.status)).toEqual(["skipped", "created", "invalid"]);
    expect(crm.listContacts(ws).total).toBe(2);

    const created = crm.commitImportV2(ws, { entity: "persons", csv, mapping, choices: { "2": "create" } }, OWNER);
    expect(created.imported).toBe(1);
    expect(created.skipped).toBe(1);
    expect(created.invalid).toBe(1);
    const grace = crm.listContacts(ws, { q: "Grace" }).items[0]!;
    expect(grace.attributes?.tier).toBe("Silver");

    const products = crm.commitImportV2(ws, {
      entity: "products",
      csv: "Name,SKU,Price,Currency\nWidget,W-1,12.50,ZAR\n",
      mapping: { "0": "name", "1": "sku", "2": "price", "3": "currency" },
    }, OWNER);
    expect(products.imported).toBe(1);
    expect(crm.listProducts(ws, {}, OWNER).items[0]).toMatchObject({ name: "Widget", sku: "W-1", price: 1250, currency: "ZAR" });

    const leads = crm.commitImportV2(ws, {
      entity: "leads",
      csv: "Lead,Value,Stage\nNew opportunity,42.00,Qualified\n",
      mapping: { "0": "title", "1": "amount", "2": "stage" },
    }, OWNER);
    expect(leads.imported).toBe(1);
    expect(crm.listDeals(ws, { q: "New opportunity" }).items[0]).toMatchObject({ title: "New opportunity", amount: 4200 });
  });

  it("reports the file size and row caps", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const tooMany = ["name,email", ...Array.from({ length: 5001 }, (_, i) => `Person ${i},p${i}@example.com`)].join("\n");
    try {
      crm.planImport(ws, { entity: "persons", csv: tooMany, mapping: { "0": "name", "1": "email" } }, OWNER);
      throw new Error("expected row cap");
    } catch (error) {
      expect(error).toBeInstanceOf(CrmError);
      expect((error as CrmError).status).toBe(413);
      expect((error as Error).message).toContain("5000");
    }
    const tooBig = `name,email\n${"a".repeat(10 * 1024 * 1024 + 10)}`;
    expect(() => crm.planImport(ws, { entity: "persons", csv: tooBig, mapping: { "0": "name", "1": "email" } }, OWNER)).toThrow(/10 MB cap/i);
  });

  it("requires create rights for the chosen entity", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    crm.saveRole(ws, null, { name: "Lead creator", permissions: ["leads.create"], memberIds: [MEMBER.id] }, OWNER);
    expect(() => crm.planImport(ws, { entity: "leads", csv: "title\nA\n", mapping: { "0": "title" } }, MEMBER)).not.toThrow();
    expect(() => crm.planImport(ws, { entity: "persons", csv: "name\nA\n", mapping: { "0": "name" } }, MEMBER)).toThrow(/permission/i);
    const routes = routeSetup(crm);
    return routes("POST", "/api/crm/import/plan?workspace=ws-1", { entity: "persons", csv: "name\nA\n", mapping: { "0": "name" } }).then(({ call }) => {
      expect(call?.status).toBe(403);
    });
  });
});

describe("A10 export", () => {
  it("exports picked columns with custom attributes, current filters and the A8 export right", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    crm.saveAttribute(ws, null, { entity: "person", label: "Tier", key: "tier", type: "text" }, OWNER);
    crm.saveContact(ws, null, { name: "Ada", email: "ada@example.com", status: "customer", attributes: { tier: "Gold" } }, OWNER);
    crm.saveContact(ws, null, { name: "Grace", email: "grace@example.com", status: "lead" }, OWNER);
    const role = crm.saveRole(ws, null, { name: "Person exporter", permissions: ["persons.view", "persons.export"], memberIds: [MEMBER.id] }, OWNER);
    const result = crm.exportEntityCsv(ws, "persons", { status: "customer" }, "name,email,custom:tier", MEMBER);
    expect(result.columns.map((column) => column.key)).toEqual(["name", "email", "custom:tier"]);
    expect(result.count).toBe(1);
    const lines = result.csv.trim().split("\n");
    expect(lines[0]).toBe("Name,Email,Tier");
    expect(lines[1]).toBe("Ada,ada@example.com,Gold");
    expect(lines).toHaveLength(2);
    expect(() => crm.exportEntityCsv(ws, "leads", {}, "title", MEMBER)).toThrow(/permission/i);

    crm.saveRole(ws, role.id, { name: "Person exporter", permissions: ["persons.view"], memberIds: [MEMBER.id] }, OWNER);
    expect(() => crm.exportEntityCsv(ws, "persons", {}, "name", MEMBER)).toThrow(/permission/i);
    expect(() => crm.exportEntityCsv(ws, "persons", {}, "name,missing", OWNER)).toThrow(/Unknown export column/i);
  });

  it("streams CSV chunks for leads and other CRM entities", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    crm.saveDeal(ws, null, { title: "First", amount: "25.00", currency: "ZAR" }, OWNER);
    crm.saveDeal(ws, null, { title: "Second", amount: "30.00", currency: "ZAR" }, OWNER);
    const chunks: string[] = [];
    const meta = crm.streamEntityCsv(ws, "leads", {}, "title,amount,currency", OWNER, (chunk) => chunks.push(chunk));
    expect(meta.count).toBe(2);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.join("")).toBe(crm.exportEntityCsv(ws, "leads", {}, "title,amount,currency", OWNER).csv);
    expect(chunks.join("")).toContain("First,25.00,ZAR");
    expect(chunks.join("")).toContain("Second,30.00,ZAR");

    const routes = routeSetup(crm);
    return routes("GET", "/api/crm/export/stream?workspace=ws-1&entity=leads&columns=title,amount", undefined, true).then(({ call }) => {
      expect(call?.status).toBe(200);
      expect(JSON.stringify(call?.body)).toContain("First");
    });
  });

  it("enforces the export right on the streaming route", async () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    crm.saveContact(ws, null, { name: "Ada" }, OWNER);
    const role = crm.saveRole(ws, null, { name: "Viewer", permissions: ["persons.view"], memberIds: [MEMBER.id] }, OWNER);
    const routes = routeSetup(crm);
    const denied = await routes("GET", "/api/crm/export/stream?workspace=ws-1&entity=persons&columns=name");
    expect(denied.call?.status).toBe(403);
    crm.saveRole(ws, role.id, { name: "Viewer", permissions: ["persons.view", "persons.export"], memberIds: [MEMBER.id] }, OWNER);
    const allowed = await routes("GET", "/api/crm/export/stream?workspace=ws-1&entity=persons&columns=name");
    expect(allowed.call?.status).toBe(200);
  });
});

describe("A10 document capture", () => {
  it("returns clear no-provider status and error, and leaves records unsaved", async () => {
    const { manager: crm } = setup();
    expect(crm.captureStatus()).toMatchObject({ available: false, maxBytes: 1024 * 1024 });
    const before = crm.listDeals("ws-1").total;
    await expect(crm.extractDocument("ws-1", {
      entity: "lead",
      mime: "application/pdf",
      fileName: "quote.pdf",
      dataBase64: Buffer.from("%PDF-1.4 test").toString("base64"),
    }, OWNER)).rejects.toMatchObject({ status: 503, message: expect.stringContaining("No AI provider is set") });
    expect(crm.listDeals("ws-1").total).toBe(before);
  });

  it("extracts fields without saving, then saves only after the explicit confirm", async () => {
    const extractor: CrmDocumentExtractor = async (input) => {
      expect(input.entity).toBe("lead");
      expect(input.mime).toBe("application/pdf");
      return JSON.stringify({ title: "Extracted lead", amount: "125.50", currency: "ZAR", companyName: "Acme", closeDate: "2026-12-31" });
    };
    const { manager: crm } = setup(extractor);
    const ws = "ws-1";
    expect(crm.captureStatus().available).toBe(true);
    const data = Buffer.from("%PDF-1.4 test").toString("base64");
    const extracted = await crm.extractDocument(ws, { entity: "lead", mime: "application/pdf", fileName: "doc.pdf", dataBase64: data }, OWNER);
    expect(extracted.saved).toBe(false);
    expect(extracted.fields).toMatchObject({ title: "Extracted lead", amount: "125.50", currency: "ZAR", closeDate: "2026-12-31" });
    expect(crm.listDeals(ws).total).toBe(0);

    const confirmed = crm.saveDeal(ws, null, {
      title: extracted.fields.title,
      amount: extracted.fields.amount,
      currency: extracted.fields.currency,
      closeDate: extracted.fields.closeDate,
    }, OWNER);
    expect(crm.listDeals(ws).total).toBe(1);
    expect(confirmed.title).toBe("Extracted lead");

    await expect(crm.extractDocument(ws, { entity: "lead", mime: "image/gif", dataBase64: data }, OWNER)).rejects.toThrow(/PDF, PNG, JPEG or WebP/i);
    const tooBig = Buffer.alloc(1024 * 1024 + 10, 1).toString("base64");
    await expect(crm.extractDocument(ws, { entity: "lead", mime: "image/png", dataBase64: tooBig }, OWNER)).rejects.toMatchObject({ status: 413 });
  });

  it("requires the target entity create right for capture", async () => {
    const { manager: crm } = setup(async () => JSON.stringify({ name: "Ada", email: "ada@example.com" }));
    const ws = "ws-1";
    crm.saveRole(ws, null, { name: "Person creator", permissions: ["persons.create"], memberIds: [MEMBER.id] }, OWNER);
    const data = Buffer.from("image").toString("base64");
    await expect(crm.extractDocument(ws, { entity: "lead", mime: "image/png", dataBase64: data }, MEMBER)).rejects.toMatchObject({ status: 403 });
    const person = await crm.extractDocument(ws, { entity: "person", mime: "image/png", dataBase64: data }, MEMBER);
    expect(person.fields.name).toBe("Ada");
    expect(person.saved).toBe(false);
  });
});
