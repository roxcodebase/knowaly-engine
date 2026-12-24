// Flows trigger registry: typed trigger matching, payload conditions and the
// scheduled providers that feed time-based triggers. CRM events enter through
// the same dispatch path as any future trigger source.
import {
  isWorkflowTriggerName,
  WORKFLOW_TRIGGERS,
  workflowStartTrigger,
  workflowTriggerDefinition,
  workflowTriggerConfigProblem,
  type ConditionOp,
  type Workflow,
  type WorkflowTriggerConfig,
  type WorkflowTriggerDefinition,
  type WorkflowTriggerField,
  type WorkflowTriggerName,
} from "../../shared/workflows.ts";

export type WorkflowTriggerEvent = Readonly<{
  id: string;
  type: WorkflowTriggerName;
  workspaceId: string;
  payload: Readonly<Record<string, unknown>>;
  occurredAt: number;
}>;

export type WorkflowTriggerSweep = () => readonly WorkflowTriggerEvent[];
export type WorkflowTriggerGate = (type: WorkflowTriggerName) => boolean;

function coerceExpected(
  field: WorkflowTriggerField,
  expected: unknown,
): string | number | boolean | null {
  if (expected === undefined || expected === null) return null;
  if (field.type === "number") {
    const number = typeof expected === "number" ? expected : Number(expected);
    return Number.isFinite(number) ? number : null;
  }
  if (field.type === "boolean") {
    if (typeof expected === "boolean") return expected;
    if (expected === "true") return true;
    if (expected === "false") return false;
    return null;
  }
  return typeof expected === "string" ? expected : String(expected);
}

function conditionMatches(
  actual: unknown,
  field: WorkflowTriggerField,
  op: ConditionOp,
  expected: unknown,
): boolean {
  const empty = actual === undefined || actual === null || actual === "";
  if (op === "exists") return !empty;
  if (op === "is_empty") return empty;
  const target = coerceExpected(field, expected);
  if (target === null) return false;
  if (op === "equals" || op === "not_equals") {
    const equal =
      field.type === "number"
        ? typeof actual === "number" && actual === target
        : field.type === "boolean"
          ? actual === target
          : actual !== undefined &&
            actual !== null &&
            String(actual) === String(target);
    return op === "equals" ? equal : !equal;
  }
  if (op === "contains") {
    if (actual === undefined || actual === null) return false;
    return String(actual).toLowerCase().includes(String(target).toLowerCase());
  }
  if (op === "greater_than" || op === "less_than") {
    if (actual === undefined || actual === null) return false;
    const left = Number(actual);
    const right = Number(target);
    if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
    return op === "greater_than" ? left > right : left < right;
  }
  return false;
}

export class WorkflowTriggerRegistry {
  private readonly sweeps = new Set<WorkflowTriggerSweep>();
  private readonly gate: WorkflowTriggerGate;
  private readonly sweepProvider: WorkflowTriggerSweep | undefined;

  constructor(
    options: { gate?: WorkflowTriggerGate; sweep?: WorkflowTriggerSweep } = {},
  ) {
    this.gate = options.gate ?? (() => true);
    this.sweepProvider = options.sweep;
  }

  enabled(type: WorkflowTriggerName): boolean {
    return this.gate(type);
  }

  definitions(): readonly WorkflowTriggerDefinition[] {
    return WORKFLOW_TRIGGERS.filter((definition) =>
      this.enabled(definition.id),
    );
  }

  registerSweep(provider: WorkflowTriggerSweep): () => void {
    this.sweeps.add(provider);
    return () => this.sweeps.delete(provider);
  }

  sweep(): WorkflowTriggerEvent[] {
    const events: WorkflowTriggerEvent[] = [];
    if (this.sweepProvider) {
      try {
        events.push(...this.sweepProvider());
      } catch {
        // A failing provider must not stop the run scheduler.
      }
    }
    for (const provider of this.sweeps) {
      try {
        events.push(...provider());
      } catch {
        // Same isolation for registered providers.
      }
    }
    const seen = new Set<string>();
    return events.filter((event) => {
      if (!event || !isWorkflowTriggerName(event.type) || !event.id)
        return false;
      if (!this.enabled(event.type)) return false;
      const key = `${event.type}\u0000${event.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /** Checks one Flow's start trigger against an event. */
  matches(workflow: Workflow, event: WorkflowTriggerEvent): boolean {
    if (!this.enabled(event.type)) return false;
    if (
      workflow.workspaceId !== "local" &&
      workflow.workspaceId !== event.workspaceId
    )
      return false;
    const start = workflow.nodes.find((node) => node.type === "start");
    if (!start) return false;
    const trigger = workflowStartTrigger(start);
    if (!trigger || trigger.on !== event.type) return false;
    if (trigger.on === "crm.lead.no_reply_after") {
      const threshold = trigger.days ?? 3;
      const days = Number(event.payload.daysWithoutReply);
      if (!Number.isFinite(days) || days < threshold) return false;
    }
    const definition = workflowTriggerDefinition(trigger.on);
    if (!definition) return false;
    for (const condition of trigger.conditions ?? []) {
      const field = definition.payload.find(
        (item) => item.key === condition.field,
      );
      if (!field) return false;
      if (
        !conditionMatches(
          event.payload[condition.field],
          field,
          condition.op,
          condition.value,
        )
      )
        return false;
    }
    return true;
  }
}

/** Normalizes an untrusted start trigger config; null when invalid. */
export function readStartTrigger(
  workflow: Workflow,
): WorkflowTriggerConfig | null {
  const start = workflow.nodes.find((node) => node.type === "start");
  if (!start) return null;
  if (workflowTriggerConfigProblem(start.config.trigger) !== null) return null;
  return workflowStartTrigger(start);
}
