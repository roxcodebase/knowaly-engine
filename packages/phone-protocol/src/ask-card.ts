/** Structured ask/approval cards shared by the engine and Knowaly Workers. */
export interface AskCardOption {
  id: string;
  label: string;
  description?: string;
}

export interface AskCardRequest {
  version: 1;
  kind: "question" | "approval";
  options?: AskCardOption[];
  allowText?: boolean;
  allowLater?: boolean;
  approveLabel?: string;
  declineLabel?: string;
}

export const ASK_CARD_TOOL = "ask_card";
export const ASK_CARD_SERVER = "cards";

const MAX_TITLE = 400;
const MAX_DETAIL = 4000;
const MAX_LABEL = 160;
const MAX_OPTIONS = 12;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, limit: number): string => {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.length > limit ? trimmed.slice(0, limit).trim() : trimmed;
};

export interface ParsedAskCardCall {
  title: string;
  detail?: string;
  card: AskCardRequest;
}

/** Validates model-authored ask_card arguments and builds the stored card shape. */
export function parseAskCardCall(input: unknown): ParsedAskCardCall | null {
  if (!isRecord(input)) return null;
  const title = text(input.title, MAX_TITLE);
  if (!title) return null;
  const kind: AskCardRequest["kind"] = input.kind === "approval" ? "approval" : "question";
  const detail = text(input.detail, MAX_DETAIL);
  if (kind === "question") {
    const options: AskCardOption[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(input.options) ? input.options : []) {
      if (options.length >= MAX_OPTIONS) break;
      const row: Record<string, unknown> = isRecord(raw) ? raw : { label: raw };
      const label = text(row.label, MAX_LABEL);
      if (!label || seen.has(label)) continue;
      seen.add(label);
      const description = text(row.description, 400);
      options.push({
        id: `option-${options.length + 1}`,
        label,
        ...(description ? { description } : {}),
      });
    }
    return {
      title,
      ...(detail ? { detail } : {}),
      card: {
        version: 1,
        kind,
        options,
        allowText: input.allowText !== false,
        allowLater: input.allowLater !== false,
      },
    };
  }
  const approveLabel = text(input.approveLabel, MAX_LABEL) || "Approve";
  const declineLabel = text(input.declineLabel, MAX_LABEL) || "Decline";
  return {
    title,
    ...(detail ? { detail } : {}),
    card: {
      version: 1,
      kind,
      allowText: false,
      allowLater: input.allowLater !== false,
      approveLabel,
      declineLabel,
    },
  };
}

/** The words a card answer means to the model. */
export function askCardAnswerWords(card: AskCardRequest, behavior: string, message?: string): string {
  const words = typeof message === "string" ? message.trim() : "";
  if (card.kind === "approval") {
    if (behavior === "allow") return `${card.approveLabel ?? "Approve"}: approved by the person.`;
    if (behavior === "deny") return `${card.declineLabel ?? "Decline"}: declined by the person.`;
    return words || "The person did not approve.";
  }
  return words || "The person gave no answer.";
}

export function askCardSummary(card: AskCardRequest, title: string): string {
  if (card.kind === "approval") return title;
  const count = card.options?.length ?? 0;
  return count ? `${title} (${count} ${count === 1 ? "choice" : "choices"})` : title;
}

/** Shaped for a chat-completion tool list. Parser enforces caps again. */
export const ASK_CARD_TOOL_DEFINITION = {
  type: "function",
  function: {
    name: ASK_CARD_TOOL,
    description:
      "Ask the person a question or request approval with a card. Tapping an option answers immediately; a question also takes typed words. The call waits for a live answer or returns 'later' when the person chooses Later. A late answer arrives in a new user turn.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["question", "approval"] },
        title: { type: "string", description: "The question, or the approval headline." },
        detail: { type: "string", description: "Optional supporting detail." },
        options: {
          type: "array",
          maxItems: MAX_OPTIONS,
          description: "Question choices; each is one tap.",
          items: {
            type: "object",
            properties: { label: { type: "string" }, description: { type: "string" } },
            required: ["label"],
            additionalProperties: false,
          },
        },
        allowText: { type: "boolean", description: "Questions accept typed words. Default true." },
        allowLater: { type: "boolean", description: "Offer Later. Default true." },
        approveLabel: { type: "string" },
        declineLabel: { type: "string" },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
} as const;
