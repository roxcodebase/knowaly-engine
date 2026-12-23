// Vault items over the existing sealed store: Login rows stay logins; Card, Contact,
// API key and Crypto are new item rows. No summary or answer carries a field value.
import { LOGIN_FIELD_MAX, loginPlace, normalizeLoginHost, type LoginSummary } from "../shared/logins.ts";
import {
  VAULT_ITEM_FIELD_MAX_BYTES, VAULT_ITEM_NAME_MAX, VAULT_ITEM_NOTE_MAX, VAULT_ITEM_TAGS_MAX,
  VAULT_ITEM_TAG_MAX, VAULT_ITEM_TYPES, VAULT_SENSITIVE_KEYS, VAULT_TYPE_FIELDS, vaultNameKey,
  type VaultItemKind, type VaultItemSummary, type VaultItemType,
} from "../shared/vault.ts";
import { accessAllows, accessFromBots, botsFromAccess, itemAccess, parseVaultAccess, principalKey, type VaultPrincipal } from "../shared/vault-access.ts";
import { parseTotpKey } from "./totp.ts";
import { TEAM_READER, VaultLockedError, type VaultReader, type VaultStore } from "./vault-store.ts";

export const VAULT_ITEM_ERRORS = {
  name: `Give the item a name of at most ${VAULT_ITEM_NAME_MAX} characters.`,
  type: "Choose Login, Card, Contact, API key or Crypto.",
  tags: `Use at most ${VAULT_ITEM_TAGS_MAX} tags, each at most ${VAULT_ITEM_TAG_MAX} characters.`,
  note: `Keep the note to at most ${VAULT_ITEM_NOTE_MAX} characters.`,
  field: `Each field can be at most ${VAULT_ITEM_FIELD_MAX_BYTES} bytes.`,
  required: "Fill in the required fields for this item type.",
  access: "Choose who may use this item.",
  exists: "An item with that name already exists.",
  notFound: "No such Vault item.",
} as const;

export interface VaultItemInput {
  type: VaultItemKind;
  name?: string;
  tags?: unknown;
  note?: unknown;
  access?: unknown;
  fields?: Record<string, unknown>;
  extra?: unknown;
  /** Login fields. */
  username?: string;
  password?: string;
  site?: string;
  totp?: string | null;
  exactHost?: boolean;
  source?: "settings" | "import";
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? [...value].map((ch) => (ch.charCodeAt(0) < 0x20 && ch !== "\n" && ch !== "\t" || ch === "\u007f" ? " " : ch)).join("").slice(0, max).trim() : "";
}

function cleanTags(raw: unknown): Parsed<string[]> {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > VAULT_ITEM_TAGS_MAX) return { ok: false, error: VAULT_ITEM_ERRORS.tags };
  const tags: string[] = [];
  for (const one of raw) {
    if (typeof one !== "string") return { ok: false, error: VAULT_ITEM_ERRORS.tags };
    const tag = cleanText(one, VAULT_ITEM_TAG_MAX + 1);
    if (!tag || tag.length > VAULT_ITEM_TAG_MAX) return { ok: false, error: VAULT_ITEM_ERRORS.tags };
    if (!tags.some((seen) => seen.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  }
  return { ok: true, value: tags };
}

function cleanNote(raw: unknown): Parsed<string> {
  if (raw === undefined || raw === null) return { ok: true, value: "" };
  if (typeof raw !== "string") return { ok: false, error: VAULT_ITEM_ERRORS.note };
  const note = raw.replaceAll(String.fromCharCode(0), "").trim();
  return note.length <= VAULT_ITEM_NOTE_MAX ? { ok: true, value: note } : { ok: false, error: VAULT_ITEM_ERRORS.note };
}

function cleanExtra(raw: unknown): Parsed<Array<{ label: string; value: string }>> {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > 50) return { ok: false, error: "Extra fields must be a list of at most 50 fields." };
  const extra: Array<{ label: string; value: string }> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { ok: false, error: "Extra fields need a label and a value." };
    const item = entry as Record<string, unknown>;
    const label = cleanText(item.label, 80);
    const value = typeof item.value === "string" ? item.value : "";
    if (!label || Buffer.byteLength(value) > VAULT_ITEM_FIELD_MAX_BYTES) return { ok: false, error: VAULT_ITEM_ERRORS.field };
    if (extra.some((one) => one.label.toLowerCase() === label.toLowerCase())) return { ok: false, error: "Each extra field needs a different label." };
    extra.push({ label, value });
  }
  return { ok: true, value: extra };
}

