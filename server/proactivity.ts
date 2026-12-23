// Proactivity manager: keeps each Worker's policy on its bot record, one managed routine per Worker,
// and the usage ledger in proactivity.json. It gates scheduled runs and checks structured deliveries
// against the same policy, counting only what is actually delivered.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "./atomic.ts";
import { DATA_DIR } from "./config.ts";
import type { Routine, RoutineInput, RoutineManager, RoutineRun } from "./routines.ts";
import type { BotRecord, Store } from "./store.ts";
import {
  PROACTIVITY_ACTIONS,
  coerceProactivityPolicy,
  defaultProactivityLedger,
  localDayKey,
  nextProactivitySlot,
  parseProactiveResult,
  proactivityGate,
  proactivityPrompt,
  recordProactivityUsage,
  usageForDay,
  validateProactivityPolicy,
  type ProactivityAction,
  type ProactivityBotLedger,
  type ProactivityLedger,
  type ProactivityPolicy,
  type ProactivityUsage,
} from "../shared/proactivity.ts";

export class ProactivityError extends Error {
  readonly status: number;
  readonly errors?: Record<string, string>;

  constructor(
    status: number,
    message: string,
    errors?: Record<string, string>,
  ) {
    super(message);
    this.name = "ProactivityError";
    this.status = status;
    this.errors = errors;
  }
}

export interface ProactivityEntry {
  botId: string;
  botName: string;
  policy: ProactivityPolicy;
  pausedAll: boolean;
  usage: ProactivityUsage;
  nextSlotAt: number | null;
  routineId: string | null;
}

export interface ProactivityState {
  paused: boolean;
  entries: ProactivityEntry[];
}

export interface ProactivityDelivery {
  allowed: boolean;
  reason?: string;
  text?: string;
  action?: ProactivityAction;
}

export interface ProactivityManagerOptions {
  store: Pick<Store, "bot" | "bots" | "patchBot">;
  routines(): Pick<RoutineManager, "listRoutines" | "create" | "update" | "runNow"> | null;
  /** Defaults to proactivity.json beside the engine's other data files. */
  file?: string;
  now?: () => number;
  timeZone?: string | (() => string | undefined);
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function loadLedger(file: string): ProactivityLedger {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<ProactivityLedger>;
    if (!parsed || typeof parsed !== "object") return defaultProactivityLedger();
    const bots: Record<string, ProactivityBotLedger> = {};
    if (parsed.bots && typeof parsed.bots === "object" && !Array.isArray(parsed.bots)) {
      for (const [botId, raw] of Object.entries(parsed.bots)) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const source = raw as Partial<ProactivityBotLedger>;
        const usage: Record<string, ProactivityUsage> = {};
        if (source.usage && typeof source.usage === "object" && !Array.isArray(source.usage)) {
          for (const [day, rawUsage] of Object.entries(source.usage)) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
            if (!rawUsage || typeof rawUsage !== "object") continue;
            const stored = rawUsage as Partial<ProactivityUsage>;
            usage[day] = {
              day,
              messages: numberOr(stored.messages, 0),
              questions: numberOr(stored.questions, 0),
            };
          }
        }
        bots[botId] = {
          usage,
          ...(Number.isSafeInteger(source.lastSlotAt)
            ? { lastSlotAt: source.lastSlotAt }
            : {}),
          ...(Number.isSafeInteger(source.nextSlotAt)
            ? { nextSlotAt: source.nextSlotAt }
            : {}),
        };
      }
    }
    return { version: 1, paused: parsed.paused === true, bots };
  } catch {
    return defaultProactivityLedger();
  }
}

export class ProactivityManager {
  private readonly options: ProactivityManagerOptions;
  private readonly file: string;
  private readonly now: () => number;
  private ledger: ProactivityLedger;

  constructor(options: ProactivityManagerOptions) {
    this.options = options;
    this.file = options.file ?? join(DATA_DIR, "proactivity.json");
    this.now = options.now ?? Date.now;
    this.ledger = loadLedger(this.file);
  }

  private timeZone(): string | undefined {
    const zone = this.options.timeZone;
    if (typeof zone === "function") return zone();
    return zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileAtomic(this.file, `${JSON.stringify(this.ledger, null, 2)}\n`, { mode: 0o600 });
  }

