// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";

const fixture = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; method: string; body: unknown }>,
  proactivity: {
    paused: false,
    entries: [
      {
        botId: "bot-1",
        botName: "Bestie",
        policy: {
          enabled: false,
          actions: { ideas: false, askingForIdeas: false, questions: false, nextSteps: false },
          quietHours: { start: "22:00", end: "08:00" },
          maxMessagesPerDay: 4,
          maxQuestionsPerDay: 1,
          cadenceMinutes: 120,
          topics: [],
        },
      },
    ],
  },
  learning: {
    workspaceId: "default",
    enabled: false,
    browseEnabled: false,
    stats: { active: 2, proposed: 1, superseded: 0 },
  },
}));

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : null;
    fixture.calls.push({ path, method, body });
    if (path === "/api/proactivity" && method === "GET") return { proactivity: fixture.proactivity };
    if (path.startsWith("/api/proactivity/") && method === "PATCH") {
      const policy = body?.policy as typeof fixture.proactivity.entries[0]["policy"];
      fixture.proactivity.entries[0]!.policy = policy;
      return { proactivity: fixture.proactivity.entries[0] };
    }
    if (path.startsWith("/api/learning?") && method === "GET") return { learning: fixture.learning };
    if (path.startsWith("/api/learning/browse") && method === "PUT") {
      fixture.learning.browseEnabled = body?.enabled === true;
      return { learning: fixture.learning };
    }
    if (path.startsWith("/api/learning/master") && method === "PUT") {
      fixture.learning.enabled = body?.enabled === true;
      return { learning: fixture.learning };
    }
    if (path.startsWith("/api/learning")) return { learning: fixture.learning };
    return {};
  }),
}));

import { LearningSettingsPage, ProactivitySettingsPage } from "./FeaturePages";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLocale("en");
  fixture.calls.length = 0;
  fixture.proactivity.entries[0]!.policy.enabled = false;
  fixture.learning.enabled = false;
  fixture.learning.browseEnabled = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

it("turns proactivity on for every visible Worker from one Settings switch", async () => {
  flushSync(() => root.render(createElement(ProactivitySettingsPage)));
  await vi.waitFor(() => expect(host.querySelector('[role="switch"]')).not.toBeNull());
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  toggle.click();
  await vi.waitFor(() => expect(
    fixture.calls.some((call) => call.method === "PATCH" && call.path === "/api/proactivity/bot-1"),
  ).toBe(true));
  const patch = fixture.calls.find((call) => call.method === "PATCH")!;
  expect((patch.body as { policy: { enabled: boolean } }).policy.enabled).toBe(true);
  await vi.waitFor(() => expect(host.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true"));
});

it("turns learning and browse-learning on and shows the memory review line", async () => {
  flushSync(() => root.render(createElement(LearningSettingsPage)));
  await vi.waitFor(() => expect(host.querySelectorAll('[role="switch"]').length).toBe(2));
  expect(host.textContent).toContain("2 active · 1 waiting for review · 0 replaced");
  const browse = [...host.querySelectorAll<HTMLButtonElement>('[role="switch"]')]
    .find((button) => button.getAttribute("aria-label") === "Browse learning")!;
  expect(browse.getAttribute("aria-checked")).toBe("false");
  browse.click();
  await vi.waitFor(() => expect(
    fixture.calls.some((call) => call.method === "PUT" && call.path.startsWith("/api/learning/browse")),
  ).toBe(true));
  const put = fixture.calls.find((call) => call.path.startsWith("/api/learning/browse"))!;
  expect(put.body).toEqual({ enabled: true });
});