function cleanFields(type: VaultItemType, raw: Record<string, unknown> | undefined): Parsed<Record<string, string>> {
  const fields: Record<string, string> = {};
  for (const key of VAULT_TYPE_FIELDS[type]) {
    const value = raw && typeof raw[key] === "string" ? raw[key] as string : "";
    if (Buffer.byteLength(value) > VAULT_ITEM_FIELD_MAX_BYTES) return { ok: false, error: VAULT_ITEM_ERRORS.field };
    fields[key] = key === "address" || key === "name" || key === "network" || key === "service" || key === "secretKind" ? value.trim() : value;
  }
  if (type === "api_key" && !fields.key) return { ok: false, error: "Enter the API key." };
  if (type === "crypto" && !fields.address && !fields.secret) return { ok: false, error: "Enter the wallet address, the secret or seed phrase, or both." };
  if (type === "crypto" && !fields.secretKind && fields.secret) fields.secretKind = "secret";
  if (type === "card" && !fields.number) return { ok: false, error: "Enter the card number." };
  return { ok: true, value: fields };
}

export function loginItemName(login: Pick<LoginSummary, "name" | "site" | "username">): string {
  return login.name && login.name.trim() ? login.name : `${login.username || "login"} on ${login.site}`;
}

export function loginItemSummary(login: LoginSummary): VaultItemSummary {
  return {
    id: login.id, type: "login", name: loginItemName(login), tags: login.tags ?? [], note: login.note ?? "",
    access: login.access ?? accessFromBots(login.bots), createdAt: login.createdAt, updatedAt: login.updatedAt ?? login.createdAt,
    ...(login.lastUsedAt === undefined ? {} : { lastUsedAt: login.lastUsedAt }),
    source: login.source === "card" ? "card" : "settings",
    site: login.site, username: login.username, hasTotp: login.hasTotp, hasPassword: true,
  };
}

/** One field of a Login item, for reveal only. */
export function loginFieldValue(login: { username: string; password: string; totp?: { secret: string } | null }, field: string): string | null {
  if (field === "password") return login.password;
  if (field === "totp") return login.totp ? `otpauth://totp/${encodeURIComponent(login.username || "Vault")}?secret=${encodeURIComponent(login.totp.secret)}` : null;
  if (field === "username") return login.username;
  return null;
}

export class VaultItems {
  readonly store: VaultStore;
  constructor(store: VaultStore) { this.store = store; }

  list(reader: VaultReader): VaultItemSummary[] {
    const logins = this.store.list().map(loginItemSummary);
    const items = this.store.listItems(reader);
    return [...logins, ...items].sort((a, b) => a.name.localeCompare(b.name));
  }

  summary(id: string, reader: VaultReader): VaultItemSummary | null {
    return this.list(reader).find((one) => one.id === id) ?? null;
  }

  private nameTaken(name: string, type: VaultItemKind, exceptId?: string, reader: VaultReader = TEAM_READER): boolean {
    const key = vaultNameKey(name);
    return this.list(reader).some((one) => one.id !== exceptId && one.type === type && vaultNameKey(one.name) === key);
  }

