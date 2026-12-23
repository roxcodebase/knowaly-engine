// Flows: canvas workflows that run on this engine. Pure shapes, limits and validation shared by the
// server runner, the HTTP routes and tests. A saved draft may hold an incomplete graph; a run must pass
// validateWorkflowForRun first.

export const WORKFLOW_LIMITS = {
  maxNodes: 50,
  maxEdges: 80,
  maxSteps: 100,
  runMinutes: 30,
  maxLoopItems: 25,
  maxQueuedRuns: 5,
  approvalDays: 7,
  outputBytes: 65_536,
  interpolationChars: 8_000,
  descriptionChars: 500,
  nameChars: 120,
} as const;

export type WorkflowNodeType =
  | "start"
  | "ask_bestie"
  | "run_worker"
  | "approval"
  | "condition"
  | "loop"
  | "tool"
  | "output";

export const WORKFLOW_NODE_TYPES: readonly WorkflowNodeType[] = [
  "start",
  "ask_bestie",
  "run_worker",
  "approval",
  "condition",
  "loop",
  "tool",
  "output",
];

export const WORKFLOW_TOOL_NAMES = ["mail.search", "mail.read", "mail.send"] as const;
export type WorkflowToolName = (typeof WORKFLOW_TOOL_NAMES)[number];

export const CONDITION_OPS = [
  "equals",
  "not_equals",
  "contains",
  "greater_than",
  "less_than",
  "exists",
  "is_empty",
] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

export type WorkflowPosition = Readonly<{ x: number; y: number }>;
export type WorkflowViewport = Readonly<{ x: number; y: number; zoom: number }>;
export type WorkflowRef = Readonly<{ from: string; path?: string }>;
export type WorkflowTextPart = string | WorkflowRef;
export type WorkflowTextValue = string | readonly WorkflowTextPart[];
export type Ref = WorkflowRef;
export type TextPart = WorkflowTextPart;
export type TextValue = WorkflowTextValue;

export type WorkflowStartConfig = Readonly<Record<string, never>>;
export type WorkflowAskBestieConfig = Readonly<{ prompt: WorkflowTextValue }>;
export type WorkflowRunWorkerConfig = Readonly<{ workerId: string; prompt: WorkflowTextValue }>;
export type WorkflowApprovalConfig = Readonly<{ title: string; detail?: WorkflowTextValue }>;
export type WorkflowConditionConfig = Readonly<{
  left: WorkflowRef;
  op: ConditionOp;
  right?: WorkflowRef | string | number | boolean | null;
}>;
export type WorkflowLoopConfig = Readonly<{ list: WorkflowRef; itemAs?: string }>;
export type WorkflowToolConfig = Readonly<{
  workerId: string;
  tool: WorkflowToolName;
  args: Record<string, unknown>;
}>;
export type WorkflowOutputConfig = Readonly<{ value: unknown }>;

export type WorkflowNodeConfigs = Readonly<{
  start: WorkflowStartConfig;
  ask_bestie: WorkflowAskBestieConfig;
  run_worker: WorkflowRunWorkerConfig;
  approval: WorkflowApprovalConfig;
  condition: WorkflowConditionConfig;
  loop: WorkflowLoopConfig;
  tool: WorkflowToolConfig;
  output: WorkflowOutputConfig;
}>;
export type WorkflowNodeConfig = WorkflowNodeConfigs[WorkflowNodeType];

export type WorkflowEdge = Readonly<{
  id: string;
  source: string;
  sourcePort?: "next" | "true" | "false";
  target: string;
}>;

export type WorkflowNode = Readonly<{
  id: string;
  type: WorkflowNodeType;
  name: string;
  position: WorkflowPosition;
  config: Readonly<Record<string, unknown>>;
  loopBody?: WorkflowGraph;
}>;

export type WorkflowGraph = Readonly<{
  nodes: readonly WorkflowNode[];
  edges: readonly WorkflowEdge[];
}>;

export type Workflow = Readonly<{
  id: string;
  workspaceId: string;
  name: string;
  description?: string;
  version: 1;
  createdAt: number;
  updatedAt: number;
  viewport: WorkflowViewport;
  nodes: readonly WorkflowNode[];
  edges: readonly WorkflowEdge[];
}>;

export type WorkflowInput = Readonly<{
  name?: unknown;
  description?: unknown;
  nodes?: unknown;
  edges?: unknown;
  viewport?: unknown;
}>;

