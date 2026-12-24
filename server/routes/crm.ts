// CRM HTTP routes. Records and tools go through CrmManager, which checks roles
// and sharing scope. The internal tool route forces a member-level agent actor.
import type { ServerResponse } from "node:http";
import { ownerOrAdmin, type RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "./pass.ts";
import { loadConfig } from "../config.ts";
import { CrmError, crmWorkspaceId, type CrmListQuery, type CrmManager } from "../crm.ts";
import { coerceProactivityCrmSettings, type ProactivityCrmSettings } from "../../shared/proactivity.ts";
import {
  CRM_DEFAULT_WORKSPACE,
  CRM_MAX_IMPORT_BYTES,
  CRM_DOCUMENT_MAX_BYTES,
  isCrmId,
  type CrmActor,
} from "../../shared/crm.ts";

export interface CrmRoutesDeps {
  crm(): CrmManager | null;
  now?: () => number;
  /** Seam for route tests; real auth maps owner/admin or member. */
  actorFor?(auth: RequestAuth): CrmActor;
  /** Internal tool route checks the sender bot exists and returns its display name. */
  bot?(botId: string): { id: string; name: string } | undefined;
  ownsThread?(botId: string, threadId: string): boolean;
  /** Resolves the person who started the worker or chat, so CRM tools act as that user with their A8 rights. */
  actorForTool?(botId: string, threadId: string, actorKind: "worker" | "agent"): CrmActor | undefined;
  /** Per-workspace CRM proactivity settings from the module 5 store. */
  proactivitySettings?(workspaceId: string): ProactivityCrmSettings | undefined;
}

function actorFor(auth: RequestAuth): CrmActor {
  if (ownerOrAdmin(auth)) {
    if (auth.kind === "loopback") return { id: "owner", role: "owner", kind: "person", name: "Owner" };
    return { id: `session:${auth.session.id}`, role: "admin", kind: "person" };
  }
  if (auth.kind === "session") return { id: `session:${auth.session.id}`, role: "member", kind: "person" };
  return { id: "member", role: "member", kind: "person" };
}

function fail(res: ServerResponse, json: RouteContext["json"], error: unknown): void {
  if (error instanceof CrmError) {
    json(res, error.status, { error: error.message, ...(error.errors ? { errors: error.errors } : {}) });
    return;
  }
  const status = (error as { status?: number }).status ?? 500;
  json(res, status, { error: error instanceof Error ? error.message : "The CRM request failed." });
}

async function body(ctx: RouteContext, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  const value = await ctx.readBody(ctx.req, maxBytes);
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new CrmError(400, "Send a JSON object.");
  return value as Record<string, unknown>;
}

async function writePdf(ctx: RouteContext, filename: string, chunks: Iterable<Uint8Array>): Promise<void> {
  const res = ctx.res;
  const safeName = filename.replace(/[^A-Za-z0-9._-]+/g, "-");
  if (typeof res.writeHead === "function" && typeof res.write === "function" && typeof res.end === "function") {
    res.writeHead(200, {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${safeName}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    for (const chunk of chunks) {
      if (!res.write(chunk)) {
        await new Promise<void>((resolve) => {
          const once = (res as unknown as { once?: (event: string, callback: () => void) => void }).once;
          if (typeof once === "function") once.call(res, "drain", resolve);
          else resolve();
        });
      }
    }
    res.end();
    return;
  }
  // Test seams without a real response collect the stream and answer JSON, as before.
  const bytes = Buffer.concat([...chunks].map((chunk) => Buffer.from(chunk)));
  ctx.json(res, 200, { ok: true, filename, mime: "application/pdf", dataBase64: bytes.toString("base64") });
}

function workspaceFrom(ctx: RouteContext, payload?: Record<string, unknown>): string {
  const raw =
    ctx.url.searchParams.get("workspace") ??
    ctx.url.searchParams.get("workspaceId") ??
    payload?.workspaceId ??
    payload?.workspace;
  return crmWorkspaceId(raw ?? CRM_DEFAULT_WORKSPACE);
}

function listQuery(ctx: RouteContext): CrmListQuery {
  const params = ctx.url.searchParams;
  const read = (key: string) => params.get(key) ?? undefined;
  return {
    q: read("q"),
    page: params.has("page") ? Number(params.get("page")) : undefined,
    limit: params.has("limit") ? Number(params.get("limit")) : undefined,
    companyId: read("companyId"),
    status: read("status"),
    pipelineId: read("pipelineId"),
    stageId: read("stageId"),
    contactId: read("contactId"),
    recordType: read("recordType"),
    recordId: read("recordId"),
    scope: read("scope"),
    sort: read("sort"),
    dir: read("dir"),
    ownerId: read("ownerId"),
    leadType: read("leadType"),
    source: read("source"),
    tags: read("tags"),
    expectedCloseFrom: read("expectedCloseFrom"),
    expectedCloseTo: read("expectedCloseTo"),
    createdFrom: read("createdFrom"),
    createdTo: read("createdTo"),
    rotten: read("rotten"),
    outcome: read("outcome"),
    kind: read("kind"),
    kinds: read("kinds"),
    view: read("view"),
    from: read("from"),
    to: read("to"),
    creatorId: read("creatorId"),
    completed: read("completed"),
    warehouseId: read("warehouseId"),
    productId: read("productId"),
    dealId: read("dealId"),
  };
}

function toolFailure(res: ServerResponse, json: RouteContext["json"], error: unknown): void {
  if (error instanceof CrmError && error.status < 500) {
    json(res, 200, { ok: false, error: error.message, ...(error.errors ? { errors: error.errors } : {}) });
    return;
  }
  fail(res, json, error);
}

function itemId(path: string, prefix: string): string | null {
  if (!path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length);
  if (!rest.startsWith("/")) return null;
  const id = rest.slice(1);
  return id && !id.includes("/") && isCrmId(id) ? id : null;
}

async function publicFormPayload(ctx: RouteContext, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  const headers = (ctx.req as unknown as { headers?: Record<string, unknown> } | undefined)?.headers ?? {};
  const contentType = String(headers["content-type"] ?? "").toLowerCase();
  if (!contentType.includes("application/x-www-form-urlencoded")) return body(ctx, maxBytes);
  const req = ctx.req as unknown as {
    on?: (event: string, listener: (chunk?: unknown) => void) => void;
  };
  if (typeof req?.on !== "function") return {};
  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on!("data", (chunk) => {
      if (done) return;
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk instanceof Uint8Array ? Buffer.from(chunk) : Buffer.alloc(0);
      size += buffer.length;
      if (size > maxBytes) {
        done = true;
        reject(new CrmError(413, "The form submission is too large."));
        return;
      }
      chunks.push(buffer);
    });
    req.on!("end", () => {
      if (done) return;
      done = true;
      try {
        const params = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        const out: Record<string, unknown> = {};
        for (const [key, value] of params) out[key] = value;
        resolve(out);
      } catch {
        reject(new CrmError(400, "The form submission could not be read."));
      }
    });
  });
}

function publicRequestAddress(ctx: RouteContext): string {
  const headers = (ctx.req as unknown as { headers?: Record<string, unknown> } | undefined)?.headers ?? {};
  const forwarded = String(headers["x-forwarded-for"] ?? "").split(",")[0]?.trim();
  if (forwarded) return forwarded;
  const real = String(headers["x-real-ip"] ?? "").trim();
  if (real) return real;
  const remote = String((ctx.req as unknown as { socket?: { remoteAddress?: string } } | undefined)?.socket?.remoteAddress ?? "").trim();
  return remote || "unknown";
}

export function createCrmRoutes(deps: CrmRoutesDeps): RouteHandler {
  return async (ctx) => {
    const { path, method, res, auth } = ctx;

    if (path === "/api/internal/crm-tool" && method === "POST") {
      const manager = deps.crm();
      if (!manager) {
        ctx.json(res, 404, { error: "The CRM is not available on this engine." });
        return;
      }
      try {
        const payload = await body(ctx);
        const fromBotId = typeof payload.fromBotId === "string" ? payload.fromBotId.trim() : "";
        const fromThreadId = typeof payload.fromThreadId === "string" ? payload.fromThreadId.trim() : "";
        const bot = fromBotId ? deps.bot?.(fromBotId) : undefined;
        if (!bot) throw new CrmError(403, "Unknown sender bot.");
        if (deps.ownsThread && fromThreadId && !deps.ownsThread(bot.id, fromThreadId)) {
          throw new CrmError(403, "Source conversation does not belong to sender.");
        }
        const actorKind = payload.actorKind === "worker" ? "worker" : "agent";
        const user = deps.actorForTool?.(bot.id, fromThreadId, actorKind);
        // With a resolved user, calls act as that person and follow their A8 rights.
        // Without one (older test seams), agents remain member-level and never borrow owner/admin.
        const actor: CrmActor = user
          ? { ...user, name: (user.name ?? bot.name).slice(0, 80), ...(fromThreadId ? { threadId: fromThreadId } : {}) }
          : {
              id: `agent:${bot.id}`,
              role: "member",
              kind: actorKind,
              name: bot.name.slice(0, 80),
              ...(fromThreadId ? { threadId: fromThreadId } : {}),
            };
        // The workspace is always read on the server, never from the caller.
        const workspaceId = CRM_DEFAULT_WORKSPACE;
        const result = manager.tool(workspaceId, { tool: payload.tool, args: payload.args }, actor);
        ctx.json(res, 200, result);
      } catch (error) {
        toolFailure(res, ctx.json, error);
      }
      return;
    }

    if (path !== "/api/crm" && !path.startsWith("/api/crm/")) return PASS;
    const manager = deps.crm();
    if (!manager) {
      ctx.json(res, 404, { error: "The CRM is not available on this engine." });
      return;
    }

    // A9 public webform endpoints: token only, no login, no workspace or rights from the body.
    if (path.startsWith("/api/crm/public/forms/")) {
      const rest = path.slice("/api/crm/public/forms/".length);
      const parts = rest.split("/");
      const token = parts[0] ?? "";
      if (!/^[A-Za-z0-9_-]{8,100}$/.test(token)) {
        ctx.json(res, 404, { error: "Form not found." });
        return;
      }
      try {
        if (parts.length === 1 && method === "GET") {
          const html = manager.publicWebformHtml(token);
          if (typeof res.writeHead === "function" && typeof res.end === "function") {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
            res.end(html);
          } else ctx.json(res, 200, { html });
          return;
        }
        if (parts.length === 2 && parts[1] === "submit" && method === "POST") {
          const payload = await publicFormPayload(ctx);
          const result = manager.submitWebform(token, payload, { address: publicRequestAddress(ctx) });
          ctx.json(res, 200, result);
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
      } catch (error) {
        fail(res, ctx.json, error);
      }
      return;
    }

    if (path === "/api/crm/tool" && method === "POST") {
      try {
        const payload = await body(ctx);
        // Local agents and workers are forced to member level; scope, owners, delete,
        // pipelines, import and export stay unavailable to them.
        const actor: CrmActor = {
          id: `agent:${typeof payload.fromBotId === "string" && payload.fromBotId.trim() ? payload.fromBotId.trim().slice(0, 80) : "local"}`,
          role: "member",
          kind: "agent",
          name: "Local agent",
        };
        // The workspace is always read on the server, never from the caller.
        const workspaceId = CRM_DEFAULT_WORKSPACE;
        const result = manager.tool(workspaceId, { tool: payload.tool, args: payload.args }, actor);
        ctx.json(res, 200, result);
      } catch (error) {
        toolFailure(res, ctx.json, error);
      }
      return;
    }

    const actor = deps.actorFor ? deps.actorFor(auth) : actorFor(auth);
    try {
      manager.checkRoutePermission(workspaceFrom(ctx), method, path, actor, ctx.url.searchParams);
      if (path === "/api/crm" || path === "/api/crm/") {
        if (method === "GET") {
          const workspaceId = workspaceFrom(ctx);
          ctx.json(res, 200, { crm: manager.state(workspaceId, actor) });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Per-user preferences, global search and notifications
      if (path === "/api/crm/preferences") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { preferences: manager.getPreferences(workspaceId, actor) });
          return;
        }
        if (method === "PATCH" || method === "PUT") {
          const payload = await body(ctx);
          const prefs = payload.preferences !== undefined ? payload.preferences : payload;
          ctx.json(res, 200, { ok: true, preferences: manager.savePreferences(workspaceId, actor, prefs) });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path === "/api/crm/search") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        ctx.json(res, 200, { results: manager.search(workspaceId, ctx.url.searchParams.get("q"), actor) });
        return;
      }
      if (path === "/api/crm/proactivity") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const settings = deps.proactivitySettings?.(workspaceId) ?? coerceProactivityCrmSettings(undefined);
        const candidates = manager.proactivityCandidatesForActor(workspaceId, actor);
        ctx.json(res, 200, { settings, candidates });
        return;
      }
      if (path === "/api/crm/notifications") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        ctx.json(res, 200, { notifications: manager.listNotifications(workspaceId, actor) });
        return;
      }
      if (path === "/api/crm/notifications/read") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const payload = await body(ctx);
        ctx.json(res, 200, manager.markNotificationsRead(workspaceId, actor, payload.ids));
        return;
      }

      // A8: custom attributes, roles, groups and general settings
      if (path === "/api/crm/settings") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { settings: manager.getSettings(workspaceId, actor) });
          return;
        }
        if (method === "PUT" || method === "PATCH") {
          const payload = await body(ctx);
          const settings = manager.saveSettings(workspaceId, payload, actor);
          ctx.json(res, 200, { ok: true, settings });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path === "/api/crm/permissions") {
        const workspaceId = workspaceFrom(ctx);
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const result = manager.listEffectivePermissions(workspaceId, actor, ctx.url.searchParams.get("userId") ?? undefined);
        ctx.json(res, 200, { permissions: result.items, total: result.total });
        return;
      }
      if (path === "/api/crm/attributes") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          const entity = ctx.url.searchParams.get("entity") ?? undefined;
          const result = manager.listAttributes(workspaceId, { entity }, actor);
          ctx.json(res, 200, { attributes: result.items, total: result.total });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const attribute = manager.saveAttribute(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, attribute });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/attributes/")) {
        const id = itemId(path, "/api/crm/attributes");
        if (!id) throw new CrmError(404, "Attribute not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "PATCH" || method === "PUT") {
          const payload = await body(ctx);
          const attribute = manager.saveAttribute(workspaceId, id, payload, actor);
          ctx.json(res, 200, { ok: true, attribute });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeAttribute(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path === "/api/crm/roles" || path === "/api/crm/groups") {
        const workspaceId = workspaceFrom(ctx);
        const isRole = path.endsWith("/roles");
        if (method === "GET") {
          const result = isRole ? manager.listRoles(workspaceId, actor) : manager.listGroups(workspaceId, actor);
          ctx.json(res, 200, isRole ? { roles: result.items, total: result.total } : { groups: result.items, total: result.total });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const saved = isRole ? manager.saveRole(workspaceId, null, payload, actor) : manager.saveGroup(workspaceId, null, payload, actor);
          ctx.json(res, 201, isRole ? { ok: true, role: saved } : { ok: true, group: saved });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/roles/") || path.startsWith("/api/crm/groups/")) {
        const isRole = path.startsWith("/api/crm/roles/");
        const id = itemId(path, isRole ? "/api/crm/roles" : "/api/crm/groups");
        if (!id) throw new CrmError(404, isRole ? "Role not found." : "Group not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "PATCH" || method === "PUT") {
          const payload = await body(ctx);
          const saved = isRole ? manager.saveRole(workspaceId, id, payload, actor) : manager.saveGroup(workspaceId, id, payload, actor);
          ctx.json(res, 200, isRole ? { ok: true, role: saved } : { ok: true, group: saved });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, isRole ? manager.removeRole(workspaceId, id, actor) : manager.removeGroup(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // A9: webhooks and webforms
      if (path === "/api/crm/webhooks") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          const result = manager.listWebhooks(workspaceId, actor);
          ctx.json(res, 200, { webhooks: result.items, total: result.total });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const saved = manager.saveWebhook(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, endpoint: saved.endpoint, ...(saved.secret ? { secret: saved.secret } : {}) });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/webhooks/")) {
        const parts = path.slice("/api/crm/webhooks/".length).split("/");
        const id = parts[0] && isCrmId(parts[0]) ? parts[0] : null;
        if (!id) throw new CrmError(404, "Webhook endpoint not found.");
        const workspaceId = workspaceFrom(ctx);
        if (parts.length === 1) {
          if (method === "PATCH" || method === "PUT") {
            const payload = await body(ctx);
            const saved = manager.saveWebhook(workspaceId, id, payload, actor);
            ctx.json(res, 200, { ok: true, endpoint: saved.endpoint });
            return;
          }
          if (method === "DELETE") {
            ctx.json(res, 200, manager.removeWebhook(workspaceId, id, actor));
            return;
          }
        }
        if (parts.length === 2 && parts[1] === "rotate" && method === "POST") {
          const rotated = manager.rotateWebhookSecret(workspaceId, id, actor);
          ctx.json(res, 200, { ok: true, endpoint: rotated.endpoint, secret: rotated.secret });
          return;
        }
        if (parts.length === 2 && parts[1] === "test" && method === "POST") {
          const delivery = manager.testWebhook(workspaceId, id, actor);
          ctx.json(res, 200, { ok: true, delivery });
          return;
        }
        if (parts.length === 2 && parts[1] === "deliveries" && method === "GET") {
          const result = manager.listWebhookDeliveries(workspaceId, id, actor);
          ctx.json(res, 200, { deliveries: result.items, total: result.total });
          return;
        }
        if (parts.length === 4 && parts[1] === "deliveries" && parts[3] === "resend" && method === "POST") {
          const deliveryId = parts[2] && isCrmId(parts[2]) ? parts[2] : null;
          if (!deliveryId) throw new CrmError(404, "Webhook delivery not found.");
          const delivery = manager.resendWebhookDelivery(workspaceId, id, deliveryId, actor);
          ctx.json(res, 200, { ok: true, delivery });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path === "/api/crm/webforms") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          const result = manager.listWebforms(workspaceId, actor);
          ctx.json(res, 200, { webforms: result.items, total: result.total });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const webform = manager.saveWebform(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, webform });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/webforms/")) {
        const parts = path.slice("/api/crm/webforms/".length).split("/");
        const id = parts[0] && isCrmId(parts[0]) ? parts[0] : null;
        if (!id) throw new CrmError(404, "Webform not found.");
        const workspaceId = workspaceFrom(ctx);
        if (parts.length === 1) {
          if (method === "PATCH" || method === "PUT") {
            const payload = await body(ctx);
            const webform = manager.saveWebform(workspaceId, id, payload, actor);
            ctx.json(res, 200, { ok: true, webform });
            return;
          }
          if (method === "DELETE") {
            ctx.json(res, 200, manager.removeWebform(workspaceId, id, actor));
            return;
          }
        }
        if (parts.length === 2 && parts[1] === "submissions" && method === "GET") {
          const result = manager.listWebformSubmissions(workspaceId, id, actor);
          ctx.json(res, 200, { submissions: result.items, total: result.total });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Contacts
      if (path === "/api/crm/contacts") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: manager.listContacts(workspaceId, listQuery(ctx)) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const contact = manager.saveContact(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, contact });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/contacts/")) {
        const id = itemId(path, "/api/crm/contacts");
        if (!id) throw new CrmError(404, "Contact not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { detail: manager.getContact(workspaceId, id, actor) });
          return;
        }
        if (method === "PATCH") {
          const payload = await body(ctx);
          const contact = manager.saveContact(workspaceId, id, payload, actor);
          ctx.json(res, 200, { ok: true, contact });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeContact(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Companies
      if (path === "/api/crm/companies") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: manager.listCompanies(workspaceId, listQuery(ctx)) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const company = manager.saveCompany(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, company });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/companies/")) {
        const id = itemId(path, "/api/crm/companies");
        if (!id) throw new CrmError(404, "Company not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { detail: manager.getCompany(workspaceId, id, actor) });
          return;
        }
        if (method === "PATCH") {
          const payload = await body(ctx);
          const company = manager.saveCompany(workspaceId, id, payload, actor);
          ctx.json(res, 200, { ok: true, company });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeCompany(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Deals
      if (path === "/api/crm/deals") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: manager.listDeals(workspaceId, listQuery(ctx)) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const deal = manager.saveDeal(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, deal });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/deals/")) {
        const rest = path.slice("/api/crm/deals/".length);
        if (rest.endsWith("/stage")) {
          const id = rest.slice(0, -"/stage".length);
          if (!isCrmId(id) || id.includes("/")) throw new CrmError(404, "Deal not found.");
          if (method !== "POST") {
            ctx.json(res, 405, { error: "Method not allowed." });
            return;
          }
          const workspaceId = workspaceFrom(ctx);
          const payload = await body(ctx);
          const reason = payload.wonLostReason !== undefined ? payload.wonLostReason : payload.reason;
          const deal = manager.moveDealStage(
            workspaceId,
            id,
            {
              stageId: typeof payload.stageId === "string" ? payload.stageId : "",
              ...(typeof payload.pipelineId === "string" ? { pipelineId: payload.pipelineId } : {}),
              ...(typeof reason === "string" ? { wonLostReason: reason } : {}),
            },
            actor,
          );
          ctx.json(res, 200, { ok: true, deal });
          return;
        }
        if (!isCrmId(rest) || rest.includes("/")) throw new CrmError(404, "Deal not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { detail: manager.getDeal(workspaceId, rest, actor) });
          return;
        }
        if (method === "PATCH") {
          const payload = await body(ctx);
          const deal = manager.saveDeal(workspaceId, rest, payload, actor);
          ctx.json(res, 200, { ok: true, deal });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeDeal(workspaceId, rest, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path === "/api/crm/board") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const board = manager.board(workspaceId, listQuery(ctx));
        ctx.json(res, 200, { board });
        return;
      }

      // Pipelines and stages
      if (path === "/api/crm/pipelines") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { pipelines: manager.listPipelines(workspaceId) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const pipeline = manager.createPipeline(workspaceId, payload, actor);
          ctx.json(res, 201, { ok: true, pipeline });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/pipelines/")) {
        const rest = path.slice("/api/crm/pipelines/".length);
        const workspaceId = workspaceFrom(ctx);
        if (rest.endsWith("/stages/order")) {
          const id = rest.slice(0, -"/stages/order".length);
          if (!isCrmId(id) || id.includes("/")) throw new CrmError(404, "Pipeline not found.");
          if (method !== "PUT") {
            ctx.json(res, 405, { error: "Method not allowed." });
            return;
          }
          const payload = await body(ctx);
          const pipeline = manager.reorderStages(workspaceId, id, payload.stageIds, actor);
          ctx.json(res, 200, { ok: true, pipeline });
          return;
        }
        if (rest.endsWith("/stages")) {
          const id = rest.slice(0, -"/stages".length);
          if (!isCrmId(id) || id.includes("/")) throw new CrmError(404, "Pipeline not found.");
          if (method !== "POST") {
            ctx.json(res, 405, { error: "Method not allowed." });
            return;
          }
          const payload = await body(ctx);
          const pipeline = manager.addStage(workspaceId, id, payload.name, actor);
          ctx.json(res, 201, { ok: true, pipeline });
          return;
        }
        if (rest.endsWith("/default")) {
          const id = rest.slice(0, -"/default".length);
          if (!isCrmId(id) || id.includes("/")) throw new CrmError(404, "Pipeline not found.");
          if (method !== "POST") {
            ctx.json(res, 405, { error: "Method not allowed." });
            return;
          }
          const pipeline = manager.setDefaultPipeline(workspaceId, id, actor);
          ctx.json(res, 200, { ok: true, pipeline });
          return;
        }
        if (!isCrmId(rest) || rest.includes("/")) throw new CrmError(404, "Pipeline not found.");
        if (method === "PATCH") {
          const payload = await body(ctx);
          const pipeline = manager.updatePipeline(workspaceId, rest, payload, actor);
          ctx.json(res, 200, { ok: true, pipeline });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removePipeline(workspaceId, rest, actor));
          return;
        }
        if (method === "GET") {
          const pipelines = manager.listPipelines(workspaceId);
          const pipeline = pipelines.find((item) => item.id === rest);
          if (!pipeline) throw new CrmError(404, "Pipeline not found.");
          ctx.json(res, 200, { pipeline });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/stages/")) {
        const id = itemId(path, "/api/crm/stages");
        if (!id) throw new CrmError(404, "Stage not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "PATCH") {
          const payload = await body(ctx);
          const pipeline = manager.renameStage(workspaceId, id, payload.name, actor);
          ctx.json(res, 200, { ok: true, pipeline });
          return;
        }
        if (method === "DELETE") {
          const pipeline = manager.removeStage(workspaceId, id, actor);
          ctx.json(res, 200, { ok: true, pipeline });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Relations, duplicate checks and timelines
      if (path === "/api/crm/relations") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { relations: manager.listRelations(workspaceId, ctx.url.searchParams.get("recordType"), ctx.url.searchParams.get("recordId"), actor) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          ctx.json(res, 201, { ok: true, relation: manager.saveRelation(workspaceId, payload, actor) });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/relations/")) {
        const id = itemId(path, "/api/crm/relations");
        if (!id) throw new CrmError(404, "Relation not found.");
        if (method !== "DELETE") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        ctx.json(res, 200, manager.removeRelation(workspaceFrom(ctx), id, actor));
        return;
      }
      if (path === "/api/crm/duplicates") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const params = ctx.url.searchParams;
        const query: Record<string, unknown> = { type: params.get("type") ?? undefined };
        for (const key of ["email", "phone", "domain", "name", "excludeId"]) {
          if (params.get(key)) query[key] = params.get(key);
        }
        ctx.json(res, 200, manager.checkDuplicates(workspaceFrom(ctx), query, actor));
        return;
      }
      if (path === "/api/crm/timeline") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const entries = manager.timeline(workspaceId, ctx.url.searchParams.get("recordType"), ctx.url.searchParams.get("recordId"), actor);
        ctx.json(res, 200, { timeline: entries });
        return;
      }

      // Activities and files
      if (path === "/api/crm/activities") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: manager.listActivities(workspaceId, listQuery(ctx), actor) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          ctx.json(res, 201, { ok: true, activity: manager.createActivity(workspaceId, payload, actor) });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/activities/")) {
        const id = itemId(path, "/api/crm/activities");
        if (!id) throw new CrmError(404, "Activity not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "PATCH") {
          const payload = await body(ctx);
          ctx.json(res, 200, { ok: true, activity: manager.updateActivity(workspaceId, id, payload, actor) });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeActivity(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path === "/api/crm/files") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { files: manager.listFiles(workspaceId, ctx.url.searchParams.get("recordType"), ctx.url.searchParams.get("recordId"), actor) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx, 4 * 1024 * 1024);
          ctx.json(res, 201, { ok: true, file: manager.saveFile(workspaceId, payload, actor) });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/files/")) {
        const id = itemId(path, "/api/crm/files");
        if (!id) throw new CrmError(404, "File not found.");
        if (method !== "DELETE") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        ctx.json(res, 200, manager.removeFile(workspaceFrom(ctx), id, actor));
        return;
      }

      // Products
      if (path === "/api/crm/products") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: manager.listProducts(workspaceId, listQuery(ctx), actor) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const product = manager.saveProduct(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, product });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/products/")) {
        const id = itemId(path, "/api/crm/products");
        if (!id) throw new CrmError(404, "Product not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { product: manager.getProduct(workspaceId, id, actor) });
          return;
        }
        if (method === "PATCH") {
          const payload = await body(ctx);
          const product = manager.saveProduct(workspaceId, id, payload, actor);
          ctx.json(res, 200, { ok: true, product });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeProduct(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Warehouses
      if (path === "/api/crm/warehouses") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: manager.listWarehouses(workspaceId, listQuery(ctx), actor) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const warehouse = manager.saveWarehouse(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, warehouse });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/warehouses/")) {
        const id = itemId(path, "/api/crm/warehouses");
        if (!id) throw new CrmError(404, "Warehouse not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { warehouse: manager.getWarehouse(workspaceId, id, actor) });
          return;
        }
        if (method === "PATCH") {
          const payload = await body(ctx);
          const warehouse = manager.saveWarehouse(workspaceId, id, payload, actor);
          ctx.json(res, 200, { ok: true, warehouse });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeWarehouse(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Quotes
      if (path === "/api/crm/quotes") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: manager.listQuotes(workspaceId, listQuery(ctx), actor) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx, 256 * 1024);
          const quote = manager.saveQuote(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, quote });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/quotes/")) {
        const rest = path.slice("/api/crm/quotes/".length);
        if (rest.endsWith("/status")) {
          const id = rest.slice(0, -"/status".length);
          if (!isCrmId(id) || id.includes("/")) throw new CrmError(404, "Quote not found.");
          if (method !== "POST") {
            ctx.json(res, 405, { error: "Method not allowed." });
            return;
          }
          const payload = await body(ctx);
          const quote = manager.setQuoteStatus(workspaceFrom(ctx), id, payload.status, actor);
          ctx.json(res, 200, { ok: true, quote });
          return;
        }
        if (rest.endsWith("/pdf")) {
          const id = rest.slice(0, -"/pdf".length);
          if (!isCrmId(id) || id.includes("/")) throw new CrmError(404, "Quote not found.");
          if (method !== "GET") {
            ctx.json(res, 405, { error: "Method not allowed." });
            return;
          }
          const workspaceId = workspaceFrom(ctx);
          const workspaceName = ctx.url.searchParams.get("workspaceName")?.trim()
            || loadConfig().workspaceDisplayName?.trim()
            || undefined;
          const pdf = manager.quotePdfStream(workspaceId, id, actor, workspaceName);
          await writePdf(ctx, pdf.filename, pdf.chunks);
          return;
        }
        const id = itemId(path, "/api/crm/quotes");
        if (!id) throw new CrmError(404, "Quote not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { quote: manager.getQuote(workspaceId, id, actor) });
          return;
        }
        if (method === "PATCH") {
          const payload = await body(ctx, 256 * 1024);
          const quote = manager.saveQuote(workspaceId, id, payload, actor);
          ctx.json(res, 200, { ok: true, quote });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeQuote(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Notes
      if (path === "/api/crm/notes") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: manager.listNotes(workspaceId, listQuery(ctx), actor) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const note = manager.addNote(
            workspaceId,
            {
              recordType: typeof payload.recordType === "string" ? payload.recordType : "",
              recordId: typeof payload.recordId === "string" ? payload.recordId : "",
              body: typeof payload.body === "string" ? payload.body : "",
              ...(payload.pinned !== undefined ? { pinned: payload.pinned === true } : {}),
            },
            actor,
          );
          ctx.json(res, 201, { ok: true, note });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/notes/")) {
        const id = itemId(path, "/api/crm/notes");
        if (!id) throw new CrmError(404, "Note not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "PATCH") {
          const payload = await body(ctx);
          const note = manager.updateNote(workspaceId, id, payload, actor);
          ctx.json(res, 200, { ok: true, note });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeNote(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Email templates (A7)
      if (path === "/api/crm/templates") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: manager.listTemplates(workspaceId, listQuery(ctx), actor) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx, 64 * 1024);
          const template = manager.saveTemplate(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, template });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path === "/api/crm/templates/preview") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const payload = await body(ctx, 64 * 1024);
        const preview = manager.previewTemplate(workspaceFrom(ctx), payload, actor);
        ctx.json(res, 200, { ok: true, preview });
        return;
      }
      if (path.startsWith("/api/crm/templates/")) {
        const id = itemId(path, "/api/crm/templates");
        if (!id) throw new CrmError(404, "Template not found.");
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { template: manager.getTemplate(workspaceId, id, actor) });
          return;
        }
        if (method === "PATCH") {
          const payload = await body(ctx, 64 * 1024);
          const template = manager.saveTemplate(workspaceId, id, payload, actor);
          ctx.json(res, 200, { ok: true, template });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, manager.removeTemplate(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // CRM mail (A7), using the Module 3 mail adapter
      if (path === "/api/crm/mail/accounts") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        ctx.json(res, 200, { status: manager.mailAccountStatus(workspaceFrom(ctx), actor) });
        return;
      }
      if (path === "/api/crm/mail") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const params = ctx.url.searchParams;
        const mail = await manager.listMail(
          workspaceFrom(ctx),
          {
            view: params.get("view") ?? undefined,
            all: params.get("all") ?? undefined,
            mailbox: params.get("mailbox") ?? undefined,
            q: params.get("q") ?? undefined,
            label: params.get("label") ?? undefined,
            limit: params.has("limit") ? Number(params.get("limit")) : undefined,
          },
          actor,
        );
        ctx.json(res, 200, { mail });
        return;
      }
      if (path === "/api/crm/mail/message") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const params = ctx.url.searchParams;
        const thread = await manager.getMailThread(
          workspaceFrom(ctx),
          {
            account: params.get("account") ?? undefined,
            folder: params.get("folder") ?? undefined,
            uid: params.has("uid") ? Number(params.get("uid")) : 0,
            threadKey: params.get("threadKey") ?? undefined,
          },
          actor,
        );
        ctx.json(res, 200, { thread });
        return;
      }
      if (path === "/api/crm/mail/panel") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const params = ctx.url.searchParams;
        const panel = await manager.mailPanel(
          workspaceFrom(ctx),
          {
            account: params.get("account") ?? undefined,
            folder: params.get("folder") ?? undefined,
            uid: params.has("uid") ? Number(params.get("uid")) : 0,
            threadKey: params.get("threadKey") ?? undefined,
            from: params.get("from") ?? undefined,
            to: params.get("to") ?? undefined,
          },
          actor,
        );
        ctx.json(res, 200, { panel });
        return;
      }
      if (path === "/api/crm/mail/sent") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const payload = await body(ctx);
        ctx.json(res, 200, manager.recordMailPageSent(workspaceFrom(ctx), payload, actor));
        return;
      }
      if (path === "/api/crm/mail/compose") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const payload = await body(ctx, 256 * 1024);
        const event = await manager.composeMail(workspaceFrom(ctx), payload, actor);
        ctx.json(res, 201, { ok: true, event });
        return;
      }
      if (path.startsWith("/api/crm/mail/outbox/") && path.endsWith("/approve")) {
        const id = path.slice("/api/crm/mail/outbox/".length, -"/approve".length);
        if (!isCrmId(id) || id.includes("/")) throw new CrmError(404, "Queued mail not found.");
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        await body(ctx);
        const event = await manager.approveMailSend(workspaceFrom(ctx), id, actor);
        ctx.json(res, 200, { ok: event.status !== "failed", event });
        return;
      }
      if (path === "/api/crm/mail/links") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const payload = await body(ctx);
        const link = manager.linkMailThread(workspaceFrom(ctx), payload, actor);
        ctx.json(res, 201, { ok: true, link });
        return;
      }
      if (path.startsWith("/api/crm/mail/links/")) {
        const id = itemId(path, "/api/crm/mail/links");
        if (!id) throw new CrmError(404, "Mail link not found.");
        if (method !== "DELETE") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        ctx.json(res, 200, manager.unlinkMailThread(workspaceFrom(ctx), id, actor));
        return;
      }
      if (path === "/api/crm/mail/labels") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const payload = await body(ctx);
        const labels = manager.setMailLabels(workspaceFrom(ctx), payload, actor);
        ctx.json(res, 200, { ok: true, labels });
        return;
      }
      if (path === "/api/crm/mail/sync") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        await body(ctx);
        ctx.json(res, 200, await manager.syncMail(workspaceFrom(ctx), actor));
        return;
      }

      // Campaigns (A7)
      if (path === "/api/crm/campaigns") {
        const workspaceId = workspaceFrom(ctx);
        if (method === "GET") {
          ctx.json(res, 200, { list: await manager.listCampaigns(workspaceId, listQuery(ctx), actor) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx, 256 * 1024);
          const detail = await manager.saveCampaign(workspaceId, null, payload, actor);
          ctx.json(res, 201, { ok: true, detail });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path.startsWith("/api/crm/campaigns/")) {
        const rest = path.slice("/api/crm/campaigns/".length);
        const workspaceId = workspaceFrom(ctx);
        if (rest.endsWith("/approve")) {
          const id = rest.slice(0, -"/approve".length);
          if (!isCrmId(id) || id.includes("/")) throw new CrmError(404, "Campaign not found.");
          if (method !== "POST") {
            ctx.json(res, 405, { error: "Method not allowed." });
            return;
          }
          const payload = await body(ctx);
          if (payload.approved !== true) throw new CrmError(400, "Approve the recipient list first.");
          const detail = await manager.approveCampaign(workspaceId, id, actor);
          ctx.json(res, 200, { ok: true, detail });
          return;
        }
        if (rest.endsWith("/status")) {
          const id = rest.slice(0, -"/status".length);
          if (!isCrmId(id) || id.includes("/")) throw new CrmError(404, "Campaign not found.");
          if (method !== "POST") {
            ctx.json(res, 405, { error: "Method not allowed." });
            return;
          }
          const payload = await body(ctx);
          const detail = await manager.setCampaignStatus(workspaceId, id, payload.action, actor);
          ctx.json(res, 200, { ok: true, detail });
          return;
        }
        const id = itemId(path, "/api/crm/campaigns");
        if (!id) throw new CrmError(404, "Campaign not found.");
        if (method === "GET") {
          ctx.json(res, 200, { detail: await manager.getCampaign(workspaceId, id, actor) });
          return;
        }
        if (method === "PATCH") {
          const payload = await body(ctx, 256 * 1024);
          const detail = await manager.saveCampaign(workspaceId, id, payload, actor);
          ctx.json(res, 200, { ok: true, detail });
          return;
        }
        if (method === "DELETE") {
          ctx.json(res, 200, await manager.removeCampaign(workspaceId, id, actor));
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }

      // Mail quick-add
      if (path === "/api/crm/mail/lookup") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const result = manager.mailLookup(workspaceId, {
          mailbox: ctx.url.searchParams.get("mailbox"),
          threadKey: ctx.url.searchParams.get("threadKey"),
          email: ctx.url.searchParams.get("email"),
        }, actor);
        ctx.json(res, 200, { lookup: result });
        return;
      }
      if (path === "/api/crm/mail/add") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const payload = await body(ctx);
        const result = manager.addToCrmFromMail(workspaceId, payload, actor);
        ctx.json(res, 201, { ok: true, ...result });
        return;
      }
      if (path === "/api/crm/mail/undo") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const payload = await body(ctx);
        const result = manager.undoMailAdd(workspaceId, payload, actor);
        ctx.json(res, 200, result);
        return;
      }

      // A10 Dashboard
      if (path === "/api/crm/dashboard" || path === "/api/crm/dashboard/pdf") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const payload = {
          from: ctx.url.searchParams.get("from") ?? undefined,
          to: ctx.url.searchParams.get("to") ?? undefined,
          scope: ctx.url.searchParams.get("scope") ?? "workspace",
        };
        if (path === "/api/crm/dashboard") {
          ctx.json(res, 200, { dashboard: manager.dashboard(workspaceId, payload, actor) });
          return;
        }
        const pdf = manager.dashboardPdfStream(workspaceId, payload, actor);
        await writePdf(ctx, pdf.filename, pdf.chunks);
        return;
      }

      // A10 Document capture
      if (path === "/api/crm/capture/status") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        ctx.json(res, 200, manager.captureStatus());
        return;
      }
      if (path === "/api/crm/capture/extract") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const payload = await body(ctx, Math.ceil((CRM_DOCUMENT_MAX_BYTES * 4) / 3) + 128 * 1024);
        const result = await manager.extractDocument(workspaceId, payload, actor);
        ctx.json(res, 200, { ok: true, result });
        return;
      }

      // Export
      if (path === "/api/crm/export") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const all = ctx.url.searchParams.get("all") === "1" || ctx.url.searchParams.get("scope") === "organisation";
        ctx.json(res, 200, { export: manager.exportJson(workspaceId, all, actor) });
        return;
      }
      if (path === "/api/crm/export/csv") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const result = manager.exportCsv(workspaceId, ctx.url.searchParams.get("type"), listQuery(ctx), actor);
        ctx.json(res, 200, { ...result, ok: true });
        return;
      }
      if (path === "/api/crm/export/data") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const params = ctx.url.searchParams;
        const entity = params.get("entity") ?? params.get("type");
        const columns = params.get("columns") ?? undefined;
        const result = manager.exportEntityCsv(workspaceId, entity, listQuery(ctx), columns, actor);
        ctx.json(res, 200, { ok: true, ...result });
        return;
      }
      if (path === "/api/crm/export/stream") {
        if (method !== "GET") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const params = ctx.url.searchParams;
        const entity = params.get("entity") ?? params.get("type");
        const columns = params.get("columns") ?? undefined;
        if (typeof res.write === "function" && typeof res.end === "function" && typeof res.writeHead === "function") {
          let started = false;
          try {
            manager.streamEntityCsv(workspaceId, entity, listQuery(ctx), columns, actor, (chunk) => {
              if (!started) {
                res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store" });
                started = true;
              }
              res.write(chunk);
            });
            res.end();
          } catch (error) {
            if (!started) fail(res, ctx.json, error);
            else res.end();
          }
          return;
        }
        const result = manager.exportEntityCsv(workspaceId, entity, listQuery(ctx), columns, actor);
        ctx.json(res, 200, { ok: true, ...result });
        return;
      }

      // Import
      if (path === "/api/crm/import/preview" || path === "/api/crm/import/commit" || path === "/api/crm/import/json" || path === "/api/crm/import/plan" || path === "/api/crm/import/run") {
        if (method !== "POST") {
          ctx.json(res, 405, { error: "Method not allowed." });
          return;
        }
        const workspaceId = workspaceFrom(ctx);
        const payload = await body(ctx, CRM_MAX_IMPORT_BYTES + 64 * 1024);
        if (path === "/api/crm/import/plan") {
          const plan = manager.planImport(workspaceId, payload, actor);
          ctx.json(res, 200, { ok: true, plan });
          return;
        }
        if (path === "/api/crm/import/run") {
          const result = manager.commitImportV2(workspaceId, payload, actor);
          ctx.json(res, 200, { ok: true, result });
          return;
        }
        if (path === "/api/crm/import/preview") {
          const preview = manager.previewImport(workspaceId, payload.type, payload.csv, actor);
          ctx.json(res, 200, { preview });
          return;
        }
        if (path === "/api/crm/import/commit") {
          const result = manager.commitImport(workspaceId, payload.type, payload.csv, payload.duplicate, actor);
          ctx.json(res, 200, { ok: true, result });
          return;
        }
        const result = manager.importJson(workspaceId, payload, actor);
        ctx.json(res, 200, { ok: true, result });
        return;
      }

      throw new CrmError(404, "Not found.");
    } catch (error) {
      fail(res, ctx.json, error);
    }
  };
}