  create(input: VaultItemInput, reader: VaultReader = TEAM_READER): { ok: true; item: VaultItemSummary } | { ok: false; error: string; status?: number } {
    if (!VAULT_ITEM_TYPES.includes(input.type as VaultItemType) && input.type !== "login") return { ok: false, error: VAULT_ITEM_ERRORS.type, status: 400 };
    const tags = cleanTags(input.tags); if (!tags.ok) return { ok: false, error: tags.error, status: 400 };
    const note = cleanNote(input.note); if (!note.ok) return { ok: false, error: note.error, status: 400 };
    const accessParsed = parseVaultAccess(input.access); if (!accessParsed.ok) return { ok: false, error: accessParsed.error, status: 400 };
    const access = accessParsed.value;
    if (input.type === "login") {
      const site = normalizeLoginHost(input.site);
      if (!site) return { ok: false, error: "Enter the login's site address, such as accounts.example.com.", status: 400 };
      const username = cleanText(input.username, LOGIN_FIELD_MAX);
      const password = typeof input.password === "string" ? input.password : "";
      if (!password || password.length > LOGIN_FIELD_MAX) return { ok: false, error: "Enter the password.", status: 400 };
      const totp = input.totp ? parseTotpKey(input.totp) : null;
      if (input.totp && !totp) return { ok: false, error: "That 2FA key is not valid. Paste the setup key or otpauth:// address.", status: 400 };
      const name = cleanText(input.name, VAULT_ITEM_NAME_MAX + 1) || `${username || "login"} on ${loginPlace(site).site}`;
      if (name.length > VAULT_ITEM_NAME_MAX) return { ok: false, error: VAULT_ITEM_ERRORS.name, status: 400 };
      if (this.nameTaken(name, "login", undefined, reader)) return { ok: false, error: VAULT_ITEM_ERRORS.exists, status: 409 };
      const login = this.store.create({
        ...loginPlace(site, [], input.exactHost === true), username, password, totp, source: "settings", bots: botsFromAccess(access),
        name, tags: tags.value, note: note.value, access,
      });
      return { ok: true, item: loginItemSummary(login) };
    }
    const fields = cleanFields(input.type, input.fields); if (!fields.ok) return { ok: false, error: fields.error, status: 400 };
    const extra = cleanExtra(input.extra); if (!extra.ok) return { ok: false, error: extra.error, status: 400 };
    const name = cleanText(input.name, VAULT_ITEM_NAME_MAX + 1) || (input.type === "api_key" ? fields.value.service || "API key" : input.type === "crypto" ? fields.value.network || "Wallet" : input.type === "card" ? "Card" : fields.value.name || "Contact");
    if (name.length > VAULT_ITEM_NAME_MAX) return { ok: false, error: VAULT_ITEM_ERRORS.name, status: 400 };
    if (this.nameTaken(name, input.type, undefined, reader)) return { ok: false, error: VAULT_ITEM_ERRORS.exists, status: 409 };
    const saved = this.store.saveItem({
      type: input.type, name, tags: tags.value, note: note.value, access, fields: fields.value, extra: extra.value,
      source: input.source === "import" ? "import" : "settings", ...(reader.person ? { person: reader.person } : {}),
    });
    return { ok: true, item: { ...this.store.listItems(reader).find((one) => one.id === saved.id)! } };
  }

