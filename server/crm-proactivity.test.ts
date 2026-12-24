import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  PROACTIVITY_CRM_SIGNALS,
  defaultProactivityCrmSettings,
  type ProactivityPolicy,
} from "../shared/proactivity.ts";
import type { CrmActor, CrmPipeline } from "../shared/crm.ts";
import { CrmManager } from "./crm.ts";
import { CrmProactivityError, CrmProactivityStore } from "./crm-proactivity.ts";
import { ProactivityManager } from "./proactivity.ts";
import type { BotRecord } from "./store.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const DAY = 86_400_000;
const OWNER: CrmActor = {
  id: "owner",
  role: "owner",
  kind: "person",
  name: "Owner",
};
const ALICE: CrmActor = {
  id: "alice",
  role: "member",
  kind: "person",
  name: "Alice",
};
const BOB: CrmActor = {
  id: "bob",
  role: "member",
  kind: "person",
  name: "Bob",
};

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
  let created = 0;
  const routines: {
    id: string;
    botId: string;
    schedule: { everyMinutes: number };
    prompt: string;
  }[] = [];
  return {
    routines,
    api: {
      listRoutines: () => routines.map((routine) => ({ ...routine })),
      create: (input: { botId: string; prompt: string }) => {
        created += 1;
        const routine = {
          id: `routine-${created}`,
          botId: input.botId,
          prompt: input.prompt,
          schedule: { everyMinutes: 120 },
        };
        routines.push(routine);
        return { ...routine };
      },
      update: (id: string, patch: { prompt?: string }) => {
        const routine = routines.find((candidate) => candidate.id === id);
        if (routine && patch.prompt !== undefined)
          routine.prompt = patch.prompt;
        return routine ? { ...routine } : null;
      },
      runNow: () => null,
    },
  };
}

function activePolicy(
  overrides: Partial<ProactivityPolicy> = {},
): ProactivityPolicy {
  return {
    enabled: true,
    actions: {
      ideas: true,
      askingForIdeas: false,
      questions: false,
      nextSteps: true,
    },
    quietHours: { start: "22:00", end: "08:00" },
    maxMessagesPerDay: 4,
    maxQuestionsPerDay: 1,
    cadenceMinutes: 120,
    topics: [],
    ...overrides,
  };
}

interface Delivered {
  botId: string;
  threadId: string;
  text: string;
  signal: string;
  key: string;
}

function setup(
  options: { crmEnabled?: boolean; policy?: Partial<ProactivityPolicy> } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-proactivity-"));
  let crmEnabled = options.crmEnabled ?? true;
  let at = NOW;
  const crm = new CrmManager({ file: join(dir, "crm.db"), now: () => at });
  const bots = [
    { id: "bot-alice", name: "Alice Bestie", owner: "alice" },
    { id: "bot-bob", name: "Bob Bestie", owner: "bob" },
  ] as (BotRecord & { owner: string })[];
  const delivered: Delivered[] = [];
  const manager = new ProactivityManager({
    store: fakeStore(bots),
    routines: () => fakeRoutines().api as never,
    file: join(dir, "proactivity.json"),
    crmSettingsFile: join(dir, "crm-proactivity.json"),
    now: () => at,
    timeZone: "UTC",
    crm: {
      enabled: () => crmEnabled,
      candidates: (now, timeZone) => crm.proactivityCandidates(now, timeZone),
      canSee: (candidate) =>
        candidate.userId === "owner" ||
        crm.canUserSeeCrmRecord(
          candidate.workspaceId,
          candidate.userId,
          candidate.recordType === "activity"
            ? "activities.view"
            : candidate.recordType === "quote"
              ? "quotes.view"
              : "leads.view",
          candidate.userId,
        ),
      targets: (userId) =>
        bots
          .filter((bot) => bot.owner === userId)
          .map((bot) => ({ botId: bot.id, threadId: `thread-${bot.id}` })),
      deliver: (target, text, candidate) => {
        delivered.push({
          botId: target.botId,
          threadId: target.threadId,
          text,
          signal: candidate.signal,
          key: candidate.key,
        });
        return true;
      },
    },
  });
  for (const bot of bots) {
    manager.updatePolicy(bot.id, activePolicy(options.policy));
  }
  return {
    crm,
    manager,
    bots,
    delivered,
    dir,
    setCrmEnabled: (value: boolean) => {
      crmEnabled = value;
    },
    setNow: (value: number) => {
      at = value;
    },
  };
}

