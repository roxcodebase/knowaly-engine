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
}

/** Today's free route usage, limits and the last answer/switch, for Settings → AI → Providers. */
export function createFreeRouteRoutes(deps: FreeRouteRouteDeps): RouteHandler {
  return async ({ res, path, method, json }) => {
    if (!(method === "GET" && path === "/api/free-routes")) return PASS;
    res.setHeader("cache-control", "no-store");
    return json(
      res,
      200,
      await freeRouteStatus({
        dataDir: deps.dataDir,
        cfg: deps.cfg(),
        now: deps.now?.(),
      }),
    );
  };
}
