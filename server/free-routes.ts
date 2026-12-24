// Free automatic providers: the ordered route list (shared/free-routes.ts), failure classification, plain messages,
// usage counting on the existing usage ledger, and the status the Settings page reads.
import type { InstanceConfigMap } from "./contracts.ts";
import type { AppConfig } from "./config.ts";
import { openCodeToolStatus, type OpenCodeToolStatus } from "./opencode-tool.ts";
import {
  FREE_ROUTES,
  type FreeRoute,
  type FreeRouteAttemptRecord,
  type FreeRouteFailureKind,
  type FreeRouteId,
} from "../shared/free-routes.ts";
import {
  appendUsage,
  flushUsageLedger,
  readUsage,
  type UsageRow,
} from "./usage-ledger.ts";

export { FREE_ROUTES };
export type {
  FreeRoute,
  FreeRouteAttemptRecord,
  FreeRouteFailureKind,
  FreeRouteId,
  OpenCodeToolStatus,
};

/** Free automatic mode is on unless the person turned it off. */
export function freeRoutesEnabled(cfg: {
  freeRoutes?: { enabled?: boolean };
}): boolean {
  return cfg.freeRoutes?.enabled !== false;
}

function configuredKey(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** True when the person has a key for this free route, from the environment, the config section or the instance. */
export function freeRouteHasKey(
  cfg: Pick<AppConfig, "groq" | "openrouter" | "instances">,
  route: FreeRoute,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  // Local OpenCode needs no key: its free models need no sign-in.
  if (route.id === "opencode") return true;
  for (const name of route.keyEnv) if (configuredKey(env[name])) return true;
  const entry = cfg.instances?.[route.instanceId];
  const environment = entry?.environment;
  if (environment)
    for (const name of route.keyEnv)
      if (configuredKey(environment[name])) return true;
  const instanceConfig =
    entry?.config &&
    typeof entry.config === "object" &&
    !Array.isArray(entry.config)
      ? (entry.config as { apiKey?: unknown; key?: unknown })
      : undefined;
  if (route.id === "openrouter") {
    return (
      configuredKey(cfg.openrouter?.key) ||
      configuredKey(instanceConfig?.key) ||
      configuredKey(instanceConfig?.apiKey)
    );
  }
  return (
    configuredKey(cfg.groq?.key) ||
    configuredKey(instanceConfig?.key) ||
    configuredKey(instanceConfig?.apiKey)
  );
}

/** Classify a provider failure into the free-route decisions: next route, one server retry, or stop. */
export function classifyFreeRouteFailure(
  message: string | null | undefined,
): FreeRouteFailureKind {
  const text = (message ?? "").toLowerCase();
  if (!text.trim()) return "other";
  // 429 is a rate limit, whether the text also mentions tokens or a daily limit.
  if (
    /\b429\b|rate.?limit|too many requests|requests per (?:minute|day)|tokens per (?:minute|day)/i.test(
      text,
    )
  )
    return "rate_limit";
  if (
    /\b401\b|\b403\b|unauthori[sz]ed|forbidden|invalid api key|missing api key|no api key|no .*api key|api key.*(?:missing|required|invalid)|save a .*key|not signed in|not installed|no download for this computer|did not match its checksum|download failed|could not install|couldn't install|could not be installed|couldn't be installed/i.test(
      text,
    )
  )
    return "no_key";
  if (
    /\b402\b|payment required|insufficient (?:credit|credits|funds|balance|quota)|credit balance|out of credits|usage limit|daily limit|\bquota\b|exceeded.*limit|limit reached/i.test(
      text,
    )
  )
    return "quota";
  if (
    /\b5\d\d\b|server error|internal server error|bad gateway|service unavailable|gateway timeout|overloaded|capacity|temporar(?:il)?y unavailable|timed? out|timeout|connection reset|connection refused|econn(?:reset|refused|aborted)|fetch failed|network error|socket hang up|stream (?:cut|disconnected|truncated)/i.test(
      text,
    )
  )
    return "server";
  return "other";
}

/** Plain chat message for a switch between free routes. */
export function freeRouteSwitchText(
  from: Pick<FreeRoute, "provider">,
  to: Pick<FreeRoute, "provider">,
  reason: FreeRouteFailureKind,
): string {
  switch (reason) {
    case "rate_limit":
    case "quota":
      return `Free limit reached on ${from.provider}, switched to ${to.provider}.`;
    case "no_key":
      return `${from.provider} is not set up for free use, switched to ${to.provider}.`;
    case "server":
      return `${from.provider} had a temporary server error, switched to ${to.provider}.`;
    default:
      return `${from.provider} could not answer, switched to ${to.provider}.`;
  }
}

/** Plain chat message when every free route is done for the day. */
export function freeRouteAllUsedText(): string {
  return "All free providers are used up for today. Add your own API key in Settings → AI → Providers, or top up your provider account to keep going.";
}

/** Every free route is used up: never let a backup or automatic-recovery path move this turn to a paid provider. */
export class FreeRoutesUsedUpError extends Error {
  constructor(message = freeRouteAllUsedText()) {
    super(message);
    this.name = "FreeRoutesUsedUpError";
  }
}

export interface FreeRouteAttemptMeta {
  threadId?: string;
  botId?: string;
  botName?: string;
  trigger?: UsageRow["trigger"];
}

function dayRange(now: Date): { from: Date; to: Date } {
  return {
    from: new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    ),
    to: now,
  };
}

