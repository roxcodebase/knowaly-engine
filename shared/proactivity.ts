// Proactivity policy: pure rules shared by the engine routes, the routine runner and the delivery check.
// Every existing component defaults off: the master switch and all four actions start off. A person turns them on.

export const PROACTIVITY_ACTIONS = ["ideas", "askingForIdeas", "questions", "nextSteps"] as const;
export type ProactivityAction = (typeof PROACTIVITY_ACTIONS)[number];

export const PROACTIVITY_CRM_SIGNALS = [
  "leadNoReply",
  "followUpDue",
  "activityDue",
  "replyArrived",
  "dealRotten",
  "dealClosed",
  "quoteWaiting",
] as const;
export type ProactivityCrmSignal = (typeof PROACTIVITY_CRM_SIGNALS)[number];

export const PROACTIVITY_CRM_SIGNAL_LABELS: Record<ProactivityCrmSignal, string> = {
  leadNoReply: "Lead has no reply",
  followUpDue: "Follow-up due today",
  activityDue: "Activity due or overdue",
  replyArrived: "Reply arrived",
  dealRotten: "Deal is rotten",
  dealClosed: "Deal won or lost",
  quoteWaiting: "Quote waits on you",
};

export const PROACTIVITY_ACTION_LABELS: Record<ProactivityAction, string> = {
  ideas: "Ideas",
  askingForIdeas: "Asking for ideas",
  questions: "Questions",
  nextSteps: "Next steps",
};

export const PROACTIVITY_DEFAULT_QUIET_START = "22:00";
export const PROACTIVITY_DEFAULT_QUIET_END = "08:00";
export const PROACTIVITY_DEFAULT_MAX_MESSAGES = 4;
export const PROACTIVITY_DEFAULT_MAX_QUESTIONS = 1;
export const PROACTIVITY_DEFAULT_CADENCE_MINUTES = 120;
export const PROACTIVITY_MAX_TOPICS = 20;
export const PROACTIVITY_MAX_TOPIC_LENGTH = 200;

/** One shared place for the proactivity master switch default used by the app and the engine. */
export const PROACTIVITY_DEFAULT_MASTER_ENABLED = false;
export function defaultProactivityMasterEnabled(): boolean {
  return PROACTIVITY_DEFAULT_MASTER_ENABLED;
}

export interface ProactivityQuietHours {
  start: string;
  end: string;
}

export interface ProactivityActions {
  ideas: boolean;
  askingForIdeas: boolean;
  questions: boolean;
  nextSteps: boolean;
}

export interface ProactivityCrmSignals {
  leadNoReply: boolean;
  followUpDue: boolean;
  activityDue: boolean;
  replyArrived: boolean;
  dealRotten: boolean;
  dealClosed: boolean;
  quoteWaiting: boolean;
}

/** Per-workspace CRM proactivity settings: signal switches, quiet hours, caps and the off switch. */
export interface ProactivityCrmSettings {
  enabled: boolean;
  signals: ProactivityCrmSignals;
  quietHours: ProactivityQuietHours;
  maxMessagesPerDay: number;
  maxQuestionsPerDay: number;
  updatedAt?: number;
}

export interface ProactivityCrmAction {
  label: string;
  pluginId: "buzz.crm";
  pageId: "crm";
  params: Record<string, string>;
  href: string;
}

/** One CRM fact worth telling the user about, built only from CRM table rows. */
export interface ProactivityCrmNudge {
  workspaceId: string;
  userId: string;
  signal: ProactivityCrmSignal;
  leadId: string | null;
  recordType: "deal" | "activity" | "quote";
  recordId: string;
  text: string;
  action: ProactivityCrmAction;
  occurredAt: number;
  key: string;
}

export interface ProactivityPolicy {
  enabled: boolean;
  actions: ProactivityActions;
  quietHours: ProactivityQuietHours;
  maxMessagesPerDay: number;
  maxQuestionsPerDay: number;
  cadenceMinutes: number;
  topics: string[];
}

export interface ProactivityUsage {
  day: string;
  messages: number;
  questions: number;
}

export interface ProactivityBotLedger {
  usage: Record<string, ProactivityUsage>;
  lastSlotAt?: number;
  nextSlotAt?: number;
}

export interface ProactivityLedger {
  version: 1;
  paused?: boolean;
  bots: Record<string, ProactivityBotLedger>;
  /** CRM nudge dedupe: local day to the lead/signal keys already sent that day. */
  crmSent?: Record<string, string[]>;
}

