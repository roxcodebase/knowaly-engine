// Blueprint pack HTTP routes. There was no generic blueprint install route
// before this pack, so this route installs the Agency client finder pack into
// one workspace through the existing CRM and Flows managers.
import { ownerOrAdmin, type RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "./pass.ts";
import { CrmError, crmWorkspaceId } from "../crm.ts";
import type { ClientFinderManager } from "../client-finder.ts";
import { CLIENT_FINDER_PACK_ID } from "../../shared/client-finder.ts";
import type { CrmActor } from "../../shared/crm.ts";

export interface BlueprintRoutesDeps {
  clientFinder(): ClientFinderManager | null;
  /** Seam for tests; defaults to the real owner/admin gate. */
  allowed?(auth: RequestAuth): boolean;
  actorFor?(auth: RequestAuth): CrmActor;
  now?(): number;
}

function actorFor(auth: RequestAuth): CrmActor {
  if (ownerOrAdmin(auth)) {
    if (auth.kind === "loopback")
      return { id: "owner", role: "owner", kind: "person", name: "Owner" };
    return { id: `session:${auth.session.id}`, role: "admin", kind: "person" };
  }
  if (auth.kind === "session")
    return { id: `session:${auth.session.id}`, role: "member", kind: "person" };
  return { id: "member", role: "member", kind: "person" };
}

async function body(ctx: RouteContext): Promise<Record<string, unknown>> {
  const value = await ctx.readBody(ctx.req);
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value))
    throw Object.assign(new Error("Send a JSON object."), { status: 400 });
  return value as Record<string, unknown>;
}

function workspaceFrom(
  ctx: RouteContext,
  payload?: Record<string, unknown>,
): string {
  const raw =
    ctx.url.searchParams.get("workspace") ??
    ctx.url.searchParams.get("workspaceId") ??
    payload?.workspaceId ??
    payload?.workspace;
  return crmWorkspaceId(
    typeof raw === "string" && raw.trim() ? raw : undefined,
  );
}

function fail(ctx: RouteContext, error: unknown): void {
  const status = (error as { status?: number }).status ?? 500;
  const errors = (error as { errors?: Record<string, string> }).errors;
  ctx.json(ctx.res, status, {
    error:
      error instanceof Error ? error.message : "The blueprint request failed.",
    ...(errors ? { errors } : {}),
  });
}

