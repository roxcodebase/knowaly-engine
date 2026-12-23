import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { RuntimeEvent } from "./contracts.ts";
import { WorkflowError, WorkflowManager, type WorkflowManagerOptions } from "./workflows/runner.ts";
import { WorkflowStore } from "./workflows/store.ts";
import { validateWorkflow } from "./workflows/validate.ts";
import { createWorkflowInternalRoutes } from "./workflows/index.ts";
import { callFlowTool, FLOW_TOOL_NAMES } from "./drivers/agents-flow-tools.ts";
import type { WorkflowNode, WorkflowEdge, WorkflowRun } from "../shared/workflows.ts";

const tmpDirs: string[] = [];
const managers: WorkflowManager[] = [];

afterEach(() => {
  for (const manager of managers.splice(0)) manager.stop();
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "workflows-test-"));
  tmpDirs.push(dir);
  return dir;
}

const node = (id: string, type: WorkflowNode["type"], config: Record<string, unknown> = {}, loopBody?: WorkflowNode["loopBody"]): WorkflowNode => ({
  id,
  type,
  name: id,
  position: { x: 0, y: 0 },
  config,
  ...(loopBody ? { loopBody } : {}),
});

const edge = (source: string, target: string, sourcePort?: WorkflowEdge["sourcePort"]): WorkflowEdge => ({
  id: `${source}-${target}${sourcePort ? `-${sourcePort}` : ""}`,
  source,
  target,
  ...(sourcePort ? { sourcePort } : {}),
});

function harness(overrides: Partial<WorkflowManagerOptions> = {}) {
  const dir = overrides.dataDir ?? tempDir();
  const threads = new Map<string, string>();
  const turns: Array<{ botId: string; threadId: string; prompt: string; runId: string; stepId: string }> = [];
  const interrupted: Array<{ botId: string; threadId: string }> = [];
  const mailCalls: Array<{ workerId: string; tool: string; args: Record<string, unknown> }> = [];
  let threadSeq = 0;
  let reply = "worker finished";
  let now = 1_700_000_000_000;
  const options: WorkflowManagerOptions = {
    dataDir: dir,
    now: () => now,
    worker: (id) => (id === "w1" ? { id: "w1", name: "Worker One" } : undefined),
    createThread: (workerId) => {
      threadSeq += 1;
      const id = `thread-${workerId}-${threadSeq}`;
      threads.set(id, workerId);
      return id;
    },
    startTurn: async (input) => {
      turns.push(input);
    },
    interruptTurn: async (botId, threadId) => {
      interrupted.push({ botId, threadId });
    },
    workerReply: () => reply,
    mailTool: async (input) => {
      mailCalls.push({ workerId: input.workerId, tool: input.tool, args: input.args });
      return { ok: true, value: { ok: true, op: input.tool } };
    },
    mailApproval: () => null,
    ...overrides,
  };
  const manager = new WorkflowManager(options);
  managers.push(manager);
  return {
    manager,
    dir,
    options,
    turns,
    threads,
    interrupted,
    mailCalls,
    setReply: (value: string) => { reply = value; },
    advance: (ms: number) => { now += ms; },
    now: () => now,
  };
}

async function until(check: () => boolean, label = "condition"): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function simpleGraph() {
  return {
    nodes: [node("s", "start"), node("o", "output", { value: [{ from: "s", path: "input" }, "!"] })],
    edges: [edge("s", "o")],
  };
}

function completePendingTurn(manager: WorkflowManager, threadId: string, ok = true): void {
  manager.handleRuntimeEvent({ type: "turn.completed", threadId, ok } as RuntimeEvent);
}

