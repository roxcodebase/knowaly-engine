// Flows: durable canvas workflows. The manager owns the workflow store, the run queue and every run's state
// machine. Workflow runs advance one step at a time; a worker step waits for the engine's runtime events and a
// person step waits on a durable card in the run file, so a restart never loses an approval.
import { createHash, randomUUID } from "node:crypto";

import type { RuntimeEvent } from "../contracts.ts";
import { redactSecretsInText } from "../redact.ts";
import { WorkflowStore } from "./store.ts";
import { problemLines, validateWorkflow } from "./validate.ts";
import {
  cleanDescription,
  cleanGraph,
  cleanName,
  cleanViewport,
  DEFAULT_WORKFLOW_VIEWPORT,
  isWorkflowRef,
  isWorkflowTriggerName,
  WORKFLOW_LIMIT_MESSAGES,
  WORKFLOW_LIMITS,
  type Workflow,
  type WorkflowAgentWait,
  type WorkflowCard,
  type WorkflowEdge,
  type WorkflowExecution,
  type WorkflowGraph,
  type WorkflowInput,
  type WorkflowLastRun,
  type WorkflowNode,
  type WorkflowRef,
  type WorkflowRun,
  type WorkflowRunSource,
  type WorkflowStepStatus,
  type WorkflowSummary,
  type WorkflowTextValue,
  type WorkflowTriggerDefinition,
  type WorkflowTriggerName,
  type WorkflowViewport,
  type WorkflowWait,
} from "../../shared/workflows.ts";
import { WorkflowTriggerRegistry, type WorkflowTriggerEvent } from "./triggers.ts";

const DAY_MS = 86_400_000;
const TRIGGER_SWEEP_MS = 30_000;
const TRIGGER_RECEIPT_LIMIT = 5_000;

export class WorkflowError extends Error {
  status: number;
  problems?: string[];
  constructor(status: number, message: string, problems?: string[]) {
    super(message);
    this.name = "WorkflowError";
    this.status = status;
    this.problems = problems;
  }
}

type MutableRun = {
  -readonly [K in keyof WorkflowRun]: WorkflowRun[K];
} & {
  nodeStates: Record<string, { status: WorkflowStepStatus; error?: string }>;
  executions: WorkflowExecution[];
};

export interface WorkflowMailResult {
  ok: boolean;
  value?: unknown;
  error?: string;
}

export interface WorkflowManagerOptions {
  dataDir: string;
  now?: () => number;
  runLimitMinutes?: number;
  /** A Worker by id in this workspace, for validation and display names. */
  worker(id: string): { id: string; name: string } | undefined;
  /** Opens a new Worker chat for one workflow step and returns its thread id. */
  createThread(workerId: string, title: string, runId: string): string | null;
  startTurn(input: { botId: string; threadId: string; prompt: string; runId: string; stepId: string }): Promise<void>;
  interruptTurn(botId: string, threadId: string): Promise<void>;
  /** The Worker's final assistant text in this thread for the turn just finished. */
  workerReply(threadId: string): string;
  /** Runs one allowlisted mail tool as the chosen Worker. */
  mailTool?(input: {
    workerId: string;
    tool: "mail.search" | "mail.read" | "mail.send";
    args: Record<string, unknown>;
    threadId: string;
    runId: string;
    stepId: string;
  }): Promise<WorkflowMailResult>;
  /** Why a mail.send for these recipients needs a person's approval ("outbound" or "recipients"), or null when the Worker's rules allow it. */
  mailApproval?(workerId: string, recipients: readonly string[]): "outbound" | "recipients" | null;
  /** Whether a trigger type may fire; used to hide and stop triggers whose feature is gated off. */
  triggerEnabled?(type: WorkflowTriggerName): boolean;
  /** Time-based trigger events, checked by the manager's existing scheduled tick. */
  triggerSweep?(): readonly WorkflowTriggerEvent[];
  onChanged?(): void;
  log?: (line: string) => void;
}

type WaitResult =
  | { kind: "approval"; approved: boolean }
  | { kind: "bestie"; text: string }
  | { kind: "worker"; ok: boolean; stopReason?: string; error?: string }
  | { kind: "cancelled" }
  | { kind: "expired" };

type PendingWorker = {
  runId: string;
  requestId: string;
  error?: string;
};

class Cancelled extends Error {}

type Scope = { item?: unknown; index?: number } | undefined;

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function clipText(value: string, max: number = WORKFLOW_LIMITS.outputBytes): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

function runIsTerminal(run: WorkflowRun): boolean {
  return run.status === "completed" || run.status === "failed" || run.status === "cancelled";
}

