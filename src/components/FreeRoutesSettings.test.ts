// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ConfigStatus } from "@/state/store";

const fixture = vi.hoisted(() => ({
  config: { freeRoutes: { enabled: true } } as Partial<ConfigStatus>,
  api: vi.fn(),
}));

vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  api: fixture.api,
}));
vi.mock("@/state/store-select", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store-select")>()),
  useStoreSelector: () => ({ config: fixture.config }),
  useStoreDispatch: () => vi.fn(),
}));

const { FreeRoutesSettings } = await import("./FreeRoutesSettings");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  fixture.api.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function status(tool: Record<string, unknown>) {
  return {
    enabled: true,
    routes: [
      {
        id: "opencode",
        provider: "OpenCode",
        endpoint: "Local tool (opencode acp)",
        modelId: "opencode/big-pickle",
        dailyLimit: null,
        needsKey: false,
        hasKey: true,
        usedToday: 2,
        available: true,
        limitNote: "Free models are set by OpenCode and can change at any time",
        keyUrl: "https://opencode.ai/docs/",
        docsUrl: "https://opencode.ai/docs/zen/",
        localTool: tool,
        freeModels: ["opencode/big-pickle", "opencode/jev-1.13-free"],
      },
      {
        id: "openrouter",
        provider: "OpenRouter",
        endpoint: "https://openrouter.ai/api/v1/chat/completions",
        modelId: "openrouter/free",
        dailyLimit: 50,
        needsKey: true,
        hasKey: true,
        usedToday: 1,
        available: true,
        limitNote: "50 requests a day on the free tier (more at 10+ credits)",
        keyUrl: "https://openrouter.ai/keys",
        docsUrl: "https://openrouter.ai/docs/api_reference/limits",
      },
      {
        id: "groq",
        provider: "Groq",
        endpoint: "https://api.groq.com/openai/v1/chat/completions",
        modelId: "openai/gpt-oss-120b",
        dailyLimit: 100,
        needsKey: true,
        hasKey: true,
        usedToday: 0,
        available: true,
        limitNote: "100 requests a day on the Free plan",
        keyUrl: "https://console.groq.com/keys",
        docsUrl: "https://console.groq.com/docs/rate-limits",
      },
    ],
    lastAnswered: { routeId: "opencode", provider: "OpenCode" },
  };
}

const missing = {
  state: "missing",
  pinnedVersion: "2.6.7",
  installedVersion: null,
  downloadBytes: 131273531,
  availableForPlatform: true,
};
const ready = {
  state: "ready",
  pinnedVersion: "2.6.7",
  installedVersion: "2.6.7",
  downloadBytes: 131273531,
  availableForPlatform: true,
};

it("shows OpenCode first with pinned version, free models, today's usage and install state", async () => {
  fixture.api.mockImplementation(async (path: string) =>
    path === "/api/free-routes/opencode/install"
      ? status(ready)
      : status(missing),
  );
  await act(async () => root.render(createElement(FreeRoutesSettings)));
  await vi.waitFor(() =>
    expect(host.querySelector('[data-free-route-action="install"]')).toBeTruthy(),
  );
  expect(host.textContent).toContain("1. OpenCode");
  expect(host.textContent).toContain("Pinned version 2.6.7");
  expect(host.textContent).toContain("2 used today");
  expect(host.textContent).toContain("opencode/big-pickle");
  expect(host.textContent).toContain("opencode/jev-1.13-free");
  expect(host.textContent).toContain(
    "OpenCode controls its free tier and can change it at any time.",
  );
  expect(host.querySelector('[data-free-route-state="opencode"]')?.textContent).toBe("Not installed");
  expect(host.textContent).toContain("2. OpenRouter");
  expect(host.textContent).toContain("3. Groq");

  const install = host.querySelector('[data-free-route-action="install"]') as HTMLButtonElement;
  await act(async () => install.click());
  await vi.waitFor(() =>
    expect(host.querySelector('[data-free-route-action="update"]')).toBeTruthy(),
  );
  expect(fixture.api).toHaveBeenCalledWith(
    "/api/free-routes/opencode/install",
    { method: "POST", body: JSON.stringify({}) },
  );
  expect(host.querySelector('[data-free-route-state="opencode"]')?.textContent).toBe("Ready");
  expect(host.textContent).toContain("Installed version 2.6.7");
  expect(host.querySelector('[data-free-route-action="remove"]')).toBeTruthy();
});

it("shows a clear download-failed state with Retry and the error text", async () => {
  fixture.api.mockResolvedValue(
    status({
      state: "error",
      pinnedVersion: "2.6.7",
      installedVersion: null,
      downloadBytes: 131273531,
      availableForPlatform: true,
      error: "Could not install OpenCode: download did not match its checksum",
    }),
  );
  await act(async () => root.render(createElement(FreeRoutesSettings)));
  await vi.waitFor(() =>
    expect(host.querySelector('[data-free-route-action="retry"]')).toBeTruthy(),
  );
  expect(host.querySelector('[data-free-route-state="opencode"]')?.textContent).toBe("Download failed");
  expect(host.querySelector('[data-free-route-error]')?.textContent).toContain("checksum");
});
