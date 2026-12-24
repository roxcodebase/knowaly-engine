// biome-ignore-all lint/style/noNonNullAssertion: test fixtures use asserted pipeline stages, template ids and lead results.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CrmActor } from "../shared/crm.ts";
import type { CrmMailSummaryEntry } from "./crm-mail.ts";
import {
  CLIENT_FINDER_CLOSE_OUT_REASON,
  CLIENT_FINDER_TEMPLATES,
  defaultClientFinderDailySummary,
  normalizeClientFinderLead,
} from "../shared/client-finder.ts";
import {
  defaultProactivityCrmSettings,
  type ProactivityPolicy,
} from "../shared/proactivity.ts";
import { CrmManager } from "./crm.ts";
import type { CrmMailTransport } from "./crm-mail.ts";
import { ClientFinderError, ClientFinderManager } from "./client-finder.ts";
import { ProactivityManager } from "./proactivity.ts";
import { createBlueprintRoutes } from "./routes/blueprints.ts";
import type { RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";
import { WorkflowManager } from "./workflows/runner.ts";
import type { BotRecord } from "./store.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const DAY = 86_400_000;
const WS = "ws-1";
const WS2 = "ws-2";
const OWNER: CrmActor = {
  id: "owner",
  role: "owner",
  kind: "person",
  name: "Owner",
};
const MEMBER: CrmActor = {
  id: "member-1",
  role: "member",
  kind: "person",
  name: "Member",
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

class FakeMail implements CrmMailTransport {
  accounts = ["me@example.com"];
  state: "connected" | "signed-out" | "unavailable" = "connected";
  foldersData = [
    {
      path: "INBOX",
      name: "Inbox",
      role: "inbox",
      selectable: true,
      unread: 0,
      total: 0,
    },
    {
      path: "Sent",
      name: "Sent",
      role: "sent",
      selectable: true,
      unread: 0,
      total: 0,
    },
    {
      path: "Drafts",
      name: "Drafts",
      role: "drafts",
      selectable: true,
      unread: 0,
      total: 0,
    },
    {
      path: "Trash",
      name: "Trash",
      role: "trash",
      selectable: true,
      unread: 0,
      total: 0,
    },
  ];
  data: Record<string, CrmMailSummaryEntry[]> = {};
  sent: Array<{ to: string[]; subject: string; text: string }> = [];
  seq = 0;

  status() {
    return { state: this.state, accounts: this.accounts };
  }
  async folders(address: string) {
    return { account: address, folders: this.foldersData };
  }
  async messages(address: string, input: { mailbox?: string; limit?: number }) {
    const mailbox = input.mailbox ?? "INBOX";
    const list = this.messagesFor(address, mailbox);
    return {
      account: address,
      mailbox,
      total: list.length,
      messages: list.slice(0, input.limit ?? 50),
    };
  }
  async read(address: string, input: { mailbox?: string; uid: number }) {
    const mailbox = input.mailbox ?? "INBOX";
    const summary = this.messagesFor(address, mailbox).find(
      (item) => item.uid === input.uid,
    );
    return {
      account: address,
      mailbox,
      uid: input.uid,
      from: summary?.from ?? "",
      to: summary?.to ?? [],
      cc: [],
      replyTo: [],
      subject: summary?.subject ?? "",
      date: summary?.date ?? null,
      unread: summary?.unread ?? false,
      text: "Message text",
      truncated: false,
      attachments: [],
      messageId: summary?.messageId,
    };
  }
  async saveDraft() {
    return { account: "me@example.com", mailbox: "Drafts", uid: 1 };
  }
  async send(
    address: string,
    input: { to?: string[]; subject: string; text: string },
  ) {
    const to = input.to ?? [];
    this.seq += 1;
    const messageId = `<sent-${this.seq}@example.com>`;
    this.sent.push({ to, subject: input.subject, text: input.text });
    this.messagesFor(address, "Sent").push({
      uid: this.seq,
      from: address,
      to,
      subject: input.subject,
      date: new Date(NOW).toISOString(),
      unread: false,
      messageId,
    });
    return {
      account: address,
      messageId,
      accepted: to,
      rejected: [],
      filed: true,
    };
  }
  async move() {
    return { moved: [] };
  }
  async setSeen() {
    return { seen: true };
  }
  messagesFor(address: string, mailbox: string) {
    const key = `${address}:${mailbox}`;
    this.data[key] ??= [];
    return this.data[key];
  }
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

function fakeRoutines() {
  const routines: Array<{
    id: string;
    botId: string;
    schedule: { everyMinutes: number };
    prompt: string;
  }> = [];
  return {
    listRoutines: () => routines.map((routine) => ({ ...routine })),
    create: (input: { botId: string; prompt: string }) => {
      const routine = {
        id: `routine-${routines.length + 1}`,
        botId: input.botId,
        prompt: input.prompt,
        schedule: { everyMinutes: 120 },
      };
      routines.push(routine);
      return { ...routine };
    },
    update: (id: string, patch: { prompt?: string }) => {
      const routine = routines.find((item) => item.id === id);
      if (routine && patch.prompt !== undefined) routine.prompt = patch.prompt;
      return routine ? { ...routine } : null;
    },
    runNow: () => null,
  };
}

function setup(options: { crmEnabled?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "omb-client-finder-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  let now = NOW;
  let crmEnabled = options.crmEnabled ?? true;
  const mail = new FakeMail();
  const crm = new CrmManager({
    file: join(dir, "crm.db"),
    filesDir: join(dir, "files"),
    now: () => now,
    mail,
  });
  let workerSeq = 0;
  const workflows = new WorkflowManager({
    dataDir: dir,
    now: () => now,
    worker: () => undefined,
    createThread: () => {
      workerSeq += 1;
      return `thread-${workerSeq}`;
    },
    startTurn: async () => {},
    interruptTurn: async () => {},
    workerReply: () => "",
  });
  cleanups.push(() => workflows.stop());
  const bot = {
    id: "bot-1",
    name: "Bestie",
    threadId: "thread-1",
  } as BotRecord;
  const delivered: Array<{ botId: string; threadId: string; text: string }> =
    [];
  const proactivity = new ProactivityManager({
    store: {
      bots: [bot],
      bot: (id: string) => (id === bot.id ? bot : null),
      patchBot: (_id: string, patch: Partial<BotRecord>) => {
        Object.assign(bot, patch);
        return bot;
      },
    } as never,
    routines: () => fakeRoutines() as never,
    file: join(dir, "proactivity.json"),
    crmSettingsFile: join(dir, "crm-proactivity.json"),
    now: () => now,
    timeZone: "UTC",
    crm: {
      enabled: () => crmEnabled,
      candidates: () => [],
      canSee: () => true,
      targets: (userId) =>
        userId === "owner" ? [{ botId: bot.id, threadId: bot.threadId }] : [],
      deliver: () => false,
      deliverText: (target, text) => {
        delivered.push({
          botId: target.botId,
          threadId: target.threadId,
          text,
        });
        return true;
      },
    },
  });
  proactivity.updatePolicy(bot.id, activePolicy());
  proactivity.updateCrmSettings(WS, {
    ...defaultProactivityCrmSettings(),
    quietHours: { start: "22:00", end: "08:00" },
    maxMessagesPerDay: 4,
  });
  proactivity.updateCrmSettings(WS2, {
    ...defaultProactivityCrmSettings(),
    quietHours: { start: "22:00", end: "08:00" },
    maxMessagesPerDay: 4,
  });
  const manager = new ClientFinderManager({
    file: join(dir, "client-finder.json"),
    crm: () => crm,
    workflows: () => workflows,
    crmEnabled: () => crmEnabled,
    proactivity: () => proactivity,
    now: () => now,
    timeZone: () => "UTC",
  });
  return {
    dir,
    crm,
    workflows,
    mail,
    manager,
    proactivity,
    delivered,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
      return now;
    },
    setCrmEnabled: (value: boolean) => {
      crmEnabled = value;
    },
  };
}

function lead(overrides: Record<string, unknown> = {}) {
  return {
    contactName: "Ada Lovelace",
    email: "ada@acmedental.test",
    companyName: "Acme Dental",
    website: "https://acmedental.test",
    sourceUrl: "https://acmedental.test/contact",
    fitNote: "Local dental clinic with an outdated site and no booking form.",
    source: "web_search",
    ...overrides,
  };
}

async function installed() {
  const ctx = setup();
  const result = ctx.manager.install(WS, OWNER);
  return {
    ...ctx,
    install: result,
    pipeline: result.pipeline,
    state: result.state,
  };
}

describe("Agency client finder pack", () => {
  it("installs the pipeline, templates and flow set cleanly and stays editable", () => {
    const ctx = setup();
    const result = ctx.manager.install(WS, OWNER);
    expect(result.alreadyInstalled).toBe(false);
    expect(result.pipeline.name).toBe("Agency clients");
    expect(result.pipeline.stages.map((stage) => stage.name)).toEqual([
      "New",
      "Researched",
      "Audited",
      "Contacted",
      "Replied",
      "Meeting booked",
      "Won",
      "Lost",
    ]);
    const replied = result.pipeline.stages.find(
      (stage) => stage.name === "Replied",
    )!;
    expect(result.pipeline.replyStageId).toBe(replied.id);
    expect(result.templates.map((template) => template.name)).toEqual(
      CLIENT_FINDER_TEMPLATES.map((template) => template.name),
    );
    expect(result.templates).toHaveLength(5);
    for (const template of result.templates) {
      expect(template.body.length).toBeGreaterThan(20);
      expect(template.active).toBe(true);
    }
    expect(result.flows).toHaveLength(5);
    const job = result.flows.find((flow) => flow.name.endsWith("find leads"))!;
    expect(job.workspaceId).toBe(WS);
    expect(
      job.nodes
        .filter((node) => node.type === "ask_bestie")
        .map((node) => node.name),
    ).toEqual([
      "Find leads",
      "Research each lead",
      "Audit site",
      "Add lead with contact and fit note",
      "Send audit mail",
      "Run follow-ups",
    ]);
    const followUps = result.flows.find((flow) =>
      flow.name.endsWith("follow-ups"),
    )!;
    expect(
      followUps.nodes.find((node) => node.type === "start")?.config.trigger,
    ).toMatchObject({
      on: "crm.lead.no_reply_after",
      days: 3,
      conditions: [
        { field: "pipelineId", op: "equals", value: result.pipeline.id },
      ],
    });
    const state = result.state;
    expect(state.dryRun).toBe(true);
    expect(state.touchLimit).toBe(3);
    expect(state.dailySummary).toMatchObject(defaultClientFinderDailySummary());
    // Everything stays editable through the existing CRM and Flows paths.
    const renamed = ctx.crm.renameStage(
      WS,
      result.pipeline.stages[1]!.id,
      "Checked",
      OWNER,
    );
    expect(
      renamed.stages.find((stage) => stage.id === result.pipeline.stages[1]!.id)
        ?.name,
    ).toBe("Checked");
    const template = ctx.crm.saveTemplate(
      WS,
      state.templateIds.audit,
      {
        name: "Edited audit",
        subject: "Edited subject {{organisation.name}}",
        body: "Hi {{person.name}}, one clear next step.",
      },
      OWNER,
    );
    expect(template.subject).toContain("Edited subject");
    const updatedFlow = ctx.workflows.update(job.id, {
      nodes: job.nodes.map((node) =>
        node.id === "audit"
          ? {
              ...node,
              name: "Audit the public site",
              config: { prompt: "Edited audit prompt" },
            }
          : node,
      ),
      edges: job.edges,
    });
    expect(updatedFlow.nodes.find((node) => node.id === "audit")?.name).toBe(
      "Audit the public site",
    );
    const settings = ctx.manager.updateSettings(WS, OWNER, {
      dryRun: false,
      dailySummary: {
        time: "09:30",
        template: "Today: {found} found, {closedOut} closed.",
      },
    });
    expect(settings.dryRun).toBe(false);
    expect(settings.dailySummary).toMatchObject({
      time: "09:30",
      template: "Today: {found} found, {closedOut} closed.",
    });
    expect(() =>
      ctx.manager.updateSettings(WS, MEMBER, { dryRun: false }),
    ).toThrow(ClientFinderError);
    // A second install is clean and idempotent.
    const again = ctx.manager.install(WS, OWNER);
    expect(again.alreadyInstalled).toBe(true);
    expect(again.pipeline.id).toBe(result.pipeline.id);
  });

  it("sends nothing in dry-run, shows the list and mail, and sends only after dry-run is off", async () => {
    const ctx = await installed();
    ctx.manager.addLead(WS, OWNER, lead());
    const dry = await ctx.manager.runOutreach(WS, OWNER);
    expect(dry.dryRun).toBe(true);
    expect(dry.sent).toBe(0);
    expect(ctx.mail.sent).toHaveLength(0);
    expect(dry.preview?.leads).toHaveLength(1);
    expect(dry.preview?.mails).toHaveLength(1);
    expect(dry.preview?.mails[0]).toMatchObject({
      companyName: "Acme Dental",
      email: "ada@acmedental.test",
      fitNote: "Local dental clinic with an outdated site and no booking form.",
      action: "send_audit",
      templateKey: "audit",
    });
    expect(dry.preview?.mails[0]?.subject).toContain("Acme Dental");
    const afterDry = ctx.crm.listDeals(WS, { pipelineId: ctx.pipeline.id })
      .items[0]!;
    expect(afterDry.stageId).toBe(ctx.state.stageIds.audited);
    ctx.manager.updateSettings(WS, OWNER, { dryRun: false });
    const sent = await ctx.manager.runOutreach(WS, OWNER);
    expect(sent).toMatchObject({ dryRun: false, sent: 1, closedOut: 0 });
    expect(ctx.mail.sent).toHaveLength(1);
    expect(ctx.mail.sent[0]?.to).toEqual(["ada@acmedental.test"]);
    const contacted = ctx.crm.getDeal(WS, afterDry.id).deal;
    expect(contacted.stageId).toBe(ctx.state.stageIds.contacted);
  });

  it("holds the 3-touch rule: audit, follow-up 1, follow-up 2, then Lost with the reason", async () => {
    const ctx = await installed();
    ctx.manager.updateSettings(WS, OWNER, { dryRun: false });
    const added = ctx.manager.addLead(WS, OWNER, lead());
    // Touch 1: audit mail.
    const first = await ctx.manager.runOutreach(WS, OWNER);
    expect(first.sent).toBe(1);
    expect(ctx.mail.sent).toHaveLength(1);
    expect(ctx.mail.sent[0]?.subject).toContain("Quick website fix");
    // Not due yet: no early follow-up.
    const early = await ctx.manager.runOutreach(WS, OWNER);
    expect(early.sent).toBe(0);
    expect(ctx.mail.sent).toHaveLength(1);
    expect(early.results[0]).toMatchObject({
      status: "skipped",
      reason: "follow_up_not_due",
    });
    // Touch 2: follow-up 1 after 3 days.
    ctx.advance(3 * DAY);
    const second = await ctx.manager.runOutreach(WS, OWNER);
    expect(second.sent).toBe(1);
    expect(ctx.mail.sent).toHaveLength(2);
    expect(ctx.mail.sent[1]?.subject).toContain("Re: Quick website fix");
    expect(second.results[0]).toMatchObject({
      status: "sent",
      action: "followUp1",
      touches: 2,
    });
    // Touch 3: follow-up 2 after 3 more days, then closed out and moved to Lost.
    ctx.advance(3 * DAY);
    const third = await ctx.manager.runOutreach(WS, OWNER);
    expect(third.sent).toBe(1);
    expect(third.closedOut).toBe(1);
    expect(ctx.mail.sent).toHaveLength(3);
    expect(ctx.mail.sent[2]?.subject).toContain("Last note");
    const lost = ctx.crm.getDeal(WS, added.lead.id).deal;
    expect(lost.stageId).toBe(ctx.state.stageIds.lost);
    expect(lost.outcome).toBe("lost");
    expect(lost.wonLostReason).toBe(CLIENT_FINDER_CLOSE_OUT_REASON);
    // Further runs never send a fourth touch.
    ctx.advance(30 * DAY);
    const more = await ctx.manager.runOutreach(WS, OWNER);
    expect(more.sent).toBe(0);
    expect(more.closedOut).toBe(0);
    expect(ctx.mail.sent).toHaveLength(3);
    // The close-out template exists but the automated sequence never sends it as a fourth touch.
    expect(
      ctx.crm.getTemplate(WS, ctx.state.templateIds.closeOut, OWNER).name,
    ).toContain("Close-out");
  });

  it("moves a reply to Replied and stops all follow-ups", async () => {
    const ctx = await installed();
    ctx.manager.updateSettings(WS, OWNER, { dryRun: false });
    const added = ctx.manager.addLead(WS, OWNER, lead());
    await ctx.manager.runOutreach(WS, OWNER);
    expect(ctx.mail.sent).toHaveLength(1);
    ctx.manager.markReplied(WS, OWNER, added.lead.id);
    expect(ctx.crm.getDeal(WS, added.lead.id).deal.stageId).toBe(
      ctx.state.stageIds.replied,
    );
    ctx.advance(30 * DAY);
    const stopped = await ctx.manager.runOutreach(WS, OWNER);
    expect(stopped.sent).toBe(0);
    expect(ctx.mail.sent).toHaveLength(1);
    expect(stopped.results[0]).toMatchObject({
      status: "skipped",
      reason: "reply_stops_follow_ups",
    });
  });

  it("moves a booking to Meeting booked and sends the confirmation after booking", async () => {
    const ctx = await installed();
    ctx.manager.updateSettings(WS, OWNER, { dryRun: false });
    const added = ctx.manager.addLead(WS, OWNER, lead());
    await ctx.manager.runOutreach(WS, OWNER);
    const booked = await ctx.manager.markBooked(WS, OWNER, added.lead.id);
    expect(booked.deal.stageId).toBe(ctx.state.stageIds.meetingBooked);
    expect(booked.confirmation).toMatchObject({
      sent: true,
      templateKey: "meetingConfirmation",
    });
    expect(ctx.mail.sent).toHaveLength(2);
    expect(ctx.mail.sent[1]?.subject).toContain("Meeting confirmed");
    const again = await ctx.manager.confirmPendingBookings(WS, OWNER);
    expect(again).toHaveLength(0);
    expect(ctx.mail.sent).toHaveLength(2);
    // A booking made by the CRM directly also gets its confirmation on the next pass.
    const second = ctx.manager.addLead(
      WS,
      OWNER,
      lead({
        contactName: "Grace Hopper",
        email: "grace@navy.test",
        companyName: "Navy Systems",
        website: "https://navy.test",
      }),
    );
    await ctx.manager.runOutreach(WS, OWNER, { leadIds: [second.lead.id] });
    ctx.crm.moveDealStage(
      WS,
      second.lead.id,
      { stageId: ctx.state.stageIds.meetingBooked },
      OWNER,
    );
    const pending = await ctx.manager.confirmPendingBookings(WS, OWNER);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      sent: true,
      templateKey: "meetingConfirmation",
    });
    // In dry-run, a booking shows the confirmation and sends nothing.
    ctx.manager.updateSettings(WS, OWNER, { dryRun: true });
    const dryAdded = ctx.manager.addLead(
      WS,
      OWNER,
      lead({
        contactName: "Linus",
        email: "linus@kernel.test",
        companyName: "Kernel Works",
        website: "https://kernel.test",
      }),
    );
    const before = ctx.mail.sent.length;
    const dryBooked = await ctx.manager.markBooked(WS, OWNER, dryAdded.lead.id);
    expect(dryBooked.deal.stageId).toBe(ctx.state.stageIds.meetingBooked);
    expect(dryBooked.confirmation).toMatchObject({
      dryRun: true,
      sent: false,
      templateKey: "meetingConfirmation",
    });
    expect(ctx.mail.sent).toHaveLength(before);
  });

  it("respects the paid CRM gate when off, including after install", async () => {
    const off = setup({ crmEnabled: false });
    expect(() => off.manager.install(WS, OWNER)).toThrowError(
      /paid CRM add-on is off/,
    );
    expect(off.manager.getState(WS)).toBeNull();
    const ctx = await installed();
    ctx.manager.updateSettings(WS, OWNER, { dryRun: false });
    ctx.manager.addLead(WS, OWNER, lead());
    ctx.setCrmEnabled(false);
    await expect(ctx.manager.runOutreach(WS, OWNER)).rejects.toMatchObject({
      status: 403,
    });
    expect(ctx.mail.sent).toHaveLength(0);
    expect(() =>
      ctx.manager.updateSettings(WS, OWNER, { dryRun: true }),
    ).toThrow(ClientFinderError);
    await expect(ctx.manager.dailySummary(WS, OWNER)).rejects.toMatchObject({
      status: 403,
    });
    await expect(ctx.manager.sweep()).resolves.toEqual([]);
  });

  it("isolates workspaces and enforces install rights", async () => {
    const ctx = setup();
    expect(() => ctx.manager.install(WS, MEMBER)).toThrowError(
      /Only the owner or an admin/,
    );
    const one = ctx.manager.install(WS, OWNER);
    const two = ctx.manager.install(WS2, OWNER);
    expect(one.pipeline.id).not.toBe(two.pipeline.id);
    expect(one.state.flowIds.job).not.toBe(two.state.flowIds.job);
    expect(ctx.workflows.get(one.state.flowIds.job)?.workspaceId).toBe(WS);
    expect(ctx.workflows.get(two.state.flowIds.job)?.workspaceId).toBe(WS2);
    ctx.manager.updateSettings(WS, OWNER, { dryRun: false });
    ctx.manager.addLead(WS, OWNER, lead());
    expect(ctx.crm.listDeals(WS, { pipelineId: one.pipeline.id }).total).toBe(
      1,
    );
    expect(ctx.crm.listDeals(WS2, { pipelineId: two.pipeline.id }).total).toBe(
      0,
    );
    const runTwo = await ctx.manager.runOutreach(WS2, OWNER);
    expect(runTwo.preview?.leads).toHaveLength(0);
    expect(ctx.mail.sent).toHaveLength(0);
    const runOne = await ctx.manager.runOutreach(WS, OWNER);
    expect(runOne.sent).toBe(1);
    expect(ctx.crm.listDeals(WS2, { pipelineId: two.pipeline.id }).total).toBe(
      0,
    );
    expect(ctx.manager.getState(WS2)?.dryRun).toBe(true);
    expect(ctx.manager.getState(WS)?.dryRun).toBe(false);
    expect(() =>
      ctx.manager.addLead(
        WS,
        OWNER,
        lead({ email: "made-up", source: "paid_database" }),
      ),
    ).toThrowError(/Do not invent an email|Paid lead databases/);
  });

  it("counts found, emailed, replied, booked and closed out today and lets the daily summary be edited", async () => {
    const ctx = await installed();
    ctx.manager.updateSettings(WS, OWNER, { dryRun: false });
    const a = ctx.manager.addLead(WS, OWNER, lead());
    const b = ctx.manager.addLead(
      WS,
      OWNER,
      lead({
        contactName: "Bob",
        email: "bob@beta.test",
        companyName: "Beta Works",
        website: "https://beta.test",
      }),
    );
    const c = ctx.manager.addLead(
      WS,
      OWNER,
      lead({
        contactName: "Cara",
        email: "cara@gamma.test",
        companyName: "Gamma Studio",
        website: "https://gamma.test",
      }),
    );
    await ctx.manager.runOutreach(WS, OWNER);
    expect(ctx.mail.sent).toHaveLength(3);
    ctx.manager.markReplied(WS, OWNER, a.lead.id);
    await ctx.manager.markBooked(WS, OWNER, c.lead.id);
    const today = await ctx.manager.dailySummary(WS, OWNER);
    expect(today).toMatchObject({
      day: "2026-12-23",
      found: 3,
      emailed: 3,
      replied: 1,
      booked: 1,
      closedOut: 0,
    });
    expect(today.text).toContain("3 found");
    expect(today.text).toContain("1 booked");
    // The remaining lead gets follow-up 1, then follow-up 2 and close-out on later days.
    ctx.advance(3 * DAY);
    await ctx.manager.runOutreach(WS, OWNER);
    ctx.advance(3 * DAY);
    const closed = await ctx.manager.runOutreach(WS, OWNER, {
      leadIds: [b.lead.id],
    });
    expect(closed.closedOut).toBe(1);
    const closedSummary = await ctx.manager.dailySummary(WS, OWNER);
    expect(closedSummary).toMatchObject({ emailed: 1, closedOut: 1 });
    expect(closedSummary.text).toContain("1 closed out");
    ctx.manager.updateSettings(WS, OWNER, {
      dailySummary: {
        template:
          "Summary {day}: {found} found, {emailed} emailed, {replied} replied, {booked} booked, {closedOut} closed out.",
      },
    });
    const edited = await ctx.manager.dailySummary(WS, OWNER);
    expect(edited.text).toBe(
      "Summary 2026-12-29: 0 found, 1 emailed, 0 replied, 0 booked, 1 closed out.",
    );
    // Delivery respects quiet hours, dedupe and the proactivity caps.
    const quiet = await ctx.manager.deliverDailySummary(WS, OWNER, {
      now: Date.UTC(2026, 11, 29, 23, 0),
    });
    expect(quiet).toMatchObject({ delivered: false, reason: "quiet-hours" });
    expect(ctx.delivered).toHaveLength(0);
    const delivered = await ctx.manager.deliverDailySummary(WS, OWNER, {
      now: Date.UTC(2026, 11, 29, 12, 0),
    });
    expect(delivered).toMatchObject({ delivered: true });
    expect(ctx.delivered).toHaveLength(1);
    expect(ctx.delivered[0]?.text).toBe(
      "Summary 2026-12-29: 0 found, 1 emailed, 0 replied, 0 booked, 1 closed out.",
    );
    const repeat = await ctx.manager.deliverDailySummary(WS, OWNER, {
      now: Date.UTC(2026, 11, 29, 13, 0),
    });
    expect(repeat).toMatchObject({ delivered: false, reason: "already-sent" });
    expect(ctx.delivered).toHaveLength(1);
    // Cap check: a second proactivity message on the same day is refused when the cap is 1.
    ctx.proactivity.updateCrmSettings(WS, {
      ...defaultProactivityCrmSettings(),
      quietHours: { start: "22:00", end: "08:00" },
      maxMessagesPerDay: 1,
    });
    const capped = ctx.proactivity.deliverWorkspaceSummary(
      WS,
      "owner",
      "another-key",
      "Second message",
      Date.UTC(2026, 11, 29, 12, 0),
    );
    expect(capped).toMatchObject({ delivered: false, reason: "message-cap" });
    expect(ctx.delivered).toHaveLength(1);
  });

  it("refuses invented emails, missing fit notes and paid lead sources", () => {
    expect(normalizeClientFinderLead(lead({ email: "not-an-email" })).ok).toBe(
      false,
    );
    expect(normalizeClientFinderLead(lead({ fitNote: "short" })).ok).toBe(
      false,
    );
    expect(
      normalizeClientFinderLead(lead({ source: "paid_database" })).ok,
    ).toBe(false);
    const csv = normalizeClientFinderLead({
      name: "CSV Contact",
      contactEmail: "hello@public.test",
      company: "Public Co",
      why: "Fits the agency audit offer well.",
      source: "csv",
    });
    expect(csv.ok).toBe(true);
  });

  it("installs and updates the pack through the blueprint HTTP route with admin rights", async () => {
    const ctx = setup();
    const route = createBlueprintRoutes({
      clientFinder: () => ctx.manager,
      now: () => ctx.now(),
    });
    const owner = {
      kind: "loopback",
      trust: "owner",
      scopes: ["admin", "client"],
    } as unknown as RequestAuth;
    const member = {
      kind: "session",
      session: { id: "s-1" },
      scopes: [],
    } as unknown as RequestAuth;
    const call = async (
      method: string,
      path: string,
      payload?: unknown,
      auth: RequestAuth = owner,
    ) => {
      const calls: Array<{ status: number; body: unknown }> = [];
      const json = ((_res: unknown, status: number, body: unknown) => {
        calls.push({ status, body });
      }) as RouteContext["json"];
      const context = {
        path: new URL(`http://local${path}`).pathname,
        method,
        url: new URL(`http://local${path}`),
        auth,
        json,
        readBody: async () => payload,
        res: {},
        req: {},
      } as unknown as RouteContext;
      const out = await route(context);
      return { out, call: calls[0] ?? null };
    };
    const denied = await call(
      "POST",
      `/api/blueprints/agency-client-finder/install?workspace=${WS}`,
      {},
      member,
    );
    expect(denied.call?.status).toBe(403);
    const installed = await call(
      "POST",
      `/api/blueprints/agency-client-finder/install?workspace=${WS}`,
      { workspaceId: WS },
    );
    expect(installed.call?.status).toBe(201);
    expect(
      (installed.call?.body as { pipeline?: { name?: string } } | undefined)
        ?.pipeline?.name,
    ).toBe("Agency clients");
    const catalog = await call("GET", `/api/blueprints?workspace=${WS}`);
    expect(catalog.call?.status).toBe(200);
    expect(catalog.call?.body).toMatchObject({
      blueprints: [{ id: "agency-client-finder" }],
      installed: true,
    });
    const patched = await call(
      "PATCH",
      `/api/blueprints/agency-client-finder?workspace=${WS}`,
      {
        workspaceId: WS,
        dryRun: false,
        dailySummary: { template: "{found} found, {closedOut} closed out" },
      },
    );
    expect(patched.call?.status).toBe(200);
    expect(patched.call?.body).toMatchObject({
      state: {
        dryRun: false,
        dailySummary: { template: "{found} found, {closedOut} closed out" },
      },
    });
    const memberPatch = await call(
      "PATCH",
      `/api/blueprints/agency-client-finder?workspace=${WS}`,
      { workspaceId: WS, dryRun: true },
      member,
    );
    expect(memberPatch.call?.status).toBe(403);
    const added = await call(
      "POST",
      `/api/blueprints/agency-client-finder/leads?workspace=${WS}`,
      { workspaceId: WS, lead: lead() },
    );
    expect(added.call?.status).toBe(201);
    const run = await call(
      "POST",
      `/api/blueprints/agency-client-finder/run?workspace=${WS}`,
      { workspaceId: WS },
    );
    expect(run.call?.status).toBe(200);
    expect(run.call?.body).toMatchObject({ dryRun: false, sent: 1 });
  });
});
