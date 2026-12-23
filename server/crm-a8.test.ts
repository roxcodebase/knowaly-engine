import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CRM_ALL_PERMISSION_KEYS,
  CRM_ATTRIBUTE_TYPES,
  CRM_SCHEMA_VERSION,
  fullCrmPermissionKeys,
  type CrmActor,
} from "../shared/crm.ts";
import { CrmError, CrmManager } from "./crm.ts";
import { createCrmRoutes } from "./routes/crm.ts";
import type { RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const ADMIN: CrmActor = { id: "admin-1", role: "admin", kind: "person", name: "Admin" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };
const MEMBER2: CrmActor = { id: "member-2", role: "member", kind: "person", name: "Other" };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-a8-"));
  let now = NOW;
  const manager = new CrmManager({ file: join(dir, "crm.db"), filesDir: join(dir, "files"), now: () => now });
  return { manager, file: join(dir, "crm.db"), setNow: (value: number) => { now = value; return now; } };
}

function defaultPipeline(crm: CrmManager, ws: string) {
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
      req: {},
    } as unknown as RouteContext;
    const out = await route(ctx);
    return { out, call: calls[0] };
  };
}

describe("A8 custom attributes, roles, groups and settings", () => {
  it("stores and validates all 15 attribute types, defaults, required fields, table flags and timeline changes", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    expect(CRM_SCHEMA_VERSION).toBe(7);
    expect(CRM_ATTRIBUTE_TYPES).toHaveLength(15);
    const pipeline = defaultPipeline(crm, ws);
    const contact = crm.saveContact(ws, null, { name: "Lookup Person", email: "lookup@example.com" }, OWNER);

    const specs: Array<Record<string, unknown>> = [
      { key: "txt", label: "Text", type: "text", showInTable: true, position: 2 },
      { key: "long_txt", label: "Long text", type: "longtext", position: 3 },
      { key: "mail", label: "Email", type: "email", position: 4 },
      { key: "tel", label: "Phone", type: "phone", position: 5 },
      { key: "score", label: "Number", type: "number", position: 6 },
      { key: "budget", label: "Price", type: "price", position: 7 },
      { key: "start_on", label: "Date", type: "date", position: 8 },
      { key: "meeting_at", label: "Date and time", type: "datetime", position: 9 },
      { key: "call_at", label: "Time", type: "time", position: 10 },
      { key: "flag", label: "True or false", type: "boolean", position: 11 },
      { key: "stage_tag", label: "Single select", type: "select", options: ["Hot", "Cold"], position: 12 },
      { key: "regions", label: "Multi select", type: "multiselect", options: ["North", "South"], position: 13 },
      { key: "checks", label: "Checkbox list", type: "checklist", options: ["A", "B", "C"], position: 14 },
      { key: "linked", label: "Lookup", type: "lookup", lookupEntity: "person", position: 15 },
      { key: "doc", label: "File", type: "file", position: 16 },
      { key: "priority", label: "Priority", type: "select", options: ["Warm", "Hot"], defaultValue: "Warm", position: 0, showInTable: true },
    ];
    for (const spec of specs) crm.saveAttribute(ws, null, { entity: "lead", ...spec }, OWNER);
    const listed = crm.listAttributes(ws, { entity: "lead" }, OWNER).items;
    expect(listed).toHaveLength(16);
    expect(new Set(listed.map((item) => item.type)).size).toBe(15);
    expect(listed[0]).toMatchObject({ key: "priority", position: 0, showInTable: true, defaultValue: "Warm" });
    expect(listed.find((item) => item.key === "txt")).toMatchObject({ showInTable: true, position: 2 });

    expect(() => crm.saveAttribute(ws, null, { entity: "lead", label: "Bad", key: "txt", type: "text" }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveAttribute(ws, null, { entity: "lead", label: "Bad", key: "Bad Key!", type: "text" }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveAttribute(ws, null, { entity: "lead", label: "Bad", key: "badselect", type: "select", options: [] }, OWNER)).toThrow(CrmError);

    const deal = crm.saveDeal(ws, null, {
      title: "Attribute deal", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id,
      attributes: {
        txt: "  Hello   world ", long_txt: "Line one\nLine two", mail: "DEAL@Example.COM", tel: "+27 11 555 0100",
        score: "42.5", budget: 12.345, start_on: "2026-12-31", meeting_at: "2026-12-23T10:30:00.000Z",
        call_at: "09:45", flag: true, stage_tag: "Hot", regions: ["North", "South"], checks: "A,C",
        linked: contact.id, doc: "uploads/spec.pdf",
      },
    }, OWNER);
    expect(deal.attributes).toMatchObject({
      txt: "Hello world", long_txt: "Line one\nLine two", mail: "deal@example.com", tel: "+27 11 555 0100",
      score: "42.5", budget: "12.35", start_on: "2026-12-31", meeting_at: "2026-12-23T10:30:00.000Z",
      call_at: "09:45", flag: "true", stage_tag: "Hot", regions: JSON.stringify(["North", "South"]),
      checks: JSON.stringify(["A", "C"]), linked: contact.id, doc: "uploads/spec.pdf", priority: "Warm",
    });

    expect(() => crm.saveDeal(ws, null, { title: "Bad email", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, attributes: { mail: "nope" } }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveDeal(ws, null, { title: "Bad select", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, attributes: { stage_tag: "Lukewarm" } }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveDeal(ws, null, { title: "Bad number", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, attributes: { score: "abc" } }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveDeal(ws, null, { title: "Bad date", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, attributes: { start_on: "31/12/2026" } }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveDeal(ws, null, { title: "Bad time", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, attributes: { call_at: "25:00" } }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveDeal(ws, null, { title: "Bad bool", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, attributes: { flag: "maybe" } }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveDeal(ws, null, { title: "Bad lookup", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, attributes: { linked: "missing" } }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveDeal(ws, null, { title: "Bad option", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, attributes: { regions: ["East"] } }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveDeal(ws, null, { title: "Bad key", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, attributes: { unknown_key: "x" } }, OWNER)).toThrow(/Unknown custom attribute/);

    // Required attributes reject missing or empty values on create and update.
    const required = crm.saveAttribute(ws, null, { entity: "person", label: "Tax number", key: "tax_no", type: "text", required: true }, OWNER);
    expect(required.required).toBe(true);
    expect(() => crm.saveContact(ws, null, { name: "No tax", email: "notax@example.com" }, OWNER)).toThrow(/required/i);
    expect(() => crm.saveContact(ws, null, { name: "Blank tax", email: "blank@example.com", attributes: { tax_no: " " } }, OWNER)).toThrow(/required/i);
    const person = crm.saveContact(ws, null, { name: "Taxed", email: "taxed@example.com", attributes: { tax_no: "TAX-1" } }, OWNER);
    expect(person.attributes?.tax_no).toBe("TAX-1");
    expect(() => crm.saveContact(ws, person.id, { attributes: { tax_no: "" } }, OWNER)).toThrow(/required/i);

    // Timeline records a value change.
    const updated = crm.saveDeal(ws, deal.id, { attributes: { txt: "Hello again" } }, OWNER);
    expect(updated.attributes?.txt).toBe("Hello again");
    const timeline = crm.timeline(ws, "deal", deal.id, OWNER);
    const change = timeline.find((entry) => entry.kind === "history" && entry.title === "Attribute: Text");
    expect(change?.body).toBe("Hello world → Hello again");

    // Soft delete hides the definition and its value.
    crm.removeAttribute(ws, listed.find((item) => item.key === "txt")!.id, OWNER);
    expect(crm.listAttributes(ws, { entity: "lead" }, OWNER).items.some((item) => item.key === "txt")).toBe(false);
    expect(crm.getDeal(ws, deal.id).deal.attributes?.txt).toBeUndefined();
  });

  it("refuses a role without rights for every CRM entity on routes and tool entry points", async () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const role = crm.saveRole(ws, null, { name: "No rights", permissions: [], memberIds: [MEMBER.id] }, OWNER);
    expect(role.memberIds).toEqual([MEMBER.id]);
    const paths: Array<[string, string]> = [
      ["GET", "/api/crm/deals?workspace=ws-1"],
      ["GET", "/api/crm/contacts?workspace=ws-1"],
      ["GET", "/api/crm/companies?workspace=ws-1"],
      ["GET", "/api/crm/activities?workspace=ws-1"],
      ["GET", "/api/crm/products?workspace=ws-1"],
      ["GET", "/api/crm/warehouses?workspace=ws-1"],
      ["GET", "/api/crm/quotes?workspace=ws-1"],
      ["GET", "/api/crm/mail?workspace=ws-1"],
      ["GET", "/api/crm/templates?workspace=ws-1"],
      ["GET", "/api/crm/campaigns?workspace=ws-1"],
      ["GET", "/api/crm/settings?workspace=ws-1"],
    ];
    const call = routeSetup(crm);
    for (const [method, path] of paths) {
      const result = await call(method, path);
      expect(result.call?.status, path).toBe(403);
      expect(JSON.stringify(result.call?.body), path).toMatch(/Missing right/);
    }
    const createContact = await call("POST", "/api/crm/contacts?workspace=ws-1", { name: "Blocked", email: "blocked@example.com" });
    expect(createContact.call?.status).toBe(403);
    const exportCsv = await call("GET", "/api/crm/export/csv?workspace=ws-1");
    expect(exportCsv.call?.status).toBe(403);
    expect((await call("GET", "/api/crm/contacts?workspace=ws-1", undefined, true)).call?.status).toBe(200);
    expect((await call("GET", "/api/crm/settings?workspace=ws-1", undefined, true)).call?.status).toBe(200);

    expect(() => crm.saveContact(ws, null, { name: "Blocked", email: "blocked@example.com" }, MEMBER)).toThrow(/Missing right/);
    expect(() => crm.tool(ws, { tool: "crm_lookup", args: { query: "a" } }, MEMBER)).toThrow(/Missing/);
    expect(() => crm.tool(ws, { tool: "crm_save_contact", args: { name: "Blocked", email: "blocked2@example.com" } }, MEMBER)).toThrow(/Missing right/);
    expect(() => crm.tool(ws, { tool: "crm_list_pipelines", args: {} }, MEMBER)).toThrow(/Missing right/);

    // A role can grant only the rights in its grid, and separate rights stay separate.
    crm.saveRole(ws, role.id, { name: "No rights", permissions: ["leads.view", "settings.view"], memberIds: [MEMBER.id] }, OWNER);
    expect((await call("GET", "/api/crm/deals?workspace=ws-1")).call?.status).toBe(200);
    expect((await call("GET", "/api/crm/contacts?workspace=ws-1")).call?.status).toBe(403);
    expect((await call("POST", "/api/crm/deals?workspace=ws-1", { title: "Nope", pipelineId: defaultPipeline(crm, ws).id, stageId: defaultPipeline(crm, ws).stages[0]!.id })).call?.status).toBe(403);
    expect((await call("PUT", "/api/crm/settings?workspace=ws-1", { defaultRottenDays: 20 })).call?.status).toBe(403);
  });

  it("combines a role with a group by union of rights and keeps owner and admin at full rights", () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const role = crm.saveRole(ws, null, { name: "Leads viewer", permissions: ["leads.view"], memberIds: [MEMBER.id] }, OWNER);
    const group = crm.saveGroup(ws, null, { name: "People team", permissions: ["persons.view", "leads.export"], memberIds: [MEMBER.id] }, OWNER);
    expect(group.memberIds).toEqual([MEMBER.id]);
    const effective = crm.effectivePermissions(ws, MEMBER);
    expect(effective.full).toBe(false);
    expect(effective.role?.id).toBe(role.id);
    expect(effective.groups.map((item) => item.id)).toEqual([group.id]);
    expect(effective.permissions).toEqual(expect.arrayContaining(["leads.view", "persons.view", "leads.export"]));
    expect(effective.permissions).not.toContain("leads.create");
    expect(effective.permissions).not.toContain("persons.create");
    crm.checkRoutePermission(ws, "GET", "/api/crm/deals", MEMBER);
    crm.checkRoutePermission(ws, "GET", "/api/crm/contacts", MEMBER);
    expect(() => crm.checkRoutePermission(ws, "POST", "/api/crm/contacts", MEMBER)).toThrow(/Missing right/);
    expect(() => crm.checkRoutePermission(ws, "GET", "/api/crm/products", MEMBER)).toThrow(/Missing right/);

    const listed = crm.listEffectivePermissions(ws, OWNER);
    expect(listed.items.find((item) => item.userId === MEMBER.id)?.permissions).toEqual(expect.arrayContaining(["leads.view", "persons.view", "leads.export"]));
    expect(listed.items.find((item) => item.userId === OWNER.id)?.full).toBe(true);

    // Even with an empty role or group, owner and admin keep every right.
    const emptyRole = crm.saveRole(ws, null, { name: "Empty", permissions: [], memberIds: [OWNER.id, ADMIN.id] }, OWNER);
    crm.saveGroup(ws, null, { name: "Empty group", permissions: [], memberIds: [OWNER.id, ADMIN.id] }, OWNER);
    for (const actor of [OWNER, ADMIN]) {
      const rights = crm.effectivePermissions(ws, actor);
      expect(rights.full).toBe(true);
      expect(rights.permissions).toEqual(fullCrmPermissionKeys());
      expect(rights.permissions).toHaveLength(CRM_ALL_PERMISSION_KEYS.length);
      crm.checkRoutePermission(ws, "PUT", "/api/crm/settings", actor);
      crm.checkRoutePermission(ws, "DELETE", "/api/crm/deals/abc", actor);
    }
    expect(emptyRole.permissions).toEqual([]);
    expect(crm.saveContact(ws, null, { name: "Owner kept rights", email: "owner@example.com" }, OWNER).name).toBe("Owner kept rights");
    expect(crm.effectivePermissions(ws, ADMIN).role).toBeNull();

    // Delegated settings change right works without admin, and group+role cannot gain owner-only delete.
    const managerRole = crm.saveRole(ws, null, { name: "Settings manager", permissions: ["settings.view", "settings.change"], memberIds: [MEMBER2.id] }, OWNER);
    expect(crm.getSettings(ws, MEMBER2).workspaceId).toBe(ws);
    expect(crm.saveSettings(ws, { campaignDailyCap: 55 }, MEMBER2).campaignDailyCap).toBe(55);
    crm.saveRole(ws, managerRole.id, { name: "Settings manager", permissions: ["settings.view"], memberIds: [MEMBER2.id] }, OWNER);
    expect(() => crm.saveSettings(ws, { campaignDailyCap: 60 }, MEMBER2)).toThrow(/Missing right/);
    expect(() => crm.removeContact(ws, "00000000-0000-4000-8000-000000000000", MEMBER2)).toThrow(CrmError);
  });

  it("saves settings per workspace and reads them in pipelines, quotes, templates, campaigns and mail status", async () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const first = defaultPipeline(crm, ws);
    const second = crm.createPipeline(ws, { name: "Enterprise", rottenDays: 9 }, OWNER);
    const template = crm.saveTemplate(ws, null, { name: "Default intro", subject: "Hello", body: "Hi there", active: true, isDefault: false }, OWNER);
    const contact = crm.saveContact(ws, null, { name: "Settings Person", email: "settings@example.com" }, OWNER);
    const saved = crm.saveSettings(ws, {
      defaultPipelineId: second.id, defaultRottenDays: 30, defaultQuoteTaxRate: 15,
      quotePrefix: "INV-", quoteNextNumber: 7, defaultTemplateId: template.id,
      campaignDailyCap: 42, mailSyncIntervalMinutes: 5,
    }, OWNER);
    expect(saved).toMatchObject({
      defaultPipelineId: second.id, defaultRottenDays: 30, defaultQuoteTaxRate: 15,
      quotePrefix: "INV-", quoteNextNumber: 7, defaultTemplateId: template.id,
      campaignDailyCap: 42, mailSyncIntervalMinutes: 5,
    });
    expect(crm.getSettings(ws, OWNER)).toMatchObject({ quotePrefix: "INV-", campaignDailyCap: 42, mailSyncIntervalMinutes: 5 });
    expect(crm.getSettings("ws-2", OWNER)).toMatchObject({ quotePrefix: "Q-", campaignDailyCap: 100, mailSyncIntervalMinutes: 15 });
    expect(crm.getSettings("ws-2", OWNER).defaultPipelineId).not.toBe(second.id);

    const pipelines = crm.listPipelines(ws);
    expect(pipelines.find((item) => item.id === second.id)).toMatchObject({ isDefault: true, rottenDays: 30 });
    expect(pipelines.find((item) => item.id === first.id)?.isDefault).toBe(false);
    // New pipelines use the default rotten days when they do not set their own.
    expect(crm.createPipeline(ws, { name: "Partner" }, OWNER).rottenDays).toBe(30);

    const quote = crm.saveQuote(ws, null, { subject: "Settings quote", contactId: contact.id, items: [{ name: "Work", quantity: 2, unitPrice: "50" }] }, OWNER);
    expect(quote.number).toBe("INV-0007");
    expect(quote.items[0]!.taxRate).toBe(15);
    expect(quote.items[0]!.taxAmount).toBe(1500);
    expect(crm.getSettings(ws, OWNER).quoteNextNumber).toBe(8);
    const quote2 = crm.saveQuote(ws, null, { subject: "Second quote", contactId: contact.id, items: [{ name: "More", quantity: 1, unitPrice: "10", taxRate: 0 }] }, OWNER);
    expect(quote2.number).toBe("INV-0008");
    expect(quote2.items[0]!.taxRate).toBe(0);
    expect(crm.getSettings(ws, OWNER).quoteNextNumber).toBe(9);

    const templates = crm.listTemplates(ws, {}, OWNER).items;
    expect(templates.find((item) => item.id === template.id)?.isDefault).toBe(true);

    const campaign = await crm.saveCampaign(ws, null, {
      name: "Settings campaign", mailbox: "me@example.com", sendAt: null,
      recipients: [{ type: "contact", id: contact.id }],
    }, OWNER);
    expect(campaign.campaign).toMatchObject({ templateId: template.id, dailyCap: 42 });
    expect(campaign.recipients[0]!.subject).toBe("Hello");

    expect(crm.mailAccountStatus(ws, OWNER)).toMatchObject({ connected: false, syncIntervalMinutes: 5 });

    expect(() => crm.saveSettings(ws, { defaultQuoteTaxRate: 101 }, OWNER)).toThrow(/0 to 100/);
    expect(() => crm.saveSettings(ws, { quotePrefix: "bad prefix!" }, OWNER)).toThrow(/letters, numbers/);
    expect(() => crm.saveSettings(ws, { defaultPipelineId: "missing" }, OWNER)).toThrow(/pipeline/i);
    expect(() => crm.saveSettings(ws, { campaignDailyCap: 0 }, OWNER)).toThrow(CrmError);
  });
});
