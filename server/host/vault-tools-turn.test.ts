import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Surface } from "../../shared/wire.ts";
import type { BotRecord } from "../store.ts";
import { VaultItems } from "../vault-items.ts";
import { TEAM_READER, VaultStore } from "../vault-store.ts";
import { VAULT_DESKTOP_TYPED } from "../vault-desktop.ts";
import { createVaultToolsTurn, type VaultToolTurnDeps } from "./vault-tools-turn.ts";

const CARD_NUMBER = "4111111111111234";
const CRYPTO_SECRET = "fake seed words here";
const LOGIN_PASSWORD = "fake-login-pass";
const TOTP_KEY = "JBSWY3DPEHPK3PXP";
const CONTACT_EMAIL = "fake@example.com";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "omb-vault-turn-"));
  dirs.push(dir);
  const store = new VaultStore({ dataDir: dir, now: () => 1_000 });
  const items = new VaultItems(store);
  const bot = { id: "w1", name: "Worker" } as unknown as BotRecord;
  const turn = { botId: "w1", threadId: "t1", generation: "g1" };
  const access = { grants: [{ kind: "worker", id: "w1" }] };
  const add = (input: Parameters<VaultItems["create"]>[0]) => {
    const created = items.create(input, TEAM_READER);
    if (!created.ok) throw new Error(created.error);
    return created.item;
  };
  const card = add({ type: "card", name: "Desk card", fields: { number: CARD_NUMBER, name: "Fake Person", expiry: "12/30", cvc: "123" }, access });
  const crypto = add({
    type: "crypto", name: "Desk wallet", fields: { network: "Bitcoin", address: "bc1qfakeaddress", secret: CRYPTO_SECRET, secretKind: "seed" }, access,
  });
  const login = add({
    type: "login", name: "Work login", site: "https://example.com/login", username: "dev@example.com", password: LOGIN_PASSWORD, totp: TOTP_KEY, access,
  });
  const contact = add({
    type: "contact", name: "My contact",
    fields: { name: "Fake Person", email: CONTACT_EMAIL, phone: "555-0100", address: "1 Fake Street", company: "Fake Co" },
    extra: [{ label: "Handle", value: "@fake-handle" }], access,
  });
  let place: Surface | null = "local";
  const desktopType = vi.fn(async (_bot: BotRecord, _turn: unknown, _value: string): Promise<{ ok: boolean; text: string }> => ({ ok: true, text: VAULT_DESKTOP_TYPED }));
  const askApproval = vi.fn(async (_bot: BotRecord, _turn: unknown, _input: { title: string; detail: string }): Promise<boolean> => true);
  const remember = vi.fn();
  const fillLogin = vi.fn(async () => ({ ok: true, text: "browser login ran" }));
  const deps: VaultToolTurnDeps = {
    items,
    reader: () => TEAM_READER,
    principal: () => ({ kind: "worker", id: "w1" }),
    place: () => place,
    current: () => bot,
    builtInBrowserOn: () => true,
    target: async () => null,
    claim: () => true,
    withSecretInput: async () => ({ ok: false, text: "unused" }),
    loginInput: () => ({}) as never,
    stepContext: () => ({}) as never,
    remember,
    fillLogin,
    desktopType,
    askApproval,
  };
  const tools = createVaultToolsTurn(deps);
  return {
    store, items, bot, turn, tools, card, crypto, login, contact, desktopType, askApproval, remember, fillLogin,
    setPlace: (next: Surface | null) => { place = next; },
  };
}

