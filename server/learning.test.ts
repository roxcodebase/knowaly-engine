import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LEARNING_CONTEXT_MAX_BYTES,
  LEARNING_CONTEXT_MAX_ITEMS,
  LEARNING_MAX_ACTIVE,
  LEARNING_MAX_PROPOSED,
  coerceLearningStore,
  defaultLearningMasterEnabled,
  defaultLearningStore,
  selectLearningMemories,
  utf8ByteLength,
  validateLearningInput,
  type LearningActor,
} from "../shared/learning.ts";
import { LearningManager, LearningError } from "./learning.ts";
import { createLearningRoutes } from "./routes/learning.ts";
import { PASS, type RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";
import { userProfileSystemPrompt } from "./system-prompt.ts";
import { upkeepEnabled } from "./memory-upkeep.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: LearningActor = { id: "owner", role: "owner" };
const ADMIN: LearningActor = { id: "admin-1", role: "admin" };
const MEMBER: LearningActor = { id: "member-1", role: "member" };
const OTHER: LearningActor = { id: "member-2", role: "member" };

function manager(
  options: {
    now?: () => number;
    oldFacts?: () => readonly {
      id: string;
      text: string;
      botName?: string;
      at?: number;
    }[];
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "omb-learning-"));
  const file = join(dir, "learning.json");
  let now = NOW;
  const created = new LearningManager({
    file,
    now: options.now ?? (() => now),
    ...(options.oldFacts ? { oldFacts: options.oldFacts } : {}),
  });
  return {
    manager: created,
    file,
    tick: (ms = 1) => {
      now += ms;
      return now;
    },
  };
}

function input(overrides: Record<string, unknown> = {}) {
  return {
    kind: "preference",
    title: "Short replies",
    text: "Prefers short, direct answers.",
    ...overrides,
  } as Parameters<LearningManager["create"]>[1];
}

function source(type: "person" | "agent" | "correction" | "legacy" = "person") {
  return { type, at: NOW };
}

describe("learning model", () => {
  it("defaults the master switch off in one shared place and coerces stored data", () => {
    expect(defaultLearningMasterEnabled()).toBe(false);
    expect(defaultLearningStore().workspaces).toEqual({});
    expect(
      coerceLearningStore({ workspaces: { "ws-1": { memories: [] } } })
        .workspaces["ws-1"]?.enabled,
    ).toBe(false);
    expect(
      coerceLearningStore({ workspaces: { "ws-1": { enabled: true } } })
        .workspaces["ws-1"]?.enabled,
    ).toBe(true);
    expect(
      coerceLearningStore({
        workspaces: { "ws-1": { enabled: true } },
        importedLegacyIds: ["a"],
      }).importedLegacyIds,
    ).toEqual(["a"]);
  });

  it("validates fields, lengths, source and secrets", () => {
    expect(
      validateLearningInput(
        input({ title: "x".repeat(81), text: "y".repeat(501) }),
      ).ok,
    ).toBe(false);
    expect(validateLearningInput(input({ kind: "other" })).ok).toBe(false);
    const badScope = validateLearningInput(input({ scope: "organisation" }), {
      allowOrganisationScope: false,
    });
    expect(badScope.ok).toBe(false);
    if (!badScope.ok) expect(badScope.errors.scope).toContain("owner or admin");
    const secret = validateLearningInput(
      input({ text: "Here is my api_key=sk-1234567890abcdefghijklmnop" }),
    );
    expect(secret.ok).toBe(false);
    if (!secret.ok) expect(secret.errors.text).toContain("Vault");
    expect(
      validateLearningInput(input({ text: "Key lives at vault:abc-123" })).ok,
    ).toBe(true);
    expect(
      validateLearningInput(input({ source: { type: "person", at: NOW } }), {
        requireSource: true,
      }).ok,
    ).toBe(true);
    expect(validateLearningInput(input(), { requireSource: true }).ok).toBe(
      false,
    );
  });

  it("selects at most 6 notes and 1200 UTF-8 bytes including the wrapper, and nothing while off", () => {
    const store = defaultLearningStore();
    store.workspaces["default"] = {
      enabled: false,
      memories: [],
      usage: [],
      ignoredProposals: [],
    };
    expect(selectLearningMemories(store, "default").text).toBe("");
    store.workspaces["default"]!.enabled = true;
    for (let i = 0; i < 10; i++) {
      store.workspaces["default"]!.memories.push({
        id: `m-${i}`,
        workspaceId: "default",
        scope: "workspace",
        kind: "fact",
        title: `Fact ${i}`,
        text: "é".repeat(120),
        status: "active",
        enabled: true,
        source: { type: "person", at: NOW },
        createdAt: NOW + i,
        updatedAt: NOW + i,
        createdBy: "owner",
      });
    }
    const selection = selectLearningMemories(store, "default");
    expect(selection.items.length).toBeLessThanOrEqual(
      LEARNING_CONTEXT_MAX_ITEMS,
    );
    expect(selection.bytes).toBeLessThanOrEqual(LEARNING_CONTEXT_MAX_BYTES);
    expect(selection.bytes).toBe(utf8ByteLength(selection.text));
    expect(selection.tokens).toBe(Math.ceil(selection.bytes / 4));
    expect(selection.hasMore).toBe(true);
    expect(selection.memoryIds).toEqual(selection.items.map((item) => item.id));
  });
});

