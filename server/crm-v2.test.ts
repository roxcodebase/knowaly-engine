import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { CRM_SCHEMA_VERSION, type CrmActor } from "../shared/crm.ts";
import { CrmError, CrmManager } from "./crm.ts";
import { createCrmRoutes } from "./routes/crm.ts";
import { PASS, type RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";
import { availableTools } from "./drivers/agents-catalog.ts";
import { catalogProfileFromEnv } from "./drivers/agents-catalog-profile.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };
const OTHER: CrmActor = { id: "member-2", role: "member", kind: "person", name: "Other" };
const AGENT: CrmActor = { id: "agent:bot-1", role: "member", kind: "agent", name: "Worker" };

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-v2-"));
  const manager = new CrmManager({ file: join(dir, "crm.db"), now: () => NOW });
  return { dir, manager };
}

describe("CRM schema v2 migration", () => {
  it("migrates a v1 database in place, keeps data and adds lead and core tables", () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-crm-migrate-"));
    const file = join(dir, "crm.db");
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE crm_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO crm_meta (key, value) VALUES ('schema_version', '1');
      CREATE TABLE crm_contacts (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, scope TEXT NOT NULL DEFAULT 'workspace',
        name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', emails TEXT NOT NULL DEFAULT '[]',
        phones TEXT NOT NULL DEFAULT '[]', title TEXT NOT NULL DEFAULT '', company_id TEXT,
        owner_id TEXT, status TEXT NOT NULL DEFAULT 'lead', tags TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'person', search_text TEXT NOT NULL DEFAULT '',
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
      INSERT INTO crm_contacts (id, workspace_id, name, email, search_text, created_by, updated_by, created_at, updated_at)
      VALUES ('contact-1', 'ws-1', 'Ada Lovelace', 'ada@example.com', 'ada lovelace ada@example.com', 'owner', 'owner', ${NOW}, ${NOW});
      INSERT INTO crm_deals (id, workspace_id, title, pipeline_id, stage_id, search_text, created_by, updated_by, created_at, updated_at)
      VALUES ('deal-1', 'ws-1', 'Old deal', 'legacy-pipe', 'legacy-stage', 'old deal', 'owner', 'owner', ${NOW}, ${NOW});
    `);
    old.close();

    const manager = new CrmManager({ file, now: () => NOW });
    const check = new DatabaseSync(file);
    const version = check.prepare("SELECT value FROM crm_meta WHERE key = 'schema_version'").get() as { value: string };
    expect(Number(version.value)).toBe(CRM_SCHEMA_VERSION);
    expect(CRM_SCHEMA_VERSION).toBe(4);
    const dealColumns = (check.prepare("PRAGMA table_info(crm_deals)").all() as { name: string }[]).map((row) => row.name);
    for (const column of ["description", "lead_type", "outcome", "won_lost_reason", "closed_at", "last_activity_at"]) {
      expect(dealColumns).toContain(column);
    }
    const tables = (check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name);
    for (const table of [
      "crm_contact_methods", "crm_activities", "crm_products", "crm_quotes", "crm_quote_items",
      "crm_tags", "crm_sources", "crm_types", "crm_attributes", "crm_user_prefs", "crm_notifications",
      "crm_stock_transfers", "crm_stock_transfer_items", "crm_suppliers", "crm_purchase_orders", "crm_purchase_order_items",
    ]) {
      expect(tables).toContain(table);
    }
    check.close();
    expect(manager.listContacts("ws-1").items.map((contact) => contact.name)).toEqual(["Ada Lovelace"]);
    const migratedDeal = manager.listDeals("ws-1").items[0]!;
    expect(migratedDeal.title).toBe("Old deal");
    expect(migratedDeal.description).toBe("");
    manager.close();
  });
});

describe("CRM shell APIs", () => {
  it("saves per-user grid preferences and normalizes unsafe values", () => {
    const { manager } = fresh();
    const saved = manager.savePreferences("ws-1", MEMBER, {
      grids: {
        contacts: {
          columns: ["name", "email", "nope"],
          sort: "name",
          dir: "asc",
          pageSize: 50,
        },
        companies: { pageSize: 999 },
        bogus: { columns: ["x"] },
      },
    });
    expect(saved.grids.contacts).toEqual({
      columns: ["name", "email"],
      sort: "name",
      dir: "asc",
      pageSize: 50,
    });
    expect(saved.grids.companies).toMatchObject({ pageSize: 25 });
    expect(manager.getPreferences("ws-1", MEMBER).grids.contacts?.sort).toBe("name");
    expect(manager.getPreferences("ws-1", OTHER).grids.contacts).toBeUndefined();
    expect(() => manager.savePreferences("ws-1", AGENT, { grids: {} })).toThrow(CrmError);
  });

  it("sorts and filters lists for shared grids", () => {
    const { manager } = fresh();
    manager.saveContact("ws-1", null, { name: "Zoe", email: "zoe@example.com" }, OWNER);
    manager.saveContact("ws-1", null, { name: "Ada", email: "ada@example.com" }, OWNER);
    manager.saveContact("ws-1", null, { name: "Bob", email: "bob@example.com" }, OWNER);
    manager.saveContact("ws-1", null, { name: "Shared", email: "shared@example.com", scope: "organisation" }, OWNER);
    expect(manager.listContacts("ws-1", { sort: "name", dir: "asc" }).items.map((c) => c.name)).toEqual([
      "Ada", "Bob", "Shared", "Zoe",
    ]);
    expect(manager.listContacts("ws-1", { scope: "workspace" }).total).toBe(3);
    expect(manager.listContacts("ws-2", { scope: "organisation" }).items.map((c) => c.name)).toEqual(["Shared"]);
  });

  it("searches contacts, companies, deals and private notes globally", () => {
    const { manager } = fresh();
    const contact = manager.saveContact("ws-1", null, { name: "Ada Lovelace", email: "ada@example.com" }, MEMBER);
    manager.saveCompany("ws-1", null, { name: "Analytical Engines", domain: "engines.example" }, MEMBER);
    const pipeline = manager.listPipelines("ws-1")[0]!;
    manager.saveDeal("ws-1", null, { title: "Ada proposal", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id }, MEMBER);
    manager.addNote("ws-1", { recordType: "contact", recordId: contact.id, body: "Met Ada at the conference" }, MEMBER);
    manager.saveContact("ws-2", null, { name: "Ada Secret", email: "secret@example.com" }, OWNER);

    const results = manager.search("ws-1", "ada", MEMBER);
    expect(results.some((item) => item.type === "contact" && item.title === "Ada Lovelace")).toBe(true);
    expect(results.some((item) => item.type === "deal" && item.title === "Ada proposal")).toBe(true);
    const note = results.find((item) => item.type === "note");
    expect(note).toMatchObject({ recordId: contact.id, targetType: "contact" });
    expect(manager.search("ws-1", "analytical", MEMBER).some((item) => item.type === "company")).toBe(true);
    expect(manager.search("ws-1", "secret", MEMBER).some((item) => item.title.includes("Secret"))).toBe(false);
  });

  it("creates a notification for the deal owner on a stage move and marks it read", () => {
    const { manager } = fresh();
    const pipeline = manager.listPipelines("ws-1")[0]!;
    const deal = manager.saveDeal(
      "ws-1",
      null,
      { title: "Website redesign", ownerId: OWNER.id, pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id },
      OWNER,
    );
    manager.moveDealStage("ws-1", deal.id, { stageId: pipeline.stages[1]!.id }, MEMBER);
    const list = manager.listNotifications("ws-1", OWNER);
    expect(list.unread).toBe(1);
    expect(list.items[0]).toMatchObject({
      kind: "deal_stage",
      recordType: "deal",
      recordId: deal.id,
      title: "Deal moved: Website redesign",
    });
    expect(manager.listNotifications("ws-1", OTHER).unread).toBe(0);
    expect(manager.markNotificationsRead("ws-1", OWNER).unread).toBe(0);
    expect(manager.listNotifications("ws-1", OWNER).unread).toBe(0);
  });
});

describe("CRM gate wiring and routes", () => {
  it("serves 404 for every CRM route while the paid feature is off", async () => {
    const route = createCrmRoutes({ crm: () => null });
    for (const [method, path] of [
      ["GET", "/api/crm?workspace=ws-1"],
      ["POST", "/api/crm/tool"],
      ["POST", "/api/internal/crm-tool"],
    ] as const) {
      const calls: Array<{ status: number; body: unknown }> = [];
      const ctx = {
        path: new URL(`http://local${path}`).pathname,
        method,
        url: new URL(`http://local${path}`),
        auth: { kind: "loopback" } as unknown as RequestAuth,
        json: ((_res: unknown, status: number, body: unknown) => {
          calls.push({ status, body });
        }) as RouteContext["json"],
        readBody: async () => ({}),
        res: {},
        req: {},
      } as unknown as RouteContext;
      const out = await route(ctx);
      expect(out).not.toBe(PASS);
      expect(calls[0]?.status).toBe(404);
    }
  });

  it("exposes preferences, search and notifications routes", async () => {
    const { manager } = fresh();
    const route = createCrmRoutes({ crm: () => manager });
    const call = async (method: string, path: string, payload?: unknown) => {
      const calls: Array<{ status: number; body: unknown }> = [];
      const ctx = {
        path: new URL(`http://local${path}`).pathname,
        method,
        url: new URL(`http://local${path}`),
        auth: {
          kind: "session",
          session: { id: "s-1" },
          via: "cookie",
          scopes: [],
        } as unknown as RequestAuth,
        json: ((_res: unknown, status: number, body: unknown) => {
          calls.push({ status, body });
        }) as RouteContext["json"],
        readBody: async () => payload,
        res: {},
        req: {},
      } as unknown as RouteContext;
      await route(ctx);
      return calls[0];
    };
    const prefs = await call("PATCH", "/api/crm/preferences?workspace=ws-1", {
      preferences: { grids: { contacts: { columns: ["name"], sort: "name", dir: "asc", pageSize: 10 } } },
    });
    expect(prefs?.status).toBe(200);
    expect((prefs?.body as { preferences: { grids: { contacts: { sort: string } } } }).preferences.grids.contacts.sort).toBe("name");
    expect((await call("GET", "/api/crm/preferences?workspace=ws-1"))?.status).toBe(200);
    expect((await call("GET", "/api/crm/search?workspace=ws-1&q=ada"))?.status).toBe(200);
    expect((await call("GET", "/api/crm/notifications?workspace=ws-1"))?.status).toBe(200);
    expect((await call("POST", "/api/crm/notifications/read?workspace=ws-1", {}))?.status).toBe(200);
  });

  it("hides CRM tools from the agent catalog when the CRM feature is off", () => {
    const on = catalogProfileFromEnv({});
    expect(availableTools(on).some((tool) => tool.name === "crm_lookup")).toBe(true);
    const off = catalogProfileFromEnv({ OMB_CRM_ENABLED: "0" });
    expect(availableTools(off).some((tool) => tool.name.startsWith("crm_"))).toBe(false);
  });
});