function defaultPipeline(crm: CrmManager, workspaceId: string): CrmPipeline {
  const pipeline = crm
    .listPipelines(workspaceId)
    .find((item) => item.isDefault);
  if (!pipeline) throw new Error("Expected a default pipeline.");
  return pipeline;
}

function stageAt(pipeline: CrmPipeline, index: number) {
  const stage = pipeline.stages[index];
  if (!stage) throw new Error(`Expected pipeline stage ${index}.`);
  return stage;
}

function insertOutbound(
  crm: CrmManager,
  workspaceId: string,
  dealId: string,
  at: number,
) {
  const db = (crm as unknown as { db: DatabaseSync }).db;
  db.prepare(
    `INSERT INTO crm_email_events
      (id, workspace_id, mailbox, thread_key, direction, status, deal_id, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'outbound', 'sent', ?, 'owner', ?, ?)`,
  ).run(
    `mail-${dealId}`,
    workspaceId,
    "me@example.com",
    `thread-${dealId}`,
    dealId,
    at,
    at,
  );
}

function buildSignals(crm: CrmManager, now: number, workspaceId = "ws-a") {
  const pipeline = defaultPipeline(crm, workspaceId);
  const db = (crm as unknown as { db: DatabaseSync }).db;
  db.prepare("UPDATE crm_pipelines SET rotten_days = 2 WHERE id = ?").run(
    pipeline.id,
  );
  const deal = (title: string) =>
    crm.saveDeal(
      workspaceId,
      null,
      { title, ownerId: "alice", stageId: stageAt(pipeline, 0).id },
      OWNER,
    );

  const noReply = deal("No reply lead");
  insertOutbound(crm, workspaceId, noReply.id, now - 4 * DAY);

  const followUp = deal("Follow up lead");
  crm.createActivity(
    workspaceId,
    {
      kind: "call",
      title: "Call back",
      startsAt: now + 60 * 60_000,
      ownerId: "alice",
      recordType: "deal",
      recordId: followUp.id,
    },
    OWNER,
  );

  const overdueLead = deal("Overdue lead");
  crm.createActivity(
    workspaceId,
    {
      kind: "meeting",
      title: "Overdue review",
      startsAt: now - 2 * DAY,
      ownerId: "alice",
      recordType: "deal",
      recordId: overdueLead.id,
    },
    OWNER,
  );

  const replied = deal("Replied lead");
  db.prepare("UPDATE crm_deals SET reply_at = ? WHERE id = ?").run(
    now - 3 * 60 * 60_000,
    replied.id,
  );

  const rotten = deal("Rotten lead");
  db.prepare(
    "UPDATE crm_deals SET last_activity_at = ?, updated_at = ?, stage_entered_at = ? WHERE id = ?",
  ).run(now - 5 * DAY, now - 5 * DAY, now - 5 * DAY, rotten.id);

  const won = deal("Won lead");
  crm.moveDealStage(
    workspaceId,
    won.id,
    { stageId: stageAt(pipeline, 4).id, wonLostReason: "Signed" },
    OWNER,
  );

  const quoted = deal("Quote lead");
  crm.saveQuote(
    workspaceId,
    null,
    {
      subject: "Draft proposal",
      dealId: quoted.id,
      ownerId: "alice",
      items: [{ name: "Line", quantity: 1, unitPrice: "100" }],
    },
    OWNER,
  );
  const sent = crm.saveQuote(
    workspaceId,
    null,
    {
      subject: "Sent proposal",
      dealId: quoted.id,
      ownerId: "alice",
      items: [{ name: "Line", quantity: 1, unitPrice: "100" }],
    },
    OWNER,
  );
  crm.setQuoteStatus(workspaceId, sent.id, "sent", OWNER);
  return { pipeline, deal, noReply, followUp, replied, rotten, won, quoted };
}