export type ProactivityGateReason =
  | "paused"
  | "off"
  | "no-actions"
  | "quiet-hours"
  | "message-cap"
  | "question-cap";

export interface ProactivityGateResult {
  allowed: boolean;
  reason?: ProactivityGateReason;
  allowedActions: ProactivityAction[];
  action?: ProactivityAction;
  nextAllowedAt?: number;
}

export interface ProactivityResult {
  action: ProactivityAction;
  text: string;
}

export function defaultProactivityActions(): ProactivityActions {
  return { ideas: false, askingForIdeas: false, questions: false, nextSteps: false };
}

export function defaultProactivityPolicy(): ProactivityPolicy {
  return {
    enabled: defaultProactivityMasterEnabled(),
    actions: defaultProactivityActions(),
    quietHours: {
      start: PROACTIVITY_DEFAULT_QUIET_START,
      end: PROACTIVITY_DEFAULT_QUIET_END,
    },
    maxMessagesPerDay: PROACTIVITY_DEFAULT_MAX_MESSAGES,
    maxQuestionsPerDay: PROACTIVITY_DEFAULT_MAX_QUESTIONS,
    cadenceMinutes: PROACTIVITY_DEFAULT_CADENCE_MINUTES,
    topics: [],
  };
}

export function defaultProactivityCrmSignals(): ProactivityCrmSignals {
  return {
    leadNoReply: true,
    followUpDue: true,
    activityDue: true,
    replyArrived: true,
    dealRotten: true,
    dealClosed: true,
    quoteWaiting: true,
  };
}

export function defaultProactivityCrmSettings(): ProactivityCrmSettings {
  return {
    enabled: true,
    signals: defaultProactivityCrmSignals(),
    quietHours: {
      start: PROACTIVITY_DEFAULT_QUIET_START,
      end: PROACTIVITY_DEFAULT_QUIET_END,
    },
    maxMessagesPerDay: PROACTIVITY_DEFAULT_MAX_MESSAGES,
    maxQuestionsPerDay: PROACTIVITY_DEFAULT_MAX_QUESTIONS,
  };
}

export function defaultProactivityLedger(): ProactivityLedger {
  return { version: 1, bots: {}, crmSent: {} };
}

/** Minutes from midnight for HH:MM, or null when the text is not a 24-hour clock time. */
export function clockMinutes(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function cleanTopics(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const topics: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const topic = item.trim().slice(0, PROACTIVITY_MAX_TOPIC_LENGTH);
    if (!topic) continue;
    const key = topic.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    topics.push(topic);
    if (topics.length >= PROACTIVITY_MAX_TOPICS) break;
  }
  return topics;
}