export function createBlueprintRoutes(deps: BlueprintRoutesDeps): RouteHandler {
  return async (ctx) => {
    const { path, method, res } = ctx;
    if (path !== "/api/blueprints" && !path.startsWith("/api/blueprints/"))
      return PASS;
    const manager = deps.clientFinder();
    if (!manager) {
      ctx.json(res, 503, { error: "Blueprint packs are not available yet." });
      return;
    }
    const actor = deps.actorFor ? deps.actorFor(ctx.auth) : actorFor(ctx.auth);
    const allowed = deps.allowed
      ? deps.allowed(ctx.auth)
      : ownerOrAdmin(ctx.auth);
    try {
      if (path === "/api/blueprints" || path === "/api/blueprints/") {
        if (method !== "GET") return PASS;
        const workspaceId = workspaceFrom(ctx);
        const state = manager.getState(workspaceId);
        ctx.json(res, 200, {
          blueprints: manager.catalog(),
          ...(ctx.url.searchParams.has("workspace") ||
          ctx.url.searchParams.has("workspaceId")
            ? { workspaceId, installed: Boolean(state), state }
            : {}),
        });
        return;
      }
      const rest = path.slice("/api/blueprints/".length).split("/");
      const packId = rest[0] ?? "";
      if (packId !== CLIENT_FINDER_PACK_ID) return PASS;
      const action = rest[1] ?? "";
      if (action === "install" && method === "POST") {
        if (!allowed) {
          ctx.json(res, 403, {
            error:
              "Only the owner or an admin can install the Agency client finder pack.",
          });
          return;
        }
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const result = manager.install(workspaceId, actor);
        ctx.json(res, result.alreadyInstalled ? 200 : 201, {
          installed: true,
          alreadyInstalled: result.alreadyInstalled,
          workspaceId,
          state: result.state,
          pipeline: result.pipeline,
          templates: result.templates,
          flows: result.flows,
        });
        return;
      }
      if (action === "" && (method === "GET" || method === "POST")) {
        const state = manager.getState(workspaceFrom(ctx));
        ctx.json(res, 200, { blueprint: manager.catalog()[0], state });
        return;
      }
      if (action === "" && method === "PATCH") {
        if (!allowed) {
          ctx.json(res, 403, {
            error:
              "Only the owner or an admin can change the Agency client finder pack.",
          });
          return;
        }
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const state = manager.updateSettings(workspaceId, actor, payload);
        ctx.json(res, 200, { state });
        return;
      }
      if (action === "preview" && method === "POST") {
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const leadIds = Array.isArray(payload.leadIds)
          ? payload.leadIds.filter((id): id is string => typeof id === "string")
          : undefined;
        const preview = manager.previewOutreach(workspaceId, actor, {
          ...(leadIds ? { leadIds } : {}),
          ...(deps.now ? { now: deps.now() } : {}),
        });
        ctx.json(res, 200, { preview });
        return;
      }
      if (action === "leads" && method === "POST") {
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const lead = payload.lead ?? payload;
        const result = manager.addLead(workspaceId, actor, lead);
        ctx.json(res, 201, result);
        return;
      }
      if (action === "run" && method === "POST") {
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const leadIds = Array.isArray(payload.leadIds)
          ? payload.leadIds.filter((id): id is string => typeof id === "string")
          : undefined;
        const result = await manager.runOutreach(workspaceId, actor, {
          ...(leadIds ? { leadIds } : {}),
          ...(deps.now ? { now: deps.now() } : {}),
        });
        ctx.json(res, 200, result);
        return;
      }
      if (action === "replies" && method === "POST") {
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const dealId =
          typeof payload.dealId === "string"
            ? payload.dealId
            : typeof payload.leadId === "string"
              ? payload.leadId
              : "";
        if (!dealId)
          throw Object.assign(new Error("dealId is required."), {
            status: 400,
          });
        const deal = manager.markReplied(
          workspaceId,
          actor,
          dealId,
          deps.now ? { now: deps.now() } : {},
        );
        ctx.json(res, 200, { deal });
        return;
      }
      if (action === "bookings" && method === "POST") {
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const dealId =
          typeof payload.dealId === "string"
            ? payload.dealId
            : typeof payload.leadId === "string"
              ? payload.leadId
              : "";
        if (!dealId)
          throw Object.assign(new Error("dealId is required."), {
            status: 400,
          });
        const result = await manager.markBooked(
          workspaceId,
          actor,
          dealId,
          deps.now ? { now: deps.now() } : {},
        );
        ctx.json(res, 200, result);
        return;
      }
      if (action === "daily-summary" && method === "GET") {
        const payload = {};
        const workspaceId = workspaceFrom(ctx, payload);
        const summary = await manager.dailySummary(
          workspaceId,
          actor,
          deps.now ? { now: deps.now() } : {},
        );
        ctx.json(res, 200, { summary });
        return;
      }
      if (action === "daily-summary" && method === "POST") {
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        if (payload.deliver === true) {
          const summary = await manager.deliverDailySummary(
            workspaceId,
            actor,
            deps.now ? { now: deps.now() } : {},
          );
          ctx.json(res, 200, { summary });
          return;
        }
        const summary = await manager.dailySummary(
          workspaceId,
          actor,
          deps.now ? { now: deps.now() } : {},
        );
        ctx.json(res, 200, { summary });
        return;
      }
      return PASS;
    } catch (error) {
      if (error instanceof CrmError) {
        ctx.json(res, error.status, {
          error: error.message,
          ...(error.errors ? { errors: error.errors } : {}),
        });
        return;
      }
      fail(ctx, error);
    }
  };
}
