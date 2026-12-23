import { afterEach, describe, expect, it, vi } from "vitest";

import { SPAWNED_PROXIES } from "./proxy-paths.ts";
import {
  typeVaultValueOnDesktop, VAULT_DESKTOP_HOLD_MS, VAULT_DESKTOP_HOLD_REFUSAL, VAULT_DESKTOP_SCREEN_READ_TOOLS,
  VAULT_DESKTOP_TYPED, VAULT_DESKTOP_TYPE_FAILED, VAULT_DESKTOP_UNAVAILABLE, VaultDesktopComputers, VaultDesktopHolds,
  type DesktopComputer, type DesktopTurnScope,
} from "./vault-desktop.ts";

const VALUE = "4111111111111234";
const SCOPE: DesktopTurnScope = { botId: "b1", threadId: "t1", generation: "g1" };
const CONTROL = { OMB_CONTROL_URL: "http://127.0.0.1:1/api/internal/computer-control?botId=b1", OMB_CONTROL_TOKEN: "turn-token" };
const LOCAL: DesktopComputer = { command: "/usr/bin/node", args: ["local-computer-proxy.js"], env: CONTROL, scope: "local-computer" };
const VM: DesktopComputer = { command: "/usr/bin/node", args: [SPAWNED_PROXIES.containerMcp, "docker", "vm", "/run/user/1000/cua.sock"], env: CONTROL };
const VPS: DesktopComputer = { command: "/usr/bin/node", args: [SPAWNED_PROXIES.vpsContainerMcp, "vps-alias", "vps"], env: { ...CONTROL, ELECTRON_RUN_AS_NODE: "1" } };
const CLOUD: DesktopComputer = {
  command: "/usr/bin/node", args: [SPAWNED_PROXIES.harnessMcp, "computer"],
  env: { OMB_HARNESS_URL: "http://127.0.0.1:1", OMB_MCP_TOKEN_COMPUTER: "turn-cloud" },
};

afterEach(() => { vi.useRealTimers(); });

describe("the desktop Vault screen-read hold", () => {
  it("blocks screenshots and window reads for that turn for 60 seconds, and lets actions through", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const holds = new VaultDesktopHolds();
    holds.hold(SCOPE);
    for (const tool of [
      "screenshot", "get_window_state", "get_desktop_state", "get_accessibility_tree", "zoom", "clipboard_read",
      "get_browser_state", "page", "verify_state", "run_steps", "run_script", "replay_trajectory", "parse_visual_regions",
      "get_session", "get_session_state",
    ]) {
      expect(holds.refusal(SCOPE, tool), tool).toBe(VAULT_DESKTOP_HOLD_REFUSAL);
    }
    for (const tool of ["type_text", "set_value", "click", "press_key", "get_screen_size", "list_windows", "clipboard_write"]) {
      expect(holds.refusal(SCOPE, tool), tool).toBeNull();
    }
    expect(holds.refusal({ ...SCOPE, generation: "g2" }, "screenshot")).toBeNull();
    expect(holds.refusal({ ...SCOPE, threadId: "t2" }, "screenshot")).toBeNull();
    expect(holds.refusal({ ...SCOPE, botId: "b2" }, "screenshot")).toBeNull();

    vi.advanceTimersByTime(VAULT_DESKTOP_HOLD_MS - 1);
    expect(holds.refusal(SCOPE, "screenshot")).toBe(VAULT_DESKTOP_HOLD_REFUSAL);
    vi.advanceTimersByTime(1);
    expect(holds.refusal(SCOPE, "screenshot")).toBeNull();
  });

  it("clears early when the field is cleared", () => {
    const holds = new VaultDesktopHolds();
    holds.hold(SCOPE);
    expect(holds.refusal(SCOPE, "get_window_state")).toBe(VAULT_DESKTOP_HOLD_REFUSAL);
    holds.clear(SCOPE);
    expect(holds.refusal(SCOPE, "get_window_state")).toBeNull();
  });

  it("keeps the fixed refusal value-free", () => {
    expect(VAULT_DESKTOP_HOLD_REFUSAL).toMatch(/60 seconds/u);
    expect(VAULT_DESKTOP_HOLD_REFUSAL).toMatch(/not performed/u);
    for (const tool of VAULT_DESKTOP_SCREEN_READ_TOOLS) expect(tool.length).toBeGreaterThan(0);
  });
});

