// Tiny stdio MCP server exposing ask_card for Codex and ACP-family harnesses.
// It forwards one call to the engine and prints the person's answer as text.
import { createInterface } from "node:readline";

const url = process.env.OMB_HARNESS_URL;
const token = process.env.OMB_COMMS_TOKEN;

const INPUT_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["question", "approval"], description: "question (default) or approval." },
    title: { type: "string", description: "The question, or the approval headline." },
    detail: { type: "string", description: "Optional supporting detail." },
    options: {
      type: "array",
      maxItems: 12,
      items: {
        anyOf: [
          { type: "string" },
          {
            type: "object",
            properties: { label: { type: "string" }, description: { type: "string" } },
            required: ["label"],
            additionalProperties: false,
          },
        ],
      },
      description: "Question choices. Each is one tap and answers immediately.",
    },
    allowText: { type: "boolean", description: "Questions accept typed words. Default true." },
    allowLater: { type: "boolean", description: "Offer Later. Default true." },
    approveLabel: { type: "string" },
    declineLabel: { type: "string" },
  },
  required: ["title"],
  additionalProperties: false,
};

const send = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (!line.trim()) return;
  let frame: { id?: number | string; method?: string; params?: { name?: string; arguments?: unknown } };
  try {
    frame = JSON.parse(line) as typeof frame;
  } catch {
    return;
  }
  if (frame.id === undefined) return;
  if (frame.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: frame.id,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "ask_card", version: "1" },
      },
    });
    return;
  }
  if (frame.method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id: frame.id,
      result: {
        tools: [{
          name: "ask_card",
          description:
            "Ask the person a question or request approval with one shared card in this conversation. Tapping an option or an approval button answers immediately; a question also takes typed words. The call waits for a live answer, or returns 'later' when the person chooses Later, cancels, or a newer ask replaces it. Late answers arrive as a new user turn.",
          inputSchema: INPUT_SCHEMA,
        }],
      },
    });
    return;
  }
  if (frame.method === "tools/call") {
    const args = frame.params?.arguments;
    const call = (async () => {
      if (!url || !token) throw new Error("The ask card bridge is not configured for this turn.");
      const response = await fetch(`${url}/api/internal/ask-cards`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(args ?? {}),
      });
      const body = (await response.json().catch(() => ({}))) as { text?: unknown; error?: unknown };
      if (!response.ok || typeof body.text !== "string") {
        throw new Error(typeof body.error === "string" ? body.error : "The card could not be opened.");
      }
      return body.text;
    })();
    call.then(
      (text) => send({ jsonrpc: "2.0", id: frame.id, result: { content: [{ type: "text", text }] } }),
      (error: unknown) =>
        send({
          jsonrpc: "2.0",
          id: frame.id,
          result: { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "The card could not be opened." }] },
        }),
    );
    return;
  }
  send({ jsonrpc: "2.0", id: frame.id, error: { code: -32601, message: `Unknown method: ${frame.method ?? ""}` } });
});