describe("CRM proactivity settings store", () => {
  it("defaults on per workspace, validates updates, and persists", () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-crm-settings-"));
    const file = join(dir, "crm-proactivity.json");
    const store = new CrmProactivityStore({ file, now: () => NOW });
    expect(store.get("ws-a")).toEqual(defaultProactivityCrmSettings());
    expect(defaultProactivityCrmSettings()).toMatchObject({
      enabled: true,
      quietHours: { start: "22:00", end: "08:00" },
      maxMessagesPerDay: 4,
      maxQuestionsPerDay: 1,
    });
    const saved = store.update("ws-a", {
      enabled: false,
      signals: { quoteWaiting: false },
      quietHours: { start: "21:30", end: "07:15" },
      maxMessagesPerDay: 2,
      maxQuestionsPerDay: 0,
    });
    expect(saved).toMatchObject({
      enabled: false,
      signals: { quoteWaiting: false, leadNoReply: true },
      quietHours: { start: "21:30", end: "07:15" },
      maxMessagesPerDay: 2,
      maxQuestionsPerDay: 0,
    });
    expect(() =>
      store.update("ws-a", { quietHours: { start: "22:00", end: "22:00" } }),
    ).toThrow(CrmProactivityError);
    expect(() => store.update("ws-a", { maxMessagesPerDay: 0 })).toThrow(
      CrmProactivityError,
    );
    expect(() => store.update("ws-a", { maxQuestionsPerDay: 99 })).toThrow(
      CrmProactivityError,
    );
    const reloaded = new CrmProactivityStore({ file, now: () => NOW });
    expect(reloaded.get("ws-a")).toEqual(saved);
    expect(reloaded.get("ws-b")).toEqual(defaultProactivityCrmSettings());
  });
});

