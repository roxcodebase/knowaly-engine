// Server-side Vault typing on a turn's desktop. The value travels only from the Vault to the
// computer executor, never through a tool argument or a tool result. After a typing attempt the
// turn's screen reads are held for 60 seconds, since the server cannot tell which window has focus.
import { SPAWNED_PROXIES } from "./proxy-paths.ts";
import { openComputerCaller, STEP_TIMEOUT_MS } from "./saved-steps/computer-client.ts";
import { cloudOutcome } from "./skill-burger/desk-caller.ts";

export interface DesktopTurnScope {
  botId: string;
  threadId: string;
  generation: string;
}

export type DesktopComputer = {
  command: string;
  args: string[];
  env: Record<string, string>;
  scope?: string;
  platform?: string;
};

export type DesktopTurn = {
  generation: string;
  computer?: DesktopComputer;
  /** A token for the turn's computer, minted from its own, whose calls the gate and journals leave out. */
  replay?(token: string): string | null;
};

export const VAULT_DESKTOP_HOLD_MS = 60_000;
export const VAULT_DESKTOP_HOLD_REFUSAL =
  "A Vault value was just typed into a desktop field, so this screen read was not performed. Screenshots and window reads on this turn's computer are paused for 60 seconds so the value is not shown back to you. Do not try to read it; wait, or ask the person to clear the field or change the focused window, then try again.";
export const VAULT_DESKTOP_TYPED =
  "Typed the Vault value into the focused field on this turn's desktop. You never see it; do not read it back. Screenshots and window reads on this turn's computer are paused for 60 seconds.";
export const VAULT_DESKTOP_TYPE_FAILED =
  "Could not confirm that the Vault value reached the focused desktop field. Do not repeat blindly; check the app, then try again. You never see the value.";
export const VAULT_DESKTOP_UNAVAILABLE =
  "No desktop computer is mounted for this turn, so Vault typed nothing. Choose a computer or the browser first.";

/** Tools that can bring screen contents, window contents or the clipboard back to the model. */
export const VAULT_DESKTOP_SCREEN_READ_TOOLS: ReadonlySet<string> = new Set([
  "screenshot", "get_window_state", "get_desktop_state", "get_accessibility_tree", "zoom", "clipboard_read",
  "get_browser_state", "page", "verify_state", "run_steps", "run_script", "replay_trajectory", "parse_visual_regions",
  "get_session", "get_session_state",
]);

export function isVaultScreenRead(tool: unknown): boolean {
  return typeof tool === "string" && VAULT_DESKTOP_SCREEN_READ_TOOLS.has(tool);
}

const scopeKey = (scope: DesktopTurnScope): string => `${scope.botId}\u0000${scope.threadId}\u0000${scope.generation}`;
const MAX_HOLDS = 256;

interface Hold {
  until: number;
  timer: NodeJS.Timeout;
}

/** Screenshot and window-read holds, one per turn's computer. The hold expires after 60 seconds. */
export class VaultDesktopHolds {
  private readonly holds = new Map<string, Hold>();
  private readonly now: () => number;
  private readonly ms: number;

  constructor(now: () => number = Date.now, ms: number = VAULT_DESKTOP_HOLD_MS) {
    this.now = now;
    this.ms = ms;
  }

  hold(scope: DesktopTurnScope): void {
    const key = scopeKey(scope);
    this.drop(key);
    const hold: Hold = {
      until: this.now() + this.ms,
      timer: setTimeout(() => {
        if (this.holds.get(key) === hold) this.holds.delete(key);
      }, this.ms),
    };
    hold.timer.unref?.();
    this.holds.set(key, hold);
    while (this.holds.size > MAX_HOLDS) {
      const oldest = this.holds.keys().next().value;
      if (oldest === undefined) break;
      this.drop(oldest);
    }
  }

  /** The fixed refusal for a screen-reading tool while this turn's hold is active, or null. */
  refusal(scope: DesktopTurnScope, tool: unknown): string | null {
    if (!isVaultScreenRead(tool)) return null;
    const key = scopeKey(scope);
    const hold = this.holds.get(key);
    if (!hold) return null;
    if (this.now() >= hold.until) {
      this.drop(key);
      return null;
    }
    return VAULT_DESKTOP_HOLD_REFUSAL;
  }

  /** The field was cleared (or the hold otherwise ends) before its 60 seconds ran out. */
  clear(scope: DesktopTurnScope): void {
    this.drop(scopeKey(scope));
  }

  private drop(key: string): void {
    const hold = this.holds.get(key);
    if (hold) clearTimeout(hold.timer);
    this.holds.delete(key);
  }
}

const MAX_TURNS = 256;

