import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  FREE_ROUTES,
  FreeRouteUsage,
  classifyFreeRouteFailure,
  freeRouteAllUsedText,
  freeRouteHasKey,
  freeRouteStatus,
  freeRouteSwitchText,
  freeRoutesEnabled,
  pickFreeOrderDefault,
  providerEntryIsLocal,
} from "./free-routes.ts";
import { flushUsageLedger } from "./usage-ledger.ts";
import { removeTempDir } from "./testing/cleanup.ts";

const opencode = FREE_ROUTES[0]!;
const openrouter = FREE_ROUTES[1]!;
const groq = FREE_ROUTES[2]!;

describe("free routes", () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "omb-free-routes-unit-"));
  });
  afterEach(async () => {
    await removeTempDir(dataDir);
  });

  it("classifies rate limits, quotas, missing keys and server errors", () => {
    expect(classifyFreeRouteFailure("429 Too Many Requests")).toBe(
      "rate_limit",
    );
    expect(classifyFreeRouteFailure("Rate limit exceeded, retry later")).toBe(
      "rate_limit",
    );
    expect(
      classifyFreeRouteFailure("402 Payment Required: insufficient credits"),
    ).toBe("quota");
    expect(classifyFreeRouteFailure("daily limit reached")).toBe("quota");
    expect(classifyFreeRouteFailure("401 Unauthorized: invalid API key")).toBe(
      "no_key",
    );
    expect(classifyFreeRouteFailure("Save a Groq API key in Settings")).toBe(
      "no_key",
    );
    expect(classifyFreeRouteFailure("503 Service Unavailable")).toBe("server");
    expect(classifyFreeRouteFailure("fetch failed")).toBe("server");
    expect(classifyFreeRouteFailure("something odd")).toBe("other");
  });

  it("orders local OpenCode first without a key and keeps a null daily limit", () => {
    expect(FREE_ROUTES.map((route) => route.id)).toEqual([
      "opencode",
      "openrouter",
      "groq",
    ]);
    expect(opencode).toMatchObject({
      provider: "OpenCode",
      modelId: "opencode/big-pickle",
      dailyLimit: null,
      needsKey: false,
      instanceId: "opencodeGo",
      localTool: true,
    });
    expect(opencode.freeModels).toHaveLength(10);
    expect(opencode.freeModels).toContain("opencode/jev-1.13-free");
    expect(freeRouteHasKey({}, opencode, {})).toBe(true);
  });

  it("uses plain words for switches and for all routes used up", () => {
    expect(freeRouteSwitchText(openrouter, groq, "rate_limit")).toBe(
      "Free limit reached on OpenRouter, switched to Groq.",
    );
    expect(freeRouteSwitchText(openrouter, groq, "quota")).toBe(
      "Free limit reached on OpenRouter, switched to Groq.",
    );
    expect(freeRouteSwitchText(openrouter, groq, "no_key")).toBe(
      "OpenRouter is not set up for free use, switched to Groq.",
    );
    expect(freeRouteSwitchText(openrouter, groq, "server")).toBe(
      "OpenRouter had a temporary server error, switched to Groq.",
    );
    expect(freeRouteAllUsedText()).toContain(
      "All free providers are used up for today.",
    );
    expect(freeRouteAllUsedText()).toContain("Add your own API key");
  });

  it("defaults free automatic mode on and finds keys from config, environment or the instance", () => {
    expect(freeRoutesEnabled({})).toBe(true);
    expect(freeRoutesEnabled({ freeRoutes: {} })).toBe(true);
    expect(freeRoutesEnabled({ freeRoutes: { enabled: false } })).toBe(false);
    expect(
      freeRouteHasKey({ openrouter: { key: "sk-or-test" } }, openrouter, {}),
    ).toBe(true);
    expect(freeRouteHasKey({ groq: { key: "gsk_test" } }, groq, {})).toBe(true);
    expect(
      freeRouteHasKey(
        {
          instances: {
            groq: { driver: "groq", environment: { GROQ_API_KEY: "gsk_env" } },
          },
        },
        groq,
        {},
      ),
    ).toBe(true);
    expect(
      freeRouteHasKey({}, openrouter, { OMB_OPENROUTER_API_KEY: "sk-or-env" }),
    ).toBe(true);
    expect(freeRouteHasKey({}, groq, { GROQ_API_KEY: "gsk_env" })).toBe(true);
    expect(freeRouteHasKey({}, groq, {})).toBe(false);
  });

  it("worker default order: a ready local model first, then the first usable free route", async () => {
    const usage = new FreeRouteUsage({ dataDir });
    const instances = [
      { instanceId: "openaiCompat", enabled: true },
      { instanceId: "openrouter", enabled: true },
      { instanceId: "groq", enabled: true },
    ];
    const cfg = {
      openrouter: { key: "sk-or-test" },
      groq: { key: "gsk_test" },
    };
    const localFirst = await pickFreeOrderDefault(instances, {
      cfg,
      usage,
      local: (id) => id === "openaiCompat",
      ready: () => true,
      chooseLocal: (locals) => ({
        instanceId: locals[0]!.instanceId,
        model: "qwen-local",
      }),
    });
    expect(localFirst).toEqual({
      instanceId: "openaiCompat",
      model: "qwen-local",
    });

    const openCodeFirst = await pickFreeOrderDefault(
      [{ instanceId: "opencodeGo", enabled: true }, ...instances],
      {
        cfg: { openrouter: { key: "sk-or-test" }, groq: { key: "gsk_test" } },
        usage,
        local: () => false,
        ready: () => true,
        chooseLocal: () => ({ instanceId: "", model: "" }),
      },
    );
    expect(openCodeFirst).toEqual({
      instanceId: "opencodeGo",
      model: "opencode/big-pickle",
    });

    const freeFirst = await pickFreeOrderDefault(instances, {
      cfg,
      usage,
      local: () => false,
      ready: () => true,
      chooseLocal: () => ({ instanceId: "", model: "" }),
    });
    expect(freeFirst).toEqual({
      instanceId: "openrouter",
      model: "openrouter/free",
    });

    const groqOnly = await pickFreeOrderDefault(instances, {
      cfg: { groq: { key: "gsk_test" } },
      usage,
      local: () => false,
      ready: () => true,
      chooseLocal: () => ({ instanceId: "", model: "" }),
    });
    expect(groqOnly).toEqual({
      instanceId: "groq",
      model: "openai/gpt-oss-120b",
    });

    const noKeys = await pickFreeOrderDefault(instances, {
      cfg: {},
      usage,
      local: () => false,
      ready: () => true,
      chooseLocal: () => ({ instanceId: "", model: "" }),
    });
    expect(noKeys).toBeUndefined();
  });

  it("skips a free route that reached today's limit", async () => {
    const usage = new FreeRouteUsage({ dataDir });
    for (let index = 0; index < (openrouter.dailyLimit ?? 0); index++) {
      const room = await usage.begin(openrouter);
      expect(room.allowed).toBe(true);
      await usage.record(openrouter, "answered", undefined, undefined, {
        threadId: `t-${index}`,
        botId: "b1",
      });
    }
    expect((await usage.begin(openrouter)).allowed).toBe(false);
    const picked = await pickFreeOrderDefault(
      [
        { instanceId: "openrouter", enabled: true },
        { instanceId: "groq", enabled: true },
      ],
      {
        cfg: { openrouter: { key: "sk-or-test" }, groq: { key: "gsk_test" } },
        usage,
        local: () => false,
        ready: () => true,
        chooseLocal: () => ({ instanceId: "", model: "" }),
      },
    );
    expect(picked).toEqual({
      instanceId: "groq",
      model: "openai/gpt-oss-120b",
    });

    const status = await freeRouteStatus({
      dataDir,
      cfg: { openrouter: { key: "sk-or-test" }, groq: { key: "gsk_test" } },
    });
    expect(status.routes[0]).toMatchObject({
      id: "opencode",
      usedToday: 0,
      available: true,
      localTool: { state: "missing", pinnedVersion: "2.6.7" },
    });
    expect(status.routes[1]).toMatchObject({
      id: "openrouter",
      usedToday: openrouter.dailyLimit,
      available: false,
    });
    expect(status.routes[2]).toMatchObject({
      id: "groq",
      usedToday: 0,
      available: true,
    });
  });

  it("recognizes local model server configs", () => {
    expect(
      providerEntryIsLocal({
        driver: "openai-compat",
        config: { url: "http://localhost:11434/v1" },
      }),
    ).toBe(true);
    expect(
      providerEntryIsLocal({
        driver: "openai-compat",
        config: { url: "http://192.168.1.9:1234/v1" },
      }),
    ).toBe(true);
    expect(
      providerEntryIsLocal({
        driver: "openai-compat",
        config: { url: "https://api.example.com/v1", local: true },
      }),
    ).toBe(true);
    expect(
      providerEntryIsLocal({
        driver: "openai-compat",
        config: { url: "https://openrouter.ai/api/v1" },
      }),
    ).toBe(false);
    expect(
      providerEntryIsLocal({
        driver: "groq",
        config: { url: "http://localhost:1" },
      }),
    ).toBe(false);
  });

  it("records usage today on the existing usage ledger, ready for the Settings status route", async () => {
    const usage = new FreeRouteUsage({ dataDir });
    const room = await usage.begin(openrouter);
    expect(room).toEqual({ allowed: true, used: 1 });
    await usage.record(openrouter, "failed", "rate_limit", groq, {
      threadId: "t1",
      botId: "b1",
      botName: "Scout",
      trigger: { kind: "owner" },
    });
    await usage.record(groq, "answered", undefined, undefined, {
      threadId: "t1",
      botId: "b1",
      botName: "Scout",
      trigger: { kind: "owner" },
    });
    await flushUsageLedger(dataDir);
    const status = await freeRouteStatus({
      dataDir,
      cfg: { openrouter: { key: "test" }, groq: { key: "test" } },
    });
    expect(status.enabled).toBe(true);
    expect(
      status.routes.map((route) => [route.id, route.usedToday, route.hasKey]),
    ).toEqual([
      ["opencode", 0, true],
      ["openrouter", 1, true],
      ["groq", 1, true],
    ]);
    expect(status.lastAnswered).toMatchObject({
      routeId: "groq",
      provider: "Groq",
    });
    expect(status.lastSwitch).toMatchObject({
      from: "OpenRouter",
      to: "Groq",
      reason: "rate_limit",
    });
  });
});
