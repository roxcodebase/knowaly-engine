// Run-time validation for Flows graphs. Every step-specific problem names the node id so the
// canvas can point at the step that needs fixing.
import {
  CONDITION_OPS,
  countGraph,
  isWorkflowRef,
  WORKFLOW_LIMITS,
  WORKFLOW_LIMIT_MESSAGES,
  WORKFLOW_NODE_TYPES,
  WORKFLOW_TOOL_NAMES,
  workflowTriggerConfigProblem,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from "../../shared/workflows.ts";

export type WorkflowProblem = Readonly<{
  nodeId?: string;
  message: string;
}>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function textLength(value: unknown): number {
  if (typeof value === "string") return value.length;
  if (!Array.isArray(value)) return 0;
  let length = 0;
  for (const part of value) {
    if (typeof part === "string") length += part.length;
    else if (isWorkflowRef(part)) length += 1;
  }
  return length;
}

function label(node: WorkflowNode): string {
  return `Step "${node.name}" (${node.id})`;
}

function configProblems(node: WorkflowNode): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];
  const config = node.config;
  const add = (message: string) => problems.push({ nodeId: node.id, message: `${label(node)} ${message}` });
  switch (node.type) {
    case "start": {
      const problem = workflowTriggerConfigProblem(config.trigger);
      if (problem) add(problem);
      break;
    }
    case "ask_bestie":
      if (textLength(config.prompt) === 0) add("needs a question for Bestie.");
      break;
    case "run_worker":
      if (!nonEmpty(config.workerId)) add("needs a Worker.");
      if (textLength(config.prompt) === 0) add("needs instructions for the Worker.");
      break;
    case "approval":
      if (!nonEmpty(config.title)) add("needs an approval title.");
      break;
    case "condition":
      if (!isWorkflowRef(config.left)) add("needs a value to check.");
      if (typeof config.op !== "string" || !(CONDITION_OPS as readonly string[]).includes(config.op)) add("needs a condition.");
      break;
    case "loop": {
      if (!isWorkflowRef(config.list)) add("needs a list to loop over.");
      const itemAs = config.itemAs;
      if (itemAs !== undefined && (typeof itemAs !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(itemAs))) {
        add("has an invalid item name. Use letters, digits and underscores.");
      }
      if (!node.loopBody || node.loopBody.nodes.length === 0) add("needs at least one step in its body.");
      break;
    }
    case "tool":
      if (!nonEmpty(config.workerId)) add("needs a Worker.");
      if (!(WORKFLOW_TOOL_NAMES as readonly string[]).includes(String(config.tool))) {
        add("can only use mail.search, mail.read or mail.send.");
      }
      if (!isRecord(config.args)) add("needs tool arguments.");
      if (config.tool === "mail.send" && isRecord(config.args)) {
        const args = config.args;
        if (!Array.isArray(args.to) || args.to.length === 0 || !args.to.every(nonEmpty)) add("needs at least one recipient in To.");
        if (typeof args.subject !== "string") add("needs an email subject.");
        if (!nonEmpty(args.text)) add("needs email text.");
      }
      if (config.tool === "mail.read" && isRecord(config.args) && !(finite(config.args.uid) && config.args.uid > 0)) add("needs a message uid.");
      break;
    case "output":
      if (config.value === undefined || config.value === null) add("needs a value to output.");
      break;
    default:
      add("has an unknown type.");
  }
  return problems;
}

