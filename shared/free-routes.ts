// The one ordered list of free automatic providers. All bots (workers, agents and Bestie) fall through these entries
// in order. A free route never falls through to a paid provider: a paid provider runs only when the person added a key
// or picked it. Model ids, endpoints and limits come from the providers' official documentation (checked 2026-12-24):
// - OpenCode (https://opencode.ai): Zen's free models answer only from inside the official OpenCode tool (direct API
//   calls get HTTP 403), so the app downloads a pinned official OpenCode release, verifies its SHA-256, and runs
//   `opencode acp` locally on the person's own machine. The free model list below was checked against
//   https://opencode.ai/zen/v1/models on 2026-12-24; ids no longer offered are ignored. OpenCode controls its free tier
//   and can change it at any time. Free models need no sign-in.
// - OpenRouter free models and Free Models Router: https://openrouter.ai/docs/guides/routing/routers/free-router
//   Limits (20 requests a minute; 50 requests a day under 10 all-time credits, 1000 a day at 10 or more credits):
//   https://openrouter.ai/docs/api_reference/limits . The `openrouter/free` router sends a request to a free model only,
//   so it never bills a paid model. OpenRouter terms permit use in our own app: https://openrouter.ai/terms
// - Groq Free plan (openai/gpt-oss-120b: 10 requests a minute, 100 a day, 8K tokens a minute, 200K tokens a day):
//   https://console.groq.com/docs/rate-limits . Groq services agreement permits use in customer apps.

export type FreeRouteId = "opencode" | "openrouter" | "groq";

export type FreeRouteFailureKind =
  | "rate_limit"
  | "quota"
  | "no_key"
  | "server"
  | "other";

/** Free model ids OpenCode offers through its own tool on 2026-12-24 (all listed at zero cost in its live catalog). */
export const OPENCODE_FREE_MODELS: readonly string[] = [
  "opencode/big-pickle",
  "opencode/mimo-v2.6-flash-free",
  "opencode/deepseek-v4.1-flash-free",
  "opencode/iceman-free",
  "opencode/nemotron-3.5-super-vl-free",
  "opencode/nemotron-3.5-lightning-free",
  "opencode/hy4-flash-free",
  "opencode/muse-ember-1.1-free",
  "opencode/flint-v1.1-free",
  "opencode/jev-1.13-free",
];

/** One free provider in the ordered list. Change this list to change the order or add a route. */
export interface FreeRoute {
  id: FreeRouteId;
  provider: string;
  /** The chat completions endpoint the route calls, or where a local tool runs. */
  endpoint: string;
  modelId: string;
  /** Requests a day allowed on the free plan; null means no local cap (the provider controls the limit). */
  dailyLimit: number | null;
  needsKey: boolean;
  /** Environment or config key names that satisfy the route. */
  keyEnv: readonly string[];
  /** The built-in engine instance the route turns through. */
  instanceId: string;
  /** Plain words for the daily limit or free-tier note, shown in Settings. */
  limitNote: string;
  /** Where a person gets a free key. */
  keyUrl: string;
  /** Official limits documentation. */
  docsUrl: string;
  /** True for a route that runs a downloaded local tool instead of an HTTP API. */
  localTool?: true;
  /** Free model ids shown in Settings for a local-tool route. */
  freeModels?: readonly string[];
}

/** Ordered: local OpenCode first, then OpenRouter, then Groq. */
export const FREE_ROUTES: readonly FreeRoute[] = [
  {
    id: "opencode",
    provider: "OpenCode",
    endpoint: "Local tool (opencode acp)",
    modelId: OPENCODE_FREE_MODELS[0]!,
    dailyLimit: null,
    needsKey: false,
    keyEnv: [],
    instanceId: "opencodeGo",
    limitNote: "Free models are set by OpenCode and can change at any time",
    keyUrl: "https://opencode.ai/docs/",
    docsUrl: "https://opencode.ai/docs/zen/",
    localTool: true,
    freeModels: OPENCODE_FREE_MODELS,
  },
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
  if (route.id === "opencode")
    return model === route.modelId || (route.freeModels?.includes(model) ?? false);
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