function attemptRows(dataDir: string, now: Date): UsageRow[] {
  return readUsage(dataDir, dayRange(now), {
    includeFreeRouteAttempts: true,
  }).filter(
    (row) => row.freeRouteAttempt === true && row.freeRoute !== undefined,
  );
}

/** Counts today's free route attempts in one process and writes each attempt to the existing usage ledger. */
export class FreeRouteUsage {
  private readonly dataDir: string;
  private readonly now: () => Date;
  private loadedDay = "";
  private counts: Record<string, number> = {};
  private loading: { day: string; promise: Promise<void> } | undefined;

  constructor(options: { dataDir: string; now?: () => Date }) {
    this.dataDir = options.dataDir;
    this.now = options.now ?? (() => new Date());
  }

  private async ensureDay(): Promise<void> {
    const day = this.now().toISOString().slice(0, 10);
    if (this.loadedDay === day) return;
    if (this.loading?.day !== day) {
      const promise = (async () => {
        await flushUsageLedger(this.dataDir);
        const counts: Record<string, number> = {};
        for (const row of attemptRows(this.dataDir, this.now())) {
          const id = row.freeRoute?.routeId;
          if (id) counts[id] = (counts[id] ?? 0) + 1;
        }
        this.counts = counts;
        this.loadedDay = day;
      })();
      this.loading = { day, promise };
    }
    await this.loading.promise;
  }

  /** Today's attempts for one route, including attempts started earlier in this process. */
  async usedToday(routeId: FreeRouteId): Promise<number> {
    await this.ensureDay();
    return this.counts[routeId] ?? 0;
  }

  /** Reserve one attempt if the route has room today. Returns false when today's limit is reached. */
  async begin(route: FreeRoute): Promise<{ allowed: boolean; used: number }> {
    await this.ensureDay();
    const used = this.counts[route.id] ?? 0;
    if (route.dailyLimit !== null && used >= route.dailyLimit) return { allowed: false, used };
    this.counts[route.id] = used + 1;
    return { allowed: true, used: used + 1 };
  }

