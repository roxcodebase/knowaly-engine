// biome-ignore-all lint/style/noNonNullAssertion: test fixtures use asserted pipeline stages, event ids and parameters.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CrmActor } from "../shared/crm.ts";
import type {
  WorkflowEdge,
  WorkflowNode,
  WorkflowTriggerConfig,
} from "../shared/workflows.ts";
import { CrmManager } from "./crm.ts";
import type { CrmMailSummaryEntry, CrmMailTransport } from "./crm-mail.ts";
import {
  WorkflowManager,
  type WorkflowManagerOptions,
} from "./workflows/runner.ts";
import {
  WorkflowTriggerRegistry,
  type WorkflowTriggerEvent,
} from "./workflows/triggers.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const DAY = 86_400_000;
const WS = "ws-1";
const OWNER: CrmActor = {
  id: "owner",
  role: "owner",
  kind: "person",
  name: "Owner",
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
      inReplyTo: summary?.inReplyTo,
      references: summary?.references,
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
  addIncoming(
    from: string,
    subject: string,
    messageId: string,
    inReplyTo: string,
  ) {
    this.seq += 1;
    this.messagesFor("me@example.com", "INBOX").push({
      uid: this.seq,
      from,
      to: ["me@example.com"],
      subject,
      date: new Date(NOW).toISOString(),
      unread: true,
      messageId,
      inReplyTo,
      references: [inReplyTo],
    });
    return this.seq;
  }
}

const startNode = (trigger?: WorkflowTriggerConfig): WorkflowNode => ({
  id: "s",
  type: "start",
  name: "Start",
  position: { x: 0, y: 0 },
  config: trigger ? { trigger } : {},
});
const outputNode: WorkflowNode = {
  id: "o",
  type: "output",
  name: "Output",
  position: { x: 200, y: 0 },
  config: { value: [{ from: "s", path: "input" }] },
};
const startEdge: WorkflowEdge = { id: "s-o", source: "s", target: "o" };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "workflow-triggers-"));
  let now = NOW;
  let gate = true;
  const events: WorkflowTriggerEvent[] = [];
  const mail = new FakeMail();
  const crm = new CrmManager({
    file: join(dir, "crm.db"),
    filesDir: join(dir, "files"),
    now: () => now,
    mail,
    onTrigger: (event) => {
      events.push(event);
      manager.triggerEvent(event);
    },
  });
  const makeManager = () => {
    const options: WorkflowManagerOptions = {
      dataDir: dir,
      now: () => now,
      worker: () => undefined,
      createThread: () => null,
      startTurn: async () => undefined,
      interruptTurn: async () => undefined,
      workerReply: () => "",
      triggerEnabled: () => gate,
      triggerSweep: () => crm.sweepWorkflowTriggers(),
    };
    const created = new WorkflowManager(options);
    cleanups.push(() => created.stop());
    return created;
  };
  let manager = makeManager();
  cleanups.push(() => crm.close());
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const flow = (name: string, trigger?: WorkflowTriggerConfig) =>
    manager.create({
      name,
      nodes: [startNode(trigger), outputNode],
      edges: [startEdge],
    });
  const runs = (workflowId: string) =>
    manager.listRuns({ workflowId, limit: 20 });
  return {
    dir,
    crm,
    mail,
    events,
    flow,
    runs,
    get manager() {
      return manager;
    },
    restart: () => {
      manager.stop();
      manager = makeManager();
    },
    setNow: (value: number) => {
      now = value;
    },
    setGate: (value: boolean) => {
      gate = value;
    },
  };
}