export type WorkflowRunStatus = "queued" | "running" | "waiting" | "completed" | "failed" | "cancelled";
export type WorkflowStepStatus = "pending" | "running" | "waiting" | "passed" | "failed" | "skipped" | "cancelled";

export type WorkflowRunNodeState = Readonly<{ status: WorkflowStepStatus; error?: string }>;

export type WorkflowCard = Readonly<{
  version: 1;
  requestId: string;
  kind: "approval";
  from?: string;
  title: string;
  detail?: string;
  allowLater: false;
  approveLabel?: string;
  declineLabel?: string;
}>;

export type WorkflowWait = Readonly<{
  kind: "approval" | "bestie" | "mail_send";
  requestId: string;
  stepId: string;
  since: number;
  expiresAt?: number;
  card?: WorkflowCard;
  question?: string;
  payloadHash?: string;
}>;

export type WorkflowExecution = {
  seq: number;
  nodeId: string;
  nodeName: string;
  nodeType: WorkflowNodeType;
  iteration?: { loopId: string; index: number };
  status: WorkflowStepStatus;
  startedAt?: number;
  finishedAt?: number;
  inputPreview?: string;
  output?: unknown;
  error?: string;
  threadId?: string;
  wait?: WorkflowWait;
  /** Saved arguments for a mail.send waiting on its approval card, so a restart can send after approval. */
  pendingMail?: { workerId: string; tool: "mail.send"; args: Record<string, unknown> };
};

export type WorkflowRunSource = Readonly<{
  kind: "canvas" | "agent";
  name?: string;
  agentPubkey?: string;
}>;

export type WorkflowRun = Readonly<{
  id: string;
  workspaceId: string;
  workflowId: string;
  workflowName: string;
  status: WorkflowRunStatus;
  source: WorkflowRunSource;
  graph: WorkflowGraph;
  input?: Record<string, unknown>;
  queuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  activeMs: number;
  /** Time spent waiting on a person approval card, which the active limit does not count. */
  personWaitMs?: number;
  stepsUsed: number;
  error?: string;
  errorCode?: string;
  output?: unknown;
  nodeStates: Record<string, WorkflowRunNodeState>;
  executions: WorkflowExecution[];
  waiting?: WorkflowWait | null;
}>;

export type WorkflowLastRun = Readonly<{
  id: string;
  status: WorkflowRunStatus;
  queuedAt: number;
  finishedAt?: number;
  error?: string;
}>;

export type WorkflowSummary = Workflow & { lastRun: WorkflowLastRun | null };

export type WorkflowAgentWait = Readonly<{
  runId: string;
  workflowId: string;
  workflowName: string;
  stepId: string;
  requestId: string;
  question: string;
  since: number;
  expiresAt?: number;
}>;