  update(id: string, input: Partial<VaultItemInput>, reader: VaultReader = TEAM_READER): { ok: true; item: VaultItemSummary } | { ok: false; error: string; status?: number } {
    const login = this.store.get(id);
    if (login) {
      const access = input.access === undefined ? undefined : parseVaultAccess(input.access);
      if (access && !access.ok) return { ok: false, error: access.error, status: 400 };
      const tags = input.tags === undefined ? undefined : cleanTags(input.tags); if (tags && !tags.ok) return { ok: false, error: tags.error, status: 400 };
      const note = input.note === undefined ? undefined : cleanNote(input.note); if (note && !note.ok) return { ok: false, error: note.error, status: 400 };
      const site = input.site === undefined ? undefined : normalizeLoginHost(input.site);
      if (site === null) return { ok: false, error: "Enter the login's site address, such as accounts.example.com.", status: 400 };
      const name = input.name === undefined ? undefined : cleanText(input.name, VAULT_ITEM_NAME_MAX + 1);
      if (name !== undefined && (!name || name.length > VAULT_ITEM_NAME_MAX)) return { ok: false, error: VAULT_ITEM_ERRORS.name, status: 400 };
      if (name && this.nameTaken(name, "login", id, reader)) return { ok: false, error: VAULT_ITEM_ERRORS.exists, status: 409 };
      const username = input.username === undefined ? undefined : cleanText(input.username, LOGIN_FIELD_MAX);
      if (typeof input.password === "string" && (!input.password || input.password.length > LOGIN_FIELD_MAX)) return { ok: false, error: "Enter the password.", status: 400 };
      const totp = input.totp === undefined ? undefined : input.totp === null || input.totp === "" ? null : parseTotpKey(input.totp);
      if (input.totp && totp === null) return { ok: false, error: "That 2FA key is not valid. Paste the setup key or otpauth:// address.", status: 400 };
      const updated = this.store.update(id, {
        ...(site === undefined ? {} : { site }), ...(username === undefined ? {} : { username }),
        ...(typeof input.password === "string" ? { password: input.password } : {}),
        ...(totp === undefined ? {} : { totp }),
        ...(access?.ok ? { access: access.value, bots: botsFromAccess(access.value) } : {}),
        ...(tags?.ok ? { tags: tags.value } : {}), ...(note?.ok ? { note: note.value } : {}), ...(name === undefined ? {} : { name }),
        ...(input.exactHost === undefined ? {} : { exactHost: input.exactHost }),
      });
      if (updated === "taken") return { ok: false, error: "A login with this username is already saved for that site.", status: 409 };
      if (!updated) return { ok: false, error: VAULT_ITEM_ERRORS.notFound, status: 404 };
      return { ok: true, item: loginItemSummary(updated) };
    }
    const current = this.store.item(id);
    if (!current || (current.person && current.person !== reader.person)) return { ok: false, error: VAULT_ITEM_ERRORS.notFound, status: 404 };
    let access = current.access;
    if (input.access !== undefined) { const parsed = parseVaultAccess(input.access); if (!parsed.ok) return { ok: false, error: parsed.error, status: 400 }; access = parsed.value; }
    let tags = current.tags;
    if (input.tags !== undefined) { const parsed = cleanTags(input.tags); if (!parsed.ok) return { ok: false, error: parsed.error, status: 400 }; tags = parsed.value; }
    const note = input.note === undefined ? { ok: true as const, value: current.note } : cleanNote(input.note); if (!note.ok) return { ok: false, error: note.error, status: 400 };
    const name = input.name === undefined ? current.name : cleanText(input.name, VAULT_ITEM_NAME_MAX + 1);
    if (!name || name.length > VAULT_ITEM_NAME_MAX) return { ok: false, error: VAULT_ITEM_ERRORS.name, status: 400 };
    if (name !== current.name && this.nameTaken(name, current.type, id, reader)) return { ok: false, error: VAULT_ITEM_ERRORS.exists, status: 409 };
    const mergedRaw = { ...current.fields, ...input.fields };
    const fields = cleanFields(current.type, mergedRaw); if (!fields.ok) return { ok: false, error: fields.error, status: 400 };
    const extra = input.extra === undefined ? { ok: true as const, value: current.extra } : cleanExtra(input.extra); if (!extra.ok) return { ok: false, error: extra.error, status: 400 };
    const updated = this.store.updateItem(id, { name, tags, note: note.value, access, fields: fields.value, extra: extra.value });
    if (!updated) return { ok: false, error: VAULT_ITEM_ERRORS.notFound, status: 404 };
    return { ok: true, item: this.store.listItems(reader).find((one) => one.id === id)! };
  }

