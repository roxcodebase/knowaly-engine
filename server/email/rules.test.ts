import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { EmailRulesStore, normalizeRecipient, ruleAllows } from "./rules.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("Worker email recipient allowlists", () => {
  it("normalizes whole addresses and @domain patterns, and refuses anything else", () => {
    expect(normalizeRecipient(" Ada <ADA@Shop.Example> ")).toBe("ada@shop.example");
    expect(normalizeRecipient("@Shop.Example")).toBe("@shop.example");
    expect([normalizeRecipient("not-an-address"), normalizeRecipient("@"), normalizeRecipient("a@b"), normalizeRecipient("a b@c.example")]).toEqual([null, null, null, null]);
  });

  it("allows a message only when every recipient is a listed address or under a listed domain", () => {
    const rule = { recipients: ["ada@shop.example", "@team.example"] };
    expect(ruleAllows(rule, ["Ada <ada@shop.example>", "bob@team.example"])).toBe(true);
    expect(ruleAllows(rule, ["ada@shop.example", "bob@other.example"])).toBe(false);
    expect(ruleAllows(rule, ["@team.example"])).toBe(false);
    expect(ruleAllows(rule, [])).toBe(false);
    expect(ruleAllows(null, ["ada@shop.example"])).toBe(false);
  });

  it("saves per-Worker rules, replaces them, and clears a Worker with an empty list", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "omb-mail-rules-")); dirs.push(dataDir);
    const rules = new EmailRulesStore(dataDir, () => 1234);
    expect(rules.set("b1", ["ADA@shop.example", "ada@shop.example", "@team.example", "bad"]).recipients).toEqual(["ada@shop.example", "@team.example"]);
    expect(rules.allows("b1", ["ada@shop.example"])).toBe(true);
    expect(rules.allows("b2", ["ada@shop.example"])).toBe(false);
    const reopened = new EmailRulesStore(dataDir);
    expect(reopened.list()).toEqual([{ botId: "b1", recipients: ["ada@shop.example", "@team.example"], updatedAt: 1234 }]);
    expect(reopened.set("b1", []).recipients).toEqual([]);
    expect(new EmailRulesStore(dataDir).list()).toEqual([]);
  });
});