export const WORKFLOW_LIMIT_MESSAGES = {
  nodes: `A workflow can have at most ${WORKFLOW_LIMITS.maxNodes} nodes (loop bodies included). Remove a node before adding another.`,
  edges: `A workflow can have at most ${WORKFLOW_LIMITS.maxEdges} edges. Remove an edge before adding another.`,
  steps: `This run reached its limit of ${WORKFLOW_LIMITS.maxSteps} steps and was stopped. Simplify the workflow or loop list and run it again.`,
  loopItems: `This Loop has too many items; the limit is ${WORKFLOW_LIMITS.maxLoopItems} per run. Use a shorter list or split the workflow.`,
  queue: `This workflow already has ${WORKFLOW_LIMITS.maxQueuedRuns} runs waiting.`,
  engineStopped: "The engine stopped while this run was running. Check what finished, then run it again.",
  approvalExpired: `Nobody answered the approval within ${WORKFLOW_LIMITS.approvalDays} days.`,
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const ID = /^[\w.-]{1,96}$/;

export function isWorkflowRef(value: unknown): value is WorkflowRef {
  return (
    isRecord(value) &&
    nonEmpty(value.from) &&
    (value.path === undefined || typeof value.path === "string") &&
    Object.keys(value).every((key) => key === "from" || key === "path")
  );
}

export function isWorkflowTextValue(value: unknown): value is WorkflowTextValue {
  if (typeof value === "string") return true;
  return Array.isArray(value) && value.every((part) => typeof part === "string" || isWorkflowRef(part));
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function graphShape(graph: unknown, problems: string[]): WorkflowGraph | null {
  if (!isRecord(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    problems.push("A workflow needs a list of nodes and a list of edges.");
    return null;
  }
  const seen = new Set<string>();
  const nodes: WorkflowNode[] = [];
  for (const raw of graph.nodes) {
    if (!isRecord(raw) || !nonEmpty(raw.id) || !ID.test(raw.id)) {
      problems.push("Every step needs a valid id.");
      continue;
    }
    if (seen.has(raw.id)) {
      problems.push(`Step id "${raw.id}" is used more than once.`);
      continue;
    }
    seen.add(raw.id);
    if (typeof raw.type !== "string" || !(WORKFLOW_NODE_TYPES as readonly string[]).includes(raw.type)) {
      problems.push(`Step "${raw.id}" has an unknown type.`);
      continue;
    }
    // A start inside a loop body, or a loop inside a loop, is not allowed. The main graph is checked below.
    if (!isRecord(raw.position) || !finiteNumber(raw.position.x) || !finiteNumber(raw.position.y)) {
      problems.push(`Step "${raw.id}" needs a position.`);
      continue;
    }
    if (!isRecord(raw.config)) {
      problems.push(`Step "${raw.id}" needs settings.`);
      continue;
    }
    const node: { -readonly [K in keyof WorkflowNode]: WorkflowNode[K] } = {
      id: raw.id,
      type: raw.type as WorkflowNodeType,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : raw.type,
      position: { x: raw.position.x, y: raw.position.y },
      config: raw.config,
    };
    if (raw.type === "loop") {
      const body = graphShape(raw.loopBody, problems);
      if (body) node.loopBody = body;
    }
    nodes.push(node);
  }
  const edges: WorkflowEdge[] = [];
  const edgeIds = new Set<string>();
  for (const raw of graph.edges) {
    if (!isRecord(raw) || !nonEmpty(raw.id) || !ID.test(raw.id)) {
      problems.push("Every edge needs a valid id.");
      continue;
    }
    if (edgeIds.has(raw.id)) {
      problems.push(`Edge id "${raw.id}" is used more than once.`);
      continue;
    }
    edgeIds.add(raw.id);
    if (!nonEmpty(raw.source) || !nonEmpty(raw.target)) {
      problems.push("Every edge needs a source and a target.");
      continue;
    }
    if (!nodes.some((node) => node.id === raw.source) || !nodes.some((node) => node.id === raw.target)) {
      problems.push(`Edge "${raw.id}" links a step that does not exist.`);
      continue;
    }
    if (raw.sourcePort !== undefined && !["next", "true", "false"].includes(String(raw.sourcePort))) {
      problems.push(`Edge "${raw.id}" has an unknown output port.`);
      continue;
    }
    edges.push({
      id: raw.id,
      source: raw.source,
      target: raw.target,
      ...(raw.sourcePort ? { sourcePort: raw.sourcePort as WorkflowEdge["sourcePort"] } : {}),
    });
  }
  return { nodes, edges };
}

export function countGraph(graph: WorkflowGraph): { nodes: number; edges: number } {
  let nodes = graph.nodes.length;
  let edges = graph.edges.length;
  for (const node of graph.nodes) {
    if (node.type === "loop" && node.loopBody) {
      const inside = countGraph(node.loopBody);
      nodes += inside.nodes;
      edges += inside.edges;
    }
  }
  return { nodes, edges };
}

/** Structural checks that saving a draft enforces. Incomplete graphs and cycles are allowed in a draft. */
export function structuralProblems(graph: WorkflowGraph): string[] {
  const problems: string[] = [];
  const walk = (current: WorkflowGraph, inBody: boolean, depth: number) => {
    if (inBody) {
      for (const node of current.nodes) {
        if (node.type === "start") problems.push("A Loop body cannot hold a Start step.");
        if (node.type === "loop") problems.push("Loops cannot be nested. Put a Loop after the first one instead.");
      }
    }
    for (const node of current.nodes) {
      if (node.type === "loop" && depth > 0) {
        problems.push("Loops cannot be nested. Put a Loop after the first one instead.");
      }
      if (node.type === "loop") {
        if (!node.loopBody || node.loopBody.nodes.length === 0) {
          problems.push(`Loop "${node.name}" needs at least one step in its body.`);
        } else if (depth === 0) {
          walk(node.loopBody, true, depth + 1);
        }
      }
    }
  };
  walk(graph, false, 0);
  const counts = countGraph(graph);
  if (counts.nodes > WORKFLOW_LIMITS.maxNodes) problems.push(WORKFLOW_LIMIT_MESSAGES.nodes);
  if (counts.edges > WORKFLOW_LIMITS.maxEdges) problems.push(WORKFLOW_LIMIT_MESSAGES.edges);
  return [...new Set(problems)];
}

function textLength(value: unknown): number {
  if (typeof value === "string") return value.trim().length;
  if (!Array.isArray(value)) return 0;
  let length = 0;
  for (const part of value) {
    if (typeof part === "string") length += part.length;
    else if (isWorkflowRef(part)) length += 8;
  }
  return length;
}

function nodeConfigProblems(node: WorkflowNode, problems: string[]): void {
  const config = node.config;
  const label = `Step "${node.name}"`;
  switch (node.type) {
    case "start":
      return;
    case "ask_bestie":
      if (textLength(config.prompt) === 0) problems.push(`${label} needs a question for Bestie.`);
      return;
    case "run_worker":
      if (!nonEmpty(config.workerId)) problems.push(`${label} needs a Worker.`);
      if (textLength(config.prompt) === 0) problems.push(`${label} needs instructions for the Worker.`);
      return;
    case "approval":
      if (!nonEmpty(config.title)) problems.push(`${label} needs an approval title.`);
      return;
    case "condition":
      if (!isWorkflowRef(config.left)) problems.push(`${label} needs a value to check.`);
      if (typeof config.op !== "string" || !(CONDITION_OPS as readonly string[]).includes(config.op)) {
        problems.push(`${label} needs a condition.`);
      }
      return;
    case "loop": {
      if (!isWorkflowRef(config.list)) problems.push(`${label} needs a list to loop over.`);
      const itemAs = config.itemAs;
      if (itemAs !== undefined && (typeof itemAs !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(itemAs))) {
        problems.push(`${label} has an invalid item name. Use letters, digits and underscores.`);
      }
      if (!node.loopBody || node.loopBody.nodes.length === 0) problems.push(`${label} needs at least one step in its body.`);
      return;
    }
    case "tool":
      if (!nonEmpty(config.workerId)) problems.push(`${label} needs a Worker.`);
      if (!(WORKFLOW_TOOL_NAMES as readonly string[]).includes(String(config.tool))) {
        problems.push(`${label} can only use mail.search, mail.read or mail.send.`);
      }
      if (!isRecord(config.args)) problems.push(`${label} needs tool arguments.`);
      if (config.tool === "mail.send" && isRecord(config.args)) {
        const args = config.args;
        if (!Array.isArray(args.to) || args.to.length === 0 || !args.to.every(nonEmpty)) {
          problems.push(`${label} needs at least one recipient in To.`);
        }
        if (typeof args.subject !== "string") problems.push(`${label} needs an email subject.`);
        if (!nonEmpty(args.text)) problems.push(`${label} needs email text.`);
      }
      if (config.tool === "mail.read" && isRecord(config.args) && !(finiteNumber(config.args.uid) && config.args.uid > 0)) {
        problems.push(`${label} needs a message uid.`);
      }
      return;
    case "output":
      if (config.value === undefined || config.value === null) problems.push(`${label} needs a value to output.`);
      return;
  }
}

/** Full checks before a run starts. `workerName` returns the Worker's name when it exists. */
export function validateWorkflowForRun(
  graph: WorkflowGraph,
  workerName?: (workerId: string) => string | undefined,
): string[] {
  const problems = structuralProblems(graph);
  const mainIds = new Set(graph.nodes.map((node) => node.id));

  const checkGraph = (current: WorkflowGraph, inBody: boolean, label: string) => {
    const ids = new Set(current.nodes.map((node) => node.id));
    const incoming = new Map<string, WorkflowEdge[]>();
    for (const edge of current.edges) {
      const list = incoming.get(edge.target) ?? [];
      list.push(edge);
      incoming.set(edge.target, list);
    }
    const starts = current.nodes.filter((node) => node.type === "start");
    if (!inBody) {
      if (starts.length === 0) problems.push("Workflow needs exactly one Start step.");
      if (starts.length > 1) problems.push("Workflow needs exactly one Start step.");
    } else if (starts.length > 0) {
      problems.push(`${label} cannot hold a Start step.`);
    }
    for (const node of current.nodes) {
      nodeConfigProblems(node, problems);
      const out = current.edges.filter((edge) => edge.source === node.id);
      const name = `Step "${node.name}"`;
      if (node.type === "output") {
        if (out.length > 0) problems.push(`${name} is an Output step and cannot have a next step.`);
      } else if (node.type === "condition") {
        for (const edge of out) {
          if (edge.sourcePort === "true" && out.filter((one) => one.sourcePort === "true").length > 1) {
            problems.push(`${name} can only have one True branch.`);
          }
          if (edge.sourcePort === "false" && out.filter((one) => one.sourcePort === "false").length > 1) {
            problems.push(`${name} can only have one False branch.`);
          }
          if (edge.sourcePort !== "true" && edge.sourcePort !== "false") {
            problems.push(`${name} must use its True and False branches.`);
          }
        }
        if (out.length === 0) problems.push(`${name} has no next step.`);
      } else {
        if (out.length === 0) problems.push(`${name} has no next step.`);
        if (out.length > 1) problems.push(`${name} can only have one next step.`);
        if (out.some((edge) => edge.sourcePort && edge.sourcePort !== "next")) {
          problems.push(`${name} does not have that branch.`);
        }
      }
      if (node.type === "start" && (incoming.get(node.id)?.length ?? 0) > 0) {
        problems.push("Start cannot have a step before it.");
      }
      if ((node.type === "run_worker" || node.type === "tool") && nonEmpty(node.config.workerId)) {
        const workerId = node.config.workerId;
        if (!workerName) {
          // Worker checks happen in the manager, which knows the workspace's Workers.
        } else if (!workerName(workerId)) {
          problems.push(`${name} names a Worker that no longer exists: ${workerId}. Open that step and choose another Worker.`);
        }
      }
      if (node.type === "loop" && node.loopBody) {
        if (node.loopBody.nodes.some((one) => one.id === node.id || mainIds.has(one.id) && current === graph)) {
          problems.push(`Loop "${node.name}" body uses a step id twice.`);
        }
        checkGraph(node.loopBody, true, `Loop "${node.name}"`);
      }
    }
    // Cycle detection over this graph level only.
    const state = new Map<string, 0 | 1 | 2>();
    const visit = (id: string, trail: string[]): void => {
      const mark = state.get(id) ?? 0;
      if (mark === 2) return;
      if (mark === 1) {
        const start = trail.indexOf(id);
        const nodes = [...trail.slice(start), id].map((one) => current.nodes.find((node) => node.id === one)?.name ?? one);
        const line = `Cycle detected: ${nodes.join(" → ")}. Workflows cannot loop back; use a Loop step.`;
        if (!problems.includes(line)) problems.push(line);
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
      if (entryIds.length === 0) problems.push(`Loop "${label}" body needs a first step.`);
      if (entryIds.length > 1) problems.push(`Loop "${label}" body must have one first step.`);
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
        if (!reachable.has(node.id)) problems.push(`Node "${node.name}" is not connected to ${inBody ? "the Loop body start" : "Start"}.`);
      }
    }
  };
  checkGraph(graph, false, "Workflow");
  return [...new Set(problems)];
}

export function cleanName(value: unknown, required = true): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  if (!name || name.length > WORKFLOW_LIMITS.nameChars || /[\u0000-\u001f\u007f]/.test(name)) return undefined;
  return name;
}

export function cleanDescription(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text.length > WORKFLOW_LIMITS.descriptionChars) return undefined;
  return text;
}

export function cleanGraph(input: { nodes?: unknown; edges?: unknown }): { graph: WorkflowGraph | null; problems: string[] } {
  const problems: string[] = [];
  const nodes = input.nodes;
  const edges = input.edges;
  const parsed = graphShape({ nodes, edges }, problems);
  if (!parsed) return { graph: null, problems: [...new Set(problems)] };
  const structural = structuralProblems(parsed);
  problems.push(...structural);
  return { graph: parsed, problems: [...new Set(problems)] };
}

export function cleanViewport(value: unknown): WorkflowViewport {
  if (isRecord(value) && finiteNumber(value.x) && finiteNumber(value.y) && finiteNumber(value.zoom)) {
    return { x: value.x, y: value.y, zoom: Math.min(2, Math.max(0.2, value.zoom)) };
  }
  return { x: 0, y: 0, zoom: 1 };
}

export const DEFAULT_WORKFLOW_VIEWPORT: WorkflowViewport = { x: 0, y: 0, zoom: 1 };