function integerIn(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

/**
 * Reads whatever is stored into a safe policy. Missing or malformed fields take the
 * fallback (the default policy, unless a base is given), never an unknown state.
 */
export function coerceProactivityPolicy(
  value: unknown,
  base: ProactivityPolicy = defaultProactivityPolicy(),
): ProactivityPolicy {
  const source =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const actions =
    source.actions && typeof source.actions === "object" && !Array.isArray(source.actions)
      ? (source.actions as Record<string, unknown>)
      : {};
  const quiet =
    source.quietHours &&
    typeof source.quietHours === "object" &&
    !Array.isArray(source.quietHours)
      ? (source.quietHours as Record<string, unknown>)
      : {};
  const quietStart =
    clockMinutes(quiet.start) === null
      ? base.quietHours.start
      : (quiet.start as string);
  const quietEnd =
    clockMinutes(quiet.end) === null
      ? base.quietHours.end
      : (quiet.end as string);
  return {
    enabled: source.enabled === undefined ? base.enabled : source.enabled === true,
    actions: {
      ideas: actions.ideas === true,
      askingForIdeas: actions.askingForIdeas === true,
      questions: actions.questions === true,
      nextSteps: actions.nextSteps === true,
    },
    quietHours: { start: quietStart, end: quietEnd },
    maxMessagesPerDay: integerIn(
      source.maxMessagesPerDay,
      1,
      50,
      base.maxMessagesPerDay,
    ),
    maxQuestionsPerDay: integerIn(
      source.maxQuestionsPerDay,
      0,
      20,
      base.maxQuestionsPerDay,
    ),
    cadenceMinutes: integerIn(
      source.cadenceMinutes,
      15,
      1440,
      base.cadenceMinutes,
    ),
    topics: Array.isArray(source.topics) ? cleanTopics(source.topics) : [],
  };
}

export function coerceProactivityCrmSettings(
  value: unknown,
  base: ProactivityCrmSettings = defaultProactivityCrmSettings(),
): ProactivityCrmSettings {
  const source =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const signalsRaw =
    source.signals && typeof source.signals === "object" && !Array.isArray(source.signals)
      ? (source.signals as Record<string, unknown>)
      : {};
  const quietRaw =
    source.quietHours && typeof source.quietHours === "object" && !Array.isArray(source.quietHours)
      ? (source.quietHours as Record<string, unknown>)
      : {};
  const signals = Object.fromEntries(
    PROACTIVITY_CRM_SIGNALS.map((signal) => [
      signal,
      signalsRaw[signal] === undefined ? base.signals[signal] : signalsRaw[signal] === true,
    ]),
  ) as unknown as ProactivityCrmSignals;
  return {
    enabled: source.enabled === undefined ? base.enabled : source.enabled === true,
    signals,
    quietHours: {
      start: clockMinutes(quietRaw.start) === null ? base.quietHours.start : (quietRaw.start as string),
      end: clockMinutes(quietRaw.end) === null ? base.quietHours.end : (quietRaw.end as string),
    },
    maxMessagesPerDay: integerIn(source.maxMessagesPerDay, 1, 50, base.maxMessagesPerDay),
    maxQuestionsPerDay: integerIn(source.maxQuestionsPerDay, 0, 20, base.maxQuestionsPerDay),
    ...(typeof source.updatedAt === "number" && Number.isFinite(source.updatedAt)
      ? { updatedAt: source.updatedAt }
      : {}),
  };
}

export type ProactivityCrmSettingsValidation =
  | { ok: true; settings: ProactivityCrmSettings }
  | { ok: false; errors: Record<string, string> };

/** Validates per-workspace CRM proactivity settings and returns the clean object. */
export function validateProactivityCrmSettings(
  input: unknown,
  base: ProactivityCrmSettings = defaultProactivityCrmSettings(),
): ProactivityCrmSettingsValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: { settings: "Send a CRM proactivity settings object." } };
  }
  const raw = input as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const enabled = raw.enabled === undefined ? base.enabled : raw.enabled;
  if (typeof enabled !== "boolean") errors.enabled = "The workspace switch must be on or off.";
  const signals = { ...base.signals };
  if (raw.signals !== undefined) {
    if (!raw.signals || typeof raw.signals !== "object" || Array.isArray(raw.signals)) {
      errors.signals = "Choose which CRM signals are allowed.";
    } else {
      const source = raw.signals as Record<string, unknown>;
      for (const signal of PROACTIVITY_CRM_SIGNALS) {
        if (source[signal] === undefined) continue;
        if (typeof source[signal] !== "boolean") {
          errors[`signals.${signal}`] = "This signal switch must be on or off.";
        } else {
          signals[signal] = source[signal];
        }
      }
    }
  }
  let quietHours = { ...base.quietHours };
  if (raw.quietHours !== undefined) {
    if (!raw.quietHours || typeof raw.quietHours !== "object" || Array.isArray(raw.quietHours)) {
      errors.quietHours = "Choose quiet-hours start and end times.";
    } else {
      const quiet = raw.quietHours as Record<string, unknown>;
      if (clockMinutes(quiet.start) === null) errors["quietHours.start"] = "Use HH:MM.";
      if (clockMinutes(quiet.end) === null) errors["quietHours.end"] = "Use HH:MM.";
      if (clockMinutes(quiet.start) !== null && clockMinutes(quiet.end) !== null) {
        if (clockMinutes(quiet.start) === clockMinutes(quiet.end)) {
          errors["quietHours.end"] = "Quiet hours must end at a different time than they start.";
        } else {
          quietHours = { start: quiet.start as string, end: quiet.end as string };
        }
      }
    }
  }
  let maxMessagesPerDay = base.maxMessagesPerDay;
  if (raw.maxMessagesPerDay !== undefined) {
    if (
      typeof raw.maxMessagesPerDay !== "number" ||
      !Number.isInteger(raw.maxMessagesPerDay) ||
      raw.maxMessagesPerDay < 1 ||
      raw.maxMessagesPerDay > 50
    ) {
      errors.maxMessagesPerDay = "Choose 1 to 50 CRM messages a day.";
    } else {
      maxMessagesPerDay = raw.maxMessagesPerDay;
    }
  }
  let maxQuestionsPerDay = base.maxQuestionsPerDay;
  if (raw.maxQuestionsPerDay !== undefined) {
    if (
      typeof raw.maxQuestionsPerDay !== "number" ||
      !Number.isInteger(raw.maxQuestionsPerDay) ||
      raw.maxQuestionsPerDay < 0 ||
      raw.maxQuestionsPerDay > 20
    ) {
      errors.maxQuestionsPerDay = "Choose 0 to 20 CRM questions a day.";
    } else {
      maxQuestionsPerDay = raw.maxQuestionsPerDay;
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    settings: {
      enabled: enabled as boolean,
      signals,
      quietHours,
      maxMessagesPerDay,
      maxQuestionsPerDay,
      ...(base.updatedAt !== undefined ? { updatedAt: base.updatedAt } : {}),
    },
  };
}

