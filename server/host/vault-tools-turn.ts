// Vault tools for one turn. Every fill runs as one server-side browser action; tool answers use
// fixed text only and never include a Vault value.
import type { Surface } from "../../shared/wire.ts";
import { VAULT_LOCKED_MESSAGE, type VaultItemSummary } from "../../shared/vault.ts";
import { accessAllows, type VaultPrincipal } from "../../shared/vault-access.ts";
import { BROWSER_CONTROL_REFUSAL } from "../browser-runtime.ts";
import type { StepContext } from "../browser-steps.ts";
import type { LoginBrowserInput } from "../login-fill.ts";
import { redactSecretsInText } from "../redact.ts";
import type { BotRecord } from "../store.ts";
import { TEAM_READER, VaultLockedError, type VaultReader } from "../vault-store.ts";
import type { VaultItems } from "../vault-items.ts";
import { fillVaultFields, typeFocusedVaultValue, type VaultFillOutcome } from "../vault-fill.ts";
import { totpCode } from "../totp.ts";
import { VAULT_DESKTOP_TYPED, VAULT_DESKTOP_TYPE_FAILED } from "../vault-desktop.ts";

type Spec = { command: string; env: Record<string, string> };
type Turn = { botId: string; threadId: string; generation: string };
type Answer = { ok: boolean; text: string };

export interface VaultToolTurnDeps {
  items: VaultItems;
  reader?(bot: BotRecord, turn: Turn): VaultReader;
  principal?(bot: BotRecord): VaultPrincipal;
  place(bot: BotRecord, threadId: string): Surface | null;
  current(bot: BotRecord, threadId: string): BotRecord;
  builtInBrowserOn(): boolean;
  target(bot: BotRecord, threadId: string): Promise<{ session: string; spec: Spec; env: NodeJS.ProcessEnv } | null>;
  claim(turn: Turn, resource: string): boolean;
  withSecretInput(session: string, spec: Spec, fill: () => Promise<VaultFillOutcome>, ctx: StepContext): Promise<VaultFillOutcome>;
  loginInput(session: string, spec: Spec, env: NodeJS.ProcessEnv): LoginBrowserInput;
  stepContext(bot: BotRecord, turn: Turn): StepContext;
  remember(value: string, kind: "password" | "code"): void;
  fillLogin(bot: BotRecord, turn: Turn, username: unknown, submit: unknown, email?: unknown, name?: unknown): Promise<Answer>;
  desktopType?(bot: BotRecord, turn: Turn, value: string): Promise<Answer>;
  askApproval?(bot: BotRecord, turn: Turn, input: { title: string; detail: string }): Promise<boolean>;
}

const onlyInBrowser = "Vault fills saved cards and contact details only in your own browser, the one your browser tools drive, where it can check the page is https. Call request_sign_in on a screen instead.";
const desktopCardFormRefusal = "Vault did not fill the card form on the desktop: it cannot reliably match a card's fields to the labels or order of a desktop app, so it will not guess and risk putting the card number in the wrong box. Click the right field and use vault_use action type for one field at a time, or call request_sign_in for the person to fill it.";
const desktopContactFormRefusal = "Vault did not fill the contact form on the desktop: it cannot reliably match a contact's fields to the labels or order of a desktop app, so it will not guess and risk putting a detail in the wrong box. Click the right field and use vault_use action type for one field at a time, or call request_sign_in for the person to fill it.";
const desktopUnavailable = "Vault cannot type on this desktop right now because no computer is available for this turn. Choose a computer or the browser, then try again.";
const isDesktopPlace = (place: Surface | null): boolean => place === "local" || place === "vm" || place === "cloud";

function answer(outcome: Answer): Answer { return { ok: outcome.ok, text: outcome.text }; }