  private policyOf(botId: string): ProactivityPolicy {
    const stored = this.options.store.bot(botId)?.proactivity;
    return coerceProactivityPolicy(stored);
  }

  private botLedger(botId: string): ProactivityBotLedger {
    return this.ledger.bots[botId] ?? { usage: {} };
  }

  private usageOf(botId: string, now = this.now()): ProactivityUsage {
    const day = localDayKey(now, this.timeZone());
    return usageForDay(this.botLedger(botId), day);
  }

  private managedRoutine(botId: string): Routine | null {
    const routines = this.options.routines();
    if (!routines) return null;
    return (
      routines
        .listRoutines()
        .find((routine) => routine.proactivity === true && routine.botId === botId) ?? null
    );
  }

  private syncRoutine(
    botId: string,
    policy: ProactivityPolicy,
    now = this.now(),
  ): Routine | null {
    const routines = this.options.routines();
    if (!routines) return null;
    const existing = this.managedRoutine(botId);
    const hasActions = PROACTIVITY_ACTIONS.some((action) => policy.actions[action]);
    const shouldEnable = policy.enabled && hasActions;
    const prompt = proactivityPrompt(policy, {
      name: this.options.store.bot(botId)?.name ?? "Worker",
      kind: "worker",
    });
    if (existing) {
      const scheduleChanged =
        existing.schedule.type !== "interval" ||
        existing.schedule.everyMinutes !== policy.cadenceMinutes;
      const patch: Partial<RoutineInput> = {
        name: existing.name,
        prompt,
        enabled: shouldEnable,
        ...(scheduleChanged
          ? {
              schedule: {
                type: "interval" as const,
                everyMinutes: policy.cadenceMinutes,
                anchorAt: now,
              },
            }
          : {}),
      };
      return routines.update(existing.id, patch) ?? existing;
    }
    if (!shouldEnable) return null;
    return routines.create({
      name: "Proactivity",
      prompt,
      target: "bot",
      botId,
      enabled: true,
      schedule: {
        type: "interval",
        everyMinutes: policy.cadenceMinutes,
        anchorAt: now,
      },
      durationMinutes: 10,
      overlap: "skip",
      sameConversation: true,
      proactivity: true,
    });
  }

  private entryOf(bot: BotRecord, now = this.now()): ProactivityEntry {
    const policy = coerceProactivityPolicy(bot.proactivity);
    const routine = this.managedRoutine(bot.id);
    const botLedger = this.botLedger(bot.id);
    const nextSlotAt =
      policy.enabled && routine?.enabled
        ? routine.nextRunAt ??
          nextProactivitySlot(policy, now, this.timeZone(), botLedger.lastSlotAt)
        : null;
    return {
      botId: bot.id,
      botName: bot.name,
      policy,
      pausedAll: this.ledger.paused === true,
      usage: this.usageOf(bot.id, now),
      nextSlotAt,
      routineId: routine?.id ?? null,
    };
  }

  state(visible?: (botId: string) => boolean, now = this.now()): ProactivityState {
    const entries: ProactivityEntry[] = [];
    for (const bot of this.options.store.bots) {
      if (visible && !visible(bot.id)) continue;
      entries.push(this.entryOf(bot, now));
    }
    return { paused: this.ledger.paused === true, entries };
  }

  entry(botId: string, now = this.now()): ProactivityEntry | null {
    const bot = this.options.store.bot(botId);
    return bot ? this.entryOf(bot, now) : null;
  }

  updatePolicy(botId: string, input: unknown, now = this.now()): ProactivityEntry {
    const bot = this.options.store.bot(botId);
    if (!bot) throw new ProactivityError(404, "No such Worker.");
    const checked = validateProactivityPolicy(input, coerceProactivityPolicy(bot.proactivity));
    if (!checked.ok) {
      const first = Object.values(checked.errors)[0] ?? "Check the proactivity settings.";
      throw new ProactivityError(400, first, checked.errors);
    }
    this.options.store.patchBot(botId, { proactivity: checked.policy });
    const routine = this.syncRoutine(botId, checked.policy, now);
    const botLedger = this.botLedger(botId);
    const nextSlotAt =
      checked.policy.enabled && routine?.enabled
        ? routine.nextRunAt ??
          nextProactivitySlot(checked.policy, now, this.timeZone(), botLedger.lastSlotAt)
        : null;
    this.ledger = {
      ...this.ledger,
      bots: {
        ...this.ledger.bots,
        [botId]: { ...botLedger, ...(nextSlotAt !== null ? { nextSlotAt } : {}) },
      },
    };
    this.save();
    return this.entryOf({ ...bot, proactivity: checked.policy }, now);
  }