describe("desktop Vault typing", () => {
  it("asks approval every time for a card on desktop, even when a browser approval is cached, and never records a desktop approval", async () => {
    const { items, bot, turn, tools, card, desktopType, askApproval } = setup();
    const principal = { kind: "worker" as const, id: "w1" };
    items.recordApproval(card.id, principal, card.updatedAt);
    expect(items.hasApproval(card.id, principal, card.updatedAt)).toBe(true);

    const first = await tools.useForTurn(bot, turn, { item: "Desk card", action: "type", field: "number" });
    expect(first).toEqual({ ok: true, text: VAULT_DESKTOP_TYPED });
    expect(first.text).not.toContain(CARD_NUMBER);
    expect(askApproval).toHaveBeenCalledTimes(1);
    expect(desktopType).toHaveBeenCalledTimes(1);
    expect(desktopType.mock.calls[0]![2]).toBe(CARD_NUMBER);
    const approval = askApproval.mock.calls[0]![2];
    expect(approval.title).toBe("Use card “Desk card”?");
    expect(approval.detail).toMatch(/cannot prove which app has focus/u);
    expect(approval.detail).toMatch(/every desktop use/u);
    expect(JSON.stringify(approval)).not.toContain(CARD_NUMBER);

    const second = await tools.useForTurn(bot, turn, { item: "Desk card", action: "type", field: "cvc" });
    expect(second.ok).toBe(true);
    expect(askApproval).toHaveBeenCalledTimes(2);
    expect(desktopType).toHaveBeenCalledTimes(2);

    askApproval.mockResolvedValueOnce(false);
    const declined = await tools.useForTurn(bot, turn, { item: "Desk card", action: "type", field: "name" });
    expect(declined).toMatchObject({ ok: false });
    expect(declined.text).toMatch(/did not approve/u);
    expect(declined.text).toMatch(/Nothing was typed/u);
    expect(declined.text).not.toContain(CARD_NUMBER);
    expect(askApproval).toHaveBeenCalledTimes(3);
    expect(desktopType).toHaveBeenCalledTimes(2);
  });

  it("asks approval every time for a crypto item on desktop, and lets a crypto secret go to the desktop only after approval", async () => {
    const { items, bot, turn, tools, crypto, desktopType, askApproval } = setup();
    const principal = { kind: "worker" as const, id: "w1" };
    expect(items.hasApproval(crypto.id, principal, crypto.updatedAt)).toBe(false);

    askApproval.mockResolvedValueOnce(true);
    const approved = await tools.useForTurn(bot, turn, { item: "Desk wallet", action: "type", field: "secret" });
    expect(approved).toEqual({ ok: true, text: VAULT_DESKTOP_TYPED });
    expect(JSON.stringify(approved)).not.toContain(CRYPTO_SECRET);
    expect(askApproval).toHaveBeenCalledTimes(1);
    expect(askApproval.mock.calls[0]![2]).toMatchObject({ title: "Use crypto item “Desk wallet”?", detail: expect.stringMatching(/every desktop use/u) });
    expect(desktopType).toHaveBeenCalledWith(bot, turn, CRYPTO_SECRET);

    askApproval.mockResolvedValueOnce(false);
    const declined = await tools.useForTurn(bot, turn, { item: "Desk wallet", action: "type", field: "address" });
    expect(declined).toMatchObject({ ok: false });
    expect(JSON.stringify(declined)).not.toContain(CRYPTO_SECRET);
    expect(askApproval).toHaveBeenCalledTimes(2);
    expect(desktopType).toHaveBeenCalledTimes(1);
    expect(items.hasApproval(crypto.id, principal, crypto.updatedAt)).toBe(false);
  });

  it("keeps the browser crypto-secret and login type refusals unchanged", async () => {
    const { bot, turn, tools, desktopType, askApproval, setPlace } = setup();
    setPlace("browser");
    const cryptoRefusal = await tools.useForTurn(bot, turn, { item: "Desk wallet", action: "type", field: "secret" });
    expect(cryptoRefusal).toEqual({ ok: false, text: "Vault never types a crypto secret or seed phrase into a web page. Use the wallet app through the computer tool with approval." });
    const loginRefusal = await tools.useForTurn(bot, turn, { item: "Work login", action: "type", field: "password" });
    expect(loginRefusal).toEqual({ ok: false, text: "Use vault_fill_login for a Login item. Vault never types a saved password or 2FA key as a single field." });
    expect(desktopType).not.toHaveBeenCalled();
    expect(askApproval).not.toHaveBeenCalled();
  });
});

