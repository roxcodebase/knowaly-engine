import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import {
  afterQuietHours,
  coerceProactivityPolicy,
  defaultProactivityLedger,
  defaultProactivityPolicy,
  isQuietHours,
  nextProactivitySlot,
  parseProactiveResult,
  proactivityGate,
  proactivityPrompt,
  recordProactivityUsage,
  validateProactivityPolicy,
  type ProactivityPolicy,
} from "../shared/proactivity.ts";
import { nextDueOf, wakeHoldOf } from "./routine-due.ts";
import { ProactivityManager } from "./proactivity.ts";
import { createProactivityRoutes } from "./routes/proactivity.ts";
import { RoutineManager, type Routine, type RoutineInput, type RoutineRun } from "./routines.ts";
import type { BotRecord } from "./store.ts";
import type { RequestAuth } from "./request-auth.ts";
import { PASS, type RouteContext } from "./routes/pass.ts";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 23, 12, 0);

function enabledPolicy(overrides: Partial<ProactivityPolicy> = {}): ProactivityPolicy {
  return {
    ...defaultProactivityPolicy(),
    enabled: true,
    actions: {
      ideas: true,
      askingForIdeas: false,
      questions: false,
      nextSteps: false,
    },
    ...overrides,
  };
}

describe("proactivity policy", () => {
  it("defaults every existing component off, with quiet hours, caps and cadence", () => {
    const policy = defaultProactivityPolicy();
    expect(policy.enabled).toBe(false);
    expect(policy.actions).toEqual({
      ideas: false,
      askingForIdeas: false,
      questions: false,
      nextSteps: false,
    });
    expect(policy.quietHours).toEqual({ start: "22:00", end: "08:00" });
    expect(policy.maxMessagesPerDay).toBe(4);
    expect(policy.maxQuestionsPerDay).toBe(1);
    expect(policy.cadenceMinutes).toBe(120);
    expect(policy.topics).toEqual([]);
  });

  it("validates fields with actionable errors", () => {
    expect(validateProactivityPolicy(null).ok).toBe(false);
    const bad = validateProactivityPolicy({
      enabled: "yes",
      actions: { ideas: true, askingForIdeas: "no" },
      quietHours: { start: "25:00", end: "08:00" },
      maxMessagesPerDay: 0,
      maxQuestionsPerDay: -1,
      cadenceMinutes: 5,
      topics: ["ok", 4],
    });
    expect(bad.ok).toBe(false);
    if (bad.ok) throw new Error("expected errors");
    expect(Object.keys(bad.errors)).toEqual(
      expect.arrayContaining([
        "enabled",
        "actions.askingForIdeas",
        "quietHours.start",
        "maxMessagesPerDay",
        "maxQuestionsPerDay",
        "cadenceMinutes",
        "topics",
      ]),
    );
  });

  it("coerces stored values into a safe policy", () => {
    const policy = coerceProactivityPolicy({
      enabled: true,
      actions: { ideas: true, unknown: true },
      quietHours: { start: "23:00", end: "bad" },
      maxMessagesPerDay: 999,
      cadenceMinutes: "fast",
      topics: ["  Work  ", "work", 4, "x".repeat(300)],
    });
    expect(policy.enabled).toBe(true);
    expect(policy.actions.questions).toBe(false);
    expect(policy.quietHours).toEqual({ start: "23:00", end: "08:00" });
    expect(policy.maxMessagesPerDay).toBe(50);
    expect(policy.cadenceMinutes).toBe(120);
    expect(policy.topics).toEqual(["Work", "x".repeat(200)]);
  });

  it("handles wrapping quiet hours and moves the next slot out of them", () => {
    const quiet = { start: "22:00", end: "08:00" };
    expect(isQuietHours(quiet, Date.UTC(2026, 11, 23, 23, 0), "UTC")).toBe(true);
    expect(isQuietHours(quiet, Date.UTC(2026, 11, 23, 7, 59), "UTC")).toBe(true);
    expect(isQuietHours(quiet, Date.UTC(2026, 11, 23, 8, 0), "UTC")).toBe(false);
    expect(isQuietHours(quiet, Date.UTC(2026, 11, 23, 12, 0), "UTC")).toBe(false);
    const quietAt = Date.UTC(2026, 11, 23, 23, 30);
    expect(afterQuietHours(quiet, quietAt, "UTC")).toBe(Date.UTC(2026, 11, 24, 8, 0));
    const policy = enabledPolicy({ quietHours: quiet, cadenceMinutes: 120 });
    expect(nextProactivitySlot(policy, Date.UTC(2026, 11, 23, 21, 0), "UTC")).toBe(
      Date.UTC(2026, 11, 24, 8, 0),
    );
  });

  it("gates off, quiet hours, actions and daily caps", () => {
    const quiet = enabledPolicy({
      quietHours: { start: "22:00", end: "08:00" },
    });
    const off = proactivityGate(defaultProactivityPolicy(), { now: NOW, timeZone: "UTC" });
    expect(off).toMatchObject({ allowed: false, reason: "off" });
    const noActions = proactivityGate(
      { ...enabledPolicy(), actions: { ideas: false, askingForIdeas: false, questions: false, nextSteps: false } },
      { now: NOW, timeZone: "UTC" },
    );
    expect(noActions).toMatchObject({ allowed: false, reason: "no-actions" });
    const night = proactivityGate(quiet, {
      now: Date.UTC(2026, 11, 23, 23, 0),
      timeZone: "UTC",
    });
    expect(night.allowed).toBe(false);
    expect(night.reason).toBe("quiet-hours");
    expect(night.nextAllowedAt).toBe(Date.UTC(2026, 11, 24, 8, 0));
    expect(
      proactivityGate(quiet, { now: Date.UTC(2026, 11, 23, 23, 0), timeZone: "UTC", manual: true })
        .allowed,
    ).toBe(true);
    const capped = proactivityGate(quiet, {
      now: NOW,
      timeZone: "UTC",
      usage: { day: "2026-12-23", messages: 4, questions: 0 },
    });
    expect(capped).toMatchObject({ allowed: false, reason: "message-cap" });
    const questionsOnly = enabledPolicy({
      actions: { ideas: false, askingForIdeas: false, questions: true, nextSteps: false },
    });
    const questionCapped = proactivityGate(questionsOnly, {
      now: NOW,
      timeZone: "UTC",
      usage: { day: "2026-12-23", messages: 1, questions: 1 },
    });
    expect(questionCapped).toMatchObject({ allowed: false, reason: "question-cap" });
    const paused = proactivityGate(quiet, { now: NOW, timeZone: "UTC", paused: true });
    expect(paused).toMatchObject({ allowed: false, reason: "paused" });
  });

  it("counts messages and questions per local day", () => {
    let ledger = defaultProactivityLedger();
    ledger = recordProactivityUsage(ledger, "bot-1", NOW, "UTC", "ideas");
    ledger = recordProactivityUsage(ledger, "bot-1", NOW, "UTC", "questions");
    ledger = recordProactivityUsage(ledger, "bot-1", NOW, "UTC", "questions");
    expect(ledger.bots["bot-1"]?.usage["2026-12-23"]).toEqual({
      day: "2026-12-23",
      messages: 3,
      questions: 2,
    });
  });

  it("parses structured results and ignores quiet replies", () => {
    expect(parseProactiveResult("NOTHING NEW")).toBeNull();
    expect(parseProactiveResult('{"quiet":true}')).toBeNull();
    expect(parseProactiveResult('{"action":"ideas","text":"Try the new brief."}')).toEqual({
      action: "ideas",
      text: "Try the new brief.",
    });
    expect(
      parseProactiveResult('```json\n{"action":"asking_for_ideas","text":"Any ideas?"}\n```'),
    ).toEqual({ action: "askingForIdeas", text: "Any ideas?" });
    expect(parseProactiveResult("ACTION: next_steps\nSend the draft first.")).toEqual({
      action: "nextSteps",
      text: "Send the draft first.",
    });
    expect(parseProactiveResult("ACTION: questions\nWhich account should I use?")).toEqual({
      action: "questions",
      text: "Which account should I use?",
    });
    expect(parseProactiveResult("Just a plain reply without a marker.")).toBeNull();
  });

  it("prompts only enabled actions and forbids messaging other people", () => {
    const policy = enabledPolicy({
      actions: { ideas: true, askingForIdeas: true, questions: false, nextSteps: true },
      topics: ["launch", "inbox"],
    });
    const prompt = proactivityPrompt(policy, { name: "Worker", kind: "worker" });
    expect(prompt).toContain("Ideas (ideas)");
    expect(prompt).toContain("Asking for ideas (askingForIdeas)");
    expect(prompt).toContain("Next steps (nextSteps)");
    expect(prompt).not.toContain("Questions (questions)");
    expect(prompt).toContain("Never message other people or channels");
    expect(prompt).toContain("NOTHING NEW");
  });
});