export function crmNudgeAlreadySent(
  ledger: ProactivityLedger,
  day: string,
  key: string,
): boolean {
  return ledger.crmSent?.[day]?.includes(key) === true;
}

export function recordCrmNudgeSent(
  ledger: ProactivityLedger,
  day: string,
  key: string,
): ProactivityLedger {
  const current = ledger.crmSent?.[day] ?? [];
  if (current.includes(key)) return ledger;
  const days = Object.keys(ledger.crmSent ?? {})
    .filter((item) => item >= day)
    .sort()
    .slice(0, 8);
  const kept: Record<string, string[]> = {};
  for (const item of days) {
    const values = ledger.crmSent?.[item];
    if (values) kept[item] = values;
  }
  kept[day] = [...current, key].slice(-500);
  return { ...ledger, crmSent: kept };
}

/** The one-tap chat message: short facts plus the CRM route link. */
export function formatProactivityCrmNudge(nudge: ProactivityCrmNudge): string {
  return `${nudge.text}\n[${nudge.action.label}](${nudge.action.href})`;
}

export type ProactivityValidation =
  | { ok: true; policy: ProactivityPolicy }
  | { ok: false; errors: Record<string, string> };

/** Checks a requested policy and returns the clean one, or field errors a person can act on. */
export function validateProactivityPolicy(
  input: unknown,
  base: ProactivityPolicy = defaultProactivityPolicy(),
): ProactivityValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: { policy: "Send a proactivity policy object." } };
  }
  const raw = input as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const actionsRaw =
    raw.actions && typeof raw.actions === "object" && !Array.isArray(raw.actions)
      ? (raw.actions as Record<string, unknown>)
      : undefined;
  if (raw.actions !== undefined && !actionsRaw) {
    errors.actions = "Choose which actions are allowed.";
  }
  const actions: ProactivityActions = actionsRaw
    ? {
        ideas: actionsRaw.ideas === true,
        askingForIdeas: actionsRaw.askingForIdeas === true,
        questions: actionsRaw.questions === true,
        nextSteps: actionsRaw.nextSteps === true,
      }
    : { ...base.actions };
  for (const key of PROACTIVITY_ACTIONS) {
    if (actionsRaw && actionsRaw[key] !== undefined && typeof actionsRaw[key] !== "boolean") {
      errors[`actions.${key}`] = "This action switch must be on or off.";
    }
  }
  const enabled = raw.enabled === undefined ? base.enabled : raw.enabled;
  if (typeof enabled !== "boolean") errors.enabled = "The master switch must be on or off.";

  let quietHours = { ...base.quietHours };
  if (raw.quietHours !== undefined) {
    if (
      !raw.quietHours ||
      typeof raw.quietHours !== "object" ||
      Array.isArray(raw.quietHours)
    ) {
      errors.quietHours = "Choose quiet-hours start and end times.";
    } else {
      const quiet = raw.quietHours as Record<string, unknown>;
      const start = quiet.start;
      const end = quiet.end;
      if (clockMinutes(start) === null) errors["quietHours.start"] = "Use HH:MM.";
      if (clockMinutes(end) === null) errors["quietHours.end"] = "Use HH:MM.";
      if (clockMinutes(start) !== null && clockMinutes(end) !== null) {
        if (clockMinutes(start) === clockMinutes(end)) {
          errors["quietHours.end"] = "Quiet hours must end at a different time than they start.";
        } else {
          quietHours = { start: start as string, end: end as string };
        }
      }
    }
  }

  let maxMessagesPerDay = base.maxMessagesPerDay;
  if (raw.maxMessagesPerDay !== undefined) {
    const value = raw.maxMessagesPerDay;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 50) {
      errors.maxMessagesPerDay = "Choose 1 to 50 proactive messages a day.";
    } else {
      maxMessagesPerDay = value;
    }
  }
  let maxQuestionsPerDay = base.maxQuestionsPerDay;
  if (raw.maxQuestionsPerDay !== undefined) {
    const value = raw.maxQuestionsPerDay;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 20) {
      errors.maxQuestionsPerDay = "Choose 0 to 20 questions a day.";
    } else {
      maxQuestionsPerDay = value;
    }
  }
  let cadenceMinutes = base.cadenceMinutes;
  if (raw.cadenceMinutes !== undefined) {
    const value = raw.cadenceMinutes;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 15 || value > 1440) {
      errors.cadenceMinutes = "Choose 15 to 1,440 minutes between checks.";
    } else {
      cadenceMinutes = value;
    }
  }
  let topics = base.topics;
  if (raw.topics !== undefined) {
    if (!Array.isArray(raw.topics)) {
      errors.topics = "Topics must be a list.";
    } else if (raw.topics.some((topic) => typeof topic !== "string")) {
      errors.topics = "Each topic must be text.";
    } else if (raw.topics.some((topic) => (topic as string).trim().length > PROACTIVITY_MAX_TOPIC_LENGTH)) {
      errors.topics = `Each topic is at most ${PROACTIVITY_MAX_TOPIC_LENGTH} characters.`;
    } else {
      const cleaned = cleanTopics(raw.topics);
      if (cleaned.length > PROACTIVITY_MAX_TOPICS) {
        errors.topics = `Keep at most ${PROACTIVITY_MAX_TOPICS} topics.`;
      } else {
        topics = cleaned;
      }
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    policy: {
      enabled: enabled as boolean,
      actions,
      quietHours,
      maxMessagesPerDay,
      maxQuestionsPerDay,
      cadenceMinutes,
      topics,
    },
  };
}

