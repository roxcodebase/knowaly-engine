// Flows HTTP routes and the internal agent-tool route. Public routes are owner/admin gated;
// the internal route runs after the capability bearer is checked and opens a Module 1 ask card
// before workflow_save writes anything.
import type { ServerResponse } from "node:http";
import { cleanGraph, cleanName, WORKFLOW_LIMITS, type WorkflowInput, type WorkflowRun, type WorkflowRunSource } from "../../shared/workflows.ts";
import { ownerOrAdmin, type RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "../routes/pass.ts";
import { describeSource, WorkflowError, type WorkflowManager } from "./runner.ts";

export { WorkflowError } from "./runner.ts";

export interface WorkflowRoutesDeps {
  workflows(): WorkflowManager;
  /** Seam for tests; defaults to the real owner/admin gate. */
  allowed?(auth: RequestAuth): boolean;
}

function fail(ctx: RouteContext, error: unknown): void {
  if (error instanceof WorkflowError) {
    ctx.json(ctx.res, error.status, { error: error.message, ...(error.problems?.length ? { problems: error.problems } : {}) });
    return;
  }
  const status = (error as { status?: number }).status ?? 500;
  ctx.json(ctx.res, status, { error: error instanceof Error ? error.message : "The workflow request failed." });
}

async function body(ctx: RouteContext): Promise<Record<string, unknown>> {
  const value = await ctx.readBody(ctx.req);
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new WorkflowError(400, "Send a JSON object.");
  return value as Record<string, unknown>;
}

function graphPatch(raw: Record<string, unknown>): WorkflowInput {
  const patch: { -readonly [K in keyof WorkflowInput]: WorkflowInput[K] } = {};
  if ("name" in raw) patch.name = raw.name;
  if ("description" in raw) patch.description = raw.description;
  if ("nodes" in raw) patch.nodes = raw.nodes;
  if ("edges" in raw) patch.edges = raw.edges;
  if ("viewport" in raw) patch.viewport = raw.viewport;
  return patch;
}

function bestieAnswer(manager: WorkflowManager, runId: string, payload: Record<string, unknown>): WorkflowRun {
  if (typeof payload.stepId !== "string" || !payload.stepId) throw new WorkflowError(400, "stepId is required.");
  if (typeof payload.text !== "string") throw new WorkflowError(400, "text is required.");
  return manager.bestieAnswer(runId, payload.stepId, payload.text);
}

export function createWorkflowRoutes(deps: WorkflowRoutesDeps): RouteHandler {
  return async (ctx) => {
    const { path, method, url, res } = ctx;
    if (path !== "/api/workflows" && !path.startsWith("/api/workflows/")) return PASS;
    const allowed = deps.allowed ? deps.allowed(ctx.auth) : ownerOrAdmin(ctx.auth);
    if (!allowed) return void ctx.json(res, 403, { error: "Only the owner or an admin can use Flows." });
    const manager = deps.workflows();
    try {
      if (path === "/api/workflows" || path === "/api/workflows/") {
        if (method === "GET") return void ctx.json(res, 200, { workflows: manager.list() });
        if (method === "POST") {
          const saved = manager.create(graphPatch(await body(ctx)));
          return void ctx.json(res, 201, { workflow: saved });
        }
        if (method === "PUT") {
          const payload = await body(ctx);
          if (typeof payload.id !== "string" || !payload.id) throw new WorkflowError(400, "id is required.");
          const saved = manager.update(payload.id, graphPatch(payload));
          return void ctx.json(res, 200, { workflow: saved });
        }
        return PASS;
      }
      if (path === "/api/workflows/agent-waits") {
        if (method !== "GET") return PASS;
        return void ctx.json(res, 200, { waits: manager.agentWaits() });
      }
      if (path === "/api/workflows/triggers") {
        if (method !== "GET") return PASS;
        return void ctx.json(res, 200, { triggers: manager.listTriggers() });
      }
      if (path === "/api/workflows/runs") {
        if (method !== "GET") return PASS;
        const workflowId = url.searchParams.get("workflowId") ?? undefined;
        const rawLimit = Number(url.searchParams.get("limit") ?? "50");
        const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
        return void ctx.json(res, 200, { runs: manager.listRuns({ ...(workflowId ? { workflowId } : {}), limit }) });
      }
      if (path.startsWith("/api/workflows/runs/")) {
        const rest = path.slice("/api/workflows/runs/".length).split("/");
        const runId = rest[0] ?? "";
        if (rest.length === 1) {
          if (method !== "GET") return PASS;
          return void ctx.json(res, 200, { run: manager.getRun(runId) });
        }
        if (rest.length === 2) {
          const action = rest[1];
          if (action === "cancel") {
            if (method !== "POST") return PASS;
            await body(ctx);
            return void ctx.json(res, 200, { run: manager.cancel(runId) });
          }
          if (action === "answer") {
            if (method !== "POST") return PASS;
            const payload = await body(ctx);
            if (payload.requestId === undefined && typeof payload.stepId === "string") {
              return void ctx.json(res, 200, { run: bestieAnswer(manager, runId, payload) });
            }
            if (typeof payload.requestId !== "string" || !payload.requestId || payload.requestId.length > 128) {
              throw new WorkflowError(400, "Which approval is this? requestId is required.");
            }
            if (payload.behavior !== "allow" && payload.behavior !== "deny") {
              throw new WorkflowError(400, "behavior must be allow or deny.");
            }
            return void ctx.json(res, 200, { run: manager.answer(runId, payload.requestId, payload.behavior) });
          }
          if (action === "bestie-answer") {
            if (method !== "POST") return PASS;
            return void ctx.json(res, 200, { run: bestieAnswer(manager, runId, await body(ctx)) });
          }
        }
        return PASS;
      }
      const rest = path.slice("/api/workflows/".length).split("/");
      const id = rest[0] ?? "";
      if (!id) return PASS;
      if (rest.length === 1) {
        if (method === "GET") return void ctx.json(res, 200, { workflow: manager.get(id) });
        if (method === "PATCH" || method === "PUT") {
          const saved = manager.update(id, graphPatch(await body(ctx)));
          return void ctx.json(res, 200, { workflow: saved });
        }
        if (method === "DELETE") {
          manager.remove(id);
          return void ctx.json(res, 200, { ok: true });
        }
        return PASS;
      }
      if (rest.length === 2) {
        const action = rest[1];
        if (action === "duplicate" && method === "POST") {
          const payload = await body(ctx);
          return void ctx.json(res, 201, { workflow: manager.duplicate(id, payload.name) });
        }
        if (action === "run" && method === "POST") {
          const payload = await body(ctx);
          const input = payload.input;
          if (input !== undefined && (typeof input !== "object" || input === null || Array.isArray(input))) {
            throw new WorkflowError(400, "input must be a JSON object.");
          }
          const source: WorkflowRunSource | undefined = payload.source === undefined ? undefined : describeSource(payload.source);
          const run = manager.run(id, {
            ...(input ? { input: input as Record<string, unknown> } : {}),
            ...(source ? { source } : {}),
          });
          return void ctx.json(res, 202, { run });
        }
      }
      return PASS;
    } catch (error) {
      fail(ctx, error);
    }
  };
}

// ---------------------------------------------------------------- internal agent tools

export interface WorkflowInternalContext {
  method: string;
  path: string;
  res: ServerResponse;
  json: (res: ServerResponse, status: number, body: unknown) => unknown;
  botId: string;
  threadId: string;
  turnId: string;
  readBody(): Promise<unknown>;
  requireActive?(): void;
}

export interface WorkflowInternalDeps {
  workflows(): WorkflowManager | null;
  /** Opens the Module 1 ask card and resolves with the person's answer text; absent in tests without cards. */
  openAskCard?(botId: string, threadId: string, turnId: string, args: unknown): Promise<string>;
}

const FLOW_INTERNAL_PATH = "/api/internal/flows";

function runSummary(run: WorkflowRun): string {
  const lines = [
    `Run ${run.id} of "${run.workflowName}": ${run.status}.`,
    `Steps used: ${run.stepsUsed}/${WORKFLOW_LIMITS.maxSteps}.`,
  ];
  if (run.output !== undefined) lines.push(`Output: ${typeof run.output === "string" ? run.output : JSON.stringify(run.output)}`);
  if (run.error) lines.push(`Error: ${run.error}`);
  if (run.waiting) {
    if (run.waiting.kind === "bestie") {
      lines.push(`Waiting for Bestie on step ${run.waiting.stepId} (requestId ${run.waiting.requestId}): ${run.waiting.question ?? ""}`);
      lines.push(`Answer with workflow_answer: run_id "${run.id}", step_id "${run.waiting.stepId}".`);
    } else if (run.waiting.card) {
      lines.push(`Waiting for the person's approval: "${run.waiting.card.title}" (requestId ${run.waiting.requestId}). Only the person can answer this card.`);
    }
  }
  const recent = run.executions.slice(-5);
  if (recent.length) {
    lines.push("Recent steps:", ...recent.map((step) => `- ${step.nodeName} [${step.nodeType}] ${step.status}${step.error ? `: ${step.error}` : ""}`));
  }
  return lines.join("\n");
}

export function createWorkflowInternalRoutes(deps: WorkflowInternalDeps) {
  return async (ctx: WorkflowInternalContext): Promise<typeof PASS | void> => {
    if (ctx.method !== "POST" || ctx.path !== FLOW_INTERNAL_PATH) return PASS;
    const reply = (status: number, body: unknown) => ctx.json(ctx.res, status, body);
    try {
      ctx.requireActive?.();
      const payload = await ctx.readBody();
      const input = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
      const action = typeof input.action === "string" ? input.action : "";
      const manager = deps.workflows();
      if (!manager) return void reply(503, { error: "Flows are not available yet." });
      if (action === "list") {
        const workflows = manager.list();
        const text = workflows.length
          ? workflows.map((workflow) => `- ${workflow.name} (${workflow.id})${workflow.description ? `: ${workflow.description}` : ""}${workflow.lastRun ? ` — last run ${workflow.lastRun.status}` : ""}`).join("\n")
          : "No Flows workflows saved yet.";
        return void reply(200, { text, workflows });
      }
      if (action === "run") {
        const workflowId = typeof input.workflow_id === "string" ? input.workflow_id : "";
        if (!workflowId) throw new WorkflowError(400, "workflow_id is required.");
        const rawInput = input.input;
        if (rawInput !== undefined && (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput))) {
          throw new WorkflowError(400, "input must be a JSON object.");
        }
        const run = manager.run(workflowId, {
          ...(rawInput ? { input: rawInput as Record<string, unknown> } : {}),
          source: { kind: "agent", name: "Bestie" },
        });
        return void reply(200, { text: `Started ${run.id}: "${run.workflowName}" is ${run.status}. Use workflow_status with run_id "${run.id}" to follow it.`, run });
      }
      if (action === "status") {
        if (typeof input.run_id === "string" && input.run_id) {
          const run = manager.getRun(input.run_id);
          return void reply(200, { text: runSummary(run), run });
        }
        const runs = manager.listRuns({ limit: 20 });
        const waits = manager.agentWaits();
        const text = runs.length
          ? runs.map((run) => `- ${run.id}: "${run.workflowName}" ${run.status}`).join("\n") + (waits.length ? `\nWaiting for Bestie:\n${waits.map((wait) => `- run ${wait.runId}, step ${wait.stepId}: ${wait.question}`).join("\n")}` : "")
          : "No Flows runs yet.";
        return void reply(200, { text, runs, waits });
      }
      if (action === "cancel") {
        const runId = typeof input.run_id === "string" ? input.run_id : "";
        if (!runId) throw new WorkflowError(400, "run_id is required.");
        const run = manager.cancel(runId);
        return void reply(200, { text: `Run ${run.id} is ${run.status}.`, run });
      }
      if (action === "answer") {
        const runId = typeof input.run_id === "string" ? input.run_id : "";
        if (!runId) throw new WorkflowError(400, "run_id is required.");
        if (typeof input.text !== "string" || !input.text.trim()) throw new WorkflowError(400, "text is required.");
        const run = manager.getRun(runId);
        let stepId = typeof input.step_id === "string" && input.step_id ? input.step_id : undefined;
        if (!stepId && typeof input.request_id === "string" && input.request_id && run.waiting?.requestId === input.request_id) stepId = run.waiting.stepId;
        if (!stepId && run.waiting?.kind === "bestie") stepId = run.waiting.stepId;
        if (!stepId) throw new WorkflowError(400, "step_id is required: this run is not waiting on a Bestie question.");
        const updated = manager.bestieAnswer(runId, stepId, input.text);
        return void reply(200, { text: `Answered Bestie's question for run ${updated.id}; the run is ${updated.status}.`, run: updated });
      }
      if (action === "save") {
        const id = typeof input.id === "string" && input.id ? input.id : undefined;
        const existing = id ? manager.get(id) : undefined;
        let name: string | undefined;
        if (input.name !== undefined) {
          name = cleanName(input.name);
          if (!name) throw new WorkflowError(400, `Workflow names need 1 to ${WORKFLOW_LIMITS.nameChars} characters and cannot hold control characters.`);
        }
        if (!existing && !name) throw new WorkflowError(400, "Name this workflow.");
        if (input.nodes !== undefined || input.edges !== undefined) {
          if (input.nodes === undefined || input.edges === undefined) throw new WorkflowError(400, "Send nodes and edges together.");
          const { graph, problems } = cleanGraph({ nodes: input.nodes, edges: input.edges });
          if (!graph || problems.length) throw new WorkflowError(400, "Fix the workflow graph before saving.", problems);
        } else if (!existing) {
          throw new WorkflowError(400, "A new workflow needs nodes and edges.");
        }
        if (!deps.openAskCard) throw new WorkflowError(503, "Approval cards are not available here.");
        const targetName = existing?.name ?? name!;
        const stepCount = Array.isArray(input.nodes) ? input.nodes.length : existing?.nodes.length ?? 0;
        const edgeCount = Array.isArray(input.edges) ? input.edges.length : existing?.edges.length ?? 0;
        const answer = await deps.openAskCard(ctx.botId, ctx.threadId, ctx.turnId, {
          kind: "approval",
          title: existing ? `Save changes to "${targetName}"?` : `Save new workflow "${targetName}"?`,
          detail: `${existing ? "Update" : "Create"} Flow "${targetName}" with ${stepCount} steps and ${edgeCount} edges. Approving saves it for the workspace.`,
          allowLater: false,
          approveLabel: "Save workflow",
          declineLabel: "Do not save",
        }).catch((error: unknown) => {
          throw new WorkflowError(400, error instanceof Error ? error.message : "The approval card could not be opened.");
        });
        ctx.requireActive?.();
        const approved = typeof answer === "string" && /:\s*approved by the person\.?$/.test(answer.trim());
        if (!approved) {
          const declined = typeof answer === "string" && /:\s*declined by the person\.?$/.test(answer.trim());
          return void reply(200, {
            saved: false,
            declined,
            text: declined ? `The person declined saving "${targetName}". Nothing changed.` : `The approval card for "${targetName}" was not approved. Nothing was saved.`,
          });
        }
        const patch = graphPatch(input);
        const saved = existing ? manager.update(existing.id, patch) : manager.create({ ...patch, name: targetName });
        return void reply(200, { saved: true, workflow: saved, text: `Saved workflow "${saved.name}" (${saved.id}) after the person approved it.` });
      }
      throw new WorkflowError(400, `Unknown Flows action: ${action || "(none)"}.`);
    } catch (error) {
      if (error instanceof WorkflowError) {
        return void reply(error.status, { error: error.message, ...(error.problems?.length ? { problems: error.problems } : {}) });
      }
      const status = (error as { status?: number }).status ?? 500;
      return void reply(status, { error: error instanceof Error ? error.message : "The Flows request failed." });
    }
  };
}