export function createVaultToolsTurn(deps: VaultToolTurnDeps) {
  const readerOf = (bot: BotRecord, turn: Turn): VaultReader => deps.reader?.(bot, turn) ?? TEAM_READER;
  const principalOf = (bot: BotRecord): VaultPrincipal => deps.principal?.(bot) ?? { kind: "worker", id: bot.id };

  async function listForTurn(bot: BotRecord, turn: Turn, args: Record<string, unknown>): Promise<{ ok: boolean; text: string; items?: Array<{ name: string; type: string; tags: string[] }> }> {
    try {
      const reader = readerOf(bot, turn);
      const principal = principalOf(bot);
      const type = typeof args.type === "string" ? args.type : undefined;
      const tag = typeof args.tag === "string" ? args.tag.trim().toLowerCase() : undefined;
      const items = deps.items.list(reader)
        .filter((item) => accessAllows(item.access, principal))
        .filter((item) => !type || item.type === type)
        .filter((item) => !tag || item.tags.some((one) => one.toLowerCase() === tag))
        .map((item) => ({ name: item.name, type: item.type, tags: item.tags }));
      return { ok: true, items, text: JSON.stringify(items) };
    } catch (error) {
      if (error instanceof VaultLockedError) return { ok: false, text: VAULT_LOCKED_MESSAGE };
      throw error;
    }
  }

  function chooseCard(bot: BotRecord, turn: Turn, rawName: unknown, rawKind: "card"): { ok: true; item: VaultItemSummary } | { ok: false; text: string } {
    const reader = readerOf(bot, turn);
    const principal = principalOf(bot);
    const name = typeof rawName === "string" ? rawName.trim() : "";
    try {
      if (name) {
        const found = deps.items.allowedByName(name, principal, reader, [rawKind]);
        return found.ok ? { ok: true, item: found.item } : { ok: false, text: found.error };
      }
      const cards = deps.items.list(reader).filter((item) => item.type === rawKind && accessAllows(item.access, principal));
      if (!cards.length) return { ok: false, text: "No Card Vault item you may use. Ask the person to add one and add you to its who-can-use list." };
      if (cards.length > 1) return { ok: false, text: `There are ${cards.length} cards you may use: ${cards.map((c) => c.name).join(", ")}. Call vault_fill_card with the name of the one to use.` };
      return { ok: true, item: cards[0]! };
    } catch (error) {
      if (error instanceof VaultLockedError) return { ok: false, text: VAULT_LOCKED_MESSAGE };
      throw error;
    }
  }

  async function approveIfNeeded(bot: BotRecord, turn: Turn, item: VaultItemSummary, detail: string): Promise<{ ok: true } | { ok: false; text: string }> {
    const principal = principalOf(bot);
    if (deps.items.hasApproval(item.id, principal, item.updatedAt)) return { ok: true };
    if (!deps.askApproval) return { ok: false, text: `Using the ${item.type === "card" ? "card" : "crypto"} item ${JSON.stringify(item.name)} needs the person's approval before its first use, but approval is not available here.` };
    const approved = await deps.askApproval(bot, turn, {
      title: item.type === "card" ? `Use card “${item.name}”?` : `Use crypto item “${item.name}”?`,
      detail: `${detail} This caller has not used this item before. The card contains no numbers, addresses or codes.`,
    });
    return approved ? { ok: true } : { ok: false, text: "The person did not approve this use. Nothing was typed." };
  }

  async function browserFill(
    bot: BotRecord, turn: Turn,
    item: VaultItemSummary,
    kind: "card" | "contact" | "type",
    values: Record<string, string>,
    options: { submit?: boolean; field?: string; approval?: boolean },
  ): Promise<Answer> {
    const threadId = turn.threadId;
    const place = deps.place(bot, threadId);
    if (place !== "browser") {
      if (isDesktopPlace(place)) {
        if (kind === "card") return { ok: false, text: desktopCardFormRefusal };
        if (kind === "contact") return { ok: false, text: desktopContactFormRefusal };
      }
      return { ok: false, text: onlyInBrowser };
    }
    const current = deps.current(bot, threadId);
    if (current.browser === false || current.computer === "off" || !deps.builtInBrowserOn()) {
      return { ok: false, text: "The built-in browser is off for you here, so Vault has nothing to fill." };
    }
    const browser = await deps.target(current, threadId);
    if (!browser) return { ok: false, text: "The browser is not available on this computer right now. Call request_sign_in instead." };
    const { session, spec, env } = browser;
    if (!deps.claim(turn, `browser:${session}`)) return { ok: false, text: "Another conversation is using this browser. Wait until it finishes, then try again." };
    if (options.approval) {
      const approved = await approveIfNeeded(bot, turn, item, `The caller asked to use it on the page open in the browser.`);
      if (!approved.ok) return { ok: false, text: approved.text };
    }
    const secrets = Object.values(values).filter((v) => typeof v === "string" && v.length >= 4);
    for (const value of secrets) deps.remember(value, "password");
    try {
      const outcome = await deps.withSecretInput(session, spec, () => {
        if (kind === "type") {
          const value = Object.values(values)[0];
          return value ? typeFocusedVaultValue(value, deps.loginInput(session, spec, env)) : Promise.resolve({ ok: false, text: "The chosen field is empty." });
        }
        return fillVaultFields(kind, values, { submit: options.submit === true }, deps.loginInput(session, spec, env));
      }, deps.stepContext(current, turn));
      if (outcome.ok) {
        deps.items.store.touchItem(item.id);
        if (options.approval && (item.type === "card" || item.type === "crypto")) deps.items.recordApproval(item.id, principalOf(bot), item.updatedAt);
      }
      return answer({ ok: outcome.ok, text: outcome.text });
    } catch (error) {
      if (error instanceof VaultLockedError) return { ok: false, text: VAULT_LOCKED_MESSAGE };
      if (error instanceof Error && error.message === BROWSER_CONTROL_REFUSAL) {
        return { ok: false, text: "The person is using this browser right now. Wait for them to hand it back, then try again." };
      }
      const reason = error instanceof Error ? error.message : String(error);
      return { ok: false, text: `Could not fill from the Vault: ${redactSecretsInText(reason, bot.id)}` };
    }
  }

  async function desktopTypeForTurn(
    bot: BotRecord, turn: Turn, item: VaultItemSummary, value: string,
    options: { secretKind: "password" | "code"; needsApproval: boolean },
  ): Promise<Answer> {
    if (!deps.desktopType) return { ok: false, text: desktopUnavailable };
    if (options.needsApproval) {
      if (!deps.askApproval) {
        return { ok: false, text: `Using the ${item.type === "card" ? "card" : "crypto"} item ${JSON.stringify(item.name)} on a desktop app needs the person's approval every time, but approval is not available here.` };
      }
      // Desktop card and crypto uses ask every time, even after a browser approval was cached.
      const approved = await deps.askApproval(bot, turn, {
        title: item.type === "card" ? `Use card “${item.name}”?` : `Use crypto item “${item.name}”?`,
        detail: `The caller asked to type a field into the focused field of a desktop app. The server cannot prove which app has focus, so every desktop use of this item needs approval. ${item.type === "card" ? "The card contains no numbers, addresses or codes." : "The crypto item contains no secrets, seed phrase or private key."}`,
      });
      if (!approved) return { ok: false, text: "The person did not approve this use. Nothing was typed." };
    }
    deps.remember(value, options.secretKind);
    const outcome = await deps.desktopType(bot, turn, value);
    const leaked = value.length >= 4 && outcome.text.includes(value);
    if (!outcome.ok) return { ok: false, text: leaked ? VAULT_DESKTOP_TYPE_FAILED : outcome.text };
    deps.items.store.touchItem(item.id);
    return { ok: true, text: leaked ? VAULT_DESKTOP_TYPED : outcome.text };
  }

  async function loginForTurn(bot: BotRecord, turn: Turn, rawName: unknown, rawUsername: unknown, rawSubmit: unknown, rawEmail?: unknown): Promise<Answer> {
    const name = typeof rawName === "string" ? rawName.trim() : "";
    if (!name) return { ok: false, text: "vault_fill_login needs the Vault Login item name. Call vault_list first." };
    try {
      const found = deps.items.allowedByName(name, principalOf(bot), readerOf(bot, turn), ["login"]);
      if (!found.ok) return { ok: false, text: found.error };
      return deps.fillLogin(bot, turn, rawUsername, rawSubmit, rawEmail, found.item.name);
    } catch (error) {
      if (error instanceof VaultLockedError) return { ok: false, text: VAULT_LOCKED_MESSAGE };
      throw error;
    }
  }

  async function fillCardForTurn(bot: BotRecord, turn: Turn, rawName: unknown, rawSubmit: unknown, rawFillAddress?: unknown): Promise<Answer> {
    let chosen: ReturnType<typeof chooseCard>;
    try { chosen = chooseCard(bot, turn, rawName, "card"); } catch (error) {
      if (error instanceof VaultLockedError) return { ok: false, text: VAULT_LOCKED_MESSAGE };
      throw error;
    }
    if (!chosen.ok) return { ok: false, text: chosen.text };
    const item = chosen.item;
    try {
      const values = deps.items.valuesFor(item, readerOf(bot, turn));
      if (!values) return { ok: false, text: "That card could not be read from the Vault." };
      const fields = { ...values.fields };
      if (rawFillAddress === false) delete fields.address;
      const picked: Record<string, string> = {};
      for (const key of ["number", "name", "expiry", "cvc", "address"]) if (fields[key]) picked[key] = fields[key]!;
      if (!picked.number) return { ok: false, text: "That card has no number saved." };
      return await browserFill(bot, turn, item, "card", picked, { submit: rawSubmit === true, approval: true });
    } catch (error) {
      if (error instanceof VaultLockedError) return { ok: false, text: VAULT_LOCKED_MESSAGE };
      throw error;
    }
  }

  async function useForTurn(bot: BotRecord, turn: Turn, args: Record<string, unknown>): Promise<Answer> {
    const name = typeof args.item === "string" ? args.item.trim() : "";
    const action = typeof args.action === "string" ? args.action : "";
    if (!name) return { ok: false, text: "vault_use needs an item name. Call vault_list first." };
    if (!["login", "card", "contact", "type"].includes(action)) return { ok: false, text: "vault_use action must be login, card, contact or type." };
    const reader = readerOf(bot, turn);
    const principal = principalOf(bot);
    let item: VaultItemSummary;
    try {
      const found = deps.items.allowedByName(name, principal, reader, action === "login" ? ["login"] : action === "card" ? ["card"] : action === "contact" ? ["contact"] : undefined);
      if (!found.ok) return { ok: false, text: found.error };
      item = found.item;
    } catch (error) {
      if (error instanceof VaultLockedError) return { ok: false, text: VAULT_LOCKED_MESSAGE };
      throw error;
    }
    if (action === "login") return deps.fillLogin(bot, turn, args.username, args.submit, args.email, item.name);
    if (action === "card") return fillCardForTurn(bot, turn, item.name, args.submit, args.fillAddress);
    try {
      const values = deps.items.valuesFor(item, reader);
      if (!values) return { ok: false, text: "That item could not be read from the Vault." };
      if (action === "contact") {
        if (item.type !== "contact") return { ok: false, text: "That item is not a Contact item." };
        const picked: Record<string, string> = {};
        for (const key of ["name", "email", "phone", "address", "company"]) if (values.fields[key]) picked[key] = values.fields[key]!;
        return browserFill(bot, turn, item, "contact", picked, { submit: args.submit === true });
      }
      const field = typeof args.field === "string" ? args.field.trim() : "";
      if (!field) return { ok: false, text: "vault_use with action type needs field: the name of the field to type." };
      const place = deps.place(bot, turn.threadId);
      const desktop = isDesktopPlace(place);
      if (item.type === "login" && !desktop) return { ok: false, text: "Use vault_fill_login for a Login item. Vault never types a saved password or 2FA key as a single field." };
      if (item.type === "crypto" && !desktop && (field === "secret" || field.startsWith("extra:"))) {
        return { ok: false, text: "Vault never types a crypto secret or seed phrase into a web page. Use the wallet app through the computer tool with approval." };
      }
      let value: string | undefined;
      let secretKind: "password" | "code" = "password";
      if (desktop && item.type === "login" && field === "totp") {
        const login = deps.items.store.get(item.id);
        if (login?.totp) { value = totpCode(login.totp); secretKind = "code"; }
      } else if (field.startsWith("extra:")) {
        const label = field.slice(6).toLowerCase();
        value = values.extra.find((one) => one.label.toLowerCase() === label)?.value;
      } else {
        value = values.fields[field];
      }
      if (!value) return { ok: false, text: `That item has no filled field named ${JSON.stringify(field)}.` };
      if (desktop) {
        return desktopTypeForTurn(bot, turn, item, value, { secretKind, needsApproval: item.type === "card" || item.type === "crypto" });
      }
      return browserFill(bot, turn, item, "type", { [field]: value }, { approval: item.type === "card" || (item.type === "crypto" && field === "address") });
    } catch (error) {
      if (error instanceof VaultLockedError) return { ok: false, text: VAULT_LOCKED_MESSAGE };
      throw error;
    }
  }

  return { listForTurn, fillCardForTurn, useForTurn, loginForTurn };
}
