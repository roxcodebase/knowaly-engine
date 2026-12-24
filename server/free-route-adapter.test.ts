import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  ModelCatalog,
  ProviderAdapter,
  ProviderInstance,
  RuntimeEvent,
  RuntimeEventListener,
  SendTurnInput,
} from "./contracts.ts";
import {
  createFreeRouteRouter,
  type FreeRouteRouterDeps,
} from "./free-route-adapter.ts";
import {
  FREE_ROUTES,
  FreeRouteUsage,
  freeRouteAllUsedText,
  freeRouteStatus,
} from "./free-routes.ts";
import { flushUsageLedger, readUsage } from "./usage-ledger.ts";
import { removeTempDir } from "./testing/cleanup.ts";

type Emit = (type: string, extra?: Record<string, unknown>) => void;
type Play = (emit: Emit) => void;

function fakeRaw(instanceId: string, driverKind: string, scripts: Play[]) {
  const listeners = new Set<RuntimeEventListener>();
  const sent: SendTurnInput[] = [];
  const adapter = {
    provider: driverKind,
    capabilities: { sessionModelSwitch: "in-session" },
    onEvent: (listener: RuntimeEventListener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sendTurn: async (input: SendTurnInput) => {
      sent.push(input);
      const turnId = `${instanceId}-turn-${sent.length}`;
      const play = scripts[sent.length - 1];
      const emit: Emit = (type, extra = {}) => {
        for (const listener of listeners) {
          listener({
            eventId: `${turnId}-${type}`,
            provider: driverKind,
            threadId: input.threadId,
            turnId,
            createdAt: "2026-12-24T00:00:00Z",
            type,
            ...extra,
          } as RuntimeEvent);
        }
      };
      setImmediate(() => play?.(emit));
      return { turnId };
    },
    interruptTurn: async () => {},
    respondToRequest: async () => ({ ok: true }),
    hasSession: () => false,
    stopAll: async () => {},
  } as unknown as ProviderAdapter;
  const models: ModelCatalog = {
    default:
      instanceId === "openrouter" ? "openrouter/free" : "openai/gpt-oss-120b",
    options: [],
  };
  const instance = {
    instanceId,
    driverKind,
    displayName: driverKind,
    enabled: true,
    models,
    adapter,
    snapshot: async () => ({
      state: "available" as const,
      authenticated: true,
    }),
    dispose: async () => {},
  } as unknown as ProviderInstance;
  return { instance, sent, adapter };
}

const fail =
  (status: string, reason: string): Play =>
  (emit) => {
    emit("turn.started");
    emit("runtime.error", {
      message: `${status} ${reason}`,
      text: `${status} ${reason}`,
      terminal: true,
    });
    emit("turn.completed", {
      ok: false,
      stopReason: `${status} ${reason}`,
      cost: null,
    });
  };
const answer =
  (text = "hello"): Play =>
  (emit) => {
    emit("turn.started");
    emit("item.completed", { itemType: "assistant_text", text });
    emit("turn.completed", { ok: true, cost: null });
  };

describe("free route adapter", () => {
  let dataDir: string;
  let openrouter: ReturnType<typeof fakeRaw>;
  let groq: ReturnType<typeof fakeRaw>;
  let notices: Array<{
    threadId?: string;
    text: string;
    kind: "switch" | "all_used";
  }>;
  let sleep: (ms: number) => Promise<void>;
  let keys: Record<string, boolean>;
  let enabled: boolean;
  let usage: FreeRouteUsage;
  let router: ReturnType<typeof createFreeRouteRouter>;

  const setup = (openrouterScripts: Play[], groqScripts: Play[]) => {
    openrouter = fakeRaw("openrouter", "openai-compat", openrouterScripts);
    groq = fakeRaw("groq", "groq", groqScripts);
    usage = new FreeRouteUsage({ dataDir });
    const deps: FreeRouteRouterDeps = {
      enabled: () => enabled,
      hasKey: (route) => keys[route.id] === true,
      routeInstance: (id) =>
        id === "openrouter"
          ? openrouter.instance
          : id === "groq"
            ? groq.instance
            : undefined,
      usage,
      notice: (threadId, text, kind) => {
        notices.push({ threadId, text, kind });
      },
      meta: (threadId) => ({ threadId, botId: "bot-1", botName: "Scout" }),
      stopped: () => false,
      retryDelayMs: () => 1,
      sleep,
    };
    router = createFreeRouteRouter(deps);
    return { wrapped: router.wrap(openrouter.instance), deps };
  };
  const cfg = () => ({
    freeRoutes: { enabled: true },
    openrouter: { key: "test" },
    groq: { key: "test" },
  });
  const input = (model = "openrouter/free"): SendTurnInput => ({
    threadId: "thread-1",
    botId: "bot-1",
    text: "hi",
    model,
    system: "You are Scout.",
  });
  const collect = (wrapped: ProviderInstance) => {
    const events: RuntimeEvent[] = [];
    wrapped.adapter.onEvent((event) => events.push(event));
    return events;
  };
  const settled = (events: RuntimeEvent[]) =>
    vi.waitFor(() =>
      expect(events.some((event) => event.type === "turn.completed")).toBe(
        true,
      ),
    );
  const attempts = async () => {
    await flushUsageLedger(dataDir);
    const rows = await usage.usedToday("openrouter");
    return rows;
  };

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "omb-free-routes-"));
    notices = [];
    sleep = vi.fn(async (_ms: number) => {}) as unknown as (
      ms: number,
    ) => Promise<void>;
    keys = { openrouter: true, groq: true };
    enabled = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await removeTempDir(dataDir);
  });

  it("lists the ordered free routes with official model ids", () => {
    expect(FREE_ROUTES.map((route) => route.id)).toEqual([
      "openrouter",
      "groq",
    ]);
    expect(FREE_ROUTES[0]).toMatchObject({
      provider: "OpenRouter",
      endpoint: "https://openrouter.ai/api/v1/chat/completions",
      modelId: "openrouter/free",
      dailyLimit: 50,
      needsKey: true,
    });
    expect(FREE_ROUTES[1]).toMatchObject({
      provider: "Groq",
      endpoint: "https://api.groq.com/openai/v1/chat/completions",
      modelId: "openai/gpt-oss-120b",
      dailyLimit: 100,
      needsKey: true,
    });
  });

  it("tries OpenRouter first, switches on a 429 to Groq, shows the plain message and counts both attempts", async () => {
    const { wrapped } = setup(
      [fail("429", "rate limit")],
      [answer("from groq")],
    );
    const events = collect(wrapped);
    const sent = await wrapped.adapter.sendTurn(input());
    expect(sent.turnId).toBe("openrouter-turn-1");
    await settled(events);

    expect(openrouter.sent.map((turn) => turn.model)).toEqual([
      "openrouter/free",
    ]);
    expect(groq.sent.map((turn) => turn.model)).toEqual([
      "openai/gpt-oss-120b",
    ]);
    expect(notices).toEqual([
      {
        threadId: "thread-1",
        text: "Free limit reached on OpenRouter, switched to Groq.",
        kind: "switch",
      },
    ]);
    // One shown turn with the outer provider, no duplicate turn.started from Groq.
    expect(
      events.filter((event) => event.type === "turn.started"),
    ).toHaveLength(1);
    expect(
      events.filter((event) => event.provider !== "openai-compat"),
    ).toEqual([]);
    expect(
      events.some((event) => event.type === "turn.completed" && event.ok),
    ).toBe(true);
    expect(
      events.some(
        (event) =>
          event.type === "item.completed" &&
          (event as unknown as { text?: unknown }).text === "from groq",
      ),
    ).toBe(true);

    expect(await attempts()).toBe(1);
    expect(await usage.usedToday("groq")).toBe(1);
    const status = await freeRouteStatus({ dataDir, cfg: cfg() });
    expect(status.routes.map((route) => [route.id, route.usedToday])).toEqual([
      ["openrouter", 1],
      ["groq", 1],
    ]);
    expect(status.lastAnswered?.provider).toBe("Groq");
    expect(status.lastSwitch).toMatchObject({
      from: "OpenRouter",
      to: "Groq",
      reason: "rate_limit",
    });
  });

  it("skips a route with no key and says why it switched", async () => {
    keys = { openrouter: false, groq: true };
    const { wrapped } = setup([], [answer()]);
    const events = collect(wrapped);
    await wrapped.adapter.sendTurn(input());
    await settled(events);

    expect(openrouter.sent).toEqual([]);
    expect(groq.sent).toHaveLength(1);
    expect(notices).toEqual([
      {
        threadId: "thread-1",
        text: "OpenRouter is not set up for free use, switched to Groq.",
        kind: "switch",
      },
    ]);
  });

  it("retries a temporary server error once with a short wait, then moves on", async () => {
    const { wrapped } = setup(
      [fail("503", "service unavailable"), fail("502", "bad gateway")],
      [answer()],
    );
    const events = collect(wrapped);
    await wrapped.adapter.sendTurn(input());
    await settled(events);

    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(1);
    expect(openrouter.sent).toHaveLength(2);
    expect(groq.sent).toHaveLength(1);
    expect(notices).toEqual([
      {
        threadId: "thread-1",
        text: "OpenRouter had a temporary server error, switched to Groq.",
        kind: "switch",
      },
    ]);
    expect(
      events.some((event) => event.type === "turn.completed" && event.ok),
    ).toBe(true);
  });

  it("stops with a plain all-routes-used message when every free route is used up, without touching a paid provider", async () => {
    const { wrapped } = setup(
      [fail("429", "rate limit")],
      [fail("429", "rate limit")],
    );
    const events = collect(wrapped);
    // A paid model on the same wrapper would delegate raw; this turn names the free route model.
    await wrapped.adapter.sendTurn(input());
    await settled(events);

    expect(openrouter.sent).toHaveLength(1);
    expect(groq.sent).toHaveLength(1);
    expect(notices.map((notice) => notice.kind)).toEqual([
      "switch",
      "all_used",
    ]);
    expect(notices[1]!.text).toBe(freeRouteAllUsedText());
    expect(
      events.some(
        (event) =>
          event.type === "runtime.error" &&
          String(event.text) === freeRouteAllUsedText(),
      ),
    ).toBe(true);
    const completed = events.find((event) => event.type === "turn.completed");
    expect(completed).toMatchObject({
      ok: false,
      stopReason: freeRouteAllUsedText(),
    });
  });

  it("stops cleanly before any call when no free route has a key", async () => {
    keys = { openrouter: false, groq: false };
    const { wrapped } = setup([], []);
    await expect(wrapped.adapter.sendTurn(input())).rejects.toThrow(
      freeRouteAllUsedText(),
    );
    expect(openrouter.sent).toEqual([]);
    expect(groq.sent).toEqual([]);
    expect(notices).toEqual([
      { threadId: "thread-1", text: freeRouteAllUsedText(), kind: "all_used" },
    ]);
  });

  it("leaves paid models and free automatic mode off untouched", async () => {
    const { wrapped } = setup([answer()], []);
    const events = collect(wrapped);
    await wrapped.adapter.sendTurn({
      ...input("anthropic/claude-sonnet"),
      model: "anthropic/claude-sonnet",
    });
    await settled(events);
    expect(openrouter.sent.map((turn) => turn.model)).toEqual([
      "anthropic/claude-sonnet",
    ]);
    expect(groq.sent).toEqual([]);

    enabled = false;
    const { wrapped: off } = setup([answer()], []);
    const offEvents = collect(off);
    await off.adapter.sendTurn(input());
    await settled(offEvents);
    expect(openrouter.sent.map((turn) => turn.model)).toEqual([
      "openrouter/free",
    ]);
    expect(groq.sent).toEqual([]);
    expect(notices).toEqual([]);
  });

  it("tracks today's attempts on the existing usage ledger and hides them from normal usage rows", async () => {
    const { wrapped } = setup([answer()], []);
    const events = collect(wrapped);
    await wrapped.adapter.sendTurn(input());
    await settled(events);
    await flushUsageLedger(dataDir);
    const now = new Date();
    const range = {
      from: new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      ),
      to: new Date(now.getTime() + 60_000),
    };
    expect(
      readUsage(dataDir, range, { includeFreeRouteAttempts: true }),
    ).toHaveLength(1);
    expect(readUsage(dataDir, range)).toEqual([]);
    expect(await usage.usedToday("openrouter")).toBe(1);
  });
});