describe("desktop login and contact fields", () => {
  it("types login username, password and a fresh 2FA code on desktop without approval", async () => {
    const { bot, turn, tools, desktopType, askApproval, remember } = setup();
    const username = await tools.useForTurn(bot, turn, { item: "Work login", action: "type", field: "username" });
    expect(username.ok).toBe(true);
    expect(username.text).not.toContain("dev@example.com");
    expect(desktopType).toHaveBeenLastCalledWith(bot, turn, "dev@example.com");

    const password = await tools.useForTurn(bot, turn, { item: "Work login", action: "type", field: "password" });
    expect(password.ok).toBe(true);
    expect(password.text).not.toContain(LOGIN_PASSWORD);
    expect(desktopType).toHaveBeenLastCalledWith(bot, turn, LOGIN_PASSWORD);

    const code = await tools.useForTurn(bot, turn, { item: "Work login", action: "type", field: "totp" });
    expect(code.ok).toBe(true);
    const typedCode = desktopType.mock.calls.at(-1)![2];
    expect(typedCode).toMatch(/^\d{6}$/u);
    expect(typedCode).not.toBe(TOTP_KEY);
    expect(code.text).not.toContain(typedCode);
    expect(remember).toHaveBeenCalledWith(typedCode, "code");
    expect(askApproval).not.toHaveBeenCalled();
  });

  it("types contact fields on desktop without approval, and refuses desktop form fills with the reason", async () => {
    const { bot, turn, tools, card, contact, desktopType, askApproval, setPlace } = setup();
    const email = await tools.useForTurn(bot, turn, { item: "My contact", action: "type", field: "email" });
    expect(email.ok).toBe(true);
    expect(email.text).not.toContain(CONTACT_EMAIL);
    expect(desktopType).toHaveBeenLastCalledWith(bot, turn, CONTACT_EMAIL);

    const extra = await tools.useForTurn(bot, turn, { item: "My contact", action: "type", field: "extra:Handle" });
    expect(extra.ok).toBe(true);
    expect(desktopType).toHaveBeenLastCalledWith(bot, turn, "@fake-handle");
    expect(askApproval).not.toHaveBeenCalled();

    const cardForm = await tools.useForTurn(bot, turn, { item: "Desk card", action: "card" });
    expect(cardForm.ok).toBe(false);
    expect(cardForm.text).toMatch(/cannot reliably match/u);
    expect(cardForm.text).toMatch(/wrong box/u);
    expect(cardForm.text).not.toContain(CARD_NUMBER);
    const directCard = await tools.fillCardForTurn(bot, turn, "Desk card", false);
    expect(directCard).toEqual(cardForm);
    const contactForm = await tools.useForTurn(bot, turn, { item: "My contact", action: "contact" });
    expect(contactForm.ok).toBe(false);
    expect(contactForm.text).toMatch(/cannot reliably match/u);
    expect(contactForm.text).toMatch(/wrong box/u);
    expect(card.id).not.toBe(contact.id);
    expect(desktopType).toHaveBeenCalledTimes(2);
    expect(askApproval).not.toHaveBeenCalled();

    setPlace(null);
    const elsewhere = await tools.useForTurn(bot, turn, { item: "My contact", action: "contact" });
    expect(elsewhere.text).toMatch(/only in your own browser/u);
    expect(contact.type).toBe("contact");
  });
});

describe("desktop typing result safety", () => {
  it("never returns a value echoed by the desktop typing dependency", async () => {
    const { bot, turn, tools, desktopType } = setup();
    desktopType.mockResolvedValueOnce({ ok: true, text: `typed ${CARD_NUMBER}` });
    const answer = await tools.useForTurn(bot, turn, { item: "Desk card", action: "type", field: "number" });
    expect(answer).toEqual({ ok: true, text: VAULT_DESKTOP_TYPED });
    expect(answer.text).not.toContain(CARD_NUMBER);

    desktopType.mockResolvedValueOnce({ ok: false, text: `failed ${CARD_NUMBER}` });
    const failed = await tools.useForTurn(bot, turn, { item: "Desk card", action: "type", field: "number" });
    expect(failed.ok).toBe(false);
    expect(JSON.stringify(failed)).not.toContain(CARD_NUMBER);
  });
});