  /** Write the attempt bookkeeping row to the existing usage ledger. */
  async record(
    route: FreeRoute,
    outcome: FreeRouteAttemptRecord["outcome"],
    reason: FreeRouteFailureKind | undefined,
    switchedTo: FreeRoute | undefined,
    meta: FreeRouteAttemptMeta = {},
  ): Promise<void> {
    const at = this.now().toISOString();
    const freeRoute: FreeRouteAttemptRecord = {
      routeId: route.id,
      provider: route.provider,
      modelId: route.modelId,
      outcome,
      ...(reason ? { reason } : {}),
      ...(switchedTo ? { switchedTo: switchedTo.id } : {}),
    };
    await appendUsage(this.dataDir, {
      at,
      botId: meta.botId ?? "free-routes",
      botName: meta.botName ?? "",
      threadId: meta.threadId ?? "",
      instanceId: route.instanceId,
      driverKind: "free-route",
      model: route.modelId,
      input: 0,
      output: 0,
      costUsd: 0,
      trigger: meta.trigger ?? { kind: "owner" },
      freeRouteAttempt: true,
      freeRoute,
    });
  }
}

export interface FreeRouteView {
  id: FreeRouteId;
  provider: string;
  endpoint: string;
  modelId: string;
  dailyLimit: number | null;
  needsKey: boolean;
  hasKey: boolean;
  usedToday: number;
  available: boolean;
  limitNote: string;
  keyUrl: string;
  docsUrl: string;
  /** Present for a local-tool route such as OpenCode: pinned version, install state, free models. */
  localTool?: OpenCodeToolStatus;
  freeModels?: readonly string[];
}

export interface FreeRouteStatus {
  enabled: boolean;
  routes: FreeRouteView[];
  lastAnswered?: { routeId: FreeRouteId; provider: string; at?: string };
  lastSwitch?: {
    fromId: FreeRouteId;
    from: string;
    toId?: FreeRouteId;
    to: string;
    reason: FreeRouteFailureKind;
    at?: string;
  };
}

