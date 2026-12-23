// Entitlement route. Only owner/admin sessions can install or clear the signed
// CRM record. Members can read the status, but cannot turn CRM on.
import type { ServerResponse } from "node:http";
import { ownerOrAdmin, type RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "./pass.ts";
import { clearCrmGate, crmGateActive, writeCrmGate, type CrmGateOptions } from "../crm-gate.ts";

export interface EntitlementRoutesDeps {
  gate: CrmGateOptions;
  /** Called after the stored record changes, so an active CRM can close. */
  onChange?: () => void;
  actorFor?(auth: RequestAuth): { role: "owner" | "admin" | "member" };
}

function roleFor(auth: RequestAuth): "owner" | "admin" | "member" {
  if (ownerOrAdmin(auth)) return auth.kind === "loopback" ? "owner" : "admin";
  return "member";
}

function fail(res: ServerResponse, json: RouteContext["json"], status: number, error: string): void {
  json(res, status, { error });
}

export function createEntitlementRoutes(deps: EntitlementRoutesDeps): RouteHandler {
  return async (ctx) => {
    const { path, method, res, auth } = ctx;
    if (path !== "/api/entitlements/crm" && path !== "/api/entitlements/crm/") return PASS;
    const role = deps.actorFor ? deps.actorFor(auth).role : roleFor(auth);
    const isAdmin = role === "owner" || role === "admin";
    try {
      if (method === "GET") {
        ctx.json(res, 200, { enabled: crmGateActive(deps.gate), role });
        return;
      }
      if (!isAdmin) {
        fail(res, ctx.json, 403, "Only an owner or admin can change the organisation plan.");
        return;
      }
      if (method === "DELETE") {
        clearCrmGate(deps.gate.dataDir);
        deps.onChange?.();
        ctx.json(res, 200, { ok: true, enabled: false });
        return;
      }
      if (method === "POST" || method === "PUT") {
        const body = await ctx.readBody(ctx.req, 16 * 1024);
        if (body === undefined || body === null) {
          fail(res, ctx.json, 400, "Send the signed entitlement record.");
          return;
        }
        const record =
          typeof body === "object" && !Array.isArray(body) && "record" in body
            ? (body as Record<string, unknown>).record
            : body;
        const result = writeCrmGate(deps.gate, record);
        if (!result.ok) {
          fail(res, ctx.json, 400, result.error);
          return;
        }
        deps.onChange?.();
        ctx.json(res, 200, { ok: true, enabled: result.enabled });
        return;
      }
      ctx.json(res, 405, { error: "Method not allowed." });
    } catch (error) {
      const status = (error as { status?: number }).status ?? 500;
      fail(res, ctx.json, status, error instanceof Error ? error.message : "The entitlement request failed.");
    }
  };
}