describe("proactivity routines never wake a sleeping device", () => {
  it("excludes the managed routine from desktop wake holds and Cloud wake checks", () => {
    const routine = {
      enabled: true,
      nextRunAt: NOW + 10 * MINUTE,
      checks: undefined,
      wakeAt: undefined,
      checkedAt: undefined,
      proactivity: true as const,
    };
    expect(wakeHoldOf([routine], [], NOW, 60 * MINUTE)).toEqual({ hold: false });
    expect(nextDueOf([routine], [], NOW)).toBeNull();
    const normal = { ...routine, proactivity: undefined };
    expect(wakeHoldOf([normal], [], NOW, 60 * MINUTE)).toEqual({
      hold: true,
      reason: "due",
      at: NOW + 10 * MINUTE,
    });
    expect(nextDueOf([normal], [], NOW)).toBe(NOW + 10 * MINUTE);
  });

  it("drops a due slot when the gate says no and advances without creating a run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-proactivity-tick-"));
    let now = NOW;
    let allow = false;
    const started: string[] = [];
    const manager = new RoutineManager({
      file: join(dir, "routines.json"),
      now: () => now,
      botState: () => "ready",
      createTask: (botId) => ({ threadId: `thread-${botId}`, title: "t", botId } as never),
      startTurn: async (botId) => {
        started.push(botId);
      },
      proactivityGate: () => allow,
    });
    const routine = manager.create({
      name: "Proactivity",
      prompt: "Check in",
      botId: "bot-1",
      schedule: { type: "interval", everyMinutes: 120, anchorAt: now - 120 * MINUTE },
      proactivity: true,
    });
    expect(routine.proactivity).toBe(true);
    now = routine.nextRunAt!;
    await manager.tick();
    expect(started).toEqual([]);
    expect(manager.listRuns()).toHaveLength(0);
    const advanced = manager.listRoutines()[0]!;
    expect(advanced.nextRunAt).toBeGreaterThan(now);
    now = advanced.nextRunAt!;
    allow = true;
    await manager.tick();
    expect(started).toEqual(["bot-1"]);
    expect(manager.listRuns()).toHaveLength(1);
    manager.close();
  });
});