describe("CRM proactivity sweep", () => {
  it("fires each CRM signal once per lead per day, with facts and one-tap links, only in that user's chat", () => {
    const { crm, manager, delivered, dir, setNow } = setup({
      policy: { maxMessagesPerDay: 50 },
    });
    manager.updateCrmSettings("ws-a", {
      maxMessagesPerDay: 50,
      maxQuestionsPerDay: 20,
    });
    buildSignals(crm, NOW);

    const first = manager.sweepCrm(NOW);
    expect(first).toHaveLength(PROACTIVITY_CRM_SIGNALS.length);
    expect(new Set(first.map((item) => item.signal))).toEqual(
      new Set(PROACTIVITY_CRM_SIGNALS),
    );
    expect(first.every((item) => item.botId === "bot-alice")).toBe(true);
    expect(first.every((item) => item.threadId === "thread-bot-alice")).toBe(
      true,
    );
    expect(delivered).toHaveLength(PROACTIVITY_CRM_SIGNALS.length);
    for (const item of delivered) {
      expect(item.text).toMatch(
        /\[(Open lead|Open quotes|Open activities)\]\(buzz:\/\/plugin\?/,
      );
      expect(item.text).toContain("route.tab=");
      expect(item.text).not.toMatch(/undefined|NaN/);
    }
    const texts = Object.fromEntries(
      delivered.map((item) => [item.signal, item.text]),
    );
    expect(texts.leadNoReply).toContain(
      "No reply on No reply lead for 4 days.",
    );
    expect(texts.followUpDue).toContain(
      "Follow up on Follow up lead today: Call back.",
    );
    expect(texts.activityDue).toContain("overdue");
    expect(texts.replyArrived).toContain("New reply on Replied lead.");
    expect(texts.dealRotten).toContain("Rotten lead is rotten");
    expect(texts.dealClosed).toContain("Deal won: Won lead.");
    expect(texts.quoteWaiting).toMatch(/Q-\d+ for (Draft|Sent) proposal/);

    // The same lead + signal is never repeated on the same day, even after restart.
    expect(manager.sweepCrm(NOW + 30 * 60_000)).toEqual([]);
    const restarted = new ProactivityManager({
      store: fakeStore([
        { id: "bot-alice", name: "Alice Bestie" } as BotRecord,
        { id: "bot-bob", name: "Bob Bestie" } as BotRecord,
      ]),
      routines: () => fakeRoutines().api as never,
      file: join(dir, "proactivity.json"),
      crmSettingsFile: join(dir, "crm-proactivity.json"),
      now: () => NOW,
      timeZone: "UTC",
      crm: {
        enabled: () => true,
        candidates: (now, timeZone) => crm.proactivityCandidates(now, timeZone),
        canSee: () => true,
        targets: () => [{ botId: "bot-alice", threadId: "thread-bot-alice" }],
        deliver: () => true,
      },
    });
    expect(restarted.sweepCrm(NOW + 45 * 60_000)).toEqual([]);

    // Next day the persisted day key rolls over and continuing signals may fire again.
    setNow(NOW + DAY);
    const tomorrow = manager.sweepCrm(NOW + DAY);
    expect(tomorrow.map((item) => item.signal).sort()).toEqual(
      [
        "activityDue",
        "activityDue",
        "dealClosed",
        "dealRotten",
        "leadNoReply",
        "quoteWaiting",
      ].sort(),
    );
  });

  it("sends nothing when the paid CRM gate is off or the workspace switch is off", () => {
    const offGate = setup({
      crmEnabled: false,
      policy: { maxMessagesPerDay: 50 },
    });
    buildSignals(offGate.crm, NOW);
    expect(offGate.manager.sweepCrm(NOW)).toEqual([]);
    expect(offGate.delivered).toEqual([]);

    offGate.setCrmEnabled(true);
    offGate.manager.updateCrmSettings("ws-a", { enabled: false });
    expect(offGate.manager.sweepCrm(NOW)).toEqual([]);

    offGate.manager.updateCrmSettings("ws-a", {
      enabled: true,
      maxMessagesPerDay: 50,
      signals: { quoteWaiting: false },
    });
    const filtered = offGate.manager.sweepCrm(NOW);
    expect(filtered).toHaveLength(PROACTIVITY_CRM_SIGNALS.length - 1);
    expect(filtered.some((item) => item.signal === "quoteWaiting")).toBe(false);
  });

  it("keeps quiet hours, per-workspace quiet hours and the global pause", () => {
    const quiet = setup({ policy: { maxMessagesPerDay: 50 } });
    quiet.manager.updateCrmSettings("ws-a", { maxMessagesPerDay: 50 });
    buildSignals(quiet.crm, NOW);
    const late = Date.UTC(2026, 11, 23, 23, 0);
    quiet.setNow(late);
    expect(quiet.manager.sweepCrm(late)).toEqual([]);

    // Per-workspace quiet hours apply even when the component's own quiet hours allow it.
    quiet.setNow(NOW);
    quiet.manager.updateCrmSettings("ws-a", {
      maxMessagesPerDay: 50,
      quietHours: { start: "11:00", end: "13:00" },
    });
    expect(quiet.manager.sweepCrm(NOW)).toEqual([]);

    quiet.manager.updateCrmSettings("ws-a", {
      maxMessagesPerDay: 50,
      quietHours: { start: "22:00", end: "08:00" },
    });
    quiet.manager.setPaused(true);
    expect(quiet.manager.sweepCrm(NOW)).toEqual([]);
    quiet.manager.setPaused(false);
    expect(quiet.manager.sweepCrm(NOW)).toHaveLength(
      PROACTIVITY_CRM_SIGNALS.length,
    );
  });

  it("enforces the daily message cap and the default off policy", () => {
    const capped = setup();
    buildSignals(capped.crm, NOW);
    const first = capped.manager.sweepCrm(NOW);
    expect(first).toHaveLength(4);
    expect(capped.manager.sweepCrm(NOW + 60_000)).toEqual([]);

    const disabled = setup({ policy: { enabled: false } });
    disabled.manager.updateCrmSettings("ws-a", { maxMessagesPerDay: 50 });
    buildSignals(disabled.crm, NOW);
    expect(disabled.manager.sweepCrm(NOW)).toEqual([]);
  });

  it("respects workspace isolation and A8 view rights", () => {
    const isolated = setup({ policy: { maxMessagesPerDay: 50 } });
    isolated.manager.updateCrmSettings("ws-a", { maxMessagesPerDay: 50 });
    isolated.manager.updateCrmSettings("ws-b", {
      maxMessagesPerDay: 50,
      enabled: false,
    });
    buildSignals(isolated.crm, NOW, "ws-a");
    const bobPipeline = defaultPipeline(isolated.crm, "ws-b");
    isolated.crm.saveDeal(
      "ws-b",
      null,
      {
        title: "Other workspace lead",
        ownerId: "bob",
        stageId: stageAt(bobPipeline, 0).id,
      },
      OWNER,
    );
    const wsB = buildSignals(isolated.crm, NOW, "ws-b");
    expect(wsB.noReply.ownerId).toBe("alice");
    isolated.crm.saveDeal(
      "ws-b",
      null,
      {
        title: "Bob lead",
        ownerId: "bob",
        stageId: stageAt(bobPipeline, 0).id,
      },
      OWNER,
    );
    const first = isolated.manager.sweepCrm(NOW);
    expect(first.every((item) => item.threadId === "thread-bot-alice")).toBe(
      true,
    );
    expect(
      first.some((item) => item.text.includes("Other workspace lead")),
    ).toBe(false);
    expect(
      first.some(
        (item) =>
          item.text.includes("Other workspace lead") &&
          item.botId === "bot-bob",
      ),
    ).toBe(false);

    // A member with a no-rights role sees their own leads, never someone else's.
    const { crm } = isolated;
    crm.saveRole(
      "ws-a",
      null,
      { name: "No rights", permissions: [], memberIds: [BOB.id] },
      OWNER,
    );
    const bobLead = crm.saveDeal(
      "ws-a",
      null,
      {
        title: "Bob own lead",
        ownerId: "bob",
        stageId: stageAt(defaultPipeline(crm, "ws-a"), 0).id,
      },
      OWNER,
    );
    crm.createActivity(
      "ws-a",
      {
        kind: "call",
        title: "Bob task",
        startsAt: NOW + DAY - 60 * 60_000,
        ownerId: "bob",
        recordType: "deal",
        recordId: bobLead.id,
      },
      OWNER,
    );
    const bobCandidates = crm.proactivityCandidatesForActor(
      "ws-a",
      BOB,
      NOW + DAY,
      "UTC",
    );
    expect(bobCandidates.length).toBeGreaterThan(0);
    expect(
      bobCandidates.every(
        (candidate) =>
          candidate.leadId === bobLead.id || candidate.recordId === bobLead.id,
      ),
    ).toBe(true);
    expect(
      bobCandidates.some((candidate) => candidate.userId === "alice"),
    ).toBe(false);

    const aliceCandidates = crm.proactivityCandidatesForActor(
      "ws-a",
      ALICE,
      NOW,
      "UTC",
    );
    expect(aliceCandidates.length).toBeGreaterThan(0);
    expect(
      aliceCandidates.every((candidate) => candidate.workspaceId === "ws-a"),
    ).toBe(true);
  });
});
