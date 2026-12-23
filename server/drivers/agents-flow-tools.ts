// Flows agent tools: list, run, inspect, cancel and answer canvas workflows, and request approval before saving one.
import type { Json } from "./agents-client.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";

export const FLOW_TOOL_NAMES: ReadonlySet<string> = new Set([
  "workflow_list",
  "workflow_run",
  "workflow_status",
  "workflow_cancel",
  "workflow_answer",
  "workflow_save",
]);

const ACTIONS: Record<string, string> = {
  workflow_list: "list",
  workflow_run: "run",
  workflow_status: "status",
  workflow_cancel: "cancel",
  workflow_answer: "answer",
  workflow_save: "save",
};

const FLOW_ROUTE = "/api/internal/flows";

export const FLOW_TOOL_DEFINITIONS = [
  {
    name: "workflow_list",
    description: "List Flows workflows.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "workflow_run",
    description: "Run a Flows workflow.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["workflow_id"],
      properties: {
        workflow_id: { type: "string", minLength: 1, maxLength: 128 },
        input: { type: "object" },
      },
    },
  },
  {
    name: "workflow_status",
    description: "Read a Flows run.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { run_id: { type: "string", minLength: 1, maxLength: 128 } },
    },
  },
  {
    name: "workflow_cancel",
    description: "Cancel a Flows run.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["run_id"],
      properties: { run_id: { type: "string", minLength: 1, maxLength: 128 } },
    },
  },
  {
    name: "workflow_answer",
    description: "Answer a Flows question.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["run_id", "text"],
      properties: {
        run_id: { type: "string", minLength: 1, maxLength: 128 },
        text: { type: "string", minLength: 1, maxLength: 20_000 },
      },
    },
  },
  {
    name: "workflow_save",
    description: "Save a Flows workflow with approval.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", minLength: 1, maxLength: 128 },
        name: { type: "string", minLength: 1, maxLength: 120 },
        description: { type: "string", maxLength: 500 },
        nodes: { type: "array" },
        edges: { type: "array" },
      },
    },
  },
] as const;

export async function callFlowTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const action = ACTIONS[name];
  if (!action) return { text: `Unknown Flows tool: ${name}.`, isError: true };
  const { ok, body } = await context.client.apiResponse(FLOW_ROUTE, {
    method: "POST",
    body: JSON.stringify({ action, ...args }),
  });
  if (!ok) return { text: String(body.error ?? "The Flows request failed."), isError: true };
  return {
    text: typeof body.text === "string" && body.text ? body.text : "OK",
    ...(body.saved === false ? { isError: true } : {}),
  };
}