/** The computer a turn mounted: this computer, a Local VM, a VPS, a cloud computer or a team computer. */
export class VaultDesktopComputers {
  private readonly turns = new Map<string, DesktopTurn>();

  remember(threadId: string, turn: DesktopTurn): void {
    const key = `${threadId}\u0000${turn.generation}`;
    this.turns.delete(key);
    this.turns.set(key, turn);
    while (this.turns.size > MAX_TURNS) this.turns.delete(this.turns.keys().next().value!);
  }

  turn(threadId: string, generation: string): DesktopTurn | null {
    return this.turns.get(`${threadId}\u0000${generation}`) ?? null;
  }
}

type ComputerKind = "driver" | "http";

function computerKind(computer: DesktopComputer): ComputerKind | null {
  if (!computer.command || !Array.isArray(computer.args) || !computer.env) return null;
  const first = computer.args[0];
  if (computer.scope === "local-computer" && computer.env.OMB_CONTROL_URL && computer.env.OMB_CONTROL_TOKEN) return "driver";
  if ((first === SPAWNED_PROXIES.containerMcp || first === SPAWNED_PROXIES.vpsContainerMcp) && computer.env.OMB_CONTROL_URL && computer.env.OMB_CONTROL_TOKEN) return "driver";
  if (first === SPAWNED_PROXIES.harnessMcp && computer.args[1] === "computer" && computer.env.OMB_HARNESS_URL && computer.env.OMB_MCP_TOKEN_COMPUTER) return "http";
  return null;
}

/** A replay token keeps the server-side Vault call out of the gate count and journals, while the gate still applies. */
function replayComputer(turn: DesktopTurn, computer: DesktopComputer, kind: ComputerKind): DesktopComputer | null {
  if (!turn.replay) return computer;
  const key = kind === "http" ? "OMB_MCP_TOKEN_COMPUTER" : "OMB_CONTROL_TOKEN";
  const token = computer.env[key];
  const marked = token ? turn.replay(token) : null;
  if (!marked) return null;
  return { ...computer, env: { ...computer.env, [key]: marked } };
}

export type DesktopCaller = {
  call(tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<{ ok: boolean }>;
  close(): Promise<void>;
};

export interface DesktopTypeDeps {
  computers: VaultDesktopComputers;
  holds?: VaultDesktopHolds;
  fetch?: typeof fetch;
  openCaller?: (computer: DesktopComputer, signal: AbortSignal) => Promise<DesktopCaller>;
  signal?: AbortSignal;
}

/** Types one Vault value into the focused field of the turn's desktop through the computer executor's type_text. */
export async function typeVaultValueOnDesktop(
  turn: DesktopTurnScope,
  value: string,
  deps: DesktopTypeDeps,
): Promise<{ ok: boolean; text: string }> {
  if (!value) return { ok: false, text: "The chosen field is empty." };
  const saved = deps.computers.turn(turn.threadId, turn.generation);
  const computer = saved?.computer;
  const kind = computer ? computerKind(computer) : null;
  if (!saved || !computer || !kind) return { ok: false, text: VAULT_DESKTOP_UNAVAILABLE };
  const marked = replayComputer(saved, computer, kind);
  if (!marked) return { ok: false, text: VAULT_DESKTOP_TYPE_FAILED };
  // Start the hold before the executor can touch the field: an uncertain or partial typing must not be read back either.
  deps.holds?.hold(turn);
  const baseSignal = deps.signal ?? new AbortController().signal;
  let outcome: { ok: boolean };
  try {
    if (kind === "http") {
      const url = new URL("/api/internal/computer/mcp", marked.env.OMB_HARNESS_URL).href;
      const response = await (deps.fetch ?? fetch)(url, {
        method: "POST",
        signal: AbortSignal.any([baseSignal, AbortSignal.timeout(STEP_TIMEOUT_MS)]),
        headers: { authorization: `Bearer ${marked.env.OMB_MCP_TOKEN_COMPUTER}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "type_text", arguments: { text: value } } }),
      });
      outcome = cloudOutcome(await response.json().catch(() => null));
    } else {
      const open = deps.openCaller ?? openComputerCaller;
      const caller = await open(marked, AbortSignal.any([baseSignal, AbortSignal.timeout(STEP_TIMEOUT_MS)]));
      try {
        outcome = await caller.call("type_text", { text: value }, AbortSignal.any([baseSignal, AbortSignal.timeout(STEP_TIMEOUT_MS)]));
      } finally {
        await caller.close().catch(() => {});
      }
    }
  } catch {
    return { ok: false, text: VAULT_DESKTOP_TYPE_FAILED };
  }
  return outcome.ok ? { ok: true, text: VAULT_DESKTOP_TYPED } : { ok: false, text: VAULT_DESKTOP_TYPE_FAILED };
}
