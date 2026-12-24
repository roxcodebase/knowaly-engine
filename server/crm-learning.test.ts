import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  defaultLearningCrmSignals,
  type LearningActor,
} from "../shared/learning.ts";
import type { CrmActor } from "../shared/crm.ts";
import { CrmManager } from "./crm.ts";
import {
  CrmLearningManager,
  deriveCrmLearning,
  type CrmLearningDeal,
  type CrmLearningSnapshot,
} from "./crm-learning.ts";
import { LearningManager } from "./learning.ts";
import { createLearningRoutes } from "./routes/learning.ts";
import type { RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";

const OWNER: LearningActor = { id: "owner", role: "owner" };
const ADMIN: LearningActor = { id: "admin-1", role: "admin" };
const MEMBER: LearningActor = { id: "member-1", role: "member" };
const CRM_OWNER: CrmActor = {
  id: "owner",
  role: "owner",
  kind: "person",
  name: "Owner",
};
const SWEEP_NOW = Date.UTC(2026, 11, 23, 12, 0);

function setup(nowStart = Date.UTC(2026, 11, 1, 8, 0)) {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-learning-"));
  let crmNow = nowStart;
  const crmFile = join(dir, "crm.db");
  const crm = new CrmManager({ file: crmFile, now: () => crmNow });
  const learning = new LearningManager({
    file: join(dir, "learning.json"),
    now: () => SWEEP_NOW,
  });
  const advance = (ms: number) => {
    crmNow += ms;
    return crmNow;
  };
  const day = (offset: number) => Date.UTC(2026, 11, 1 + offset, 9, 0);
  return { dir, crm, crmFile, learning, advance, day, now: () => crmNow };
}

function must<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`Missing ${label}`);
  return value;
}

function defaultPipeline(crm: CrmManager, workspaceId: string) {
  return must(
    crm.listPipelines(workspaceId).find((pipeline) => pipeline.isDefault),
    "default pipeline",
  );
}

function stageId(pipeline: ReturnType<typeof defaultPipeline>, name: string) {
  return must(
    pipeline.stages.find((stage) => stage.name === name),
    `stage ${name}`,
  ).id;
}

function addClosed(
  crm: CrmManager,
  workspaceId: string,
  options: {
    title: string;
    outcome: "Won" | "Lost";
    reason: string;
    source: string;
    leadType: string;
    amount: string;
  },
) {
  const pipeline = defaultPipeline(crm, workspaceId);
  const deal = crm.saveDeal(
    workspaceId,
    null,
    {
      title: options.title,
      amount: options.amount,
      currency: "ZAR",
      pipelineId: pipeline.id,
      stageId: stageId(pipeline, "Proposal"),
      source: options.source,
      leadType: options.leadType,
    },
    CRM_OWNER,
  );
  return crm.moveDealStage(
    workspaceId,
    deal.id,
    {
      stageId: stageId(pipeline, options.outcome),
      wonLostReason: options.reason,
    },
    CRM_OWNER,
  );
}

function seedTwoWins(crm: CrmManager, workspaceId: string, prefix: string) {
  for (const index of [1, 2]) {
    addClosed(crm, workspaceId, {
      title: `${prefix} ${index}`,
      outcome: "Won",
      reason: `${prefix} reason`,
      source: `${prefix} source`,
      leadType: `${prefix} type`,
      amount: "10000",
    });
  }
}

function insertMail(
  crmFile: string,
  rows: Array<{
    id: string;
    direction: "inbound" | "outbound";
    status?: string;
    at: number;
    thread: string;
    templateId?: string;
  }>,
) {
  const db = new DatabaseSync(crmFile);
  try {
    const stmt = db.prepare(
      `INSERT INTO crm_email_events
        (id, workspace_id, mailbox, thread_key, message_id, direction, status, subject, text, from_address, to_addresses, created_by, template_id, created_at, updated_at)
       VALUES (?, 'ws-1', 'me@example.com', ?, ?, ?, ?, 'Subject', '', 'me@example.com', '["lead@example.com"]', 'owner', ?, ?, ?)`,
    );
    for (const row of rows) {
      stmt.run(
        row.id,
        row.thread,
        row.id,
        row.direction,
        row.status ?? (row.direction === "inbound" ? "reply_received" : "sent"),
        row.templateId ?? null,
        row.at,
        row.at,
      );
    }
  } finally {
    db.close();
  }
}

