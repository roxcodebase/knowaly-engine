// Fills a card or contact form in the bot's own browser. Values travel only through the
// browser's private input relay, never through an engine eval argument or a tool result.
import { randomBytes } from "node:crypto";

import { loginPageCheck } from "../shared/logins.ts";
import type { SecretHold } from "./browser-secret-hold.ts";
import { SECRET_HOLD_MS } from "./login-fill.ts";

export interface VaultFillDeps {
  engine(args: string[]): Promise<Record<string, unknown> | null>;
  insertText(text: string): Promise<void>;
  press(key: string): Promise<void>;
}

export interface VaultFillOutcome {
  ok: boolean;
  text: string;
  held?: SecretHold;
}

interface FieldSpec {
  key: string;
  autocomplete: string[];
  hint: string;
  required?: boolean;
}

const CARD_SPECS: FieldSpec[] = [
  { key: "number", autocomplete: ["cc-number"], hint: "card ?number|cardnumber|cc-number" },
  { key: "name", autocomplete: ["cc-name"], hint: "name on card|cardholder|card holder|cc-name" },
  { key: "expiry", autocomplete: ["cc-exp"], hint: "expir|cc-exp|mm/?yy|mm/?yyyy" },
  { key: "cvc", autocomplete: ["cc-csc"], hint: "cvc|cvv|csc|security code" },
  { key: "address", autocomplete: ["street-address", "address-line1", "billing"], hint: "billing address|address" },
];

const CONTACT_SPECS: FieldSpec[] = [
  { key: "name", autocomplete: ["name"], hint: "^name$|full name|your name" },
  { key: "email", autocomplete: ["email"], hint: "e-?mail" },
  { key: "phone", autocomplete: ["tel"], hint: "phone|mobile|tel" },
  { key: "address", autocomplete: ["street-address", "address-line1"], hint: "address" },
  { key: "company", autocomplete: ["organization"], hint: "company|organi[sz]ation" },
];

const MARK = "data-omb-vault";

function focusScript(key: string): string {
  return `((key) => {
    const all = (root, selector) => { const out = Array.from(root.querySelectorAll(selector)); for (const el of root.querySelectorAll("*")) if (el.shadowRoot) out.push(...all(el.shadowRoot, selector)); return out; };
    const el = all(document, "[" + ${JSON.stringify(MARK)} + "=\\"" + key + "\\"]")[0];
    if (!el) return JSON.stringify({ ok: false });
    try { el.scrollIntoView({ block: "center" }); } catch {}
    el.focus();
    if (typeof el.value === "string") { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set; setter?.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); }
    return JSON.stringify({ ok: document.activeElement === el || (el.getRootNode && el.getRootNode().activeElement === el) });
  })(${JSON.stringify(key)})`;
}

const CHECK_SCRIPT = `(() => {
  const all = (root, selector) => { const out = Array.from(root.querySelectorAll(selector)); for (const el of root.querySelectorAll("*")) if (el.shadowRoot) out.push(...all(el.shadowRoot, selector)); return out; };
  const out = {};
  for (const el of all(document, "[" + ${JSON.stringify(MARK)} + "]")) out[el.getAttribute(${JSON.stringify(MARK)})] = typeof el.value === "string" && el.value.length > 0;
  return JSON.stringify(out);
})()`;

function clearScript(nonce: string): string {
  return `((nonce) => {
    const all = (root, selector) => { const out = Array.from(root.querySelectorAll(selector)); for (const el of root.querySelectorAll("*")) if (el.shadowRoot) out.push(...all(el.shadowRoot, selector)); return out; };
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    let cleared = 0;
    for (const el of all(document, "[" + ${JSON.stringify(MARK)} + "]")) {
      if ((el.getAttribute(${JSON.stringify(MARK)}) || "").split(":")[0] !== nonce) continue;
      if (typeof el.value === "string" && el.value) { setter?.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); cleared++; }
    }
    return JSON.stringify({ cleared });
  })(${JSON.stringify(nonce)})`;
}