describe("learning manager", () => {
  it("stores local-first learning.json with one section per workspace and hard deletes cleanly", () => {
    const { manager: learning, file, tick } = manager();
    learning.setEnabled("default", true, OWNER);
    const saved = learning.create("default", input(), MEMBER, source());
    expect(saved.status).toBe("active");
    expect(saved.createdBy).toBe(MEMBER.id);
    expect(saved.enabled).toBe(true);
    const raw = JSON.parse(readFileSync(file, "utf8"));
    expect(raw.workspaces.default.enabled).toBe(true);
    expect(raw.workspaces.default.memories[0].title).toBe("Short replies");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    tick(10);
    const selection = learning.contextForTurn("default", {
      turnId: "turn-1",
      messageId: "msg-1",
      query: "short replies",
    });
    expect(selection.memoryIds).toEqual([saved.id]);
    expect(learning.state("default").usage).toHaveLength(1);
    expect(learning.state("default").usage[0]?.memoryIds).toEqual([saved.id]);
    learning.remove("default", saved.id, MEMBER);
    expect(learning.state("default").memories).toHaveLength(0);
    expect(learning.state("default").usage).toHaveLength(0);
    const stored = JSON.parse(readFileSync(file, "utf8"));
    expect(JSON.stringify(stored)).not.toContain(saved.id);
    const reloaded = new LearningManager({ file });
    expect(reloaded.state("default").memories).toHaveLength(0);
  });

  it("enforces roles: members add and edit/delete their own; owner/admin manage all and org scope", () => {
    const { manager: learning } = manager();
    learning.setEnabled("default", true, ADMIN);
    const mine = learning.create(
      "default",
      input({ title: "Mine" }),
      MEMBER,
      source(),
    );
    const other = learning.create(
      "default",
      input({ title: "Other", text: "Another member's note." }),
      OTHER,
      source(),
    );
    expect(() =>
      learning.create(
        "default",
        input({ scope: "organisation" }),
        MEMBER,
        source(),
      ),
    ).toThrow(LearningError);
    const org = learning.create(
      "default",
      input({
        title: "Org",
        text: "Whole organisation note.",
        scope: "organisation",
      }),
      OWNER,
      source(),
    );
    expect(org.scope).toBe("organisation");
    expect(() =>
      learning.update("default", other.id, { title: "Hacked" }, MEMBER),
    ).toThrow(LearningError);
    expect(() => learning.remove("default", other.id, MEMBER)).toThrow(
      LearningError,
    );
    expect(() =>
      learning.update("default", mine.id, { scope: "organisation" }, MEMBER),
    ).toThrow(LearningError);
    const edited = learning.update(
      "default",
      mine.id,
      { title: "Mine edited" },
      MEMBER,
    );
    expect(edited.title).toBe("Mine edited");
    const adminEdit = learning.update(
      "default",
      other.id,
      { title: "Admin edited" },
      ADMIN,
    );
    expect(adminEdit.title).toBe("Admin edited");
    learning.remove("default", other.id, ADMIN);
    expect(() => learning.setEnabled("default", false, MEMBER)).toThrow(
      LearningError,
    );
    expect(learning.setEnabled("default", false, OWNER).enabled).toBe(false);
  });

  it("turns corrections into active replacements and supersedes the old memory", () => {
    const { manager: learning } = manager();
    learning.setEnabled("default", true, OWNER);
    const old = learning.create(
      "default",
      input({ kind: "preference", title: "Tea", text: "Drinks tea." }),
      MEMBER,
      source(),
    );
    const fixed = learning.create(
      "default",
      input({
        title: "Tea",
        text: "Drinks coffee, not tea.",
        correctsId: old.id,
      }),
      MEMBER,
      { type: "person", at: NOW },
    );
    expect(fixed.kind).toBe("correction");
    expect(fixed.correctsId).toBe(old.id);
    expect(fixed.source.type).toBe("correction");
    const state = learning.state("default");
    expect(state.active.map((memory) => memory.id)).toEqual([fixed.id]);
    const superseded = state.memories.find((memory) => memory.id === old.id);
    expect(superseded?.status).toBe("superseded");
    expect(superseded?.supersededById).toBe(fixed.id);
    expect(learning.context("default").text).toContain("Drinks coffee");
    expect(learning.context("default").text).not.toContain("Drinks tea.");
  });

  it("caps active memories at 200 and pending proposals at 20", () => {
    const { manager: learning } = manager();
    learning.setEnabled("default", true, OWNER);
    for (let i = 0; i < LEARNING_MAX_ACTIVE; i++) {
      learning.create(
        "default",
        input({ title: `A${i}`, text: `Active memory ${i}.` }),
        OWNER,
        source(),
      );
    }
    expect(() =>
      learning.create(
        "default",
        input({ title: "Over", text: "One too many." }),
        OWNER,
        source(),
      ),
    ).toThrow(LearningError);
    for (let i = 0; i < LEARNING_MAX_PROPOSED; i++) {
      learning.propose(
        "default",
        input({ title: `P${i}`, text: `Proposal memory ${i}.` }),
        MEMBER,
        source("agent"),
      );
    }
    expect(() =>
      learning.propose(
        "default",
        input({ title: "Over", text: "One proposal too many." }),
        MEMBER,
        source("agent"),
      ),
    ).toThrow(LearningError);
    expect(learning.state("default").stats.proposed).toBe(
      LEARNING_MAX_PROPOSED,
    );
  });

  it("approves proposals, suppresses dismissed ones, and keeps proposals out of context", () => {
    const { manager: learning } = manager();
    learning.setEnabled("default", true, OWNER);
    const proposed = learning.propose(
      "default",
      input({ title: "Proposed", text: "Suggested preference." }),
      MEMBER,
      source("agent"),
    );
    expect(proposed.status).toBe("proposed");
    expect(proposed.enabled).toBe(false);
    expect(learning.context("default").text).toBe("");
    expect(() => learning.approve("default", proposed.id, MEMBER)).toThrow(
      LearningError,
    );
    const approved = learning.approve("default", proposed.id, ADMIN);
    expect(approved.status).toBe("active");
    expect(approved.approvedBy).toBe(ADMIN.id);
    expect(learning.context("default").text).toContain("Suggested preference.");
    const dismissed = learning.propose(
      "default",
      input({ title: "Dismissed", text: "Not wanted." }),
      MEMBER,
      source("agent"),
    );
    learning.dismiss("default", dismissed.id, ADMIN);
    expect(
      learning
        .state("default")
        .memories.some((memory) => memory.id === dismissed.id),
    ).toBe(false);
    expect(() =>
      learning.propose(
        "default",
        input({ title: "Dismissed", text: "Not wanted." }),
        MEMBER,
        source("agent"),
      ),
    ).toThrow(LearningError);
  });

  it("keeps the last 200 uses, skips duplicates by turn, and scrubs usage on delete", () => {
    const { manager: learning } = manager();
    learning.setEnabled("default", true, OWNER);
    const saved = learning.create(
      "default",
      input({ title: "Useful", text: "A useful memory for testing." }),
      OWNER,
      source(),
    );
    for (let i = 0; i < 205; i++) {
      learning.recordUsage("default", {
        turnId: `turn-${i}`,
        memoryIds: [saved.id],
        tokens: 20,
        at: NOW + i,
      });
    }
    learning.recordUsage("default", {
      turnId: "turn-204",
      memoryIds: [saved.id],
      tokens: 21,
      at: NOW + 999,
    });
    const state = learning.state("default");
    expect(state.usage).toHaveLength(200);
    expect(state.usage.at(-1)?.turnId).toBe("turn-204");
    expect(state.usage.at(-1)?.tokens).toBe(21);
    learning.remove("default", saved.id, OWNER);
    expect(learning.state("default").usage).toEqual([]);
  });

  it("offers old learned facts as pending proposals once, without reimporting dismissed ones", () => {
    let calls = 0;
    const facts = [
      {
        id: "old-1",
        text: "Prefers metric units.",
        botName: "Bestie",
        at: NOW - 5000,
      },
      {
        id: "old-2",
        text: "Lives in Lisbon.",
        botName: "Bestie",
        at: NOW - 4000,
      },
    ];
    const { manager: learning, file } = manager({
      oldFacts: () => {
        calls += 1;
        return facts;
      },
    });
    const state = learning.state("default");
    expect(state.enabled).toBe(false);
    expect(state.proposed).toHaveLength(2);
    expect(state.proposed[0]?.source.type).toBe("legacy");
    expect(state.proposed[0]?.source.legacyId).toBe("old-1");
    expect(state.proposed[0]?.status).toBe("proposed");
    const dismissed = state.proposed[0]!;
    learning.setEnabled("default", true, OWNER);
    learning.dismiss("default", dismissed.id, OWNER);
    const reopened = new LearningManager({ file, oldFacts: () => facts });
    expect(reopened.state("default").proposed).toHaveLength(1);
    expect(reopened.state("default").proposed[0]?.source.legacyId).toBe(
      "old-2",
    );
    expect(calls).toBe(1);
  });

  it("exports JSON for a workspace and organisation without internal paths or secrets", () => {
    const { manager: learning, file } = manager();
    learning.setEnabled("ws-a", true, OWNER);
    learning.setEnabled("ws-b", true, OWNER);
    learning.create(
      "ws-a",
      input({
        title: "A",
        text: "Workspace A preference.",
        scope: "workspace",
      }),
      OWNER,
      source(),
    );
    learning.create(
      "ws-a",
      input({
        title: "Org",
        text: "Organisation fact.",
        scope: "organisation",
      }),
      OWNER,
      source(),
    );
    learning.create(
      "ws-b",
      input({ title: "B", text: "Workspace B preference." }),
      OWNER,
      source(),
    );
    const workspaceExport = learning.exportData("ws-a");
    expect(workspaceExport.format).toBe("knowaly-learning");
    expect(workspaceExport.workspaceId).toBe("ws-a");
    expect(workspaceExport.memories).toHaveLength(2);
    expect(JSON.stringify(workspaceExport)).not.toContain(file);
    expect(JSON.stringify(workspaceExport)).not.toContain("ws-b");
    const all = learning.exportData("ws-a", { all: true });
    expect(Object.keys(all.workspaces ?? {}).sort()).toEqual(["ws-a", "ws-b"]);
    expect(JSON.stringify(all)).not.toContain(file);
  });

  it("turns old automatic Worker learning defaults off and strips old learned lines from About me", () => {
    expect(upkeepEnabled({ memoryEnabled: true })).toBe(false);
    expect(upkeepEnabled({ memoryUpkeep: false, memoryEnabled: true })).toBe(
      false,
    );
    expect(upkeepEnabled({ memoryUpkeep: true, memoryEnabled: true })).toBe(
      true,
    );
    const prompt = userProfileSystemPrompt({
      aboutMe: [
        "- Manual note the person wrote.",
        `- 2026-01-01 · learned by Bestie · Old auto fact.`,
      ].join("\n"),
    });
    expect(prompt).toContain("Manual note");
    expect(prompt).not.toContain("Old auto fact");
  });
});

