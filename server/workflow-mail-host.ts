// Runs the three allowlisted mail tools for a Flows tool step as the chosen Worker. Uses the Email connector's own
// access checks and mailbox store; the workflow manager already decided whether a send needs the durable approval card.
import type { EmailBot, EmailHost } from "./email/host.ts";
import { createEmailHost } from "./email/host.ts";
import type { EmailService } from "./email/service.ts";
import type { WorkflowMailResult } from "./workflows/runner.ts";

const TOOL_NAMES = {
  "mail.search": "EMAIL_SEARCH_MESSAGES",
  "mail.read": "EMAIL_READ_MESSAGE",
  "mail.send": "EMAIL_SEND_MESSAGE",
} as const;

export type WorkflowMailTool = (input: {
  workerId: string;
  tool: "mail.search" | "mail.read" | "mail.send";
  args: Record<string, unknown>;
  threadId: string;
}) => Promise<WorkflowMailResult>;

export function createWorkflowMailTool(deps: {
  service: EmailService;
  dataDir: string;
  bot(id: string): EmailBot | undefined | null;
  appAllowed?: () => boolean;
}): WorkflowMailTool {
  let host: EmailHost | null = null;
  const getHost = (): EmailHost => {
    host ??= createEmailHost({
      service: deps.service,
      dataDir: deps.dataDir,
      bot: deps.bot,
      inRoom: () => false,
      appendMessage: () => {},
      appAllowed: deps.appAllowed,
    });
    return host;
  };
  return async ({ workerId, tool, args, threadId }) => {
    try {
      const result = await getHost().handle(
        { method: "tools/call", params: { name: TOOL_NAMES[tool], arguments: args } },
        { botId: workerId, threadId },
        () => {},
      );
      if (!result || !("content" in result)) return { ok: false, error: "The mail tool did not answer." };
      const text = result.content?.[0]?.text ?? "";
      if (result.isError) return { ok: false, error: text || "The mail tool refused this call." };
      try {
        return { ok: true, value: JSON.parse(text) as unknown };
      } catch {
        return { ok: true, value: text };
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "The mail tool failed." };
    }
  };
}