  remove(id: string, reader: VaultReader = TEAM_READER): boolean {
    const login = this.store.get(id);
    if (login) {
      // A login is only removable when the reader can see it as their own/team item.
      if (!this.list(reader).some((one) => one.id === id)) return false;
      return this.store.remove(id);
    }
    const item = this.store.item(id);
    if (!item || (item.person && item.person !== reader.person)) return false;
    return this.store.removeItem(id);
  }

  /** One field's value, for the native reveal route only. */
  reveal(id: string, field: string, reader: VaultReader): { ok: true; value: string } | { ok: false; status: number; error: string } {
    const login = this.store.get(id);
    if (login) {
      const value = loginFieldValue(login, field);
      return value === null ? { ok: false, status: 400, error: "That field is empty or not a secret." } : { ok: true, value };
    }
    const item = this.store.item(id);
    if (!item || (item.person && item.person !== reader.person)) return { ok: false, status: 404, error: VAULT_ITEM_ERRORS.notFound };
    if (field.startsWith("extra:")) {
      const label = field.slice("extra:".length);
      const found = item.extra.find((one) => one.label.toLowerCase() === label.toLowerCase());
      return found ? { ok: true, value: found.value } : { ok: false, status: 404, error: "No such extra field." };
    }
    if (!(field in item.fields)) return { ok: false, status: 404, error: "No such field." };
    if (!VAULT_SENSITIVE_KEYS.has(field)) return { ok: false, status: 400, error: "That field is not a secret." };
    return { ok: true, value: item.fields[field]! };
  }

  /** The caller's matching items. An item name is matched case-insensitively after normalization. */
  allowedByName(name: string, principal: VaultPrincipal, reader: VaultReader, types?: readonly VaultItemKind[]): { ok: true; item: VaultItemSummary } | { ok: false; error: string; hidden?: boolean } {
    const key = vaultNameKey(name);
    const all = this.list(reader).filter((one) => !types || types.includes(one.type));
    const matches = all.filter((one) => vaultNameKey(one.name) === key);
    if (!matches.length) return { ok: false, error: `No Vault item named ${JSON.stringify(name)}. Call vault_list to see the ones you may use.` };
    const allowed = matches.filter((one) => accessAllows(one.access, principal));
    if (!allowed.length) return { ok: false, error: `You are not on the who-can-use list for ${JSON.stringify(matches[0]!.name)}.`, hidden: true };
    if (allowed.length > 1) return { ok: false, error: `More than one Vault item is named ${JSON.stringify(name)}: ${allowed.map((one) => one.type).join(", ")}. Use the type-specific tool or rename one.` };
    return { ok: true, item: allowed[0]! };
  }

  canUse(id: string, principal: VaultPrincipal, reader: VaultReader): boolean {
    const login = this.store.get(id);
    if (login) {
      return accessAllows(itemAccess(login), principal);
    }
    const item = this.store.item(id);
    if (!item || (item.person && item.person !== reader.person)) return false;
    return accessAllows(item.access, principal);
  }

  /** Fields to type for one item, keeping values on the server. */
  valuesFor(item: VaultItemSummary, reader: VaultReader): { fields: Record<string, string>; extra: Array<{ label: string; value: string }> } | null {
    if (item.type === "login") {
      const login = this.store.get(item.id);
      if (!login) return null;
      return { fields: { username: login.username, password: login.password, ...(login.totp ? { totp: login.totp.secret } : {}) }, extra: [] };
    }
    const record = this.store.item(item.id);
    if (!record || (record.person && record.person !== reader.person)) return null;
    return { fields: record.fields, extra: record.extra };
  }

  hasApproval(itemId: string, principal: VaultPrincipal, updatedAt: number): boolean {
    return this.store.hasApproval(itemId, principalKey(principal), updatedAt);
  }

  recordApproval(itemId: string, principal: VaultPrincipal, updatedAt: number): void {
    this.store.recordApproval(itemId, principalKey(principal), updatedAt);
  }
}

export { VaultLockedError };