interface LocalParts {
  day: string;
  minutes: number;
}

/** Wall-clock day and minute in the given zone (local when absent or invalid). */
export function localParts(now: number, timeZone?: string): LocalParts {
  const date = new Date(now);
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      ...(timeZone ? { timeZone } : {}),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const parts = Object.fromEntries(
      formatter.formatToParts(date).map((part) => [part.type, part.value]),
    );
    const hours = Number(parts.hour) % 24;
    return {
      day: `${parts.year}-${parts.month}-${parts.day}`,
      minutes: hours * 60 + Number(parts.minute),
    };
  } catch {
    return {
      day: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
      minutes: date.getHours() * 60 + date.getMinutes(),
    };
  }
}

export function localDayKey(now: number, timeZone?: string): string {
  return localParts(now, timeZone).day;
}

export function isQuietHours(
  quiet: ProactivityQuietHours,
  now: number,
  timeZone?: string,
): boolean {
  const start = clockMinutes(quiet.start);
  const end = clockMinutes(quiet.end);
  if (start === null || end === null || start === end) return false;
  const minutes = localParts(now, timeZone).minutes;
  return start < end
    ? minutes >= start && minutes < end
    : minutes >= start || minutes < end;
}

/** The first minute at or after now that is outside quiet hours (now when not quiet). */
export function afterQuietHours(
  quiet: ProactivityQuietHours,
  now: number,
  timeZone?: string,
): number {
  if (!isQuietHours(quiet, now, timeZone)) return now;
  // Walk wall-clock minutes: DST changes stay correct because the zone is read each step.
  let at = now - (now % 60_000);
  for (let i = 0; i < 2 * 1440; i++) {
    at += 60_000;
    if (!isQuietHours(quiet, at, timeZone)) return at;
  }
  return at;
}

