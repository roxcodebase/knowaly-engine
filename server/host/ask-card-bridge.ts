// Small card bridge for harnesses that do not expose a native ask card tool
// (Codex, ACP family): a tiny stdio MCP server calls this route, which opens
// the ordinary shared request.opened card and waits for the person's answer.
import type { ServerResponse } from "node:http";
import { ASK_CARD_TOOL, askCardSummary, parseAskCardCall } from "../../shared/ask-card.ts";
import { newId, type RequestOutcome, type RuntimeEvent } from "../contracts.ts";
import { PASS } from "../routes/pass.ts";

const API_PATH = "/api/internal/ask-cards";
const TIMEOUT_MS = 15 * 60_000;
const LATER_NOTE =
  "The person chose Later. The card stays parked with them; when they answer, it arrives in a new user turn. Stop and wait for that turn instead of repeating the question.";
const NOT_ANSWERED = "The person did not answer this card. Do not guess; stop or ask again later.";

export interface AskCardBridgeDeps {
  /** Publishes a runtime event into the engine event bus (provider filled by the caller). */
  publish(event: RuntimeEvent): void;
}

interface Pending {
  botId: string;
  threadId: string;
  requestId: string;
  turnId: string;
  approval: boolean;
  approveLabel: string;
  declineLabel: string;
  resolve(text: string): void;
  timer: ReturnType<typeof setTimeout>;
}

export function createAskCardBridge(deps: AskCardBridgeDeps) {
  const pending = new Map<string, Pending>();
  const keyOf = (threadId: string, requestId: string) => `${threadId}:${requestId}`;

  const settle = (entry: Pending, text: string, event?: { behavior: "allow" | "deny" | "answer"; source: "user" | "timeout" | "system" }) => {
    if (!pending.delete(keyOf(entry.threadId, entry.requestId))) return;
    clearTimeout(entry.timer);
    if (event) {
      deps.publish({
        eventId: newId(),
        provider: "harness",
        threadId: entry.threadId,
        turnId: entry.turnId,
        createdAt: new Date().toISOString(),
        type: "request.resolved",
        requestId: entry.requestId,
        behavior: event.behavior,
        source: event.source,
      } as RuntimeEvent);
    }
    entry.resolve(text);
  };

  return {
    async open(botId: string, threadId: string, turnId: string, args: unknown): Promise<string> {
      const call = parseAskCardCall(args);
      if (!call) throw new Error("The ask_card arguments are malformed: pass kind, title and optional detail, options, allowText, allowLater, approveLabel and declineLabel. Ask again with valid arguments.");
      const requestId = newId();
      const approval = call.card.kind === "approval";
      const choices = call.card.options?.map((option) => option.label);
      const result = new Promise<string>((resolve) => {
        const entry: Pending = {
          botId,
          threadId,
          requestId,
          turnId,
          approval,
          approveLabel: call.card.approveLabel ?? "Approve",
          declineLabel: call.card.declineLabel ?? "Decline",
          resolve,
          timer: setTimeout(() => {
            settle(
              entry,
              approval ? "The person did not answer this approval card. Do not assume approval; stop or ask again later." : NOT_ANSWERED,
              { behavior: "deny", source: "timeout" },
            );
          }, TIMEOUT_MS),
        };
        entry.timer.unref?.();
        pending.set(keyOf(threadId, requestId), entry);
        deps.publish({
          eventId: newId(),
          provider: "harness",
          threadId,
          turnId,
          createdAt: new Date().toISOString(),
          type: "request.opened",
          requestType: approval ? "permission" : "question",
          requestId,
          tool: ASK_CARD_TOOL,
          summary: askCardSummary(call.card, call.title),
          askCard: call.card,
          ...(choices?.length ? { choices } : {}),
        } as RuntimeEvent);
      });
      return result;
    },

    /** Answers a live bridge card before the provider adapter sees it; null when no bridge card waits. */
    answer(
      threadId: string,
      requestId: string,
      behavior: "allow" | "deny" | "answer" | "later",
      message?: string,
    ): { outcome: RequestOutcome; text?: string } | null {
      const entry = pending.get(keyOf(threadId, requestId));
      if (!entry) return null;
      if (behavior === "later") {
        settle(entry, LATER_NOTE);
        return { outcome: "parked" };
      }
      if (entry.approval) {
        if (behavior !== "allow" && behavior !== "deny") return { outcome: "unavailable" };
        const allowed = behavior === "allow";
        const label = allowed ? entry.approveLabel : entry.declineLabel;
        settle(entry, `${label}: ${allowed ? "approved" : "declined"} by the person.`, { behavior, source: "user" });
        return { outcome: allowed ? "allowed-once" : "rejected" };
      }
      if (behavior === "allow" || behavior === "deny") return { outcome: "unavailable" };
      const answer = typeof message === "string" ? message.trim() : "";
      if (!answer) return { outcome: "unavailable" };
      settle(entry, answer, { behavior: "answer", source: "user" });
      return { outcome: "answered" };
    },

    async route(input: {
      method: string;
      path: string;
      res: ServerResponse;
      json: (res: ServerResponse, status: number, body: unknown) => unknown;
      botId: string;
      threadId: string;
      turnId: string;
      readBody(): Promise<unknown>;
    }): Promise<unknown> {
      if (input.method !== "POST" || input.path !== API_PATH) return PASS;
      try {
        const body = await input.readBody();
        const text = await this.open(input.botId, input.threadId, input.turnId, body);
        return input.json(input.res, 200, { text });
      } catch (error) {
        return input.json(input.res, 400, { error: error instanceof Error ? error.message : "The card could not be opened." });
      }
    },
  };
}