describe("Flow manager", () => {
  it("saves, lists, updates, duplicates and deletes with limits", () => {
    const { manager } = harness();
    const saved = manager.create({ name: "Daily digest", nodes: simpleGraph().nodes, edges: simpleGraph().edges });
    expect(saved.id).toMatch(/^wf_/);
    expect(manager.list()).toMatchObject([{ id: saved.id, name: "Daily digest", lastRun: null }]);
    expect(manager.list()[0]?.nodes).toHaveLength(2);
    expect(() => manager.create({ name: "Daily digest", ...simpleGraph() })).toThrowError(/already exists/);
    expect(() => manager.create({ name: "   ", ...simpleGraph() })).toThrow(WorkflowError);
    try {
      manager.create({ name: "Too big", nodes: Array.from({ length: 51 }, (_, i) => node(`n${i}`, "output", { value: "x" })), edges: [] });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(WorkflowError);
      expect((error as WorkflowError).problems?.join(" ")).toMatch(/50 nodes/);
    }

    const updated = manager.update(saved.id, { name: "Weekly digest" });
    expect(updated.name).toBe("Weekly digest");
    expect(() => manager.update(saved.id, { nodes: simpleGraph().nodes })).toThrowError(/together/);

    const copy = manager.duplicate(saved.id);
    expect(copy.name).toBe("Weekly digest copy");
    expect(copy.id).not.toBe(saved.id);
    manager.remove(copy.id);
    expect(manager.list()).toHaveLength(1);
    expect(() => manager.get(copy.id)).toThrowError(/does not exist/);
  });

  it("runs start to output and records the result", async () => {
    const { manager } = harness();
    const flow = manager.create({ name: "Echo", ...simpleGraph() });
    const started = manager.run(flow.id, { input: { hello: "world" } });
    expect(started.status).toBe("running");
    await until(() => manager.getRun(started.id).status === "completed", "completion");
    const done = manager.getRun(started.id);
    expect(done.output).toBe('{"hello":"world"}!');
    expect(done.stepsUsed).toBe(2);
    expect(done.nodeStates.s).toMatchObject({ status: "passed" });
  });

  it("takes the true and false branches of a condition", async () => {
    const { manager } = harness();
    const graph = {
      nodes: [
        node("s", "start"),
        node("c", "condition", { left: { from: "$input", path: "flag" }, op: "equals", right: "yes" }),
        node("yes", "output", { value: "yes branch" }),
        node("no", "output", { value: "no branch" }),
      ],
      edges: [edge("s", "c"), edge("c", "yes", "true"), edge("c", "no", "false")],
    };
    const flow = manager.create({ name: "Branch", ...graph });
    for (const [flag, expected] of [["yes", "yes branch"], ["no", "no branch"]] as const) {
      const run = manager.run(flow.id, { input: { flag } });
      await until(() => manager.getRun(run.id).status === "completed", "branch completion");
      expect(manager.getRun(run.id).output).toBe(expected);
    }
  });

  it("waits for a Worker turn and passes its reply on", async () => {
    const h = harness();
    h.setReply("the worker answer");
    const graph = {
      nodes: [
        node("s", "start"),
        node("w", "run_worker", { workerId: "w1", prompt: "Do the task" }),
        node("o", "output", { value: { from: "w", path: "text" } }),
      ],
      edges: [edge("s", "w"), edge("w", "o")],
    };
    const flow = h.manager.create({ name: "Worker flow", ...graph });
    const run = h.manager.run(flow.id);
    await until(() => h.turns.length === 1, "worker start");
    expect(h.turns[0]).toMatchObject({ botId: "w1", prompt: "Do the task", stepId: "w" });
    expect(h.manager.getRun(run.id).status).toBe("running");
    completePendingTurn(h.manager, h.turns[0]!.threadId);
    await until(() => h.manager.getRun(run.id).status === "completed", "worker completion");
    expect(h.manager.getRun(run.id).output).toBe("the worker answer");
  });

  it("records a failed Worker turn", async () => {
    const h = harness();
    const graph = {
      nodes: [node("s", "start"), node("w", "run_worker", { workerId: "w1", prompt: "Fail" }), node("o", "output", { value: "never" })],
      edges: [edge("s", "w"), edge("w", "o")],
    };
    const flow = h.manager.create({ name: "Failing worker", ...graph });
    const run = h.manager.run(flow.id);
    await until(() => h.turns.length === 1, "worker start");
    h.manager.handleRuntimeEvent({ type: "turn.completed", threadId: h.turns[0]!.threadId, ok: false, stopReason: "error" } as RuntimeEvent);
    await until(() => h.manager.getRun(run.id).status === "failed", "worker failure");
    const done = h.manager.getRun(run.id);
    expect(done.errorCode).toBe("worker_failed");
    expect(done.nodeStates.w?.status).toBe("failed");
  });

  it("waits on an approval card, continues when allowed, and declines without failing", async () => {
    const h = harness();
    const graph = {
      nodes: [node("s", "start"), node("a", "approval", { title: "Ship it?" }), node("o", "output", { value: { from: "a", path: "text" } })],
      edges: [edge("s", "a"), edge("a", "o")],
    };
    const flow = h.manager.create({ name: "Approve flow", ...graph });
    const run = h.manager.run(flow.id);
    await until(() => h.manager.getRun(run.id).status === "waiting", "approval wait");
    const waiting = h.manager.getRun(run.id);
    expect(waiting.waiting).toMatchObject({ kind: "approval", stepId: "a" });
    expect(waiting.waiting?.card?.title).toBe("Ship it?");
    expect(waiting.waiting?.expiresAt).toBe(h.now() + 7 * 86_400_000);
    expect(() => h.manager.update(flow.id, { name: "Nope" })).toThrowError(/running/);

    h.manager.answer(run.id, waiting.waiting!.requestId, "allow");
    await until(() => h.manager.getRun(run.id).status === "completed", "approval completion");
    expect(h.manager.getRun(run.id).output).toBe("Approved");

    const second = h.manager.run(flow.id);
    await until(() => h.manager.getRun(second.id).status === "waiting", "second approval wait");
    h.manager.answer(second.id, h.manager.getRun(second.id).waiting!.requestId, "deny");
    await until(() => h.manager.getRun(second.id).status === "completed", "decline completion");
    expect(h.manager.getRun(second.id).output).toBe("Declined");
  });

  it("keeps an approval wait across restart and finishes after the answer", async () => {
    const first = harness();
    const graph = {
      nodes: [node("s", "start"), node("a", "approval", { title: "Restart me" }), node("o", "output", { value: "done" })],
      edges: [edge("s", "a"), edge("a", "o")],
    };
    const flow = first.manager.create({ name: "Restart flow", ...graph });
    const run = first.manager.run(flow.id);
    await until(() => first.manager.getRun(run.id).status === "waiting", "first wait");
    first.manager.stop();

    const restarted = harness({ dataDir: first.dir, now: first.options.now });
    await until(() => restarted.manager.getRun(run.id).status === "waiting", "restarted wait");
    const waiting = restarted.manager.getRun(run.id);
    expect(waiting.waiting?.kind).toBe("approval");
    restarted.manager.answer(run.id, waiting.waiting!.requestId, "allow");
    await until(() => restarted.manager.getRun(run.id).status === "completed", "restarted completion");
    expect(restarted.manager.getRun(run.id).output).toBe("done");
  });

  it("expires an approval after seven days", async () => {
    const h = harness();
    const graph = {
      nodes: [node("s", "start"), node("a", "approval", { title: "Old approval" }), node("o", "output", { value: "done" })],
      edges: [edge("s", "a"), edge("a", "o")],
    };
    const flow = h.manager.create({ name: "Expiring flow", ...graph });
    const run = h.manager.run(flow.id);
    await until(() => h.manager.getRun(run.id).status === "waiting", "approval wait");
    const requestId = h.manager.getRun(run.id).waiting!.requestId;
    h.advance(7 * 86_400_000 + 1);
    expect(() => h.manager.answer(run.id, requestId, "allow")).toThrowError(/7 days|expired/i);
    const expired = h.manager.getRun(run.id);
    expect(expired.status).toBe("failed");
    expect(expired.errorCode).toBe("approval_expired");
  });

  it("wakes Bestie and passes her answer on", async () => {
    const h = harness();
    const graph = {
      nodes: [node("s", "start"), node("b", "ask_bestie", { prompt: "What should we post?" }), node("o", "output", { value: { from: "b", path: "text" } })],
      edges: [edge("s", "b"), edge("b", "o")],
    };
    const flow = h.manager.create({ name: "Bestie flow", ...graph });
    const run = h.manager.run(flow.id);
    await until(() => h.manager.getRun(run.id).status === "waiting", "bestie wait");
    expect(h.manager.agentWaits()).toMatchObject([{ runId: run.id, stepId: "b", question: "What should we post?", workflowName: "Bestie flow" }]);
    expect(() => h.manager.bestieAnswer(run.id, "b", "   ")).toThrowError(/answer/);
    h.manager.bestieAnswer(run.id, "b", "Post about the launch.");
    await until(() => h.manager.getRun(run.id).status === "completed", "bestie completion");
    expect(h.manager.getRun(run.id).output).toBe("Post about the launch.");
    expect(h.manager.agentWaits()).toEqual([]);
  });

  it("loops over a list and stops lists longer than 25 items", async () => {
    const h = harness();
    const body = {
      nodes: [node("w", "run_worker", { workerId: "w1", prompt: [{ from: "$item" }] }), node("bo", "output", { value: { from: "w", path: "text" } })],
      edges: [edge("w", "bo")],
    };
    const graph = {
      nodes: [
        node("s", "start"),
        node("loop", "loop", { list: { from: "$input", path: "items" } }, body),
        node("o", "output", { value: { from: "loop", path: "count" } }),
      ],
      edges: [edge("s", "loop"), edge("loop", "o")],
    };
    const flow = h.manager.create({ name: "Loop flow", ...graph });
    const run = h.manager.run(flow.id, { input: { items: ["one", "two"] } });
    let seen = 0;
    for (let i = 0; i < 2; i += 1) {
      await until(() => h.turns.length > seen, "loop worker start");
      const turn = h.turns[seen]!;
      seen += 1;
      expect(turn.prompt).toBe(i === 0 ? "one" : "two");
      completePendingTurn(h.manager, turn.threadId);
    }
    await until(() => h.manager.getRun(run.id).status === "completed", "loop completion");
    expect(h.manager.getRun(run.id).output).toBe(2);
    expect(h.turns).toHaveLength(2);

    const tooMany = h.manager.run(flow.id, { input: { items: Array.from({ length: 26 }, (_, i) => `item ${i}`) } });
    await until(() => h.manager.getRun(tooMany.id).status === "failed", "loop limit failure");
    expect(h.manager.getRun(tooMany.id).errorCode).toBe("loop_limit");
  });

  it("asks for approval before a mail.send the Worker may not send alone", async () => {
    const h = harness({ mailApproval: () => "recipients" });
    const args = { to: ["ada@example.com"], subject: "Hello", text: "Body" };
    const graph = {
      nodes: [node("s", "start"), node("t", "tool", { workerId: "w1", tool: "mail.send", args }), node("o", "output", { value: { from: "t", path: "op" } })],
      edges: [edge("s", "t"), edge("t", "o")],
    };
    const flow = h.manager.create({ name: "Mail flow", ...graph });
    const run = h.manager.run(flow.id);
    await until(() => h.manager.getRun(run.id).status === "waiting", "mail approval wait");
    const waiting = h.manager.getRun(run.id);
    expect(waiting.waiting).toMatchObject({ kind: "mail_send", card: { title: "Send this email?" } });
    expect(h.mailCalls).toHaveLength(0);
    h.manager.answer(run.id, waiting.waiting!.requestId, "allow");
    await until(() => h.manager.getRun(run.id).status === "completed", "mail send completion");
    expect(h.mailCalls).toMatchObject([{ workerId: "w1", tool: "mail.send", args }]);
    expect(h.manager.getRun(run.id).output).toBe("mail.send");

    const denied = h.manager.run(flow.id);
    await until(() => h.manager.getRun(denied.id).status === "waiting", "denied mail wait");
    h.mailCalls.length = 0;
    h.manager.answer(denied.id, h.manager.getRun(denied.id).waiting!.requestId, "deny");
    await until(() => h.manager.getRun(denied.id).status === "failed", "mail denial");
    expect(h.mailCalls).toHaveLength(0);
    expect(h.manager.getRun(denied.id).errorCode).toBe("mail_denied");
  });

  it("runs allowed mail tools without asking", async () => {
    const h = harness({ mailApproval: () => null });
    const graph = {
      nodes: [node("s", "start"), node("t", "tool", { workerId: "w1", tool: "mail.search", args: { query: "invoice" } }), node("o", "output", { value: { from: "t", path: "op" } })],
      edges: [edge("s", "t"), edge("t", "o")],
    };
    const flow = h.manager.create({ name: "Search flow", ...graph });
    const run = h.manager.run(flow.id);
    await until(() => h.manager.getRun(run.id).status === "completed", "mail search completion");
    expect(h.mailCalls).toMatchObject([{ workerId: "w1", tool: "mail.search", args: { text: "invoice" } }]);
    expect(h.manager.getRun(run.id).output).toBe("mail.search");
  });

  it("queues five runs and starts the next after cancel", async () => {
    const h = harness();
    const graph = {
      nodes: [node("s", "start"), node("a", "approval", { title: "Hold" }), node("o", "output", { value: "done" })],
      edges: [edge("s", "a"), edge("a", "o")],
    };
    const flow = h.manager.create({ name: "Queue flow", ...graph });
    const active = h.manager.run(flow.id);
    await until(() => h.manager.getRun(active.id).status === "waiting", "active wait");
    const queued: WorkflowRun[] = [];
    for (let i = 0; i < 5; i += 1) queued.push(h.manager.run(flow.id));
    expect(queued.every((run) => run.status === "queued")).toBe(true);
    expect(() => h.manager.run(flow.id)).toThrowError(/5 runs/i);

    const cancelled = h.manager.cancel(active.id);
    expect(cancelled.status).toBe("cancelled");
    await until(() => h.manager.getRun(queued[0]!.id).status === "waiting", "next queued run");
    expect(h.manager.getRun(queued[1]!.id).status).toBe("queued");
  });

  it("validates graphs with node ids", () => {
    const worker = (id: string) => (id === "w1" ? "Worker One" : undefined);
    const missingPort = validateWorkflow({
      nodes: [node("s", "start"), node("c", "condition", { left: { from: "$input" }, op: "exists" }), node("w", "run_worker", { workerId: "ghost", prompt: "go" })],
      edges: [edge("s", "c"), edge("c", "w", "true")],
    }, worker);
    expect(missingPort).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "c", message: expect.stringMatching(/False branch/) }),
      expect.objectContaining({ nodeId: "w", message: expect.stringMatching(/no longer exists: ghost/) }),
    ]));

    const nestedAndTool = validateWorkflow({
      nodes: [
        node("s", "start"),
        node("t", "tool", { workerId: "w1", tool: "browser.open", args: {} }),
        node("lp", "loop", { list: { from: "$input" } }, {
          nodes: [node("inner", "loop", { list: { from: "$input" } }, { nodes: [node("x", "output", { value: "x" })], edges: [] })],
          edges: [],
        }),
        node("o", "output", { value: "done" }),
      ],
      edges: [edge("s", "t"), edge("t", "lp"), edge("lp", "o"), edge("o", "s")],
    }, worker);
    expect(nestedAndTool).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "t", message: expect.stringMatching(/mail\.search, mail\.read or mail\.send/) }),
      expect.objectContaining({ nodeId: "inner", message: expect.stringMatching(/nested inside another Loop/) }),
      expect.objectContaining({ nodeId: "s", message: expect.stringMatching(/Cycle detected/) }),
    ]));
    const disconnected = validateWorkflow({ nodes: [node("s", "start"), node("o", "output", { value: "x" }), node("lonely", "output", { value: "y" })], edges: [edge("s", "o")] }, worker);
    expect(disconnected).toEqual(expect.arrayContaining([expect.objectContaining({ nodeId: "lonely", message: expect.stringMatching(/not connected/) })]));
  });

  it("writes store files with mode 0600 and prunes runs without touching active ones", async () => {
    const h = harness();
    const saved = h.manager.create({ name: "Mode check", ...simpleGraph() });
    expect(statSync(join(h.dir, "workflows.json")).mode & 0o777).toBe(0o600);
    const run = h.manager.run(saved.id);
    await until(() => h.manager.getRun(run.id).status === "completed", "run completion");
    expect(statSync(join(h.dir, "workflow-runs", `${run.id}.json`)).mode & 0o777).toBe(0o600);

    const dir = tempDir();
    const store = new WorkflowStore(dir);
    const now = 1_800_000_000_000;
    const makeRun = (id: string, queuedAt: number, status: WorkflowRun["status"]): WorkflowRun => ({
      id, workspaceId: "local", workflowId: "wf", workflowName: "W", status, source: { kind: "canvas" },
      graph: { nodes: [], edges: [] }, queuedAt, activeMs: 0, stepsUsed: 0, nodeStates: {}, executions: [],
    });
    const runs: WorkflowRun[] = [makeRun("active-old", now - 40 * 86_400_000, "running")];
    for (let i = 0; i < 105; i += 1) runs.push(makeRun(`run-${i}`, now - i * 1000, "completed"));
    runs.push(makeRun("too-old", now - 31 * 86_400_000, "completed"));
    for (const one of runs) store.writeRun(one);
    const removed = store.pruneRuns(runs, now, (one) => one.status === "running");
    expect(removed).toHaveLength(6);
    expect(removed).toContain("too-old");
    expect(removed).not.toContain("active-old");
    const left = readdirSync(join(dir, "workflow-runs")).map((file) => file.replace(/\.json$/, ""));
    expect(left).toHaveLength(101);
    expect(left).toContain("active-old");
    expect(left).toContain("run-0");
    expect(left).toContain("run-99");
    expect(left).not.toContain("run-100");
  });

  it("asks through the ask-card bridge before workflow_save writes", async () => {
    const h = harness();
    const cards: Array<{ botId: string; threadId: string; turnId: string; args: Record<string, unknown> }> = [];
    let answer = "Save workflow: declined by the person.";
    const route = createWorkflowInternalRoutes({
      workflows: () => h.manager,
      openAskCard: async (botId, threadId, turnId, args) => {
        cards.push({ botId, threadId, turnId, args: args as Record<string, unknown> });
        return answer;
      },
    });
    const call = async (payload: Record<string, unknown>) => {
      let status = 0;
      let body: Record<string, unknown> = {};
      await route({
        method: "POST", path: "/api/internal/flows", res: {} as never,
        json: (_res, code, value) => { status = code; body = value as Record<string, unknown>; return value; },
        botId: "bot-1", threadId: "thread-1", turnId: "turn-1",
        readBody: async () => payload,
      });
      return { status, body };
    };
    const declined = await call({ action: "save", name: "Draft flow", ...simpleGraph() });
    expect(declined.status).toBe(200);
    expect(declined.body.saved).toBe(false);
    expect(h.manager.list()).toHaveLength(0);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ botId: "bot-1", threadId: "thread-1", turnId: "turn-1", args: { kind: "approval", allowLater: false } });

    answer = "Save workflow: approved by the person.";
    const approved = await call({ action: "save", name: "Draft flow", ...simpleGraph() });
    expect(approved.body.saved).toBe(true);
    expect(h.manager.list()).toHaveLength(1);
    const listed = await call({ action: "list" });
    expect(String(listed.body.text)).toContain("Draft flow");
  });

  it("routes all six Flows agent tools to the internal route", async () => {
    expect([...FLOW_TOOL_NAMES].sort()).toEqual(["workflow_answer", "workflow_cancel", "workflow_list", "workflow_run", "workflow_save", "workflow_status"]);
    const calls: Array<{ path: string; action: string }> = [];
    const context = {
      botId: "bot-1", threadId: "thread-1", externalRuntime: false, sharedComputers: false,
      client: {
        api: async () => ({}),
        apiResponse: async (path: string, init?: { body?: string }) => {
          const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
          calls.push({ path, action: String(body.action) });
          return { ok: true, status: 200, body: { text: "ok" } };
        },
      },
    };
    await callFlowTool("workflow_list", {}, context);
    await callFlowTool("workflow_run", { workflow_id: "wf_1" }, context);
    await callFlowTool("workflow_status", { run_id: "wfr_1" }, context);
    await callFlowTool("workflow_cancel", { run_id: "wfr_1" }, context);
    await callFlowTool("workflow_answer", { run_id: "wfr_1", text: "yes" }, context);
    await callFlowTool("workflow_save", { name: "Flow" }, context);
    expect(calls).toEqual(["list", "run", "status", "cancel", "answer", "save"].map((action) => ({ path: "/api/internal/flows", action })));
  });
});