  setPaused(paused: boolean): { paused: boolean } {
    this.ledger = { ...this.ledger, paused };
    this.save();
    return { paused };
  }

  /** Before a scheduled proactivity run starts: quiet hours, pause, actions and daily caps. */
  allowsScheduled(routine: Routine, now = this.now()): boolean {
    if (routine.proactivity !== true) return true;
    const policy = this.policyOf(routine.botId);
    const gate = proactivityGate(policy, {
      now,
      timeZone: this.timeZone(),
      usage: this.usageOf(routine.botId, now),
      paused: this.ledger.paused === true,
    });
    return gate.allowed;
  }

  /**
   * The final check on a proactivity run's reply: only allowed actions reach the chat,
   * quiet hours and caps hold at delivery too, and a delivered turn uses its slot.
   */
  delivery(run: RoutineRun, rawText: string, now = this.now()): ProactivityDelivery {
    const routine = this.options.routines()?.listRoutines().find(
      (candidate) => candidate.id === run.routineId,
    );
    if (routine?.proactivity !== true) return { allowed: true, text: rawText };
    const policy = this.policyOf(run.botId);
    const manual = run.manual === true || run.triggerSource === "manual";
    const gate = proactivityGate(policy, {
      now,
      timeZone: this.timeZone(),
      usage: this.usageOf(run.botId, now),
      paused: this.ledger.paused === true,
      manual,
    });
    if (!gate.allowed) return { allowed: false, reason: gate.reason };
    const parsed = parseProactiveResult(rawText);
    const text = (parsed?.text ?? rawText).trim();
    if (!text || /^(?:nothing new|nothing to share)$/i.test(text)) {
      return { allowed: false, reason: "nothing-new" };
    }
    const action = parsed?.action ?? gate.action ?? "ideas";
    if (!policy.actions[action]) return { allowed: false, reason: "action-off" };
    if (!gate.allowedActions.includes(action)) {
      return {
        allowed: false,
        reason: action === "questions" ? "question-cap" : "message-cap",
      };
    }
    const after = recordProactivityUsage(
      this.ledger,
      run.botId,
      now,
      this.timeZone(),
      action,
    );
    const botLedger = after.bots[run.botId]!;
    const nextSlotAt = nextProactivitySlot(policy, now, this.timeZone(), now);
    this.ledger = {
      ...after,
      bots: {
        ...after.bots,
        [run.botId]: {
          ...botLedger,
          lastSlotAt: now,
          nextSlotAt,
        },
      },
    };
    try {
      this.save();
    } catch (error) {
      console.error("proactivity: the usage ledger was not saved", error);
    }
    return { allowed: true, text, action };
  }

  runNow(botId: string, now = this.now()): { run: RoutineRun; entry: ProactivityEntry } | null {
    const bot = this.options.store.bot(botId);
    if (!bot) throw new ProactivityError(404, "No such Worker.");
    if (this.ledger.paused === true) {
      throw new ProactivityError(409, "Proactivity is paused for all Workers.");
    }
    const policy = this.policyOf(botId);
    if (!policy.enabled) {
      throw new ProactivityError(409, "Turn proactivity on for this Worker first.");
    }
    if (!PROACTIVITY_ACTIONS.some((action) => policy.actions[action])) {
      throw new ProactivityError(409, "Turn on at least one proactive action first.");
    }
    const routines = this.options.routines();
    if (!routines) throw new ProactivityError(409, "Routines are not available here.");
    this.syncRoutine(botId, policy, now);
    const routine = this.managedRoutine(botId);
    if (!routine) throw new ProactivityError(409, "This Worker's proactive routine is not available.");
    const run = routines.runNow(routine.id);
    if (!run) throw new ProactivityError(409, "The proactive check could not start.");
    return { run, entry: this.entryOf(bot, now) };
  }
}