describe("typing a Vault value on a desktop", () => {
  const registryWith = (computer: DesktopComputer, replay: (token: string) => string | null = (token) => `replay-${token}`) => {
    const computers = new VaultDesktopComputers();
    computers.remember(SCOPE.threadId, { generation: SCOPE.generation, computer, replay });
    return computers;
  };

  it.each([
    ["this computer", LOCAL],
    ["a Local VM", VM],
    ["a VPS", VPS],
  ] as const)("types on %s through the gated computer executor server-side, starts the hold, and returns fixed text", async (_label, computer) => {
    const holds = new VaultDesktopHolds();
    const seen: Array<{ computer: DesktopComputer; tool: string; args: Record<string, unknown> }> = [];
    const close = vi.fn(async () => {});
    const outcome = await typeVaultValueOnDesktop(SCOPE, VALUE, {
      computers: registryWith(computer),
      holds,
      openCaller: async (spec) => ({
        call: async (tool, args) => { seen.push({ computer: spec, tool, args }); return { ok: true }; },
        close,
      }),
    });
    expect(outcome).toEqual({ ok: true, text: VAULT_DESKTOP_TYPED });
    expect(outcome.text).not.toContain(VALUE);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ tool: "type_text", args: { text: VALUE } });
    expect(seen[0]!.computer.env.OMB_CONTROL_TOKEN).toBe("replay-turn-token");
    expect(seen[0]!.computer.env.OMB_CONTROL_URL).toBe(CONTROL.OMB_CONTROL_URL);
    expect(close).toHaveBeenCalledOnce();
    expect(holds.refusal(SCOPE, "screenshot")).toBe(VAULT_DESKTOP_HOLD_REFUSAL);
    expect(holds.refusal(SCOPE, "get_window_state")).toBe(VAULT_DESKTOP_HOLD_REFUSAL);
    expect(holds.refusal(SCOPE, "type_text")).toBeNull();
  });

  it("types on a cloud computer through the internal computer route with a replay token, and starts the hold", async () => {
    const holds = new VaultDesktopHolds();
    const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetchImpl = vi.fn(async (url: string, init: { headers: Record<string, string>; body: string }) => {
      requests.push({ url, headers: init.headers, body: init.body });
      return { json: async () => ({ result: { content: [{ type: "text", text: JSON.stringify({ ok: true, exitCode: 0, stdout: "", stderr: "" }) }] } }) };
    });
    const outcome = await typeVaultValueOnDesktop(SCOPE, VALUE, {
      computers: registryWith(CLOUD),
      holds,
      fetch: fetchImpl as unknown as typeof fetch,
    });
    expect(outcome).toEqual({ ok: true, text: VAULT_DESKTOP_TYPED });
    expect(outcome.text).not.toContain(VALUE);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe("http://127.0.0.1:1/api/internal/computer/mcp");
    expect(requests[0]!.headers.authorization).toBe("Bearer replay-turn-cloud");
    expect(JSON.parse(requests[0]!.body)).toEqual({
      jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "type_text", arguments: { text: VALUE } },
    });
    expect(holds.refusal(SCOPE, "screenshot")).toBe(VAULT_DESKTOP_HOLD_REFUSAL);
  });

  it("never puts the value in its result when the executor fails or echoes it, and still holds screen reads", async () => {
    const holds = new VaultDesktopHolds();
    const outcome = await typeVaultValueOnDesktop(SCOPE, VALUE, {
      computers: registryWith(LOCAL),
      holds,
      openCaller: async () => ({
        call: async () => ({ ok: false, error: `typing failed for ${VALUE}` } as { ok: boolean }),
        close: async () => {},
      }),
    });
    expect(outcome).toEqual({ ok: false, text: VAULT_DESKTOP_TYPE_FAILED });
    expect(JSON.stringify(outcome)).not.toContain(VALUE);
    expect(holds.refusal(SCOPE, "screenshot")).toBe(VAULT_DESKTOP_HOLD_REFUSAL);

    const cloudOutcome = await typeVaultValueOnDesktop(SCOPE, VALUE, {
      computers: registryWith(CLOUD),
      fetch: (async () => ({ json: async () => ({ result: { isError: true, content: [{ type: "text", text: `failed ${VALUE}` }] } }) })) as unknown as typeof fetch,
    });
    expect(cloudOutcome).toEqual({ ok: false, text: VAULT_DESKTOP_TYPE_FAILED });
    expect(JSON.stringify(cloudOutcome)).not.toContain(VALUE);
  });

  it("says nothing was typed when no computer is mounted, and never holds", async () => {
    const holds = new VaultDesktopHolds();
    const outcome = await typeVaultValueOnDesktop(SCOPE, VALUE, { computers: new VaultDesktopComputers(), holds });
    expect(outcome).toEqual({ ok: false, text: VAULT_DESKTOP_UNAVAILABLE });
    expect(holds.refusal(SCOPE, "screenshot")).toBeNull();
  });

  it("fails closed without typing when the replay token cannot be minted", async () => {
    const holds = new VaultDesktopHolds();
    let opened = 0;
    const outcome = await typeVaultValueOnDesktop(SCOPE, VALUE, {
      computers: registryWith(LOCAL, () => null),
      holds,
      openCaller: async () => { opened++; return { call: async () => ({ ok: true }), close: async () => {} }; },
    });
    expect(outcome).toEqual({ ok: false, text: VAULT_DESKTOP_TYPE_FAILED });
    expect(opened).toBe(0);
    expect(holds.refusal(SCOPE, "screenshot")).toBeNull();
  });
});
