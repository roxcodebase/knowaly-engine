import { describe, expect, it, vi } from "vitest";

import { fillVaultFields, typeFocusedVaultValue, type VaultFillDeps } from "./vault-fill.ts";

const CARD = {
  number: "4111111111111234",
  name: "Fake Person",
  expiry: "12/30",
  cvc: "123",
  address: "1 Fake Street",
};

function cardDeps(options: { url?: string; found?: Record<string, boolean>; check?: Record<string, boolean>; focusOk?: boolean } = {}) {
  const typed: string[] = [];
  const pressed: string[] = [];
  const scripts: string[] = [];
  const deps: VaultFillDeps = {
    engine: vi.fn(async (args: string[]) => {
      if (args[0] === "get" && args[1] === "url") return { url: options.url ?? "https://shop.example/checkout" };
      const script = args[1] ?? "";
      scripts.push(script);
      if (script.includes("location.href")) {
        return { result: JSON.stringify({ href: options.url ?? "https://shop.example/checkout", found: options.found ?? { number: true, name: true, expiry: true, cvc: true, address: true }, submit: true }) };
      }
      if (script.includes("scrollIntoView")) return { result: JSON.stringify({ ok: options.focusOk ?? true }) };
      if (script.includes("out[el.getAttribute")) {
        const check = options.check ?? { number: true, name: true, expiry: true, cvc: true, address: true };
        return { result: JSON.stringify(check) };
      }
      return { result: JSON.stringify({ cleared: 1 }) };
    }),
    insertText: vi.fn(async (text: string) => { typed.push(text); }),
    press: vi.fn(async (key: string) => { pressed.push(key); }),
  };
  return { deps, typed, pressed, scripts };
}

describe("filling a Card in the browser", () => {
  it("types the values through the private input relay, returns fixed text, and leaves an opaque hold", async () => {
    const { deps, typed, pressed, scripts } = cardDeps();
    const outcome = await fillVaultFields("card", CARD, {}, deps);
    expect(outcome.ok).toBe(true);
    expect(typed).toEqual([CARD.number, CARD.name, CARD.expiry, CARD.cvc, CARD.address]);
    expect(pressed).toEqual([]);
    for (const value of Object.values(CARD)) {
      expect(outcome.text).not.toContain(value);
      for (const script of scripts) expect(script).not.toContain(value);
    }
    expect(outcome.text).toContain("shop.example");
    expect(outcome.text).toMatch(/Nothing was submitted/u);
    expect(outcome.held).toMatchObject({ url: "https://shop.example/checkout", opaque: true });
    await outcome.held?.clear?.();
    expect(scripts.at(-1)).toContain("cleared");
  });

  it("submits only when asked, then clears the fields and leaves no hold", async () => {
    const { deps, pressed, scripts } = cardDeps();
    const outcome = await fillVaultFields("card", CARD, { submit: true }, deps);
    expect(outcome.ok).toBe(true);
    expect(pressed).toEqual(["Enter"]);
    expect(outcome.held).toBeUndefined();
    expect(scripts.at(-1)).toContain("cleared");
    expect(outcome.text).toMatch(/submitted/u);
  });

  it("refuses an insecure page and never types", async () => {
    const { deps, typed } = cardDeps({ url: "http://shop.example/checkout" });
    const outcome = await fillVaultFields("card", CARD, {}, deps);
    expect(outcome.ok).toBe(false);
    expect(outcome.text).toMatch(/not secure/u);
    expect(typed).toEqual([]);
    expect(outcome.held).toBeUndefined();
  });

  it("clears what it typed and fails when the page did not take a value", async () => {
    const { deps, scripts } = cardDeps({ check: { number: true, name: false, expiry: true, cvc: true, address: true } });
    const outcome = await fillVaultFields("card", CARD, {}, deps);
    expect(outcome.ok).toBe(false);
    expect(outcome.held).toBeUndefined();
    expect(scripts.at(-1)).toContain("cleared");
    expect(outcome.text).not.toContain(CARD.number);
  });

  it("types one value into the focused field and holds reads on that page", async () => {
    const deps: Pick<VaultFillDeps, "engine" | "insertText"> = {
      engine: vi.fn(async (args: string[]) => {
        if (args[0] === "get" && args[1] === "url") return { url: "https://shop.example/form" };
        return { result: JSON.stringify({ ok: true }) };
      }),
      insertText: vi.fn(async () => undefined),
    };
    const outcome = await typeFocusedVaultValue(CARD.cvc, deps);
    expect(outcome.ok).toBe(true);
    expect(deps.insertText).toHaveBeenCalledWith(CARD.cvc);
    expect(outcome.held).toMatchObject({ opaque: true });
    expect(outcome.text).not.toContain(CARD.cvc);
  });
});