function fakeStore(bots: BotRecord[]) {
  return {
    bots,
    bot: (id: string) => bots.find((bot) => bot.id === id) ?? null,
    patchBot: (id: string, patch: Partial<BotRecord>) => {
      const bot = bots.find((candidate) => candidate.id === id);
      if (!bot) return null;
      Object.assign(bot, patch);
      return bot;
    },
  };
}

function fakeRoutines() {
  const routines: Routine[] = [];
  const runs: RoutineRun[] = [];
  let created = 0;
  const api = {
    listRoutines: () => routines.map((routine) => ({ ...routine })),
    create: (input: RoutineInput) => {
      created += 1;
      const routine: Routine = {
        id: `routine-${created}`,
        name: input.name,
        prompt: input.prompt,
        target: "bot",
        botId: input.botId,
        runOn: "maus",
        enabled: input.enabled !== false,
        schedule: {
          type: "interval",
          everyMinutes: 120,
          anchorAt: NOW,
        },
        durationMinutes: 10,
        proactivity: input.proactivity === true ? true : undefined,
        sameConversation: true,
        nextRunAt: NOW + 120 * MINUTE,
        createdAt: NOW,
        updatedAt: NOW,
      };
      routines.push(routine);
      return { ...routine };
    },
    update: (id: string, patch: Partial<RoutineInput>) => {
      const routine = routines.find((candidate) => candidate.id === id);
      if (!routine) return null;
      if (patch.prompt !== undefined) routine.prompt = patch.prompt;
      if (patch.enabled !== undefined) routine.enabled = patch.enabled;
      if (patch.schedule?.type === "interval") {
        routine.schedule = {
          type: "interval",
          everyMinutes: patch.schedule.everyMinutes,
          anchorAt: patch.schedule.anchorAt,
        };
        routine.nextRunAt = patch.schedule.anchorAt + patch.schedule.everyMinutes * MINUTE;
      }
      return { ...routine };
    },
    runNow: (id: string) => {
      const routine = routines.find((candidate) => candidate.id === id);
      if (!routine) return null;
      const run: RoutineRun = {
        id: `run-${runs.length + 1}`,
        routineId: routine.id,
        routineName: routine.name,
        target: "bot",
        botId: routine.botId,
        runOn: "maus",
        scheduledFor: NOW,
        status: "queued",
        manual: true,
        createdAt: NOW,
      };
      runs.push(run);
      return run;
    },
  };
  return { api, routines, runs };
}

