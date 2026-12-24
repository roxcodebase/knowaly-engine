// Learning HTTP routes. Reads and person actions; all memory changes go through LearningManager,
// which enforces roles, caps and the one-place master switch.
import type { ServerResponse } from "node:http";
import { ownerOrAdmin, type RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "./pass.ts";
import { LearningError, type LearningManager } from "../learning.ts";
import {
  LEARNING_DEFAULT_WORKSPACE,
  isLearningWorkspaceId,
  normalizeLearningWorkspaceId,
  type LearningActor,
  type LearningInput,
  type LearningPatch,
  type LearningSource,
  type LearningSourceType,
} from "../../shared/learning.ts";

export interface LearningRoutesDeps {
  learning(): LearningManager | null;
  now?: () => number;
  /** Seam for route tests; real auth maps owner/admin or member. */
  actorFor?(auth: RequestAuth): LearningActor;
  /** Internal tool route checks the sender bot exists and returns its display name. */
  bot?: (botId: string) => { id: string; name: string } | undefined;
  ownsThread?: (botId: string, threadId: string) => boolean;
}

function actorFor(auth: RequestAuth): LearningActor {
  if (ownerOrAdmin(auth)) {
    if (auth.kind === "loopback") return { id: "owner", role: "owner" };
    return { id: `session:${auth.session.id}`, role: "admin" };
  }
  if (auth.kind === "session")
    return { id: `session:${auth.session.id}`, role: "member" };
  return { id: "member", role: "member" };
}

function fail(
  res: ServerResponse,
  json: RouteContext["json"],
  error: unknown,
): void {
  if (error instanceof LearningError) {
    json(res, error.status, {
      error: error.message,
      ...(error.errors ? { errors: error.errors } : {}),
    });
    return;
  }
  const status = (error as { status?: number }).status ?? 500;
  json(res, status, {
    error:
      error instanceof Error ? error.message : "The learning request failed.",
  });
}

async function body(
  ctx: RouteContext,
  maxBytes = 64 * 1024,
): Promise<Record<string, unknown>> {
  const value = await ctx.readBody(ctx.req, maxBytes);
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value))
    throw new LearningError(400, "Send a JSON object.");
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
  const normalized = normalizeLearningWorkspaceId(raw);
  if (!normalized) throw new LearningError(400, "Workspace id is not valid.");
  return normalized;
}

function optionalSource(
  payload: Record<string, unknown>,
  type: LearningSourceType,
  at: number,
): LearningSource {
  const source: LearningSource = { type, at };
  for (const key of [
    "agentName",
    "workerId",
    "channelId",
    "threadId",
    "messageId",
    "quote",
  ] as const) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) source[key] = value.trim();
  }
  return source;
}