function evaluated(data: Record<string, unknown> | null): Record<string, unknown> | null {
  let value: unknown = data?.result;
  for (let depth = 0; depth < 2 && typeof value === "string"; depth++) {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function findScript(nonce: string, specs: FieldSpec[]): string {
  const encoded = JSON.stringify(specs.map((spec) => ({ key: spec.key, autocomplete: spec.autocomplete, hint: spec.hint })));
  return `((nonce, specs) => {
    const all = (root, selector) => { const out = Array.from(root.querySelectorAll(selector)); for (const el of root.querySelectorAll("*")) if (el.shadowRoot) out.push(...all(el.shadowRoot, selector)); return out; };
    const visible = (el) => { if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly || el.type === "hidden") return false; const box = el.getBoundingClientRect(); if (box.width <= 0 || box.height <= 0) return false; const style = getComputedStyle(el); return style.display !== "none" && style.visibility !== "hidden"; };
    const hintOf = (el) => { const labels = el.labels ? Array.from(el.labels).map((l) => l.innerText || l.textContent || "").join(" ") : ""; const host = el.getRootNode && el.getRootNode().host; return [el.name, el.id, el.getAttribute("aria-label"), el.placeholder, el.getAttribute("autocomplete"), labels, host && host.getAttribute("aria-label"), host && host.innerText].join(" ").toLowerCase(); };
    const inputs = all(document, "input").filter(visible);
    const used = new Set();
    const found = {};
    for (const spec of specs) {
      const match = inputs.find((el) => { if (used.has(el)) return false; const tokens = (el.getAttribute("autocomplete") || "").toLowerCase().split(/\\s+/); if (spec.autocomplete.some((token) => tokens.includes(token))) return true; return new RegExp(spec.hint, "i").test(hintOf(el)); });
      if (match) { used.add(match); match.setAttribute(${JSON.stringify(MARK)}, nonce + ":" + spec.key); found[spec.key] = true; }
    }
    const buttons = all(document, "button, input[type=submit]").filter((el) => visible(el) && /^(pay|place order|submit|continue|save|send)$/i.test((el.innerText || el.value || "").trim()));
    return JSON.stringify({ href: location.href, found, submit: buttons.length > 0 });
  })(${JSON.stringify(nonce)}, ${encoded})`;
}

export async function fillVaultFields(
  kind: "card" | "contact",
  values: Record<string, string>,
  options: { submit?: boolean },
  deps: VaultFillDeps,
): Promise<VaultFillOutcome> {
  const page = await deps.engine(["get", "url"]);
  const pageUrl = typeof page?.url === "string" ? page.url : "";
  const check = loginPageCheck(pageUrl);
  if (!check.ok) {
    return { ok: false, text: check.reason === "insecure" ? `This page (${check.pageHost}) is not secure (http, not https). Vault only fills https pages, or http on this computer.` : "The current page is not a web page Vault can fill. Open the form first." };
  }
  const base = kind === "card" ? CARD_SPECS : CONTACT_SPECS;
  const specs = base.filter((spec) => typeof values[spec.key] === "string" && values[spec.key]!.length > 0 && (spec.key !== "address" || values.address !== undefined));
  if (!specs.length) return { ok: false, text: `There are no ${kind} fields to fill on this page.` };
  const nonce = randomBytes(8).toString("hex");
  const found = evaluated(await deps.engine(["eval", findScript(nonce, specs)]));
  if (!found || typeof found.href !== "string") return { ok: false, text: "The browser did not answer. Open the form again." };
  if (loginPageCheck(found.href).ok === false) return { ok: false, text: "The page moved before Vault filled it." };
  const present = (found.found ?? {}) as Record<string, unknown>;
  const ready = specs.filter((spec) => present[spec.key] === true);
  if (!ready.length) {
    return { ok: false, text: `No ${kind} form fields were found on ${check.pageHost}.${kind === "card" && !specs.some((spec) => spec.key === "number") ? " Name a card item with a number." : ""}` };
  }
  const clear = async (): Promise<void> => { await deps.engine(["eval", clearScript(nonce)]).catch(() => null); };
  const filled: string[] = [];
  let failed: string | null = null;
  for (const spec of ready) {
    if (typeof values[spec.key] !== "string" || !values[spec.key]) continue;
    const focus = evaluated(await deps.engine(["eval", focusScript(nonce + ":" + spec.key)]));
    if (!focus || focus.ok !== true) { failed = spec.key; break; }
    await deps.insertText(values[spec.key]!);
    filled.push(spec.key);
  }
  const checked = evaluated(await deps.engine(["eval", CHECK_SCRIPT]));
  const expected = ready.filter((spec) => values[spec.key]);
  const actually = expected.filter((spec) => checked && checked[spec.key] === true);
  if (failed || actually.length < expected.length) {
    await clear();
    return { ok: false, text: `Could not fill the ${kind} form on ${check.pageHost}. The page changed or did not take the typing.` };
  }
  if (options.submit === true) {
    await deps.press("Enter");
    await clear();
    return { ok: true, text: `Filled and submitted the ${kind} form on ${check.pageHost}. Check the page. You never see the values.` };
  }
  return {
    ok: true,
    text: `Filled the ${kind} form on ${check.pageHost}.${kind === "card" ? " Nothing was submitted; confirm the checkout before paying." : " Nothing was submitted."} The fields are cleared in 60 seconds. You never see the values; do not read them back.`,
    held: { url: pageUrl, ms: SECRET_HOLD_MS, clear, opaque: true },
  };
}

/** Types one Vault value into the field the browser already has focused. */
export async function typeFocusedVaultValue(value: string, deps: Pick<VaultFillDeps, "engine" | "insertText">): Promise<VaultFillOutcome> {
  const page = await deps.engine(["get", "url"]);
  const pageUrl = typeof page?.url === "string" ? page.url : "";
  const check = loginPageCheck(pageUrl);
  if (!check.ok) return { ok: false, text: "The current page is not a secure page Vault can type into." };
  const focus = evaluated(await deps.engine(["eval", "(() => { const el = document.activeElement; return JSON.stringify({ ok: Boolean(el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && !el.readOnly && !el.disabled) }); })()"]));
  if (!focus || focus.ok !== true) return { ok: false, text: "No text field has focus. Click the field first, then call vault_use again." };
  await deps.insertText(value);
  return { ok: true, text: `Typed the Vault value into the focused field on ${check.pageHost}. The value is cleared from the page in 60 seconds. You never see it; do not read it back.`, held: { url: pageUrl, ms: SECRET_HOLD_MS, opaque: true } };
}
