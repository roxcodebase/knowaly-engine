// Proactivity HTTP routes. A person only sees and changes Workers visible to them;
// the global pause switch is owner/admin only, like other workspace-wide settings.
import type { ServerResponse } from "node:http";
import { ownerOrAdmin, type RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "./pass.ts";
import {
  ProactivityError,
  type ProactivityEntry,
  type ProactivityManager,
} from "../proactivity.ts";

export interface ProactivityRoutesDeps {
  proactivity(): ProactivityManager | null;
  /** The Workers this request's person may see. */
  visibleFor(auth: RequestAuth): { bot(botId: string): boolean };
  /** Seam for tests; defaults to the real owner/admin gate. */
  allowed?(auth: RequestAuth): boolean;
}

function fail(res: ServerResponse, json: RouteContext["json"], error: unknown): void {
  if (error instanceof ProactivityError) {
    json(res, error.status, {
      error: error.message,
      ...(error.errors ? { errors: error.errors } : {}),
    });
    return;
  }
  const status = (error as { status?: number }).status ?? 500;
  json(res, status, {
    error: error instanceof Error ? error.message : "The proactivity request failed.",
  });
}

async function body(ctx: RouteContext): Promise<Record<string, unknown>> {
  const value = await ctx.readBody(ctx.req, 16 * 1024);
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ProactivityError(400, "Send a JSON object.");
  }
  return value as Record<string, unknown>;
}

const ID = /^[\w-]{1,120}$/;

export function createProactivityRoutes(deps: ProactivityRoutesDeps): RouteHandler {
  return async (ctx) => {
    const { path, method, res, auth } = ctx;
    if (path !== "/api/proactivity" && !path.startsWith("/api/proactivity/")) return PASS;
    const manager = deps.proactivity();
    if (!manager) {
      ctx.json(res, 503, { error: "Proactivity is not available on this engine." });
      return;
    }
    const visible = deps.visibleFor(auth);
    const owns = (botId: string): ProactivityEntry => {
      const entry = visible.bot(botId) ? manager.entry(botId) : null;
      if (!entry) throw new ProactivityError(404, "No such Worker.");
      return entry;
    };
    try {
      if (path === "/api/proactivity" || path === "/api/proactivity/") {
        if (method === "GET") {
          const state = manager.state((botId) => visible.bot(botId));
          ctx.json(res, 200, { proactivity: state });
          return;
        }
        return PASS;
      }
      if (path === "/api/proactivity/crm" || path === "/api/proactivity/crm/settings") {
        const allowed = deps.allowed ? deps.allowed(auth) : ownerOrAdmin(auth);
        if (!allowed) {
          ctx.json(res, 403, { error: "Only the owner or an admin can change CRM proactivity." });
          return;
        }
        const workspaceRaw = ctx.url.searchParams.get("workspaceId") ?? "";
        const workspaceId = workspaceRaw || "default";
        if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(workspaceId)) {
          throw new ProactivityError(400, "Workspace id is not valid.");
        }
        if (method === "GET") {
          ctx.json(res, 200, {
            settings: manager.crmSettings(workspaceId),
            workspaces: manager.crmSettingsState([workspaceId]),
          });
          return;
        }
        if (method === "PUT" || method === "PATCH") {
          const payload = await body(ctx);
          const settings = manager.updateCrmSettings(
            workspaceId,
            payload.settings !== undefined ? payload.settings : payload,
          );
          ctx.json(res, 200, { settings });
          return;
        }
        return PASS;
      }
      if (path === "/api/proactivity/pause") {
        if (method !== "PUT" && method !== "POST") return PASS;
        const allowed = deps.allowed ? deps.allowed(auth) : ownerOrAdmin(auth);
        if (!allowed) {
          ctx.json(res, 403, { error: "Only the owner or an admin can pause proactivity." });
          return;
        }
        const payload = await body(ctx);
        if (typeof payload.paused !== "boolean") {
          throw new ProactivityError(400, "paused must be true or false.");
        }
        ctx.json(res, 200, { paused: manager.setPaused(payload.paused).paused });
        return;
      }
      const rest = path.slice("/api/proactivity/".length).split("/");
      const botId = rest[0] ?? "";
      if (!ID.test(botId)) return PASS;
      if (rest.length === 1) {
        if (method === "GET") {
          ctx.json(res, 200, { proactivity: owns(botId) });
          return;
        }
        if (method === "PATCH") {
          const entry = owns(botId);
          const payload = await body(ctx);
          const policy = payload.policy !== undefined ? payload.policy : payload;
          const saved = manager.updatePolicy(entry.botId, policy);
          ctx.json(res, 200, { proactivity: saved });
          return;
        }
        return PASS;
      }
      if (rest.length === 2 && rest[1] === "run-now") {
        if (method !== "POST") return PASS;
        owns(botId);
        const result = manager.runNow(botId);
        if (!result) throw new ProactivityError(409, "The proactive check could not start.");
        ctx.json(res, 201, { run: result.run, proactivity: result.entry });
        return;
      }
      return PASS;
    } catch (error) {
      fail(res, ctx.json, error);
    }
  };
}