export function createLearningRoutes(deps: LearningRoutesDeps): RouteHandler {
  const now = deps.now ?? Date.now;
  return async (ctx) => {
    const { path, method, res, auth } = ctx;
    if (path === "/api/internal/learning-tool" && method === "POST") {
      const manager = deps.learning();
      if (!manager) {
        ctx.json(res, 503, {
          error: "Learning is not available on this engine.",
        });
        return;
      }
      try {
        const payload = await body(ctx);
        const fromBotId =
          typeof payload.fromBotId === "string" ? payload.fromBotId.trim() : "";
        const fromThreadId =
          typeof payload.fromThreadId === "string"
            ? payload.fromThreadId.trim()
            : "";
        const bot = fromBotId ? deps.bot?.(fromBotId) : undefined;
        if (!bot) throw new LearningError(403, "Unknown sender bot.");
        if (
          deps.ownsThread &&
          fromThreadId &&
          !deps.ownsThread(bot.id, fromThreadId)
        ) {
          throw new LearningError(
            403,
            "Source conversation does not belong to sender.",
          );
        }
        const workspaceId = workspaceFrom(ctx, payload);
        const action = typeof payload.action === "string" ? payload.action : "";
        const sourceType: LearningSourceType =
          action === "remember" || action === "correct" ? "person" : "agent";
        const source = optionalSource(
          { ...payload, type: undefined, at: undefined },
          sourceType,
          now(),
        );
        source.agentName = bot.name.slice(0, 80);
        source.workerId = bot.id;
        if (fromThreadId) source.threadId = fromThreadId;
        const actor: LearningActor = { id: `agent:${bot.id}`, role: "member" };
        if (action === "search") {
          const query = typeof payload.query === "string" ? payload.query : "";
          const limit =
            typeof payload.limit === "number" && Number.isFinite(payload.limit)
              ? Math.trunc(payload.limit)
              : undefined;
          const result = manager.search(workspaceId, query, limit);
          ctx.json(res, 200, { ok: true, ...result });
          return;
        }
        if (action === "remember" || action === "correct") {
          const input: LearningInput = {
            kind:
              typeof payload.kind === "string"
                ? (payload.kind as LearningInput["kind"])
                : action === "correct"
                  ? "correction"
                  : "preference",
            title: typeof payload.title === "string" ? payload.title : "",
            text: typeof payload.text === "string" ? payload.text : "",
            scope:
              typeof payload.scope === "string"
                ? (payload.scope as LearningInput["scope"])
                : "workspace",
            correctsId:
              typeof payload.correctsId === "string"
                ? payload.correctsId
                : undefined,
          };
          if (action === "correct") {
            if (source.type === "person") source.type = "correction";
          }
          const memory = manager.create(workspaceId, input, actor, source);
          ctx.json(res, 201, {
            ok: true,
            memory,
            learning: manager.state(workspaceId),
            message: "Saved to learning.",
          });
          return;
        }
        if (action === "propose") {
          const input: LearningInput = {
            kind:
              typeof payload.kind === "string"
                ? (payload.kind as LearningInput["kind"])
                : "fact",
            title: typeof payload.title === "string" ? payload.title : "",
            text: typeof payload.text === "string" ? payload.text : "",
            scope: "workspace",
          };
          const memory = manager.propose(workspaceId, input, actor, source);
          ctx.json(res, 201, {
            ok: true,
            memory,
            learning: manager.state(workspaceId),
            message: "Proposal saved for the person to review.",
          });
          return;
        }
        throw new LearningError(
          400,
          "action must be search, remember, correct or propose.",
        );
      } catch (error) {
        fail(res, ctx.json, error);
      }
      return;
    }

    if (path !== "/api/learning" && !path.startsWith("/api/learning/"))
      return PASS;
    const manager = deps.learning();
    if (!manager) {
      ctx.json(res, 503, {
        error: "Learning is not available on this engine.",
      });
      return;
    }
    const actor = deps.actorFor ? deps.actorFor(auth) : actorFor(auth);
    const admin = actor.role === "owner" || actor.role === "admin";
    try {
      if (path === "/api/learning" || path === "/api/learning/") {
        if (method === "GET") {
          const workspaceId = workspaceFrom(ctx);
          ctx.json(res, 200, { learning: manager.state(workspaceId) });
          return;
        }
        if (method === "POST") {
          const payload = await body(ctx);
          const workspaceId = workspaceFrom(ctx, payload);
          const input: LearningInput = {
            kind: payload.kind as LearningInput["kind"],
            title: typeof payload.title === "string" ? payload.title : "",
            text: typeof payload.text === "string" ? payload.text : "",
            ...(payload.scope !== undefined
              ? { scope: payload.scope as LearningInput["scope"] }
              : {}),
            ...(typeof payload.correctsId === "string" &&
            payload.correctsId.trim()
              ? { correctsId: payload.correctsId.trim() }
              : {}),
          };
          const source = optionalSource(
            payload,
            input.correctsId ? "correction" : "person",
            now(),
          );
          const memory = manager.create(workspaceId, input, actor, source);
          ctx.json(res, 201, { memory, learning: manager.state(workspaceId) });
          return;
        }
        return PASS;
      }
      if (path === "/api/learning/crm" || path === "/api/learning/crm/") {
        if (method === "GET") {
          const workspaceId = workspaceFrom(ctx);
          const state = manager.state(workspaceId);
          ctx.json(res, 200, {
            crmSignals: state.crmSignals,
            learning: state,
          });
          return;
        }
        if (method !== "PUT" && method !== "PATCH" && method !== "POST") {
          return PASS;
        }
        if (!admin) {
          ctx.json(res, 403, {
            error: "Only an owner or admin can change CRM learning signals.",
          });
          return;
        }
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const state = manager.setCrmSignals(workspaceId, payload, actor);
        ctx.json(res, 200, { learning: state });
        return;
      }
      if (path === "/api/learning/master" || path === "/api/learning/master/") {
        if (method !== "PUT" && method !== "POST") return PASS;
        if (!admin) {
          ctx.json(res, 403, {
            error: "Only an owner or admin can change the learning switch.",
          });
          return;
        }
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        if (typeof payload.enabled !== "boolean")
          throw new LearningError(400, "enabled must be true or false.");
        ctx.json(res, 200, {
          learning: manager.setEnabled(workspaceId, payload.enabled, actor),
        });
        return;
      }
      if (path === "/api/learning/browse" || path === "/api/learning/browse/") {
        if (method !== "PUT" && method !== "POST") return PASS;
        if (!admin) {
          ctx.json(res, 403, {
            error: "Only an owner or admin can change the browse learning switch.",
          });
          return;
        }
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        if (typeof payload.enabled !== "boolean")
          throw new LearningError(400, "enabled must be true or false.");
        ctx.json(res, 200, {
          learning: manager.setBrowseEnabled(workspaceId, payload.enabled, actor),
        });
        return;
      }
      if (path === "/api/learning/export" || path === "/api/learning/export/") {
        if (method !== "GET") return PASS;
        const payload: Record<string, unknown> = {};
        const workspaceId = workspaceFrom(ctx, payload);
        const all =
          ctx.url.searchParams.get("all") === "1" ||
          ctx.url.searchParams.get("all") === "true";
        if (all && !admin) {
          ctx.json(res, 403, {
            error: "Only an owner or admin can export the whole organisation.",
          });
          return;
        }
        ctx.json(res, 200, manager.exportData(workspaceId, { all }));
        return;
      }
      if (
        path === "/api/learning/context" ||
        path === "/api/learning/context/"
      ) {
        if (method !== "POST") return PASS;
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const query =
          typeof payload.query === "string" ? payload.query : undefined;
        const turnId =
          typeof payload.turnId === "string" && payload.turnId.trim()
            ? payload.turnId.trim()
            : undefined;
        const messageId =
          typeof payload.messageId === "string" && payload.messageId.trim()
            ? payload.messageId.trim()
            : undefined;
        const selection = manager.contextForTurn(workspaceId, {
          query,
          turnId,
          messageId,
        });
        ctx.json(res, 200, {
          learningContext: selection,
          text: selection.text,
          memoryIds: selection.memoryIds,
          tokens: selection.tokens,
          bytes: selection.bytes,
          items: selection.items,
          hasMore: selection.hasMore,
        });
        return;
      }
      if (path === "/api/learning/search" || path === "/api/learning/search/") {
        if (method !== "GET") return PASS;
        const workspaceId = workspaceFrom(ctx);
        const query =
          ctx.url.searchParams.get("q") ??
          ctx.url.searchParams.get("query") ??
          "";
        const limitRaw = Number(ctx.url.searchParams.get("limit") ?? "");
        const limit =
          Number.isFinite(limitRaw) && limitRaw > 0
            ? Math.trunc(limitRaw)
            : undefined;
        ctx.json(res, 200, {
          search: manager.search(workspaceId, query, limit),
        });
        return;
      }
      if (path === "/api/learning/usage" || path === "/api/learning/usage/") {
        if (method !== "GET") return PASS;
        const workspaceId = workspaceFrom(ctx);
        const limitRaw = Number(ctx.url.searchParams.get("limit") ?? "");
        const limit =
          Number.isFinite(limitRaw) && limitRaw > 0
            ? Math.trunc(limitRaw)
            : undefined;
        ctx.json(res, 200, { usage: manager.usage(workspaceId, limit) });
        return;
      }
      if (
        path === "/api/learning/propose" ||
        path === "/api/learning/propose/"
      ) {
        if (method !== "POST") return PASS;
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const input: LearningInput = {
          kind: payload.kind as LearningInput["kind"],
          title: typeof payload.title === "string" ? payload.title : "",
          text: typeof payload.text === "string" ? payload.text : "",
          ...(payload.scope !== undefined
            ? { scope: payload.scope as LearningInput["scope"] }
            : {}),
        };
        const source = optionalSource(payload, "agent", now());
        const memory = manager.propose(workspaceId, input, actor, source);
        ctx.json(res, 201, { memory, learning: manager.state(workspaceId) });
        return;
      }
      const rest = path
        .slice("/api/learning/".length)
        .split("/")
        .filter(Boolean);
      const memoryId = rest[0] ?? "";
      if (!memoryId || !/^[A-Za-z0-9._:-]{1,128}$/.test(memoryId)) return PASS;
      if (rest.length === 1) {
        if (method === "PATCH") {
          const payload = await body(ctx);
          const workspaceId = workspaceFrom(ctx, payload);
          const memory = manager.update(
            workspaceId,
            memoryId,
            payload as LearningPatch,
            actor,
          );
          ctx.json(res, 200, { memory, learning: manager.state(workspaceId) });
          return;
        }
        if (method === "DELETE") {
          const payload = await body(ctx).catch(() => ({}));
          const workspaceId = workspaceFrom(ctx, payload);
          manager.remove(workspaceId, memoryId, actor);
          ctx.json(res, 200, { learning: manager.state(workspaceId) });
          return;
        }
        return PASS;
      }
      if (rest.length === 2 && rest[1] === "approve") {
        if (method !== "POST") return PASS;
        if (!admin) {
          ctx.json(res, 403, {
            error: "Only an owner or admin can approve a proposal.",
          });
          return;
        }
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        const memory = manager.approve(workspaceId, memoryId, actor);
        ctx.json(res, 200, { memory, learning: manager.state(workspaceId) });
        return;
      }
      if (rest.length === 2 && rest[1] === "dismiss") {
        if (method !== "POST") return PASS;
        if (!admin) {
          ctx.json(res, 403, {
            error: "Only an owner or admin can dismiss a proposal.",
          });
          return;
        }
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        manager.dismiss(workspaceId, memoryId, actor);
        ctx.json(res, 200, { learning: manager.state(workspaceId) });
        return;
      }
      return PASS;
    } catch (error) {
      fail(res, ctx.json, error);
    }
  };
}

export { actorFor, LEARNING_DEFAULT_WORKSPACE, isLearningWorkspaceId };
