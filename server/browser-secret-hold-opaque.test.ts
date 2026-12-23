import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SecretHolds } from "./browser-secret-hold.ts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const at = (url: string) => async () => url;

describe("an opaque Vault fill hold", () => {
  it("blocks page reads while the filled card is on the page, then releases after the fields clear", async () => {
    const clear = vi.fn(async () => undefined);
    const holds = new SecretHolds(async (_session, run) => { await run(); return true; });
    holds.hold("s", { url: "https://shop.example/checkout", ms: 60_000, clear, opaque: true });
    expect(await holds.refuses("s", at("https://shop.example/checkout"))).toBe(true);
    expect(await holds.refusesRead("s", at("https://shop.example/checkout"))).toBe(true);
    expect(await holds.refusesRead("s", at("https://shop.example/elsewhere"))).toBe(false);
    expect(await holds.refusesRead("other", at("https://shop.example/checkout"))).toBe(false);

    await vi.advanceTimersByTimeAsync(59_000);
    expect(await holds.refusesRead("s", at("https://shop.example/checkout"))).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(clear).toHaveBeenCalledOnce();
    expect(await holds.refusesRead("s", at("https://shop.example/checkout"))).toBe(false);
    expect(await holds.refuses("s", at("https://shop.example/checkout"))).toBe(false);
  });

  it("keeps blocking reads if the clear could not run, but lets the hold end when the page moves", async () => {
    let ready = false;
    const holds = new SecretHolds(async (_session, run) => { if (!ready) return false; await run(); return true; });
    holds.hold("s", { url: "https://shop.example/checkout", ms: 60_000, clear: async () => undefined, opaque: true });
    await vi.advanceTimersByTimeAsync(60_000);
    // The clear did not run, so the hold stays on the page that holds the card.
    expect(await holds.refusesRead("s", at("https://shop.example/checkout"))).toBe(true);
    expect(await holds.refusesRead("s", at("https://shop.example/receipt"))).toBe(false);
    expect(await holds.refusesRead("s", at(""))).toBe(true);
    ready = true;
  });

  it("never treats a normal login hold as opaque: snapshots stay allowed there", async () => {
    const holds = new SecretHolds(async () => true);
    holds.hold("s", { url: "https://example.com/login", ms: 60_000 });
    expect(await holds.refuses("s", at("https://example.com/login"))).toBe(true);
    expect(await holds.refusesRead("s", at("https://example.com/login"))).toBe(false);
  });

  it("keeps a per-tab opaque hold off other tabs", async () => {
    const holds = new SecretHolds(async () => true);
    holds.hold("s", { url: "https://shop.example/checkout", ms: 60_000, tab: "T1", opaque: true });
    expect(await holds.refusesRead("s", at("https://shop.example/checkout"), "T1")).toBe(true);
    expect(await holds.refusesRead("s", at("https://shop.example/checkout"), "T2")).toBe(false);
  });
});
