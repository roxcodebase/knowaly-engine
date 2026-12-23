// The email send card: a person's "Send this email?" approval, built on the same outbound-request service and card shape
// as the other Module 1 approval cards. The card shows recipients, subject and attachment names only, never the body.
import type { Notification } from "../../shared/notification.ts";
import { HELD_NOTE } from "../auto-approve.ts";
import { appendDecision } from "../decision-log.ts";
import { buildNotification } from "../notify.ts";
import type { OutboundRequestService } from "../outbound-requests.ts";

export interface EmailApprovalBot {
  id: string;
  name: string;
  color?: string;
  avatarUrl?: string;
  notifications?: boolean;
}

export interface EmailSendApproval {
  hold(input: { bot: EmailApprovalBot; threadId: string; summary: string; active: () => boolean }): Promise<{ ok: true; approved: boolean } | { ok: false; text: string }>;
}

export function createEmailSendApproval(deps: {
  outboundRequests: OutboundRequestService;
  dataDir: string;
  holdMs: number;
  appendMessage(threadId: string, message: Record<string, unknown>): unknown;
  notify?: (notification: Notification | null) => void;
  inRoom?: (threadId: string) => boolean;
}): EmailSendApproval {
  const { outboundRequests, dataDir, holdMs } = deps;
  return {
    async hold({ bot, threadId, summary, active }) {
      const held = outboundRequests.open({ botId: bot.id, threadId, tool: "EMAIL_SEND_MESSAGE", timeoutMs: holdMs });
      deps.appendMessage(threadId, {
        role: "bot",
        kind: "options",
        ...(deps.inRoom?.(threadId) ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
        card: {
          title: "Send this email?",
          subtitle: summary,
          options: ["Allow", "Deny"],
          requestId: held.requestId,
          tool: "EMAIL_SEND_MESSAGE",
          held: HELD_NOTE["approval.held.outbound"],
          heldCode: "approval.held.outbound",
          outboundRequest: { tool: "EMAIL_SEND_MESSAGE", app: "Email", calls: [{ app: "Email", label: "Send email" }] },
        },
      });
      appendDecision(dataDir, {
        threadId, requestId: held.requestId, botId: bot.id, botName: bot.name, tool: "EMAIL_SEND_MESSAGE", summary, decision: "card-shown", source: "outbound",
      });
      deps.notify?.(buildNotification("approval", bot, threadId, summary, { avatarUrl: bot.avatarUrl }));
      const answer = await held.answer;
      outboundRequests.forget(held.requestId);
      if (answer !== "allow") {
        return {
          ok: false,
          text: answer === "timeout"
            ? "OpenMausBot did not send this: nobody answered the approval in time. Ask the user before trying again."
            : "OpenMausBot did not send this: the user declined. Do not retry it; ask the user what they would like instead.",
        };
      }
      return active() ? { ok: true, approved: true } : { ok: false, text: "The turn ended before this email was sent." };
    },
  };
}