/** The next regular slot after `from`, moved out of quiet hours. */
export function nextProactivitySlot(
  policy: Pick<ProactivityPolicy, "cadenceMinutes" | "quietHours">,
  from: number,
  timeZone?: string,
  anchorAt?: number,
): number {
  const cadence = Math.max(1, policy.cadenceMinutes) * 60_000;
  let slot: number;
  if (anchorAt !== undefined && anchorAt > from) {
    slot = anchorAt;
  } else if (anchorAt !== undefined) {
    slot = anchorAt + (Math.floor((from - anchorAt) / cadence) + 1) * cadence;
  } else {
    slot = from + cadence;
  }
  return afterQuietHours(policy.quietHours, slot, timeZone);
}

export function usageForDay(
  ledger: ProactivityBotLedger | undefined,
  day: string,
): ProactivityUsage {
  const stored = ledger?.usage?.[day];
  return {
    day,
    messages: Math.max(0, Math.floor(Number(stored?.messages) || 0)),
    questions: Math.max(0, Math.floor(Number(stored?.questions) || 0)),
  };
}

export interface ProactivityGateInput {
  now: number;
  timeZone?: string;
  usage?: ProactivityUsage | null;
  paused?: boolean;
  /** A person pressed Run now: skip quiet hours, but not the master switch, actions or caps. */
  manual?: boolean;
}

/**
 * Whether a component may be proactive now, and which actions remain allowed.
 * Questions have their own daily cap; every proactive action counts toward the message cap.
 */
export function proactivityGate(
  policy: ProactivityPolicy,
  input: ProactivityGateInput,
): ProactivityGateResult {
  if (input.paused) return { allowed: false, reason: "paused", allowedActions: [] };
  if (!policy.enabled) return { allowed: false, reason: "off", allowedActions: [] };
  const enabledActions = PROACTIVITY_ACTIONS.filter((action) => policy.actions[action]);
  if (enabledActions.length === 0) {
    return { allowed: false, reason: "no-actions", allowedActions: [] };
  }
  if (!input.manual && isQuietHours(policy.quietHours, input.now, input.timeZone)) {
    const allowedActions = enabledActions;
    return {
      allowed: false,
      reason: "quiet-hours",
      allowedActions,
      nextAllowedAt: afterQuietHours(policy.quietHours, input.now, input.timeZone),
    };
  }
  const day = input.usage?.day ?? localDayKey(input.now, input.timeZone);
  const usage =
    input.usage && input.usage.day === day
      ? input.usage
      : { day, messages: 0, questions: 0 };
  if (usage.messages >= policy.maxMessagesPerDay) {
    return { allowed: false, reason: "message-cap", allowedActions: [] };
  }
  let allowedActions = enabledActions.filter(
    (action) =>
      action !== "questions" || usage.questions < policy.maxQuestionsPerDay,
  );
  if (allowedActions.length === 0) {
    return { allowed: false, reason: "question-cap", allowedActions: [] };
  }
  // Prefer a normal message over a blocking Ask Card when both are allowed.
  const ordered = [
    ...allowedActions.filter((action) => action !== "questions"),
    ...allowedActions.filter((action) => action === "questions"),
  ];
  allowedActions = ordered;
  return { allowed: true, allowedActions, action: allowedActions[0] };
}

/** Adds one delivered proactive turn to a ledger copy. */
export function recordProactivityUsage(
  ledger: ProactivityLedger,
  botId: string,
  now: number,
  timeZone: string | undefined,
  action: ProactivityAction,
  at: number = now,
): ProactivityLedger {
  const day = localDayKey(now, timeZone);
  const bot = ledger.bots[botId] ?? { usage: {} };
  const usage = usageForDay(bot, day);
  const nextUsage: ProactivityUsage = {
    day,
    messages: usage.messages + 1,
    questions: usage.questions + (action === "questions" ? 1 : 0),
  };
  const days = Object.keys(bot.usage)
    .filter((key) => key >= day)
    .sort()
    .slice(0, 8);
  const kept: Record<string, ProactivityUsage> = {};
  for (const key of days) {
    const value = bot.usage[key];
    if (value) kept[key] = value;
  }
  kept[day] = nextUsage;
  return {
    ...ledger,
    bots: {
      ...ledger.bots,
      [botId]: { ...bot, usage: kept, lastSlotAt: at },
    },
  };
}

const ACTION_ALIASES: Record<string, ProactivityAction> = {
  idea: "ideas",
  ideas: "ideas",
  asking: "askingForIdeas",
  asking_for_ideas: "askingForIdeas",
  "asking-for-ideas": "askingForIdeas",
  askingforideas: "askingForIdeas",
  ask_ideas: "askingForIdeas",
  question: "questions",
  questions: "questions",
  ask: "questions",
  next_step: "nextSteps",
  next_steps: "nextSteps",
  "next-steps": "nextSteps",
  nextsteps: "nextSteps",
  next: "nextSteps",
};