describe("learning routes", () => {
  function routeSetup() {
    const { manager: learning, tick } = manager();
    const route = createLearningRoutes({
      learning: () => learning,
      now: () => NOW + 100,
    });
    const call = async (
      method: string,
      path: string,
      payload?: unknown,
      auth: RequestAuth = {
        kind: "loopback",
        scopes: ["admin", "client"],
      } as RequestAuth,
    ) => {
      const calls: Array<{ status: number; body: unknown }> = [];
      const json = ((_res: unknown, status: number, body: unknown) => {
        calls.push({ status, body });
      }) as RouteContext["json"];
      const ctx = {
        path: new URL(`http://local${path}`).pathname,
        method,
        url: new URL(`http://local${path}`),
        auth,
        json,
        readBody: async () => payload,
        res: {},
        req: {},
      } as unknown as RouteContext;
      const out = await route(ctx);
      return { out, call: calls[0] ?? null };
    };
    return { learning, call, tick };
  }

  it("reads, creates, updates, approves, exports and enforces member limits", async () => {
    const { call } = routeSetup();
    const member = {
      kind: "session",
      session: { id: "s-1" },
      scopes: [],
    } as unknown as RequestAuth;
    const initial = await call("GET", "/api/learning?workspace=default");
    expect(initial.call?.status).toBe(200);
    expect(
      (initial.call?.body as { learning: { enabled: boolean } }).learning
        .enabled,
    ).toBe(false);
    const deniedSwitch = await call(
      "PUT",
      "/api/learning/master",
      { enabled: true },
      member,
    );
    expect(deniedSwitch.call?.status).toBe(403);
    const enabled = await call("PUT", "/api/learning/master", {
      enabled: true,
    });
    expect(enabled.call?.status).toBe(200);
    const created = await call(
      "POST",
      "/api/learning?workspace=default",
      { kind: "fact", title: "Time zone", text: "Lives in UTC+2." },
      member,
    );
    expect(created.call?.status).toBe(201);
    const memory = (
      created.call?.body as { memory: { id: string; createdBy: string } }
    ).memory;
    expect(memory.createdBy).toBe("session:s-1");
    const orgDenied = await call(
      "POST",
      "/api/learning?workspace=default",
      { kind: "fact", title: "Org", text: "Org note.", scope: "organisation" },
      member,
    );
    expect(orgDenied.call?.status).toBe(403);
    const other = {
      kind: "session",
      session: { id: "s-2" },
      scopes: [],
    } as unknown as RequestAuth;
    const patchDenied = await call(
      "PATCH",
      `/api/learning/${memory.id}?workspace=default`,
      { title: "Hacked" },
      other,
    );
    expect(patchDenied.call?.status).toBe(403);
    const patched = await call(
      "PATCH",
      `/api/learning/${memory.id}?workspace=default`,
      { title: "Time zone updated" },
      member,
    );
    expect(patched.call?.status).toBe(200);
    const context = await call(
      "POST",
      "/api/learning/context?workspace=default",
      { query: "time zone", turnId: "turn-r1" },
      member,
    );
    expect(context.call?.status).toBe(200);
    expect((context.call?.body as { memoryIds: string[] }).memoryIds).toEqual([
      memory.id,
    ]);
    const exportDenied = await call(
      "GET",
      "/api/learning/export?workspace=default&all=1",
      undefined,
      member,
    );
    expect(exportDenied.call?.status).toBe(403);
    const exported = await call(
      "GET",
      "/api/learning/export?workspace=default",
    );
    expect(exported.call?.status).toBe(200);
    expect((exported.call?.body as { format: string }).format).toBe(
      "knowaly-learning",
    );
    const removed = await call(
      "DELETE",
      `/api/learning/${memory.id}?workspace=default`,
      undefined,
      member,
    );
    expect(removed.call?.status).toBe(200);
    expect(
      (removed.call?.body as { learning: { memories: unknown[] } }).learning
        .memories,
    ).toHaveLength(0);
    expect(await call("GET", "/api/other")).toMatchObject({ out: PASS });
  });

  it("turns browse-learning off and on through the shared switch", async () => {
    const { call } = routeSetup();
    const initial = await call("GET", "/api/learning?workspace=default");
    expect(
      (initial.call?.body as { learning: { browseEnabled: boolean } }).learning
        .browseEnabled,
    ).toBe(true);
    const off = await call("PUT", "/api/learning/browse?workspace=default", {
      enabled: false,
    });
    expect(off.call?.status).toBe(200);
    expect(
      (off.call?.body as { learning: { browseEnabled: boolean } }).learning
        .browseEnabled,
    ).toBe(false);
    const backOn = await call("PUT", "/api/learning/browse?workspace=default", {
      enabled: true,
    });
    expect(backOn.call?.status).toBe(200);
    expect(
      (backOn.call?.body as { learning: { browseEnabled: boolean } }).learning
        .browseEnabled,
    ).toBe(true);
  });

  it("runs the internal learning tool actions for Workers", async () => {
    const { manager: learning } = manager();
    learning.setEnabled("default", true, OWNER);
    const route = createLearningRoutes({
      learning: () => learning,
      now: () => NOW + 5,
      bot: (id) =>
        id === "bot-1" ? { id: "bot-1", name: "Bestie" } : undefined,
    });
    const callInternal = async (payload: Record<string, unknown>) => {
      const calls: Array<{ status: number; body: unknown }> = [];
      const ctx = {
        path: "/api/internal/learning-tool",
        method: "POST",
        url: new URL("http://local/api/internal/learning-tool"),
        auth: { kind: "loopback", scopes: ["client"] } as RequestAuth,
        json: ((_res: unknown, status: number, body: unknown) => {
          calls.push({ status, body });
        }) as RouteContext["json"],
        readBody: async () => payload,
        res: {},
        req: {},
      } as unknown as RouteContext;
      await route(ctx);
      return calls[0] ?? null;
    };
    const remembered = await callInternal({
      fromBotId: "bot-1",
      fromThreadId: "thread-1",
      action: "remember",
      kind: "preference",
      title: "Short updates",
      text: "Prefers short status updates.",
    });
    expect(remembered?.status).toBe(201);
    const proposed = await callInternal({
      fromBotId: "bot-1",
      fromThreadId: "thread-1",
      action: "propose",
      kind: "fact",
      title: "Uses metric",
      text: "Uses metric units by default.",
    });
    expect(proposed?.status).toBe(201);
    const found = await callInternal({
      fromBotId: "bot-1",
      fromThreadId: "thread-1",
      action: "search",
      query: "status updates",
    });
    expect(found?.status).toBe(200);
    expect((found?.body as { items: unknown[] }).items).toHaveLength(1);
    const orgDenied = await callInternal({
      fromBotId: "bot-1",
      fromThreadId: "thread-1",
      action: "remember",
      kind: "fact",
      title: "Org",
      text: "Org wide from worker.",
      scope: "organisation",
    });
    expect(orgDenied?.status).toBe(403);
    const unknownBot = await callInternal({
      fromBotId: "nope",
      fromThreadId: "t",
      action: "search",
      query: "x",
    });
    expect(unknownBot?.status).toBe(403);
  });
});
