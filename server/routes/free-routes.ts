import type { AppConfig } from "../config.ts";
import { freeRouteStatus } from "../free-routes.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface FreeRouteRouteDeps {
  dataDir: string;
  cfg: () => Pick<
    AppConfig,
    "freeRoutes" | "groq" | "openrouter" | "instances"
  >;
  now?: () => Date;
  /** Actions for the local OpenCode tool (first free route). */
  openCode?: {
    install(): Promise<void>;
    remove(): Promise<void>;
    changed?(): void;
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Today's free route usage, limits and the last answer/switch, for Settings → AI → Providers. */
export function createFreeRouteRoutes(deps: FreeRouteRouteDeps): RouteHandler {
  const status = () =>
    freeRouteStatus({
      dataDir: deps.dataDir,
      cfg: deps.cfg(),
      now: deps.now?.(),
    });
  return async ({ req, res, path, method, json }) => {
    if (method === "GET" && path === "/api/free-routes") {
      res.setHeader("cache-control", "no-store");
      return json(res, 200, await status());
    }
    const openCodeAction =
      /^\/api\/free-routes\/opencode\/(install|update|retry|remove)$/.exec(path);
    if (method === "POST" && openCodeAction) {
      if (!deps.openCode) {
        return json(res, 404, { error: "Local OpenCode is not available on this server." });
      }
      if (
        !String(req.headers["content-type"] ?? "")
          .toLowerCase()
          .startsWith("application/json")
      ) {
        return json(res, 415, { error: "content-type must be application/json" });
      }
      res.setHeader("cache-control", "no-store");
      try {
        if (openCodeAction[1] === "remove") await deps.openCode.remove();
        else await deps.openCode.install();
        deps.openCode.changed?.();
        return json(res, 200, await status());
      } catch (error) {
        return json(res, 500, { error: errorText(error) });
      }
    }
    return PASS;
  };
}