function pathGet(value: unknown, path: string | undefined): unknown {
  if (!path) return value;
  let current: unknown = value;
  for (const key of path.split(".")) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const index = Number(key);
      if (!Number.isInteger(index)) return undefined;
      current = current[index];
    } else if (typeof current === "object") {
      current = (current as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  return current;
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export class WorkflowManager {
  private readonly store: WorkflowStore;
  private readonly now: () => number;
  private readonly runLimitMs: number;
  private readonly options: WorkflowManagerOptions;
  private readonly workflows = new Map<string, Workflow>();
  private readonly runs = new Map<string, MutableRun>();
  private readonly triggers: WorkflowTriggerRegistry;
  private readonly triggerRuns = new Map<string, string>();
  private lastTriggerSweep = 0;
  private readonly waiters = new Map<string, (result: WaitResult) => void>();
  private readonly pendingWorkers = new Map<string, PendingWorker>();
  private readonly driving = new Map<string, { threadId?: string; workerId?: string; requestId?: string }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(options: WorkflowManagerOptions) {
    this.options = options;
    this.store = new WorkflowStore(options.dataDir);
    this.triggers = new WorkflowTriggerRegistry({
      ...(options.triggerEnabled ? { gate: options.triggerEnabled } : {}),
      ...(options.triggerSweep ? { sweep: options.triggerSweep } : {}),
    });
    for (const [key, runId] of Object.entries(this.store.loadTriggerEvents())) this.triggerRuns.set(key, runId);
    this.now = options.now ?? Date.now;
    this.runLimitMs = Math.max(1, options.runLimitMinutes ?? WORKFLOW_LIMITS.runMinutes) * 60_000;
    this.load();
    this.timer = setInterval(() => this.tick(), 1_000);
    this.timer.unref?.();
    if (this.runs.size) queueMicrotask(() => {
      if (this.stopped) return;
      this.schedule();
      for (const run of this.runs.values()) {
        if (run.status !== "waiting") continue;
        const waiting = run.waiting;
        if (!waiting || waiting.kind === "bestie" || waiting.kind === "approval" || waiting.kind === "mail_send") {
          const waitingExecution = run.executions.find((one) => one.status === "waiting" && one.nodeId === waiting?.stepId);
          // A wait inside a Loop body cannot be replayed safely, so fail it cleanly instead of rerunning the item.
          if (!waiting || !waitingExecution || waitingExecution.iteration) {
            this.finish(run, "failed", WORKFLOW_LIMIT_MESSAGES.engineStopped, "engine_stopped");
          } else {
            this.resumeWaiting(run);
          }
        }
      }
    });
  }

  // ---------------------------------------------------------------- persistence

  private load(): void {
    try {
      for (const workflow of this.store.loadWorkflows(this.now)) this.workflows.set(workflow.id, workflow);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== "ENOENT") this.options.log?.(`[workflows] could not read workflows.json: ${(error as Error).message}`);
    }
    for (const { file, text } of this.store.readRuns()) {
      try {
        const raw = JSON.parse(text) as WorkflowRun;
        if (!raw || typeof raw.id !== "string" || typeof raw.workflowId !== "string" || !raw.graph || !Array.isArray(raw.graph.nodes)) continue;
        const run = raw as MutableRun;
        run.executions ??= [];
        run.nodeStates ??= {};
        run.stepsUsed ??= 0;
        run.activeMs ??= 0;
        if (!run.source) run.source = { kind: "canvas" };
        const waitingInLoop = run.status === "waiting" && run.waiting ? graphContainsNode(run.graph, run.waiting.stepId) : false;
        const keepsWait = run.status === "waiting" && (run.waiting?.kind === "approval" || run.waiting?.kind === "mail_send") && !waitingInLoop;
        if (!keepsWait && (run.status === "running" || run.status === "waiting")) {
          // In-flight work cannot resume across an engine restart. Top-level person approvals can.
          run.status = "failed";
          run.error = WORKFLOW_LIMIT_MESSAGES.engineStopped;
          run.errorCode = "engine_stopped";
          run.finishedAt = this.now();
          run.waiting = null;
          for (const execution of run.executions) {
            if (execution.status === "running" || execution.status === "waiting") {
              execution.status = "failed";
              execution.error = run.error;
              execution.wait = undefined;
              execution.finishedAt = run.finishedAt;
            }
          }
          run.waiting = null;
          for (const state of Object.values(run.nodeStates)) {
            if (state.status === "running" || state.status === "waiting") { state.status = "failed"; state.error = run.error; }
            else if (state.status === "pending") state.status = "skipped";
          }
          this.writeRun(run);
        }
        this.runs.set(run.id, run);
      } catch (error) {
        this.options.log?.(`[workflows] skipping unreadable run ${file}: ${(error as Error).message}`);
      }
    }
    this.pruneRuns();
  }

  private saveWorkflows(): void {
    this.store.saveWorkflows(this.workflows.values());
  }

  private writeRun(run: MutableRun): void {
    try {
      this.store.writeRun(run);
    } catch (error) {
      this.options.log?.(`[workflows] could not save run ${run.id}: ${(error as Error).message}`);
    }
  }

  private saveRun(run: MutableRun): void {
    this.writeRun(run);
    this.options.onChanged?.();
  }

  private pruneRuns(): void {
    const removed = this.store.pruneRuns([...this.runs.values()], this.now(), (run) => !runIsTerminal(run));
    for (const id of removed) this.runs.delete(id);
  }

  // ---------------------------------------------------------------- triggers

  listTriggers(): readonly WorkflowTriggerDefinition[] {
    return this.triggers.definitions();
  }

  private saveTriggerRuns(): void {
    while (this.triggerRuns.size > TRIGGER_RECEIPT_LIMIT) {
      const oldest = this.triggerRuns.keys().next().value;
      if (oldest === undefined) break;
      this.triggerRuns.delete(oldest);
    }
    try {
      this.store.saveTriggerEvents(this.triggerRuns);
    } catch (error) {
      this.options.log?.(`[workflows] could not save trigger receipts: ${(error as Error).message}`);
    }
  }

  /** Fires one post-commit event at matching Flows, once per Flow. */
  triggerEvent(event: WorkflowTriggerEvent): WorkflowRun[] {
    if (this.stopped || !event.id || !isWorkflowTriggerName(event.type)) return [];
    if (!this.triggers.enabled(event.type)) return [];
    const started: WorkflowRun[] = [];
    for (const workflow of this.workflows.values()) {
      if (!this.triggers.matches(workflow, event)) continue;
      const receipt = `${event.type}\u0000${event.id}\u0000${workflow.id}`;
      if (this.triggerRuns.has(receipt)) continue;
      try {
        const run = this.run(workflow.id, {
          input: { ...event.payload },
          source: { kind: "trigger", trigger: event.type, eventId: event.id },
        });
        this.triggerRuns.set(receipt, run.id);
        this.saveTriggerRuns();
        started.push(run);
      } catch (error) {
        this.options.log?.(`[workflows] trigger ${event.type} skipped ${workflow.name}: ${(error as Error).message}`);
      }
    }
    return started;
  }

  /** Runs the registered time-based trigger providers once. Called by the manager's scheduled tick. */
  checkTriggers(): WorkflowRun[] {
    const started: WorkflowRun[] = [];
    for (const event of this.triggers.sweep()) started.push(...this.triggerEvent(event));
    return started;
  }

  // ---------------------------------------------------------------- reads

  list(): WorkflowSummary[] {
    const latest = new Map<string, MutableRun>();
    for (const run of this.runs.values()) {
      const known = latest.get(run.workflowId);
      if (!known || run.queuedAt > known.queuedAt) latest.set(run.workflowId, run);
    }
    return [...this.workflows.values()]
      .map((workflow) => ({ ...clone(workflow), lastRun: this.lastRunOf(workflow.id, latest.get(workflow.id)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private lastRunOf(workflowId: string, known?: MutableRun): WorkflowLastRun | null {
    let run = known;
    if (!run) for (const one of this.runs.values()) if (one.workflowId === workflowId && (!run || one.queuedAt > run.queuedAt)) run = one;
    return run ? { id: run.id, status: run.status, queuedAt: run.queuedAt, ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}), ...(run.error ? { error: run.error } : {}) } : null;
  }

  get(id: string): Workflow {
    const found = this.workflows.get(id);
    if (!found) throw new WorkflowError(404, "This workflow does not exist.");
    return clone(found);
  }

  listRuns(options: { workflowId?: string; limit?: number } = {}): WorkflowRun[] {
    const wanted = options.workflowId;
    const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 50)));
    return [...this.runs.values()]
      .filter((run) => !wanted || run.workflowId === wanted)
      .sort((a, b) => b.queuedAt - a.queuedAt)
      .slice(0, limit)
      .map((run) => clone(run) as WorkflowRun);
  }

  getRun(runId: string): WorkflowRun {
    const run = this.runs.get(runId);
    if (!run) throw new WorkflowError(404, "This run does not exist.");
    return clone(run) as WorkflowRun;
  }

  agentWaits(): WorkflowAgentWait[] {
    const out: WorkflowAgentWait[] = [];
    for (const run of this.runs.values()) {
      if (run.status !== "waiting" || run.waiting?.kind !== "bestie") continue;
      out.push({
        runId: run.id,
        workflowId: run.workflowId,
        workflowName: run.workflowName,
        stepId: run.waiting.stepId,
        requestId: run.waiting.requestId,
        question: run.waiting.question ?? "",
        since: run.waiting.since,
        ...(run.waiting.expiresAt ? { expiresAt: run.waiting.expiresAt } : {}),
      });
    }
    return out.sort((a, b) => a.since - b.since);
  }

  // ---------------------------------------------------------------- workflow writes

  private nameTaken(name: string, exceptId?: string, workspaceId = "local"): boolean {
    const lower = name.toLowerCase();
    for (const workflow of this.workflows.values()) {
      if (workflow.id !== exceptId && workflow.workspaceId === workspaceId && workflow.name.toLowerCase() === lower) return true;
    }
    return false;
  }

  create(input: WorkflowInput): Workflow {
    const name = cleanName(input.name);
    if (!name) throw new WorkflowError(400, typeof input.name === "string" && input.name.trim() ? `Workflow names can be at most ${WORKFLOW_LIMITS.nameChars} characters and cannot hold control characters.` : "Name this workflow.");
    const description = cleanDescription(input.description);
    if (description === undefined && input.description !== undefined) throw new WorkflowError(400, `Descriptions can be at most ${WORKFLOW_LIMITS.descriptionChars} characters.`);
    const workspaceId = typeof input.workspaceId === "string" && input.workspaceId.trim() ? input.workspaceId.trim().slice(0, 128) : "local";
    if (this.nameTaken(name, undefined, workspaceId)) throw new WorkflowError(409, `A workflow named "${name}" already exists in this workspace. Rename it or edit that workflow instead.`);
    const { graph, problems } = cleanGraph({ nodes: input.nodes, edges: input.edges });
    if (!graph || problems.length) throw new WorkflowError(400, "Fix the workflow graph before saving.", problems);
    const at = this.now();
    const workflow: Workflow = {
      id: `wf_${randomUUID()}`,
      workspaceId,
      name,
      ...(description ? { description } : {}),
      version: 1,
      createdAt: at,
      updatedAt: at,
      viewport: cleanViewport(input.viewport),
      nodes: graph.nodes,
      edges: graph.edges,
    };
    this.workflows.set(workflow.id, workflow);
    this.saveWorkflows();
    this.options.onChanged?.();
    return clone(workflow);
  }

  private activeRunFor(workflowId: string): MutableRun | undefined {
    for (const run of this.runs.values()) {
      if (run.workflowId === workflowId && (run.status === "queued" || run.status === "running" || run.status === "waiting")) return run;
    }
    return undefined;
  }

  update(id: string, patch: WorkflowInput): Workflow {
    const existing = this.workflows.get(id);
    if (!existing) throw new WorkflowError(404, "This workflow does not exist.");
    if (this.activeRunFor(id)) throw new WorkflowError(409, "This workflow is running. Wait for the run to finish or cancel it before changing the workflow.");
    const next: { -readonly [K in keyof Workflow]: Workflow[K] } = clone(existing);
    if (patch.name !== undefined) {
      const name = cleanName(patch.name);
      if (!name) throw new WorkflowError(400, `Workflow names need 1 to ${WORKFLOW_LIMITS.nameChars} characters and cannot hold control characters.`);
      if (this.nameTaken(name, id, existing.workspaceId)) throw new WorkflowError(409, `A workflow named "${name}" already exists in this workspace. Choose another name.`);
      next.name = name;
    }
    if (patch.description !== undefined) {
      const description = cleanDescription(patch.description);
      if (description === undefined) throw new WorkflowError(400, `Descriptions can be at most ${WORKFLOW_LIMITS.descriptionChars} characters.`);
      if (description) next.description = description;
      else delete next.description;
    }
    if (patch.nodes !== undefined || patch.edges !== undefined) {
      if (patch.nodes === undefined || patch.edges === undefined) throw new WorkflowError(400, "Save the nodes and edges together.");
      const { graph, problems } = cleanGraph({ nodes: patch.nodes, edges: patch.edges });
      if (!graph || problems.length) throw new WorkflowError(400, "Fix the workflow graph before saving.", problems);
      next.nodes = graph.nodes;
      next.edges = graph.edges;
    }
    if (patch.viewport !== undefined) next.viewport = cleanViewport(patch.viewport);
    next.updatedAt = this.now();
    const saved = next as Workflow;
    this.workflows.set(id, saved);
    this.saveWorkflows();
    this.options.onChanged?.();
    return clone(saved);
  }

  duplicate(id: string, wantedName?: unknown): Workflow {
    const existing = this.workflows.get(id);
    if (!existing) throw new WorkflowError(404, "This workflow does not exist.");
    let name: string;
    if (wantedName !== undefined) {
      const clean = cleanName(wantedName);
      if (!clean) throw new WorkflowError(400, `Workflow names need 1 to ${WORKFLOW_LIMITS.nameChars} characters.`);
      if (this.nameTaken(clean)) throw new WorkflowError(409, `A workflow named "${clean}" already exists. Choose another name.`);
      name = clean;
    } else {
      const base = `${existing.name} copy`;
      name = base;
      for (let n = 2; this.nameTaken(name) && n < 1000; n += 1) name = `${base} ${n}`;
      name = name.slice(0, WORKFLOW_LIMITS.nameChars);
      if (this.nameTaken(name)) name = `${existing.name.slice(0, WORKFLOW_LIMITS.nameChars - 8)} copy ${randomUUID().slice(0, 4)}`;
    }
    const at = this.now();
    const copy: Workflow = {
      ...clone(existing),
      id: `wf_${randomUUID()}`,
      name,
      createdAt: at,
      updatedAt: at,
    };
    this.workflows.set(copy.id, copy);
    this.saveWorkflows();
    this.options.onChanged?.();
    return clone(copy);
  }

  remove(id: string): void {
    if (!this.workflows.has(id)) throw new WorkflowError(404, "This workflow does not exist.");
    if (this.activeRunFor(id)) throw new WorkflowError(409, "This workflow is running. Wait for the run to finish or cancel it before deleting it.");
    this.workflows.delete(id);
    this.saveWorkflows();
    this.options.onChanged?.();
  }

  // ---------------------------------------------------------------- runs

  private workerName = (workerId: string): string | undefined => this.options.worker(workerId)?.name;

  run(workflowId: string, options: { input?: Record<string, unknown>; source?: WorkflowRunSource } = {}): WorkflowRun {
    const workflow = this.workflows.get(workflowId);
    if (!workflow) throw new WorkflowError(404, "This workflow does not exist.");
    const problems = problemLines(validateWorkflow({ nodes: workflow.nodes, edges: workflow.edges }, this.workerName));
    if (problems.length) throw new WorkflowError(400, "This workflow cannot run yet.", problems);
    const queuedForWorkflow = [...this.runs.values()].filter((run) => run.workflowId === workflowId && run.status === "queued").length;
    if (queuedForWorkflow >= WORKFLOW_LIMITS.maxQueuedRuns) {
      throw new WorkflowError(409, `${WORKFLOW_LIMIT_MESSAGES.queue} Wait for a run to start or cancel one.`);
    }
    const input = options.input && typeof options.input === "object" && !Array.isArray(options.input) ? options.input : undefined;
    const source: WorkflowRunSource = options.source?.kind === "agent"
      ? { kind: "agent", ...(options.source.name ? { name: String(options.source.name).slice(0, 80) } : {}), ...(options.source.agentPubkey ? { agentPubkey: String(options.source.agentPubkey).slice(0, 128) } : {}) }
      : options.source?.kind === "trigger" && isWorkflowTriggerName(options.source.trigger)
        ? { kind: "trigger", trigger: options.source.trigger, ...(options.source.eventId ? { eventId: String(options.source.eventId).slice(0, 200) } : {}) }
        : { kind: "canvas" };
    const nodeStates: Record<string, { status: WorkflowStepStatus }> = {};
    for (const node of workflow.nodes) nodeStates[node.id] = { status: "pending" };
    const run: MutableRun = {
      id: `wfr_${randomUUID()}`,
      workspaceId: workflow.workspaceId,
      workflowId,
      workflowName: workflow.name,
      status: "queued",
      source,
      graph: clone({ nodes: workflow.nodes, edges: workflow.edges }),
      ...(input ? { input: clone(input) } : {}),
      queuedAt: this.now(),
      activeMs: 0,
      personWaitMs: 0,
      stepsUsed: 0,
      nodeStates,
      executions: [],
    };
    this.runs.set(run.id, run);
    this.saveRun(run);
    this.schedule();
    return this.getRun(run.id);
  }

  private schedule(): void {
    if (this.stopped) return;
    const queued = [...this.runs.values()].filter((run) => run.status === "queued").sort((a, b) => a.queuedAt - b.queuedAt);
    const busy = new Set<string>();
    for (const run of this.runs.values()) {
      if (run.status === "running" || run.status === "waiting") busy.add(run.workflowId);
    }
    for (const run of queued) {
      if (busy.has(run.workflowId)) continue;
      busy.add(run.workflowId);
      run.status = "running";
      run.startedAt = this.now();
      run.activeMs = 0;
      this.saveRun(run);
      this.drive(run.id).catch((error) => {
        this.options.log?.(`[workflows] run ${run.id} crashed: ${(error as Error).message}`);
      });
    }
  }

  private pending(requestId: string, setup: (resolve: (result: WaitResult) => void) => void): Promise<WaitResult> {
    return new Promise<WaitResult>((resolve) => {
      this.waiters.set(requestId, resolve);
      try { setup(resolve); } catch (error) { this.waiters.delete(requestId); throw error; }
    });
  }

  private resumeWaiting(run: MutableRun): void {
    if (this.stopped || run.status !== "waiting") return;
    const waitingExecution = run.executions.find((one) => one.status === "waiting" && one.nodeId === run.waiting?.stepId);
    if (!waitingExecution) {
      this.finish(run, "failed", WORKFLOW_LIMIT_MESSAGES.engineStopped, "engine_stopped");
      return;
    }
    void this.drive(run.id, true).catch((error) => {
      this.options.log?.(`[workflows] resumed run ${run.id} crashed: ${(error as Error).message}`);
    });
  }

  private async drive(runId: string, resume = false): Promise<void> {
    const run = this.runs.get(runId);
    if (!run) return;
    if (!resume && run.status !== "running") return;
    if (resume && run.status !== "waiting") return;
    const replay = resume
      ? { queue: run.executions.filter((one) => !one.iteration), index: 0, active: true }
      : null;
    if (resume) run.status = "running";
    const info: { threadId?: string; workerId?: string; requestId?: string } = {};
    this.driving.set(runId, info);
    try {
      const graph = run.graph;
      const start = graph.nodes.find((node) => node.type === "start");
      if (!start) throw new StepError("Workflow has no Start step.", "invalid_graph");
      await this.walk(run, graph, start.id, undefined, info, false, undefined, replay);
      if (run.status !== "running") return;
      this.finish(run, "completed");
    } catch (error) {
      if (run.status !== "running") return;
      if (error instanceof Cancelled) {
        this.finish(run, "cancelled", "Cancelled by you.", "cancelled");
      } else if (error instanceof StepError) {
        this.finish(run, "failed", error.message, error.code);
      } else {
        const message = redactSecretsInText(error instanceof Error ? error.message : String(error));
        this.finish(run, "failed", message, "run_failed");
      }
    } finally {
      this.driving.delete(runId);
    }
  }

  private finish(run: MutableRun, status: "completed" | "failed" | "cancelled", error?: string, code?: string, output?: unknown): void {
    if (runIsTerminal(run)) return;
    const at = this.now();
    run.status = status;
    run.finishedAt = at;
    run.activeMs = Math.max(0, at - (run.startedAt ?? at) - (run.personWaitMs ?? 0));
    if (status === "completed" && output !== undefined) run.output = output;
    if (error) run.error = redactSecretsInText(error);
    if (code) run.errorCode = code;
    run.waiting = null;
    for (const execution of run.executions) {
      if (execution.status === "running" || execution.status === "waiting") {
        execution.status = status === "cancelled" ? "cancelled" : "failed";
        if (error) execution.error = redactSecretsInText(error);
        execution.wait = undefined;
        execution.finishedAt = at;
      }
    }
    for (const state of Object.values(run.nodeStates)) {
      if (state.status === "running" || state.status === "waiting") {
        state.status = status === "cancelled" ? "cancelled" : "failed";
        if (error) state.error = redactSecretsInText(error);
      } else if (state.status === "pending") {
        state.status = "skipped";
      }
    }
    this.saveRun(run);
    if (!this.stopped) queueMicrotask(() => this.schedule());
  }

  private checkTime(run: MutableRun): void {
    if (run.status !== "running") return;
    const now = this.now();
    const elapsed = now - (run.startedAt ?? now) - (run.personWaitMs ?? 0);
    if (elapsed >= this.runLimitMs) {
      throw new StepError(`This run reached its ${Math.round(this.runLimitMs / 60_000)}-minute limit and was stopped.`, "time_limit");
    }
  }

  private async step(run: MutableRun, node: WorkflowNode, iteration?: { loopId: string; index: number }): Promise<void> {
    if (run.status !== "running") throw new Cancelled();
    this.checkTime(run);
    if (run.stepsUsed >= WORKFLOW_LIMITS.maxSteps) throw new StepError(WORKFLOW_LIMIT_MESSAGES.steps, "step_limit");
    run.stepsUsed += 1;
    const at = this.now();
    const execution: WorkflowExecution = {
      seq: run.executions.length + 1,
      nodeId: node.id,
      nodeName: node.name,
      nodeType: node.type,
      ...(iteration ? { iteration } : {}),
      status: "running",
      startedAt: at,
    };
    run.executions.push(execution);
    run.nodeStates[node.id] = { status: "running" };
    this.saveRun(run);
  }

  private resolveRef(run: MutableRun, ref: WorkflowRef, scope: Scope): unknown {
    if (ref.from === "$item") return pathGet(scope?.item, ref.path);
    if (ref.from === "$index") return pathGet(scope?.index, ref.path);
    if (ref.from === "$input") return pathGet(run.input, ref.path);
    for (let i = run.executions.length - 1; i >= 0; i -= 1) {
      const execution = run.executions[i]!;
      if (execution.nodeId === ref.from && execution.status === "passed") return pathGet(execution.output, ref.path);
    }
    return undefined;
  }

  private resolveText(run: MutableRun, value: unknown, scope: Scope, node: WorkflowNode): string {
    if (typeof value === "string") return clipText(value, WORKFLOW_LIMITS.outputBytes);
    if (!Array.isArray(value)) return "";
    let out = "";
    for (const part of value) {
      if (typeof part === "string") {
        out += part;
        continue;
      }
      if (!isWorkflowRef(part)) continue;
      const resolved = this.resolveRef(run, part, scope);
      const text = clipText(asText(resolved), WORKFLOW_LIMITS.interpolationChars);
      out += text;
      if (out.length >= WORKFLOW_LIMITS.outputBytes * 2) {
        throw new StepError(`Step "${node.name}" produced too much text to pass on. Shorten its input or output.`, "output_too_big");
      }
    }
    return clipText(out, WORKFLOW_LIMITS.interpolationChars * 2);
  }

  private async walk(
    run: MutableRun,
    graph: WorkflowGraph,
    entryId: string,
    scope: Scope,
    info: { threadId?: string; workerId?: string; requestId?: string },
    inBody: boolean,
    iteration?: { loopId: string; index: number },
    replay: { queue: WorkflowExecution[]; index: number; active: boolean } | null = null,
  ): Promise<{ output?: unknown; reachedOutput: boolean; terminalNode?: WorkflowNode }> {
    let currentId: string | undefined = entryId;
    let last: { output?: unknown; reachedOutput: boolean; terminalNode?: WorkflowNode } = { reachedOutput: false };
    const seen = new Set<string>();
    while (currentId) {
      if (run.status !== "running") throw new Cancelled();
      if (seen.has(currentId)) throw new StepError("This workflow has a cycle. Use a Loop step instead of a loop back.", "invalid_graph");
      seen.add(currentId);
      const node = graph.nodes.find((one) => one.id === currentId);
      if (!node) throw new StepError("A step is missing from this run.", "invalid_graph");
      let execution: WorkflowExecution;
      let replayedPassed = false;
      if (replay?.active && !inBody) {
        const record = replay.queue[replay.index];
        if (!record || record.nodeId !== node.id) {
          replay.active = false;
          throw new StepError(WORKFLOW_LIMIT_MESSAGES.engineStopped, "engine_stopped");
        }
        replay.index += 1;
        execution = record;
        if (record.status === "passed") {
          replayedPassed = true;
        } else if (record.status === "waiting" && run.waiting?.stepId === node.id) {
          replay.active = false;
          info.requestId = run.waiting.requestId;
          info.workerId = node.config.workerId ? String(node.config.workerId) : undefined;
          const output = await this.resumeFromWait(run, node, execution, info);
          execution.status = "passed";
          execution.finishedAt = this.now();
          execution.wait = undefined;
          execution.output = output;
          run.nodeStates[node.id] = { status: "passed" };
          this.saveRun(run);
          last = { output, reachedOutput: node.type === "output" };
          if (node.type === "output") { run.output = output; return { ...last, terminalNode: node }; }
          if (node.type === "loop") currentId = graph.edges.find((edge) => edge.source === node.id)?.target;
          else if (node.type === "condition") {
            const branch = this.conditionResult(run, node, scope) ? "true" : "false";
            currentId = graph.edges.find((edge) => edge.source === node.id && edge.sourcePort === branch)?.target;
          } else currentId = graph.edges.find((edge) => edge.source === node.id)?.target;
          continue;
        } else {
          replay.active = false;
          throw new StepError(WORKFLOW_LIMIT_MESSAGES.engineStopped, "engine_stopped");
        }
      } else {
        await this.step(run, node, iteration);
        execution = run.executions[run.executions.length - 1]!;
      }
      let output: unknown;
      if (replayedPassed) {
        output = execution.output;
      } else {
        try {
          output = await this.executeNode(run, node, scope, execution, info, inBody);
        } catch (error) {
          if (run.status !== "running") throw new Cancelled();
          if (error instanceof StepError || error instanceof Cancelled) {
            execution.status = error instanceof Cancelled ? "cancelled" : "failed";
            if (error instanceof StepError) execution.error = redactSecretsInText(error.message);
            execution.finishedAt = this.now();
            execution.wait = undefined;
            run.nodeStates[node.id] = { status: execution.status, ...(execution.error ? { error: execution.error } : {}) };
            this.saveRun(run);
            throw error;
          }
          throw error;
        }
        if (run.status !== "running") throw new Cancelled();
        execution.status = "passed";
        execution.finishedAt = this.now();
        execution.wait = undefined;
        execution.output = output;
        run.nodeStates[node.id] = { status: "passed" };
        this.saveRun(run);
      }
      last = { output, reachedOutput: node.type === "output" };
      if (node.type === "output") {
        run.output = output;
        return { ...last, terminalNode: node };
      }
      if (node.type === "loop") {
        currentId = graph.edges.find((edge) => edge.source === node.id)?.target;
        continue;
      }
      if (node.type === "condition") {
        const branch = this.conditionResult(run, node, scope) ? "true" : "false";
        currentId = graph.edges.find((edge) => edge.source === node.id && edge.sourcePort === branch)?.target;
      } else {
        currentId = graph.edges.find((edge) => edge.source === node.id)?.target;
      }
      if (!currentId) {
        if (replay?.active) {
          // Reached the end of the recorded path before the waiting step: the saved state is inconsistent.
          replay.active = false;
          throw new StepError(WORKFLOW_LIMIT_MESSAGES.engineStopped, "engine_stopped");
        }
        return last;
      }
    }
    return last;
  }

  /** Resumes a top-level approval or mail.send wait that was loaded from disk after a restart. */
  private async resumeFromWait(
    run: MutableRun,
    node: WorkflowNode,
    execution: WorkflowExecution,
    info: { threadId?: string; workerId?: string; requestId?: string },
  ): Promise<unknown> {
    const wait = run.waiting;
    if (!wait) throw new StepError(WORKFLOW_LIMIT_MESSAGES.engineStopped, "engine_stopped");
    run.status = "waiting";
    const result = await this.pending(wait.requestId, () => {});
    this.waiters.delete(wait.requestId);
    if (runIsTerminal(run)) throw new Cancelled();
    run.personWaitMs = (run.personWaitMs ?? 0) + Math.max(0, this.now() - wait.since);
    run.waiting = null;
    run.status = "running";
    execution.wait = undefined;
    if (result.kind === "cancelled") throw new Cancelled();
    if (result.kind === "expired") throw new StepError(WORKFLOW_LIMIT_MESSAGES.approvalExpired, "approval_expired");
    const approved = result.kind === "approval" && result.approved;
    if (node.type === "approval") return { approved, text: approved ? "Approved" : "Declined", decidedAt: this.now() };
    if (node.type === "ask_bestie") {
      if (result.kind !== "bestie") throw new StepError("Bestie did not answer that step.", "bestie_no_answer");
      return { text: clipText(redactSecretsInText(result.text), WORKFLOW_LIMITS.outputBytes), answeredAt: this.now() };
    }
    const pendingMail = execution.pendingMail;
    if (node.type === "tool" && pendingMail) {
      if (!approved) throw new StepError("Email was not sent: you denied approval.", "mail_denied");
      execution.threadId = execution.threadId ?? this.options.createThread(pendingMail.workerId, clipText(`Workflow: ${run.workflowName}`, 80), run.id) ?? `workflow:${run.id}`;
      info.workerId = pendingMail.workerId;
      const sent = await this.callMailTool(pendingMail.workerId, "mail.send", pendingMail.args, execution, run, info);
      delete execution.pendingMail;
      return sent;
    }
    throw new StepError(WORKFLOW_LIMIT_MESSAGES.engineStopped, "engine_stopped");
  }

  private async executeNode(
    run: MutableRun,
    node: WorkflowNode,
    scope: Scope,
    execution: WorkflowExecution,
    info: { threadId?: string; workerId?: string; requestId?: string },
    inBody: boolean,
  ): Promise<unknown> {
    const config = node.config;
    switch (node.type) {
      case "start":
        return { input: run.input ?? null, startedAt: execution.startedAt };
      case "run_worker":
        return this.runWorker(run, node, scope, execution, info);
      case "ask_bestie":
        return this.askBestie(run, node, scope, execution);
      case "approval":
        return this.askApproval(run, node, scope, execution);
      case "condition":
        return { result: this.conditionResult(run, node, scope) };
      case "loop":
        return this.runLoop(run, node, scope, info, inBody);
      case "tool":
        return this.runTool(run, node, scope, execution, info);
      case "output": {
        const value = config.value;
        if (isWorkflowRef(value)) return clone(this.resolveRef(run, value, scope));
        if (typeof value === "string" || Array.isArray(value)) return this.resolveText(run, value as WorkflowTextValue, scope, node);
        return clone(value);
      }
      default:
        throw new StepError(`Step "${node.name}" has an unknown type.`, "invalid_graph");
    }
  }

  private conditionResult(run: MutableRun, node: WorkflowNode, scope: Scope): boolean {
    const config = node.config;
    if (!isWorkflowRef(config.left)) throw new StepError(`Condition "${node.name}" needs a value to check.`, "invalid_config");
    const left = this.resolveRef(run, config.left, scope);
    const op = String(config.op ?? "");
    const right = isWorkflowRef(config.right)
      ? this.resolveRef(run, config.right, scope)
      : typeof config.right === "string"
        ? config.right
        : config.right;
    const leftText = asText(left);
    const rightText = asText(right);
    switch (op) {
      case "equals": return sameJson(left, right) || leftText === rightText || left === right;
      case "not_equals": return !(sameJson(left, right) || leftText === rightText || left === right);
      case "contains":
        if (Array.isArray(left)) return left.some((one) => sameJson(one, right) || asText(one) === rightText);
        if (typeof left === "string") return left.toLowerCase().includes(rightText.toLowerCase());
        if (left && typeof left === "object") return Object.prototype.hasOwnProperty.call(left, rightText);
        return false;
      case "greater_than": {
        const a = Number(left);
        const b = Number(right);
        return Number.isFinite(a) && Number.isFinite(b) && a > b;
      }
      case "less_than": {
        const a = Number(left);
        const b = Number(right);
        return Number.isFinite(a) && Number.isFinite(b) && a < b;
      }
      case "exists": return left !== undefined && left !== null;
      case "is_empty":
        if (left === undefined || left === null) return true;
        if (typeof left === "string") return left.trim().length === 0;
        if (Array.isArray(left)) return left.length === 0;
        if (typeof left === "object") return Object.keys(left as object).length === 0;
        return false;
      default: throw new StepError(`Condition "${node.name}" has an unknown operator.`, "invalid_config");
    }
  }

  private async runWorker(
    run: MutableRun,
    node: WorkflowNode,
    scope: Scope,
    execution: WorkflowExecution,
    info: { threadId?: string; workerId?: string; requestId?: string },
  ): Promise<unknown> {
    const workerId = String(node.config.workerId ?? "");
    const worker = this.options.worker(workerId);
    if (!worker) throw new StepError(`The Worker for step "${node.name}" no longer exists. Open that step and choose another Worker.`, "worker_missing");
    const prompt = this.resolveText(run, node.config.prompt, scope, node).trim();
    if (!prompt) throw new StepError(`Step "${node.name}" needs instructions for the Worker.`, "invalid_config");
    const threadId = this.options.createThread(worker.id, clipText(`Workflow: ${run.workflowName}`, 80), run.id);
    if (!threadId) throw new StepError(`Could not open a chat for ${worker.name} to run step "${node.name}".`, "worker_thread");
    execution.threadId = threadId;
    execution.inputPreview = clipText(redactSecretsInText(prompt), 400);
    run.nodeStates[node.id] = { status: "running", error: undefined };
    info.threadId = threadId;
    info.workerId = worker.id;
    this.saveRun(run);
    const requestId = randomUUID();
    info.requestId = requestId;
    const resultPromise = this.pending(requestId, () => {
      this.pendingWorkers.set(threadId, { runId: run.id, requestId });
    });
    try {
      await this.options.startTurn({ botId: worker.id, threadId, prompt, runId: run.id, stepId: node.id });
    } catch (error) {
      this.pendingWorkers.delete(threadId);
      this.waiters.delete(requestId);
      throw new StepError(`The Worker could not start step "${node.name}": ${error instanceof Error ? error.message : "try again."}`, "worker_dispatch");
    }
    const result = await resultPromise;
    this.pendingWorkers.delete(threadId);
    info.threadId = undefined;
    info.requestId = undefined;
    if (run.status !== "running") throw new Cancelled();
    if (result.kind === "cancelled") throw new Cancelled();
    if (result.kind !== "worker") throw new Cancelled();
    if (!result.ok) {
      const reason = result.stopReason ? ` (${result.stopReason.replace(/_/g, " ")})` : "";
      const detail = result.error ? ` ${result.error}` : "";
      throw new StepError(redactSecretsInText(`The Worker did not finish step "${node.name}"${reason}.${detail}`.trim()), "worker_failed");
    }
    const raw = this.options.workerReply(threadId);
    const text = clipText(redactSecretsInText(raw, worker.id).trim(), WORKFLOW_LIMITS.outputBytes);
    return { workerId: worker.id, workerName: worker.name, threadId, text };
  }

  handleRuntimeEvent(event: RuntimeEvent): void {
    if (event.type !== "runtime.error" && event.type !== "turn.completed") return;
    const pending = this.pendingWorkers.get(event.threadId);
    if (!pending) return;
    const worker = this.pendingWorkers.get(event.threadId)!;
    if (event.type === "runtime.error") {
      worker.error = redactSecretsInText(String(event.message ?? "")).slice(0, 500);
      return;
    }
    this.pendingWorkers.delete(event.threadId);
    const resolveWait = this.waiters.get(pending.requestId);
    this.waiters.delete(pending.requestId);
    resolveWait?.({ kind: "worker", ok: event.ok, ...(event.stopReason ? { stopReason: event.stopReason } : {}), ...(worker.error ? { error: worker.error } : {}) });
  }

  private async askApproval(run: MutableRun, node: WorkflowNode, scope: Scope, execution: WorkflowExecution): Promise<unknown> {
    const title = clipText(redactSecretsInText(asText(node.config.title).trim()), 160);
    const detail = node.config.detail !== undefined ? clipText(redactSecretsInText(this.resolveText(run, node.config.detail, scope, node).trim()), 4_000) : undefined;
    const requestId = randomUUID();
    const at = this.now();
    const expiresAt = at + WORKFLOW_LIMITS.approvalDays * DAY_MS;
    const card: WorkflowCard = {
      version: 1,
      requestId,
      kind: "approval",
      from: clipText(`Flows · ${run.workflowName}`, 80),
      title: title || "Approve this step?",
      ...(detail ? { detail } : {}),
      allowLater: false,
      approveLabel: "Approve",
      declineLabel: "Decline",
    };
    const wait: WorkflowWait = { kind: "approval", requestId, stepId: node.id, since: at, expiresAt, card };
    return this.waitOnPerson(run, node, execution, wait, async (result) => {
      if (result.kind === "cancelled") throw new Cancelled();
      if (result.kind === "expired") throw new StepError(WORKFLOW_LIMIT_MESSAGES.approvalExpired, "approval_expired");
      const approved = result.kind === "approval" && result.approved;
      return {
        approved,
        text: approved ? "Approved" : "Declined",
        decidedAt: this.now(),
      };
    });
  }

  private async waitOnPerson(
    run: MutableRun,
    node: WorkflowNode,
    execution: WorkflowExecution,
    wait: WorkflowWait,
    after: (result: WaitResult) => Promise<unknown>,
  ): Promise<unknown> {
    run.waiting = wait;
    run.status = "waiting";
    execution.status = "waiting";
    execution.wait = wait;
    run.nodeStates[node.id] = { status: "waiting" };
    this.saveRun(run);
    if (wait.expiresAt && wait.expiresAt <= this.now()) {
      this.waiters.delete(wait.requestId);
      run.waiting = null;
      execution.wait = undefined;
      run.status = "running";
      execution.status = "running";
      run.nodeStates[node.id] = { status: "running" };
      throw new StepError(WORKFLOW_LIMIT_MESSAGES.approvalExpired, "approval_expired");
    }
    const result = await this.pending(wait.requestId, () => {});
    this.waiters.delete(wait.requestId);
    if (runIsTerminal(run)) throw new Cancelled();
    run.personWaitMs = (run.personWaitMs ?? 0) + Math.max(0, this.now() - wait.since);
    run.waiting = null;
    run.status = "running";
    execution.wait = undefined;
    delete execution.pendingMail;
    if (result.kind === "cancelled") throw new Cancelled();
    execution.status = "running";
    run.nodeStates[node.id] = { status: "running" };
    return after(result);
  }

  private async askBestie(run: MutableRun, node: WorkflowNode, scope: Scope, execution: WorkflowExecution): Promise<unknown> {
    const question = this.resolveText(run, node.config.prompt, scope, node).trim();
    if (!question) throw new StepError(`Step "${node.name}" needs a question for Bestie.`, "invalid_config");
    const requestId = randomUUID();
    const wait: WorkflowWait = { kind: "bestie", requestId, stepId: node.id, since: this.now(), question: clipText(redactSecretsInText(question), 4_000) };
    run.waiting = wait;
    run.status = "waiting";
    execution.status = "waiting";
    execution.wait = wait;
    run.nodeStates[node.id] = { status: "waiting" };
    this.saveRun(run);
    const result = await this.pending(requestId, () => {});
    this.waiters.delete(requestId);
    if (runIsTerminal(run)) throw new Cancelled();
    run.waiting = null;
    run.status = "running";
    execution.wait = undefined;
    if (result.kind === "cancelled") throw new Cancelled();
    if (result.kind !== "bestie") throw new StepError("Bestie did not answer that step.", "bestie_no_answer");
    return { text: clipText(redactSecretsInText(result.text), WORKFLOW_LIMITS.outputBytes), answeredAt: this.now() };
  }

  private async runLoop(
    run: MutableRun,
    node: WorkflowNode,
    scope: Scope,
    info: { threadId?: string; workerId?: string; requestId?: string },
    inBody: boolean,
  ): Promise<unknown> {
    if (inBody) throw new StepError("Loops cannot be nested.", "invalid_graph");
    const body = node.loopBody;
    if (!body || body.nodes.length === 0) throw new StepError(`Loop "${node.name}" needs at least one step in its body.`, "invalid_config");
    if (!isWorkflowRef(node.config.list)) throw new StepError(`Loop "${node.name}" needs a list to loop over.`, "invalid_config");
    const list = this.resolveRef(run, node.config.list, scope);
    if (!Array.isArray(list)) throw new StepError(`Loop "${node.name}" expected a list, but got ${list === null ? "nothing" : typeof list}.`, "invalid_loop_list");
    if (list.length > WORKFLOW_LIMITS.maxLoopItems) {
      throw new StepError(`${WORKFLOW_LIMIT_MESSAGES.loopItems} This list has ${list.length} items.`, "loop_limit");
    }
    const incoming = new Set(body.edges.map((edge) => edge.target));
    const entry = body.nodes.find((one) => !incoming.has(one.id));
    if (!entry) throw new StepError(`Loop "${node.name}" body needs a first step.`, "invalid_graph");
    const items: unknown[] = [];
    for (let index = 0; index < list.length; index += 1) {
      await this.walk(run, body, entry.id, { item: list[index], index }, info, true, { loopId: node.id, index }, null);
      if (run.status !== "running") throw new Cancelled();
      const lastExecution = [...run.executions].reverse().find((one) => one.iteration?.loopId === node.id && one.iteration?.index === index && one.status === "passed");
      items.push(clipText(asText(lastExecution?.output), WORKFLOW_LIMITS.outputBytes));
    }
    return { items, count: items.length };
  }

  private async runTool(
    run: MutableRun,
    node: WorkflowNode,
    scope: Scope,
    execution: WorkflowExecution,
    info: { threadId?: string; workerId?: string; requestId?: string },
  ): Promise<unknown> {
    const workerId = String(node.config.workerId ?? "");
    const worker = this.options.worker(workerId);
    if (!worker) throw new StepError(`The Worker for step "${node.name}" no longer exists. Open that step and choose another Worker.`, "worker_missing");
    const tool = String(node.config.tool ?? "");
    if (tool !== "mail.search" && tool !== "mail.read" && tool !== "mail.send") {
      throw new StepError(`Step "${node.name}" can only use mail.search, mail.read or mail.send.`, "invalid_config");
    }
    if (!this.options.mailTool) throw new StepError("Email tools are not available in this workspace.", "mail_unavailable");
    const rawArgs = node.config.args;
    const args: Record<string, unknown> = {};
    if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
      for (const [key, value] of Object.entries(rawArgs as Record<string, unknown>)) {
        if (isWorkflowRef(value)) args[key] = this.resolveRef(run, value, scope);
        else if (Array.isArray(value)) args[key] = value.map((part) => (isWorkflowRef(part) ? this.resolveRef(run, part, scope) : typeof part === "string" ? part : part));
        else args[key] = value;
      }
    }
    if (tool === "mail.search" && typeof args.query === "string") {
      args.text = args.query;
      delete args.query;
    }
    if (tool === "mail.send") {
      if (!Array.isArray(args.to) || args.to.length === 0 || !args.to.every((one) => typeof one === "string" && one.trim())) {
        throw new StepError(`Step "${node.name}" needs at least one recipient in To.`, "invalid_config");
      }
      if (typeof args.subject !== "string") throw new StepError(`Step "${node.name}" needs an email subject.`, "invalid_config");
      if (typeof args.text !== "string" || !args.text.trim()) throw new StepError(`Step "${node.name}" needs email text.`, "invalid_config");
      if (args.cc !== undefined && (!Array.isArray(args.cc) || !args.cc.every((one) => typeof one === "string"))) {
        throw new StepError(`Step "${node.name}" has an invalid Cc list.`, "invalid_config");
      }
      const recipients = [...(args.to as string[]), ...((args.cc as string[] | undefined) ?? [])];
      const rule = this.options.mailApproval?.(worker.id, recipients) ?? null;
      if (rule) {
        const requestId = randomUUID();
        const at = this.now();
        const expiresAt = at + WORKFLOW_LIMITS.approvalDays * DAY_MS;
        const payload = { workerId: worker.id, tool, args: clone(args) };
        const payloadHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
        const subject = clipText(redactSecretsInText(String(args.subject)), 160);
        const detail = [
          `Worker: ${worker.name}`,
          `To: ${(args.to as string[]).join(", ")}`,
          ...(Array.isArray(args.cc) && args.cc.length ? [`Cc: ${(args.cc as string[]).join(", ")}`] : []),
          `Subject: ${subject || "(no subject)"}`,
          `Needs approval: ${rule === "outbound" ? "this Worker's sending rule does not allow automatic sends" : "these recipients are not on the allowlist"}`,
          "Approving sends this exact message once; declining stops the run.",
        ].join("\n");
        const card: WorkflowCard = {
          version: 1,
          requestId,
          kind: "approval",
          from: clipText(`Flows · ${run.workflowName}`, 80),
          title: "Send this email?",
          detail,
          allowLater: false,
          approveLabel: "Send email",
          declineLabel: "Do not send",
        };
        const wait: WorkflowWait = { kind: "mail_send", requestId, stepId: node.id, since: at, expiresAt, card, payloadHash };
        execution.inputPreview = clipText(`mail.send → ${(args.to as string[]).join(", ")}`, 400);
        execution.pendingMail = { workerId: worker.id, tool: "mail.send", args: clone(args) };
        const sent = await this.waitOnPerson(run, node, execution, wait, async (result) => {
          if (result.kind === "cancelled") throw new Cancelled();
          if (result.kind === "expired") throw new StepError(WORKFLOW_LIMIT_MESSAGES.approvalExpired, "approval_expired");
          if (result.kind !== "approval" || !result.approved) throw new StepError("Email was not sent: you denied approval.", "mail_denied");
          return this.callMailTool(worker.id, tool, args, execution, run, info);
        });
        return sent;
      }
    }
    execution.inputPreview = clipText(redactSecretsInText(`${tool} ${asText(args)}`), 400);
    return this.callMailTool(worker.id, tool, args, execution, run, info);
  }

  private async callMailTool(
    workerId: string,
    tool: "mail.search" | "mail.read" | "mail.send",
    args: Record<string, unknown>,
    execution: WorkflowExecution,
    run: MutableRun,
    info: { threadId?: string; workerId?: string; requestId?: string },
  ): Promise<unknown> {
    const threadId = execution.threadId ?? this.options.createThread(workerId, clipText(`Workflow: ${run.workflowName}`, 80), run.id) ?? `workflow:${run.id}`;
    execution.threadId = threadId;
    info.workerId = workerId;
    const result = await this.options.mailTool!({ workerId, tool, args, threadId, runId: run.id, stepId: execution.nodeId });
    if (run.status !== "running" && !(run.status === "waiting")) throw new Cancelled();
    if (!result.ok) throw new StepError(redactSecretsInText(result.error ?? "The mail tool did not finish."), "mail_failed");
    return result.value ?? null;
  }

  // ---------------------------------------------------------------- answers and cancel

  answer(runId: string, requestId: string, behavior: "allow" | "deny"): WorkflowRun {
    const run = this.runs.get(runId);
    if (!run) throw new WorkflowError(404, "This run does not exist.");
    if (run.status !== "waiting" || (run.waiting?.kind !== "approval" && run.waiting?.kind !== "mail_send") || run.waiting.requestId !== requestId) {
      throw new WorkflowError(409, "This approval is no longer waiting for an answer.");
    }
    const waiting = run.waiting;
    if (waiting.expiresAt && waiting.expiresAt <= this.now()) {
      this.expireWait(run);
      throw new WorkflowError(409, WORKFLOW_LIMIT_MESSAGES.approvalExpired);
    }
    const resolveWait = this.waiters.get(requestId);
    if (!resolveWait) throw new WorkflowError(409, "This approval is no longer waiting for an answer.");
    this.waiters.delete(requestId);
    run.status = "running";
    resolveWait({ kind: "approval", approved: behavior === "allow" });
    return this.getRun(runId);
  }

  bestieAnswer(runId: string, stepId: string, text: string): WorkflowRun {
    const run = this.runs.get(runId);
    if (!run) throw new WorkflowError(404, "This run does not exist.");
    if (run.status !== "waiting" || run.waiting?.kind !== "bestie" || run.waiting.stepId !== stepId) {
      throw new WorkflowError(409, "This run is not waiting for Bestie on that step.");
    }
    const answer = text.trim();
    if (!answer) throw new WorkflowError(400, "Write Bestie's answer first.");
    if (answer.length > 20_000) throw new WorkflowError(400, "Bestie's answer is too long.");
    const resolveWait = this.waiters.get(run.waiting.requestId);
    if (!resolveWait) throw new WorkflowError(409, "This run is not waiting for Bestie on that step.");
    this.waiters.delete(run.waiting.requestId);
    run.status = "running";
    resolveWait({ kind: "bestie", text: answer });
    return this.getRun(runId);
  }

  cancel(runId: string): WorkflowRun {
    const run = this.runs.get(runId);
    if (!run) throw new WorkflowError(404, "This run does not exist.");
    if (runIsTerminal(run)) return this.getRun(runId);
    const waiting = run.waiting;
    const drive = this.driving.get(runId);
    this.finish(run, "cancelled", "Cancelled by you.", "cancelled");
    if (waiting) {
      const resolveWait = this.waiters.get(waiting.requestId);
      this.waiters.delete(waiting.requestId);
      resolveWait?.({ kind: "cancelled" });
    }
    if (drive?.requestId) {
      const resolveWorker = this.waiters.get(drive.requestId);
      this.waiters.delete(drive.requestId);
      resolveWorker?.({ kind: "cancelled" });
    }
    if (drive?.threadId) {
      this.pendingWorkers.delete(drive.threadId);
      const workerId = drive.workerId;
      void this.options.interruptTurn(workerId ?? "", drive.threadId).catch((error) => {
        this.options.log?.(`[workflows] interrupt after cancel failed: ${(error as Error).message}`);
      });
    }
    return this.getRun(runId);
  }

  private expireWait(run: MutableRun): void {
    const waiting = run.waiting;
    if (!waiting) return;
    const resolveWait = this.waiters.get(waiting.requestId);
    this.waiters.delete(waiting.requestId);
    run.personWaitMs = (run.personWaitMs ?? 0) + Math.max(0, this.now() - waiting.since);
    this.finish(run, "failed", WORKFLOW_LIMIT_MESSAGES.approvalExpired, "approval_expired");
    resolveWait?.({ kind: "expired" });
  }

  private tick(): void {
    if (this.stopped) return;
    const now = this.now();
    for (const run of this.runs.values()) {
      if (run.status === "waiting" && (run.waiting?.kind === "approval" || run.waiting?.kind === "mail_send")) {
        if (run.waiting.expiresAt !== undefined && now >= run.waiting.expiresAt) this.expireWait(run);
        continue;
      }
      if (run.status !== "running") continue;
      if (now - (run.startedAt ?? now) - (run.personWaitMs ?? 0) >= this.runLimitMs) {
        const drive = this.driving.get(run.id);
        this.finish(run, "failed", `This run reached its ${Math.round(this.runLimitMs / 60_000)}-minute limit and was stopped.`, "time_limit");
        if (drive?.requestId) {
          const resolveWorker = this.waiters.get(drive.requestId);
          this.waiters.delete(drive.requestId);
          resolveWorker?.({ kind: "cancelled" });
        }
        if (drive?.threadId) {
          this.pendingWorkers.delete(drive.threadId);
          void this.options.interruptTurn(drive.workerId ?? "", drive.threadId).catch(() => {});
        }
      }
    }
    if (now - this.lastTriggerSweep >= TRIGGER_SWEEP_MS) {
      this.lastTriggerSweep = now;
      try {
        this.checkTriggers();
      } catch (error) {
        this.options.log?.(`[workflows] trigger sweep failed: ${(error as Error).message}`);
      }
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

function graphContainsNode(graph: WorkflowGraph, nodeId: string, insideBody = false): boolean {
  for (const node of graph.nodes) {
    if (insideBody && node.id === nodeId) return true;
    if (node.type === "loop" && node.loopBody && graphContainsNode(node.loopBody, nodeId, true)) return true;
  }
  return false;
}

class StepError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "StepError";
    this.code = code;
  }
}

export function describeSource(source: unknown): WorkflowRunSource {
  if (!source || typeof source !== "object") return { kind: "canvas" };
  const raw = source as Record<string, unknown>;
  if (raw.kind !== "agent") return { kind: "canvas" };
  return {
    kind: "agent",
    ...(typeof raw.name === "string" && raw.name.trim() ? { name: raw.name.trim().slice(0, 80) } : {}),
    ...(typeof raw.agentPubkey === "string" && raw.agentPubkey.trim() ? { agentPubkey: raw.agentPubkey.trim().slice(0, 128) } : {}),
  };
}

export function workflowViewport(value: unknown): WorkflowViewport {
  return value === undefined ? DEFAULT_WORKFLOW_VIEWPORT : cleanViewport(value);
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

// Re-export the shared edge type so route and test modules have one import site.
export type { WorkflowEdge };