/** Full checks before a run starts. `workerName` returns a Worker's name when it exists in this engine. */
export function validateWorkflow(
  graph: WorkflowGraph,
  workerName?: (workerId: string) => string | undefined,
): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];
  const mainIds = new Set(graph.nodes.map((node) => node.id));

  const add = (message: string, nodeId?: string) => problems.push({ ...(nodeId ? { nodeId } : {}), message });

  const checkGraph = (current: WorkflowGraph, inBody: boolean, graphLabel: string) => {
    const ids = new Set(current.nodes.map((node) => node.id));
    const incoming = new Map<string, WorkflowEdge[]>();
    for (const edge of current.edges) {
      const list = incoming.get(edge.target) ?? [];
      list.push(edge);
      incoming.set(edge.target, list);
    }
    const starts = current.nodes.filter((node) => node.type === "start");
    if (!inBody) {
      if (starts.length === 0) add("Workflow needs exactly one Start step.");
      if (starts.length > 1) {
        add("Workflow needs exactly one Start step.");
        for (const extra of starts.slice(1)) add(`${label(extra)} is another Start step; a workflow can have only one.`, extra.id);
      }
    } else if (starts.length > 0) {
      for (const start of starts) add(`${label(start)} cannot be a Start step inside a Loop body.`, start.id);
    }

    for (const node of current.nodes) {
      if (!(WORKFLOW_NODE_TYPES as readonly string[]).includes(node.type)) {
        add(`${label(node)} has an unknown type.`, node.id);
        continue;
      }
      problems.push(...configProblems(node));
      const out = current.edges.filter((edge) => edge.source === node.id);
      if (node.type === "output") {
        if (out.length > 0) add(`${label(node)} is an Output step and cannot have a next step.`, node.id);
      } else if (node.type === "condition") {
        const trueOut = out.filter((edge) => edge.sourcePort === "true");
        const falseOut = out.filter((edge) => edge.sourcePort === "false");
        if (trueOut.length === 0) add(`${label(node)} needs a True branch.`, node.id);
        if (falseOut.length === 0) add(`${label(node)} needs a False branch.`, node.id);
        if (trueOut.length > 1) add(`${label(node)} can only have one True branch.`, node.id);
        if (falseOut.length > 1) add(`${label(node)} can only have one False branch.`, node.id);
        if (out.some((edge) => edge.sourcePort !== "true" && edge.sourcePort !== "false")) {
          add(`${label(node)} must use its True and False branches.`, node.id);
        }
      } else {
        if (out.length === 0) add(`${label(node)} has no next step.`, node.id);
        if (out.length > 1) add(`${label(node)} can only have one next step.`, node.id);
        if (out.some((edge) => edge.sourcePort && edge.sourcePort !== "next")) {
          add(`${label(node)} does not have that branch.`, node.id);
        }
      }
      if (node.type === "start" && (incoming.get(node.id)?.length ?? 0) > 0) {
        add(`${label(node)} is Start and cannot have a step before it.`, node.id);
      }
      if ((node.type === "run_worker" || node.type === "tool") && nonEmpty(node.config.workerId)) {
        const workerId = node.config.workerId;
        if (workerName && !workerName(workerId)) {
          add(`${label(node)} names a Worker that no longer exists: ${workerId}. Open that step and choose another Worker.`, node.id);
        }
      }
      if (node.type === "loop") {
        if (inBody) add(`${label(node)} is nested inside another Loop. Loops cannot be nested; put this Loop after the first one.`, node.id);
        if (!node.loopBody || node.loopBody.nodes.length === 0) {
          if (!configProblems(node).some((problem) => problem.message.includes("at least one step"))) {
            add(`${label(node)} needs at least one step in its body.`, node.id);
          }
        } else {
          const bodyIds = new Set<string>();
          for (const child of node.loopBody.nodes) {
            if (bodyIds.has(child.id) || (current === graph && mainIds.has(child.id))) {
              add(`${label(node)} body uses step id "${child.id}" twice.`, child.id);
            }
            bodyIds.add(child.id);
          }
          if (!inBody) checkGraph(node.loopBody, true, `Loop "${node.name}"`);
        }
      }
    }

    // Cycle detection within this graph level.
    const state = new Map<string, 0 | 1 | 2>();
    const visit = (id: string, trail: string[]): void => {
      const mark = state.get(id) ?? 0;
      if (mark === 2) return;
      if (mark === 1) {
        const start = trail.indexOf(id);
        const trailIds = [...trail.slice(start), id];
        const line = `Cycle detected: ${trailIds.map((one) => current.nodes.find((node) => node.id === one)?.name ?? one).join(" → ")}. Workflows cannot loop back; use a Loop step.`;
        if (!problems.some((problem) => problem.message === line)) add(line, id);
        return;
      }
      state.set(id, 1);
      for (const edge of current.edges) if (edge.source === id) visit(edge.target, [...trail, id]);
      state.set(id, 2);
    };
    for (const id of ids) visit(id, []);

    // Reachability from Start (main) or the single entry (loop body).
    const entryIds = inBody
      ? current.nodes.filter((node) => (incoming.get(node.id)?.length ?? 0) === 0).map((node) => node.id)
      : starts.map((node) => node.id);
    if (inBody) {
      if (entryIds.length === 0) add(`${graphLabel} body needs a first step.`);
      if (entryIds.length > 1) add(`${graphLabel} body must have one first step.`);
    }
    const first = entryIds[0];
    if (first) {
      const reachable = new Set<string>();
      const queue = [first];
      while (queue.length) {
        const id = queue.shift()!;
        if (reachable.has(id)) continue;
        reachable.add(id);
        for (const edge of current.edges) if (edge.source === id) queue.push(edge.target);
      }
      for (const node of current.nodes) {
        if (!reachable.has(node.id)) {
          add(`${label(node)} is not connected to ${inBody ? "the Loop body start" : "Start"}.`, node.id);
        }
      }
    }
  };

  checkGraph(graph, false, "Workflow");

  const counts = countGraph(graph);
  if (counts.nodes > WORKFLOW_LIMITS.maxNodes) add(WORKFLOW_LIMIT_MESSAGES.nodes);
  if (counts.edges > WORKFLOW_LIMITS.maxEdges) add(WORKFLOW_LIMIT_MESSAGES.edges);

  // Deduplicate identical messages and node ids.
  const seen = new Set<string>();
  return problems.filter((problem) => {
    const key = `${problem.nodeId ?? ""}\u0000${problem.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function problemLines(problems: readonly WorkflowProblem[]): string[] {
  return [...new Set(problems.map((problem) => problem.message))];
}