export function parseProactivityAction(value: unknown): ProactivityAction | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace(/\s+/g, "_");
  return ACTION_ALIASES[key] ?? null;
}

function parseResultObject(value: unknown): ProactivityResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.quiet === true) return null;
  const action = parseProactivityAction(raw.action ?? raw.kind ?? raw.type);
  const text = typeof raw.text === "string" ? raw.text : typeof raw.message === "string" ? raw.message : "";
  if (!action || !text.trim()) return null;
  return { action, text: text.trim() };
}

/**
 * Reads a proactive turn's reply. Accepted shapes:
 *   {"action":"ideas","text":"..."} (plain or in a ```json fence)
 *   ACTION: ideas
 *   ...
 * A reply with no action marker is not structured (null); NOTHING NEW is null too.
 */
export function parseProactiveResult(text: string): ProactivityResult | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/^[\s*_`"'.!-]*(?:nothing new|nothing to share)[\s*_`"'.!-]*$/i.test(trimmed)) return null;
  if (/^\{\s*"quiet"\s*:\s*true\s*\}$/i.test(trimmed)) return null;
  try {
    const parsed = parseResultObject(JSON.parse(trimmed));
    if (parsed) return parsed;
    const quiet = JSON.parse(trimmed) as { quiet?: unknown };
    if (quiet?.quiet === true) return null;
  } catch {
    // Not plain JSON; try a fenced block or a marker line below.
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    try {
      const parsed = parseResultObject(JSON.parse(fenced[1].trim()));
      if (parsed) return parsed;
    } catch {
      // The fence held no JSON; keep reading it as a message.
    }
  }
  const lines = trimmed.split(/\r?\n/);
  const marker = /^\s*(?:proactivity[_\s-]*action|action|intent)\s*[:\-]\s*(.+?)\s*$/i;
  for (let index = 0; index < Math.min(lines.length, 4); index++) {
    const match = marker.exec(lines[index] ?? "");
    if (!match) continue;
    const action = parseProactivityAction(match[1]);
    if (!action) continue;
    const body = [...lines.slice(0, index), ...lines.slice(index + 1)].join("\n").trim();
    if (!body) continue;
    return { action, text: body };
  }
  return null;
}

/** Instructions for a component's managed proactivity routine. */
export function proactivityPrompt(
  policy: ProactivityPolicy,
  options: { name?: string; kind?: "worker" | "agent" | "companion" } = {},
): string {
  const actions = PROACTIVITY_ACTIONS.filter((action) => policy.actions[action]).map(
    (action) => `${PROACTIVITY_ACTION_LABELS[action]} (${action})`,
  );
  const topics =
    policy.topics.length > 0
      ? `Topics the person cares about: ${policy.topics.join("; ")}.`
      : "Topics the person cares about: none listed; use what you know about their work.";
  const subject = options.name ? `${options.name}` : "the component";
  return [
    `You are ${subject}'s proactive check-in. Decide whether there is one useful thing to share with the person in this chat now.`,
    `Allowed actions: ${actions.join(", ") || "none"}. Do not use an action that is not listed.`,
    topics,
    "Rules:",
    "- Write only in this chat with the person. Never message other people or channels unless a person asked you to.",
    "- If nothing is genuinely useful, reply exactly: NOTHING NEW. Do not send filler or repeat an earlier message.",
    "- Ideas and next steps are normal, non-blocking messages. Asking for ideas is also a normal message that invites a reply; it must not block.",
    "- Questions must be an Ask Card that waits for the person, using the ask_card tool with kind question; only do this when the Questions action is allowed.",
    `- At most ${policy.maxMessagesPerDay} proactive messages a day and ${policy.maxQuestionsPerDay} question(s) a day. Quiet hours are ${policy.quietHours.start} to ${policy.quietHours.end} local time; do not wake the person then.`,
    "- End with a JSON object: {\"action\":\"ideas|askingForIdeas|questions|nextSteps\",\"text\":\"the message\"}.",
  ].join("\n");
}

export function isProactivityAction(value: unknown): value is ProactivityAction {
  return (PROACTIVITY_ACTIONS as readonly string[]).includes(value as string);
}