describe("CRM Flows triggers", () => {
  it("fires every CRM trigger once with its typed payload and evaluates conditions", async () => {
    const h = setup();
    const { crm } = h;
    const pipeline = crm.listPipelines(WS).find((item) => item.isDefault)!;
    const stages = pipeline.stages;

    const createdFlow = h.flow("Lead created", { on: "crm.lead.created" });
    const stageFlow = h.flow("Stage moved", {
      on: "crm.lead.stage_moved",
      conditions: [{ field: "pipelineId", op: "equals", value: pipeline.id }],
    });
    const wonFlow = h.flow("Lead won", { on: "crm.lead.won" });
    const lostFlow = h.flow("Lead lost", { on: "crm.lead.lost" });
    const replyFlow = h.flow("Mail reply", { on: "crm.mail.reply_received" });
    const noReplyFlow = h.flow("No reply 3 days", {
      on: "crm.lead.no_reply_after",
      days: 3,
    });
    const noReplyFiveFlow = h.flow("No reply 5 days", {
      on: "crm.lead.no_reply_after",
      days: 5,
    });
    const rottenFlow = h.flow("Rotten", { on: "crm.lead.rotten" });
    const activityFlow = h.flow("Activity due", { on: "crm.activity.due" });

    const ada = crm.saveContact(
      WS,
      null,
      { name: "Ada Lovelace", email: "ada@example.com" },
      OWNER,
    );
    const nadia = crm.saveContact(
      WS,
      null,
      { name: "Nadia", email: "nadia@example.com" },
      OWNER,
    );
    const lead = crm.saveDeal(
      WS,
      null,
      {
        title: "Website redesign",
        amount: "5000",
        pipelineId: pipeline.id,
        stageId: stages[0]!.id,
        contactId: ada.id,
        source: "web",
      },
      OWNER,
    );
    expect(h.runs(createdFlow.id)).toHaveLength(1);
    expect(h.runs(createdFlow.id)[0]).toMatchObject({
      source: { kind: "trigger", trigger: "crm.lead.created" },
      input: {
        leadId: lead.id,
        title: "Website redesign",
        pipelineId: pipeline.id,
        stageId: stages[0]!.id,
        source: "web",
        amount: 500000,
        currency: "ZAR",
        createdAt: NOW,
      },
    });

    const moved = crm.moveDealStage(
      WS,
      lead.id,
      { stageId: stages[1]!.id },
      OWNER,
    );
    expect(h.runs(stageFlow.id)).toHaveLength(1);
    expect(h.runs(stageFlow.id)[0]?.input).toMatchObject({
      leadId: lead.id,
      pipelineId: pipeline.id,
      fromPipelineId: pipeline.id,
      fromStageId: stages[0]!.id,
      fromStageName: "New",
      toStageId: stages[1]!.id,
      toStageName: "Contacted",
    });

    crm.moveDealStage(WS, lead.id, { stageId: stages[3]!.id }, OWNER);
    expect(h.runs(wonFlow.id)).toHaveLength(0);
    crm.moveDealStage(
      WS,
      moved.id,
      { stageId: stages[4]!.id, wonLostReason: "Signed" },
      OWNER,
    );
    expect(h.runs(wonFlow.id)).toHaveLength(1);
    expect(h.runs(wonFlow.id)[0]?.input).toMatchObject({
      leadId: lead.id,
      wonReason: "Signed",
      amount: 500000,
    });
    expect(h.runs(lostFlow.id)).toHaveLength(0);

    const lostLead = crm.saveDeal(
      WS,
      null,
      { title: "Lost lead", pipelineId: pipeline.id, stageId: stages[0]!.id },
      OWNER,
    );
    crm.moveDealStage(
      WS,
      lostLead.id,
      { stageId: stages[5]!.id, wonLostReason: "Price" },
      OWNER,
    );
    expect(h.runs(lostFlow.id)).toHaveLength(1);
    expect(h.runs(lostFlow.id)[0]?.input).toMatchObject({
      leadId: lostLead.id,
      lostReason: "Price",
    });

    // Reply received: outbound mail then a linked inbound reply.
    const replyLead = crm.saveDeal(
      WS,
      null,
      {
        title: "Reply lead",
        pipelineId: pipeline.id,
        stageId: stages[0]!.id,
        contactId: ada.id,
      },
      OWNER,
    );
    const queued = await crm.composeMail(
      WS,
      {
        account: "me@example.com",
        contactId: ada.id,
        dealId: replyLead.id,
        subject: "Hello Ada",
        text: "Checking in",
      },
      OWNER,
    );
    const sent = await crm.approveMailSend(WS, queued.id, OWNER);
    h.mail.addIncoming(
      "Ada <ada@example.com>",
      "Re: Hello Ada",
      "<reply-1@example.com>",
      sent.messageId ?? "",
    );
    await crm.syncMail(WS, OWNER);
    expect(h.runs(replyFlow.id)).toHaveLength(1);
    expect(h.runs(replyFlow.id)[0]?.input).toMatchObject({
      leadId: replyLead.id,
      contactId: ada.id,
      mailbox: "me@example.com",
      senderEmail: "ada@example.com",
      subject: "Re: Hello Ada",
      messageId: "<reply-1@example.com>",
    });

    // No reply after days: another outbound mail with no reply.
    const silentLead = crm.saveDeal(
      WS,
      null,
      {
        title: "Silent lead",
        pipelineId: pipeline.id,
        stageId: stages[0]!.id,
        contactId: nadia.id,
      },
      OWNER,
    );
    const queuedSilent = await crm.composeMail(
      WS,
      {
        account: "me@example.com",
        contactId: nadia.id,
        dealId: silentLead.id,
        subject: "Following up",
        text: "Any news?",
      },
      OWNER,
    );
    await crm.approveMailSend(WS, queuedSilent.id, OWNER);
    h.setNow(NOW + 4 * DAY);
    h.manager.checkTriggers();
    const noReplyRuns = h.runs(noReplyFlow.id);
    expect(noReplyRuns).toHaveLength(1);
    expect(noReplyRuns[0]?.input).toMatchObject({
      leadId: silentLead.id,
      lastOutboundAt: NOW,
      lastReplyAt: null,
      daysWithoutReply: 4,
    });
    expect(h.runs(noReplyFiveFlow.id)).toHaveLength(0);

    // Activity due and rotten lead on the later sweep. Conditions restrict to known ids.
    const activity = crm.createActivity(
      WS,
      {
        kind: "call",
        title: "Follow up call",
        startsAt: NOW + DAY,
        recordType: "deal",
        recordId: silentLead.id,
        relations: [{ recordType: "deal", recordId: silentLead.id }],
      },
      OWNER,
    );
    const conditionedRotten = h.flow("Old lead rotten", {
      on: "crm.lead.rotten",
      conditions: [{ field: "leadId", op: "equals", value: silentLead.id }],
    });
    const conditionedActivity = h.flow("Specific activity due", {
      on: "crm.activity.due",
      conditions: [{ field: "activityId", op: "equals", value: activity.id }],
    });
    h.setNow(NOW + 20 * DAY);
    h.manager.checkTriggers();
    expect(h.runs(noReplyFlow.id)).toHaveLength(1);
    const rottenRuns = h.runs(conditionedRotten.id);
    expect(rottenRuns).toHaveLength(1);
    expect(rottenRuns[0]?.input).toMatchObject({
      leadId: silentLead.id,
      rottenDays: 14,
      lastActivityAt: NOW + 4 * DAY,
      daysSinceActivity: 16,
    });
    expect(h.runs(rottenFlow.id).length).toBeGreaterThanOrEqual(1);
    const dueRuns = h.runs(conditionedActivity.id);
    expect(dueRuns).toHaveLength(1);
    expect(dueRuns[0]?.input).toMatchObject({
      activityId: activity.id,
      kind: "call",
      title: "Follow up call",
      dueAt: NOW + DAY,
      leadId: silentLead.id,
    });
    expect(h.runs(activityFlow.id).length).toBeGreaterThanOrEqual(1);

    // A repeated sweep with the same activity/lead timestamps does not fire a second run.
    const before = h.runs(conditionedActivity.id).length;
    const createdBefore = h.runs(createdFlow.id).length;
    h.manager.checkTriggers();
    expect(h.runs(conditionedActivity.id)).toHaveLength(before);
    expect(h.runs(conditionedRotten.id)).toHaveLength(1);
    expect(h.runs(createdFlow.id)).toHaveLength(createdBefore);
  });

  it("filters lead.created conditions on pipeline and stage, and keeps workspaces isolated", () => {
    const h = setup();
    const { crm } = h;
    const custom = crm.createPipeline(WS, "Enterprise", OWNER);
    const stages = custom.stages;
    const flow = h.flow("Enterprise stage two", {
      on: "crm.lead.created",
      conditions: [
        { field: "pipelineId", op: "equals", value: custom.id },
        { field: "stageId", op: "equals", value: stages[1]!.id },
      ],
    });
    crm.saveDeal(
      WS,
      null,
      {
        title: "Wrong pipeline",
        pipelineId: crm.listPipelines(WS).find((item) => item.isDefault)!.id,
      },
      OWNER,
    );
    crm.saveDeal(
      WS,
      null,
      { title: "Wrong stage", pipelineId: custom.id, stageId: stages[0]!.id },
      OWNER,
    );
    expect(h.runs(flow.id)).toHaveLength(0);
    const matching = crm.saveDeal(
      WS,
      null,
      { title: "Right stage", pipelineId: custom.id, stageId: stages[1]!.id },
      OWNER,
    );
    expect(h.runs(flow.id)).toHaveLength(1);
    expect(h.runs(flow.id)[0]?.input).toMatchObject({
      leadId: matching.id,
      pipelineId: custom.id,
      stageId: stages[1]!.id,
    });

    const registry = new WorkflowTriggerRegistry();
    const workflow = { ...flow, workspaceId: "ws-a" };
    const event: WorkflowTriggerEvent = {
      id: "e1",
      type: "crm.lead.created",
      workspaceId: "ws-b",
      occurredAt: NOW,
      payload: { pipelineId: custom.id, stageId: stages[1]!.id },
    };
    expect(registry.matches(workflow, event)).toBe(false);
    expect(registry.matches({ ...workflow, workspaceId: "ws-b" }, event)).toBe(
      true,
    );
    expect(registry.matches({ ...workflow, workspaceId: "local" }, event)).toBe(
      true,
    );
  });

  it("dedupes one event per Flow and persists receipts across a restart", () => {
    const h = setup();
    const flow = h.flow("Lead created", { on: "crm.lead.created" });
    h.crm.saveDeal(WS, null, { title: "Once" }, OWNER);
    const event = h.events.find((item) => item.type === "crm.lead.created");
    expect(event).toBeDefined();
    expect(h.runs(flow.id)).toHaveLength(1);
    h.manager.triggerEvent(event!);
    expect(h.runs(flow.id)).toHaveLength(1);

    h.restart();
    h.manager.triggerEvent(event!);
    expect(h.runs(flow.id)).toHaveLength(1);
    const created = h.flow("Another created flow", { on: "crm.lead.created" });
    // A new Flow still receives the old event once; the existing Flow stays at one run.
    h.manager.triggerEvent(event!);
    expect(h.runs(flow.id)).toHaveLength(1);
    expect(h.runs(created.id)).toHaveLength(1);
  });

  it("hides CRM triggers, blocks firing and skips sweeps when the paid CRM gate is off", async () => {
    const h = setup();
    const flow = h.flow("Stage moved", { on: "crm.lead.stage_moved" });
    const noReplyFlow = h.flow("No reply", {
      on: "crm.lead.no_reply_after",
      days: 1,
    });
    expect(h.manager.listTriggers().map((item) => item.id)).toEqual([
      "crm.lead.created",
      "crm.lead.stage_moved",
      "crm.mail.reply_received",
      "crm.lead.no_reply_after",
      "crm.lead.won",
      "crm.lead.lost",
      "crm.lead.rotten",
      "crm.activity.due",
    ]);
    const pipeline = h.crm.listPipelines(WS).find((item) => item.isDefault)!;
    const lead = h.crm.saveDeal(
      WS,
      null,
      {
        title: "Gated lead",
        pipelineId: pipeline.id,
        stageId: pipeline.stages[0]!.id,
      },
      OWNER,
    );
    const contact = h.crm.saveContact(
      WS,
      null,
      { name: "Gated Contact", email: "gated@example.com" },
      OWNER,
    );
    const queued = await h.crm.composeMail(
      WS,
      {
        account: "me@example.com",
        contactId: contact.id,
        dealId: lead.id,
        subject: "Gate test",
        text: "Hello",
      },
      OWNER,
    );
    await h.crm.approveMailSend(WS, queued.id, OWNER);
    h.setGate(false);
    expect(h.manager.listTriggers()).toEqual([]);
    h.crm.moveDealStage(
      WS,
      lead.id,
      { stageId: pipeline.stages[1]!.id },
      OWNER,
    );
    const event = h.events.find((item) => item.type === "crm.lead.stage_moved");
    expect(event).toBeDefined();
    expect(h.manager.triggerEvent(event!)).toEqual([]);
    expect(h.runs(flow.id)).toHaveLength(0);
    h.setNow(NOW + 2 * DAY);
    h.manager.checkTriggers();
    expect(h.runs(noReplyFlow.id)).toHaveLength(0);
    h.setGate(true);
    expect(h.manager.listTriggers()).toHaveLength(8);
  });
});
