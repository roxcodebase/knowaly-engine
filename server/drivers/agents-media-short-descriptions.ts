// Shorter words for the media tools, used only when an engine's tool list is still over its list budget after every
// schema is at its smallest (fitToolListForBudget). Each keeps what matters most: a clip costs money, is priced with
// quote first and is never made again without asking.
import { APP_TOOL_DEFINITIONS } from "./agents-app-tools.ts";
import { IMAGE_TOOL_DEFINITIONS } from "./agents-image-tools.ts";
import { SPEECH_TOOL_DEFINITIONS } from "./agents-speech-tools.ts";
import { VIDEO_TOOL_DEFINITIONS } from "./agents-video-tools.ts";
import { VAULT_TOOL_DEFINITIONS } from "./agents-vault-tools.ts";

const SHORT: Readonly<Record<string, string>> = {
  generate_video: "Make a short video clip; it costs real money. Pass quote true first for the price. Never redo a failed or timed-out clip without asking.",
  generate_image: "Create one image from a description; the person sees it in the chat.",
  edit_image: "Change an image from an instruction; the person sees the result.",
  generate_speech: "Speak text in your voice into an audio file.",
  vault_list: "Vault list.",
  vault_use: "Use Vault item.",
  vault_fill_card: "Fill Vault card.",
  vault_fill_login: "Fill Vault login.",
  show_html: "Show or update a page or app in the chat.",
};

/** A tool's short form, by name, with the full description it stands in for: a tool by the same name with other words
 * (another server's) is never shortened. */
export const SHORT_DESCRIPTIONS: ReadonlyMap<string, { full: string; short: string }> = new Map(
  [...APP_TOOL_DEFINITIONS, ...IMAGE_TOOL_DEFINITIONS, ...VIDEO_TOOL_DEFINITIONS, ...SPEECH_TOOL_DEFINITIONS, ...VAULT_TOOL_DEFINITIONS].flatMap((tool) =>
    SHORT[tool.name] ? [[tool.name, { full: tool.description, short: SHORT[tool.name]! }] as const] : []),
);