describe("CRM learning derivation", () => {
  function deal(overrides: Partial<CrmLearningDeal> = {}): CrmLearningDeal {
    return {
      id: "d-1",
      pipelineId: "p-1",
      pipelineName: "Sales",
      stageId: "s-proposal",
      stageName: "Proposal",
      closedFromStage: "Proposal",
      source: "Referral",
      leadType: "Enterprise",
      outcome: "won",
      wonLostReason: "Price",
      amount: 1200000,
      currency: "ZAR",
      closedAt: Date.UTC(2026, 0, 1, 10, 0),
      createdAt: Date.UTC(2025, 11, 20, 10, 0),
      updatedAt: Date.UTC(2026, 0, 1, 10, 0),
      lastActivityAt: Date.UTC(2026, 0, 1, 10, 0),
      stageEnteredAt: Date.UTC(2025, 11, 25, 10, 0),
      rottenDays: 14,
      ...overrides,
    };
  }

  it("says small sample in fact text and produces nothing without enough data", () => {
    const two: CrmLearningSnapshot = {
      workspaceId: "ws-1",
      deals: [
        deal({ id: "d-1" }),
        deal({
          id: "d-2",
          amount: null,
          closedAt: Date.UTC(2026, 0, 10, 10, 0),
        }),
      ],
      mails: [],
    };
    const derived = deriveCrmLearning(two, SWEEP_NOW);
    expect(derived.length).toBeGreaterThan(0);
    for (const item of derived) {
      expect(item.text).toContain("Based on 2 closed deals");
      expect(item.text).toContain("2026-01-01 to 2026-01-10");
      expect(item.text).toContain("Small sample (2 closed deals).");
      expect(item.title.length).toBeLessThanOrEqual(80);
      expect(item.text.length).toBeLessThanOrEqual(500);
    }
    const one = deriveCrmLearning(
      { ...two, deals: [deal({ id: "d-only" })] },
      SWEEP_NOW,
    );
    expect(one).toEqual([]);
    expect(
      deriveCrmLearning(
        { workspaceId: "ws-1", deals: [], mails: [] },
        SWEEP_NOW,
      ),
    ).toEqual([]);
  });

  it("sends replies only to the latest outbound within 14 days and books gaps", () => {
    const mail = (
      id: string,
      direction: "inbound" | "outbound",
      at: number,
      templateId = "",
      threadKey = "t-1",
      status = direction === "inbound" ? "reply_received" : "sent",
    ) => ({
      id,
      direction,
      status,
      templateId,
      templateName: templateId ? "Intro" : "",
      dealId: null,
      contactId: null,
      mailbox: "me@example.com",
      threadKey,
      createdAt: at,
    });
    const day0 = Date.UTC(2026, 0, 1, 9, 0);
    const snapshot: CrmLearningSnapshot = {
      workspaceId: "ws-1",
      deals: [],
      mails: [
        mail("m1", "outbound", day0, "tpl-1"),
        mail("m2", "inbound", day0 + 86_400_000),
        // Real CRM mail can mark the outbound row as replied without an inbound row.
        mail(
          "m3",
          "outbound",
          day0 + 4 * 86_400_000,
          "tpl-1",
          "t-1",
          "reply_received",
        ),
        // A late reply after the 14 day window does not count.
        mail("m5", "outbound", day0 + 8 * 86_400_000, "tpl-1"),
        mail("m6", "inbound", day0 + 8 * 86_400_000 + 15 * 86_400_000),
      ],
    };
    const derived = deriveCrmLearning(snapshot, SWEEP_NOW);
    const template = derived.find((item) =>
      item.title.startsWith("Mail template:"),
    );
    expect(template?.text).toContain("got 2 replies from 3 sent emails");
    // The third outbound got no reply inside the window.
    expect(template?.text).not.toContain("3 replies");
    const timing = derived.find((item) =>
      item.title.startsWith("Follow-up timing:"),
    );
    expect(timing?.text).toContain("3-7 days");
    expect(timing?.text).toContain("1 reply from 2 follow-ups (50%)");
    expect(timing?.text).toContain("Small sample (2 follow-ups).");
  });
});

