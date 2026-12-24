// The one ordered list of free automatic providers. All bots (workers, agents and Bestie) fall through these entries
// in order. A free route never falls through to a paid provider: a paid provider runs only when the person added a key
// or picked it. Model ids, endpoints and limits come from the providers' official documentation (checked 2026-12-24):
// - OpenRouter free models and Free Models Router: https://openrouter.ai/docs/guides/routing/routers/free-router
//   Limits (20 requests a minute; 50 requests a day under 10 all-time credits, 1000 a day at 10 or more credits):
//   https://openrouter.ai/docs/api_reference/limits . The `openrouter/free` router sends a request to a free model only,
//   so it never bills a paid model. OpenRouter terms permit use in our own app: https://openrouter.ai/terms
// - Groq Free plan (openai/gpt-oss-120b: 10 requests a minute, 100 a day, 8K tokens a minute, 200K tokens a day):
//   https://console.groq.com/docs/rate-limits . Groq services agreement permits use in customer apps.
// OpenCode is left out: its official docs say free-tier models answer only from inside OpenCode (other clients get HTTP
// 403, even with a key), so bundling its tool would be required and its terms do not clearly allow our code to call them.

export type FreeRouteId = "openrouter" | "groq";

export type FreeRouteFailureKind =
  | "rate_limit"
  | "quota"
  | "no_key"
  | "server"
  | "other";

/** One free provider in the ordered list. Change this list to change the order or add a route. */
export interface FreeRoute {
  id: FreeRouteId;
  provider: string;
  /** The chat completions endpoint the route calls. */
  endpoint: string;
  modelId: string;
  /** Requests a day allowed on the free plan. */
  dailyLimit: number;
  needsKey: boolean;
  /** Environment or config key names that satisfy the route. */
  keyEnv: readonly string[];
  /** The built-in engine instance the route turns through. */
  instanceId: string;
  /** Plain words for the daily limit, shown in Settings. */
  limitNote: string;
  /** Where a person gets a free key. */
  keyUrl: string;
  /** Official limits documentation. */
  docsUrl: string;
}

/** Ordered: OpenRouter first, then Groq. */
export const FREE_ROUTES: readonly FreeRoute[] = [
  {
    id: "openrouter",
    provider: "OpenRouter",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    modelId: "openrouter/free",
    dailyLimit: 50,
    needsKey: true,
    keyEnv: ["OMB_OPENROUTER_API_KEY"],
    instanceId: "openrouter",
    limitNote: "50 requests a day on the free tier (more at 10+ credits)",
    keyUrl: "https://openrouter.ai/keys",
    docsUrl: "https://openrouter.ai/docs/api_reference/limits",
  },
  {
    id: "groq",
    provider: "Groq",
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    modelId: "openai/gpt-oss-120b",
    dailyLimit: 100,
    needsKey: true,
    keyEnv: ["OMB_GROQ_API_KEY", "GROQ_API_KEY"],
    instanceId: "groq",
    limitNote: "100 requests a day on the Free plan",
    keyUrl: "https://console.groq.com/keys",
    docsUrl: "https://console.groq.com/docs/rate-limits",
  },
];

export function freeRouteForInstance(
  instanceId: string,
): FreeRoute | undefined {
  return FREE_ROUTES.find((route) => route.instanceId === instanceId);
}

/** True when a bot on this engine instance and model runs through the free automatic route list. */
export function isFreeRouteSelection(
  instanceId: string,
  model: string | undefined,
): boolean {
  const route = freeRouteForInstance(instanceId);
  if (!route || !model) return false;
  if (route.id === "openrouter")
    return model === route.modelId || model.endsWith(":free");
  return model === route.modelId;
}

/** A usage-ledger record of one free route attempt. Stored on the existing usage row under freeRoute. */
export interface FreeRouteAttemptRecord {
  routeId: FreeRouteId;
  provider: string;
  modelId: string;
  outcome: "answered" | "failed";
  reason?: FreeRouteFailureKind;
  /** The next route id when the turn switched after this attempt. */
  switchedTo?: string;
}