describe("ProactivityManager", () => {
  function setup(overrides: { now?: () => number } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "omb-proactivity-"));
    const file = join(dir, "proactivity.json");
    const bots: BotRecord[] = [
      { id: "bot-1", name: "Worker One" } as BotRecord,
      { id: "bot-2", name: "Worker Two" } as BotRecord,
    ];
    const store = fakeStore(bots);
    const routines = fakeRoutines();
    const manager = new ProactivityManager({
      store,
      routines: () => routines.api,
      file,
      now: overrides.now ?? (() => NOW),
      timeZone: "UTC",
    });
    return { manager, store, routines, bots, file };
  }

  it("creates one managed routine when a policy turns on and updates it on later saves", () => {
    const { manager, routines, bots, file } = setup();
    expect(bots[0]?.proactivity).toBeUndefined();
    const saved = manager.updatePolicy("bot-1", {
      enabled: true,
      actions: { ideas: true, askingForIdeas: false, questions: false, nextSteps: true },
      quietHours: { start: "22:00", end: "08:00" },
      maxMessagesPerDay: 4,
      maxQuestionsPerDay: 1,
      cadenceMinutes: 120,
      topics: ["launch"],
    });
    expect(saved.policy.enabled).toBe(true);
    expect(saved.policy.actions.nextSteps).toBe(true);
    expect(routines.routines).toHaveLength(1);
    expect(routines.routines[0]).toMatchObject({
      name: "Proactivity",
      botId: "bot-1",
      enabled: true,
      proactivity: true,
      schedule: { type: "interval", everyMinutes: 120 },
    });
    expect(bots[0]?.proactivity?.topics).toEqual(["launch"]);
    const changed = manager.updatePolicy("bot-1", {
      ...saved.policy,
      cadenceMinutes: 60,
      actions: { ...saved.policy.actions, ideas: false },
    });
    expect(changed.routineId).toBe(routines.routines[0]?.id);
    expect(routines.routines).toHaveLength(1);
    expect(routines.routines[0]?.schedule).toMatchObject({ everyMinutes: 60 });
    expect(routines.routines[0]?.prompt).not.toContain("Ideas (ideas)");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ version: 1 });
  });

  it("rejects bad policies and unknown Workers", () => {
    const { manager } = setup();
    expect(() => manager.updatePolicy("bot-1", { enabled: true, maxMessagesPerDay: 0 })).toThrow(
      /proactive messages/,
    );
    expect(() => manager.updatePolicy("nope", defaultProactivityPolicy())).toThrow(/No such/);
  });

  it("gates scheduled runs and deliveries, counts usage, and enforces caps", () => {
    const { manager, routines, bots, file } = setup();
    const saved = manager.updatePolicy("bot-1", {
      ...enabledPolicy({ actions: { ideas: true, askingForIdeas: false, questions: false, nextSteps: false } }),
      maxMessagesPerDay: 1,
    });
    const routine = routines.routines[0]!;
    expect(manager.allowsScheduled(routine)).toBe(true);
    const badAction = manager.delivery(
      { id: "run", routineId: routine.id, routineName: "Proactivity", target: "bot", botId: "bot-1", runOn: "maus", scheduledFor: NOW, status: "completed", manual: false, createdAt: NOW, threadId: "t1" },
      '{"action":"questions","text":"Blocking question?"}',
    );
    expect(badAction).toMatchObject({ allowed: false, reason: "action-off" });
    expect(manager.entry("bot-1")?.usage.messages).toBe(0);
    const delivered = manager.delivery(
      { id: "run", routineId: routine.id, routineName: "Proactivity", target: "bot", botId: "bot-1", runOn: "maus", scheduledFor: NOW, status: "completed", manual: false, createdAt: NOW, threadId: "t1" },
      '{"action":"ideas","text":"Try the new brief."}',
    );
    expect(delivered).toEqual({ allowed: true, text: "Try the new brief.", action: "ideas" });
    expect(manager.entry("bot-1")?.usage.messages).toBe(1);
    expect(manager.allowsScheduled(routine)).toBe(false);
    const second = manager.delivery(
      { id: "run2", routineId: routine.id, routineName: "Proactivity", target: "bot", botId: "bot-1", runOn: "maus", scheduledFor: NOW, status: "completed", manual: false, createdAt: NOW, threadId: "t2" },
      '{"action":"ideas","text":"Another idea."}',
    );
    expect(second).toMatchObject({ allowed: false, reason: "message-cap" });
    const ledger = JSON.parse(readFileSync(file, "utf8")) as {
      bots: Record<string, { usage: Record<string, { messages: number }> }>;
    };
    expect(ledger.bots["bot-1"]?.usage["2026-12-23"]?.messages).toBe(1);
    expect(manager.entry("bot-1")?.policy.maxMessagesPerDay).toBe(1);
    expect(bots[0]?.proactivity?.enabled).toBe(true);
    expect(saved.nextSlotAt).not.toBeNull();
  });

  it("pauses and resumes all proactivity, and run-now respects the switches", () => {
    const { manager, routines } = setup();
    expect(() => manager.runNow("bot-1")).toThrow(/Turn proactivity on/);
    manager.updatePolicy("bot-1", enabledPolicy());
    manager.setPaused(true);
    expect(manager.allowsScheduled(routines.routines[0]!)).toBe(false);
    expect(() => manager.runNow("bot-1")).toThrow(/paused/);
    manager.setPaused(false);
    const started = manager.runNow("bot-1");
    expect(started?.run.manual).toBe(true);
    expect(started?.entry.botId).toBe("bot-1");
  });

  it("lists only visible Workers in the routes and checks ownership on writes", async () => {
    const { manager } = setup();
    const calls: Array<{ status: number; body: unknown }> = [];
    const route = createProactivityRoutes({
      proactivity: () => manager,
      visibleFor: () => ({ bot: (id) => id === "bot-1" }),
    });
    const call = async (
      method: string,
      path: string,
      body: unknown,
      auth: RequestAuth = { kind: "loopback", trust: "owner", via: "test" } as unknown as RequestAuth,
    ) => {
      calls.length = 0;
      const ctx = {
        path,
        method,
        url: new URL(`http://127.0.0.1${path}`),
        auth,
        req: {} as IncomingMessage,
        res: {} as ServerResponse,
        readBody: async () => body,
        json: (_res: ServerResponse, status: number, answer: unknown) => {
          calls.push({ status, body: answer });
        },
      } as RouteContext;
      const out = await route(ctx);
      return { out, call: calls[0] };
    };
    const list = await call("GET", "/api/proactivity", undefined);
    expect(list.out).toBeUndefined();
    expect(list.call?.status).toBe(200);
    expect((list.call?.body as { proactivity: { entries: unknown[] } }).proactivity.entries).toHaveLength(1);
    const invisible = await call("GET", "/api/proactivity/bot-2", undefined);
    expect(invisible.call?.status).toBe(404);
    const patch = await call("PATCH", "/api/proactivity/bot-2", { policy: enabledPolicy() });
    expect(patch.call?.status).toBe(404);
    const bad = await call("PATCH", "/api/proactivity/bot-1", { policy: { enabled: true, maxMessagesPerDay: 0 } });
    expect(bad.call?.status).toBe(400);
    expect((bad.call?.body as { errors: Record<string, string> }).errors.maxMessagesPerDay).toBeTruthy();
    const ok = await call("POST", "/api/proactivity/bot-1/run-now", undefined);
    expect(ok.call?.status).toBe(409);
    const member = { kind: "session", scopes: [] } as unknown as RequestAuth;
    const pauseDenied = await call("PUT", "/api/proactivity/pause", { paused: true }, member);
    expect(pauseDenied.call?.status).toBe(403);
    const pause = await call("PUT", "/api/proactivity/pause", { paused: true });
    expect(pause.call).toEqual({ status: 200, body: { paused: true } });
    expect(await route({ path: "/api/other", method: "GET" } as RouteContext)).toBe(PASS);
  });
});