describe("CRM learning proposals", () => {
  it("proposes each signal from real CRM rows, never auto-applies, and is readable after approval", () => {
    const { crm, crmFile, learning, advance, now } = setup();
    const ws = "ws-1";
    const pipeline = defaultPipeline(crm, ws);
    expect(pipeline.name.length).toBeGreaterThan(0);

    // Two open deals created on Dec 1 and left alone become rotten by Dec 23.
    for (const title of ["Open one", "Open two"]) {
      crm.saveDeal(
        ws,
        null,
        {
          title,
          pipelineId: pipeline.id,
          stageId: stageId(pipeline, "Qualified"),
          source: "Referral",
          leadType: "Enterprise",
        },
        CRM_OWNER,
      );
    }

    const template = crm.saveTemplate(
      ws,
      null,
      { name: "Intro", subject: "Hello", body: "Hi there" },
      CRM_OWNER,
    );
    const at = (dayOffset: number, hour: number) =>
      Date.UTC(2026, 11, 1 + dayOffset, hour, 0);
    insertMail(crmFile, [
      {
        id: "m-a1",
        direction: "outbound",
        thread: "a",
        templateId: template.id,
        at: at(1, 9),
      },
      { id: "m-a2", direction: "inbound", thread: "a", at: at(1, 11) },
      {
        id: "m-b1",
        direction: "outbound",
        status: "reply_received",
        thread: "b",
        templateId: template.id,
        at: at(2, 9),
      },
      // Thread c: first message Dec 2 08:00, follow-up Dec 8 08:00 (6 days), reply.
      { id: "m-c1", direction: "outbound", thread: "c", at: at(1, 8) },
      {
        id: "m-c2",
        direction: "outbound",
        thread: "c",
        templateId: template.id,
        at: at(7, 8),
      },
      { id: "m-c3", direction: "inbound", thread: "c", at: at(7, 10) },
      // Thread d: first message Dec 2 08:00, follow-up Dec 7 08:00 (5 days), reply.
      { id: "m-d1", direction: "outbound", thread: "d", at: at(1, 8) },
      { id: "m-d2", direction: "outbound", thread: "d", at: at(6, 8) },
      { id: "m-d3", direction: "inbound", thread: "d", at: at(6, 10) },
    ]);
    const schedule = [
      {
        day: 1,
        title: "Won 1",
        outcome: "Won" as const,
        reason: "Price",
        source: "Referral",
        leadType: "Enterprise",
        amount: "10000",
      },
      {
        day: 2,
        title: "Won 2",
        outcome: "Won" as const,
        reason: "Price",
        source: "Referral",
        leadType: "Enterprise",
        amount: "12000",
      },
      {
        day: 3,
        title: "Won 3",
        outcome: "Won" as const,
        reason: "Price",
        source: "Referral",
        leadType: "Enterprise",
        amount: "14000",
      },
      {
        day: 4,
        title: "Lost 1",
        outcome: "Lost" as const,
        reason: "Budget",
        source: "Google ads",
        leadType: "SMB",
        amount: "8000",
      },
      {
        day: 5,
        title: "Lost 2",
        outcome: "Lost" as const,
        reason: "Budget",
        source: "Google ads",
        leadType: "SMB",
        amount: "10000",
      },
    ];
    // Drive the real CRM clock forward with deal writes on each day.
    for (const entry of schedule) {
      const target = Date.UTC(2026, 11, 1 + entry.day, 9, 0);
      advance(target - now());
      addClosed(crm, ws, entry);
    }

    learning.setEnabled(ws, true, OWNER);
    const before = learning.state(ws);
    expect(before.enabled).toBe(true);
    expect(before.crmSignals).toEqual(defaultLearningCrmSignals());
    expect(before.active).toEqual([]);

    const created = new CrmLearningManager({
      crm: () => crm,
      learning: () => learning,
      crmEnabled: () => true,
      now: () => SWEEP_NOW,
    }).sweep();

    const titles = created.map((memory) => memory.title);
    for (const prefix of [
      "Won and lost reasons:",
      "Lead source:",
      "Lead type:",
      "Mail template:",
      "Follow-up timing:",
      "Stages where deals rot:",
    ]) {
      expect(titles.some((title) => title.startsWith(prefix))).toBe(true);
    }
    expect(
      created.every(
        (memory) =>
          memory.status === "proposed" &&
          memory.scope === "workspace" &&
          memory.createdBy === "crm-learning" &&
          memory.source.type === "agent" &&
          memory.source.agentName === "CRM learning",
      ),
    ).toBe(true);
    expect(learning.state(ws).active).toEqual([]);

    const win = must(
      created.find((memory) =>
        memory.title.startsWith("Won and lost reasons:"),
      ),
      "win loss proposal",
    );
    expect(win.text).toContain("3 of 3 won");
    expect(win.text).toContain("Budget");
    expect(win.text).toContain("2 of 2 lost");
    expect(win.text).toContain("Usual deal size ZAR 10,000");
    expect(win.text).toContain("Usually closes from Proposal");
    expect(win.text).toContain(
      "Based on 5 closed deals from 2026-12-02 to 2026-12-06.",
    );
    expect(win.text).not.toContain("Small sample");
    expect(win.title.length).toBeLessThanOrEqual(80);
    expect(win.text.length).toBeLessThanOrEqual(500);

    const source = must(
      created.find((memory) => memory.title.startsWith("Lead source:")),
      "lead source proposal",
    );
    expect(source.text).toContain("Referral");
    expect(source.text).toContain("won 3 of 3 closed deals (100%)");
    expect(source.text).toContain("Small sample (3 closed deals).");

    const leadType = must(
      created.find((memory) => memory.title.startsWith("Lead type:")),
      "lead type proposal",
    );
    expect(leadType.text).toContain("Enterprise");
    expect(leadType.text).toContain("won 3 of 3 closed deals (100%)");

    const mailTemplate = must(
      created.find((memory) => memory.title.startsWith("Mail template:")),
      "mail template proposal",
    );
    expect(mailTemplate.text).toContain(
      'Template "Intro" got 3 replies from 3 sent emails (100%).',
    );
    expect(mailTemplate.text).toContain("Small sample (3 sent emails).");

    const timing = must(
      created.find((memory) => memory.title.startsWith("Follow-up timing:")),
      "follow-up timing proposal",
    );
    expect(timing.text).toContain("3-7 days");
    expect(timing.text).toContain("2 replies from 2 follow-ups (100%)");
    expect(timing.text).toContain("Small sample (2 follow-ups).");

    const rotten = must(
      created.find((memory) =>
        memory.title.startsWith("Stages where deals rot:"),
      ),
      "rotten stage proposal",
    );
    expect(rotten.text).toContain("Qualified");
    expect(rotten.text).toContain("2 of 2 open deals there are rotten (100%)");
    expect(rotten.text).toContain("Small sample (2 open deals).");

    // A second sweep does not duplicate pending proposals.
    const second = new CrmLearningManager({
      crm: () => crm,
      learning: () => learning,
      crmEnabled: () => true,
      now: () => SWEEP_NOW,
    }).sweep();
    expect(second).toEqual([]);

    // Approval is needed before the existing lookup returns the lesson.
    expect(learning.search(ws, "price").items).toEqual([]);
    expect(learning.approve(ws, win.id, ADMIN).status).toBe("active");
    expect(
      learning.search(ws, "price").items.map((memory) => memory.id),
    ).toContain(win.id);
    expect(learning.context(ws, "won deals price").text).toContain(win.title);
    expect(learning.context(ws, "won deals price").text).toContain(
      "Usual deal size",
    );
  });

  it("respects the learning master switch, default off", () => {
    const { crm, learning } = setup();
    const ws = "ws-off";
    seedTwoWins(crm, ws, "Alpha");
    const manager = new CrmLearningManager({
      crm: () => crm,
      learning: () => learning,
      crmEnabled: () => true,
      now: () => SWEEP_NOW,
    });
    expect(manager.sweep()).toEqual([]);
    expect(learning.state(ws).enabled).toBe(false);
    expect(learning.state(ws).memories).toEqual([]);

    learning.setEnabled(ws, true, OWNER);
    const created = manager.sweep();
    expect(created.length).toBeGreaterThan(0);
    expect(learning.state(ws).proposed.length).toBe(created.length);
    expect(learning.state(ws).active).toEqual([]);
  });

  it("respects the paid CRM gate", () => {
    const { crm, learning } = setup();
    const ws = "ws-gate";
    seedTwoWins(crm, ws, "Beta");
    learning.setEnabled(ws, true, OWNER);
    const closed = new CrmLearningManager({
      crm: () => crm,
      learning: () => learning,
      crmEnabled: () => false,
      now: () => SWEEP_NOW,
    });
    expect(closed.sweep()).toEqual([]);
    expect(learning.state(ws).memories).toEqual([]);

    const open = new CrmLearningManager({
      crm: () => crm,
      learning: () => learning,
      crmEnabled: () => true,
      now: () => SWEEP_NOW,
    });
    expect(open.sweep().length).toBeGreaterThan(0);
  });

  it("stops at the 20 pending proposal limit", () => {
    const { crm, learning } = setup();
    const ws = "ws-limit";
    seedTwoWins(crm, ws, "Gamma");
    learning.setEnabled(ws, true, OWNER);
    for (let index = 0; index < 20; index += 1) {
      learning.propose(
        ws,
        {
          kind: "fact",
          title: `Pending ${index}`,
          text: `Existing pending memory ${index}.`,
          source: {
            type: "agent",
            agentName: "Bestie",
            at: SWEEP_NOW,
          },
        },
        MEMBER,
      );
    }
    const manager = new CrmLearningManager({
      crm: () => crm,
      learning: () => learning,
      crmEnabled: () => true,
      now: () => SWEEP_NOW,
    });
    expect(manager.sweep()).toEqual([]);
    const state = learning.state(ws);
    expect(state.proposed).toHaveLength(20);
    expect(state.active).toEqual([]);
    expect(
      state.proposed.some((memory) =>
        memory.title.startsWith("Won and lost reasons:"),
      ),
    ).toBe(false);
  });

  it("keeps workspaces isolated", () => {
    const { crm, learning } = setup();
    const a = "ws-a";
    const b = "ws-b";
    seedTwoWins(crm, a, "Alpha");
    seedTwoWins(crm, b, "Beta");
    learning.setEnabled(a, true, OWNER);
    const manager = new CrmLearningManager({
      crm: () => crm,
      learning: () => learning,
      crmEnabled: () => true,
      now: () => SWEEP_NOW,
    });
    const first = manager.sweep();
    expect(first.length).toBeGreaterThan(0);
    expect(first.every((memory) => memory.workspaceId === a)).toBe(true);
    expect(
      learning
        .state(a)
        .proposed.some((memory) => memory.title.includes("Alpha")),
    ).toBe(true);
    expect(
      learning
        .state(a)
        .proposed.some((memory) => memory.title.includes("Beta")),
    ).toBe(false);
    expect(learning.state(b).memories).toEqual([]);

    learning.setEnabled(b, true, OWNER);
    const second = manager.sweep();
    expect(second.length).toBeGreaterThan(0);
    expect(second.every((memory) => memory.workspaceId === b)).toBe(true);
    expect(
      learning
        .state(b)
        .proposed.some((memory) => memory.title.includes("Beta")),
    ).toBe(true);
    expect(
      learning
        .state(b)
        .proposed.some((memory) => memory.title.includes("Alpha")),
    ).toBe(false);
    expect(JSON.stringify(learning.state(b))).not.toContain("Alpha");
  });

  it("shows and updates CRM learning signals for owners/admins only", async () => {
    const { learning } = setup();
    const ws = "ws-settings";
    expect(learning.state(ws).crmSignals).toEqual(defaultLearningCrmSignals());
    expect(learning.state(ws).enabled).toBe(false);
    expect(() =>
      learning.setCrmSignals(ws, { winLossReasons: false }, MEMBER),
    ).toThrow(/owner or admin/);
    const updated = learning.setCrmSignals(
      ws,
      { signals: { winLossReasons: false, leadTypes: false } },
      ADMIN,
    );
    expect(updated.crmSignals).toEqual({
      ...defaultLearningCrmSignals(),
      winLossReasons: false,
      leadTypes: false,
    });
    expect(updated.enabled).toBe(false);
    expect(() =>
      learning.setCrmSignals(ws, { winLossReasons: "no" }, ADMIN),
    ).toThrow(/CRM learning signals/);

    const route = createLearningRoutes({
      learning: () => learning,
      now: () => SWEEP_NOW,
    });
    const call = async (
      method: string,
      path: string,
      payload?: unknown,
      auth: RequestAuth = {
        kind: "loopback",
        scopes: ["admin", "client"],
      } as RequestAuth,
    ) => {
      const calls: Array<{ status: number; body: unknown }> = [];
      const json = ((_res: unknown, status: number, body: unknown) => {
        calls.push({ status, body });
      }) as RouteContext["json"];
      const ctx = {
        path: new URL(`http://local${path}`).pathname,
        method,
        url: new URL(`http://local${path}`),
        auth,
        json,
        readBody: async () => payload,
        res: {},
        req: {},
      } as unknown as RouteContext;
      const out = await route(ctx);
      return { out, call: calls[0] ?? null };
    };
    const read = await call("GET", `/api/learning/crm?workspace=${ws}`);
    const readCall = must(read.call ?? undefined, "GET /api/learning/crm");
    expect(readCall.status).toBe(200);
    expect(
      (readCall.body as { crmSignals: { leadTypes: boolean } }).crmSignals
        .leadTypes,
    ).toBe(false);
    const member = {
      kind: "session",
      session: { id: "s-1" },
      scopes: [],
    } as unknown as RequestAuth;
    const denied = await call(
      "PUT",
      `/api/learning/crm?workspace=${ws}`,
      { signals: { leadSources: false } },
      member,
    );
    expect(denied.call?.status).toBe(403);
    const saved = await call("PUT", `/api/learning/crm?workspace=${ws}`, {
      signals: { leadSources: false, rottenStages: false },
    });
    const savedCall = must(saved.call ?? undefined, "PUT /api/learning/crm");
    expect(savedCall.status).toBe(200);
    expect(
      (
        savedCall.body as {
          learning: {
            crmSignals: { leadSources: boolean; rottenStages: boolean };
          };
        }
      ).learning.crmSignals,
    ).toMatchObject({ leadSources: false, rottenStages: false });
  });
});