/** Today's usage and the last answer/switch, read from the usage ledger for Settings. */
export async function freeRouteStatus(options: {
  dataDir: string;
  cfg: Pick<AppConfig, "freeRoutes" | "groq" | "openrouter" | "instances">;
  now?: Date;
}): Promise<FreeRouteStatus> {
  const now = options.now ?? new Date();
  await flushUsageLedger(options.dataDir);
  const rows = attemptRows(options.dataDir, now);
  const counts = new Map<FreeRouteId, number>();
  for (const row of rows) {
    const id = row.freeRoute?.routeId;
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const enabled = freeRoutesEnabled(options.cfg);
  const routes: FreeRouteView[] = FREE_ROUTES.map((route) => {
    const hasKey = route.needsKey ? freeRouteHasKey(options.cfg, route) : true;
    const instanceEnabled =
      options.cfg.instances?.[route.instanceId]?.enabled !== false;
    const usedToday = counts.get(route.id) ?? 0;
    const localTool = route.localTool
      ? openCodeToolStatus(options.dataDir)
      : undefined;
    return {
      id: route.id,
      provider: route.provider,
      endpoint: route.endpoint,
      modelId: route.modelId,
      dailyLimit: route.dailyLimit,
      needsKey: route.needsKey,
      hasKey,
      usedToday,
      available:
        enabled &&
        instanceEnabled &&
        (!route.needsKey || hasKey) &&
        (route.dailyLimit === null || usedToday < route.dailyLimit) &&
        (!localTool ||
          (localTool.availableForPlatform && localTool.state !== "downloading")),
      limitNote: route.limitNote,
      keyUrl: route.keyUrl,
      docsUrl: route.docsUrl,
      ...(localTool ? { localTool } : {}),
      ...(route.freeModels ? { freeModels: route.freeModels } : {}),
    };
  });
  const answered = rows.filter((row) => row.freeRoute?.outcome === "answered");
  const answeredRow = answered.at(-1);
  const switched = rows.filter(
    (row) =>
      row.freeRoute?.outcome === "failed" &&
      row.freeRoute.switchedTo !== undefined,
  );
  const switchRow = switched.at(-1);
  const routeById = (id: string | undefined) =>
    FREE_ROUTES.find((route) => route.id === id);
  let lastSwitch: FreeRouteStatus["lastSwitch"];
  if (switchRow?.freeRoute) {
    const from = routeById(switchRow.freeRoute.routeId);
    const to = routeById(switchRow.freeRoute.switchedTo);
    lastSwitch = {
      fromId: switchRow.freeRoute.routeId,
      from: from?.provider ?? switchRow.freeRoute.provider,
      ...(to
        ? { toId: to.id, to: to.provider }
        : { to: switchRow.freeRoute.switchedTo ?? "" }),
      reason: switchRow.freeRoute.reason ?? "other",
      at: switchRow.at,
    };
  } else if (answeredRow?.freeRoute) {
    // The local daily limit skipped an earlier route before the answering route: no 429 row was needed.
    const answerIndex = FREE_ROUTES.findIndex(
      (route) => route.id === answeredRow.freeRoute!.routeId,
    );
    const full = FREE_ROUTES.slice(0, Math.max(0, answerIndex)).find(
      (route) =>
        route.dailyLimit !== null &&
        (counts.get(route.id) ?? 0) >= route.dailyLimit,
    );
    if (full) {
      lastSwitch = {
        fromId: full.id,
        from: full.provider,
        toId: answeredRow.freeRoute.routeId,
        to:
          routeById(answeredRow.freeRoute.routeId)?.provider ??
          answeredRow.freeRoute.provider,
        reason: "quota",
        at: answeredRow.at,
      };
    }
  }
  const answeredRoute = routeById(answeredRow?.freeRoute?.routeId);
  return {
    enabled,
    routes,
    ...(answeredRow?.freeRoute
      ? {
          lastAnswered: {
            routeId: answeredRow.freeRoute.routeId,
            provider: answeredRoute?.provider ?? answeredRow.freeRoute.provider,
            at: answeredRow.at,
          },
        }
      : {}),
    ...(lastSwitch ? { lastSwitch } : {}),
  };
}

/** True when an openai-compat instance points at a local model server (the worker order checks local first). */
export function providerEntryIsLocal(
  entry: InstanceConfigMap[string] | undefined,
): boolean {
  if (!entry || entry.driver !== "openai-compat") return false;
  const config =
    entry.config &&
    typeof entry.config === "object" &&
    !Array.isArray(entry.config)
      ? (entry.config as { local?: unknown; url?: unknown })
      : undefined;
  if (config?.local === true) return true;
  if (typeof config?.url !== "string") return false;
  try {
    const host = new URL(config.url).hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "");
    return (
      host === "localhost" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host === "host.docker.internal" ||
      host.endsWith(".local") ||
      host.endsWith(".localhost") ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  } catch {
    return false;
  }
}

/** Default selection: local ready model first, then the first free route with a key and room today, else undefined. */
export async function pickFreeOrderDefault<
  T extends { instanceId: string; enabled?: boolean },
>(
  instances: readonly T[],
  options: {
    cfg: Pick<AppConfig, "freeRoutes" | "groq" | "openrouter" | "instances">;
    usage: FreeRouteUsage;
    local: (instanceId: string) => boolean;
    ready: (instance: T) => boolean;
    chooseLocal: (locals: readonly T[]) => {
      instanceId: string;
      model: string;
    };
  },
): Promise<{ instanceId: string; model: string } | undefined> {
  const local = instances.filter(
    (instance) =>
      instance.enabled !== false &&
      options.local(instance.instanceId) &&
      options.ready(instance),
  );
  if (local.length) {
    const picked = options.chooseLocal(local);
    if (picked.instanceId) return picked;
  }
  for (const route of FREE_ROUTES) {
    const instance = instances.find(
      (candidate) =>
        candidate.instanceId === route.instanceId &&
        candidate.enabled !== false,
    );
    if (!instance) continue;
    if (route.needsKey && !freeRouteHasKey(options.cfg, route)) continue;
    if (
      route.dailyLimit !== null &&
      (await options.usage.usedToday(route.id)) >= route.dailyLimit
    )
      continue;
    return { instanceId: route.instanceId, model: route.modelId };
  }
  return undefined;
}
