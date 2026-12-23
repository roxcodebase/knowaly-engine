// No answer ever carries a saved value: a saved secret or Vault field is only ever replaced, except the native
// reveal route after the app has checked the device unlock. A Team Cloud member sees only their own items.
import { VAULT_CSV_MAX_BYTES, VAULT_LOCKED_MESSAGE, VAULT_SECRET_NAME_MAX, type LinkedSecret } from "../../shared/vault.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { McpKeys } from "../vault/mcp-keys.ts";
import { VAULT_VALUE_BODY_MAX_BYTES, VAULT_VALUE_MAX_BYTES } from "../vault/value-limits.ts";
import { clearCsvSessions, commitCsv, previewCsv } from "../vault/csv-import.ts";
import { TEAM_READER, VaultLockedError, type VaultReader, type VaultStore } from "../vault-store.ts";
import type { VaultItems } from "../vault-items.ts";
import { isJson, parseBots, type LoginRouteDeps } from "./logins.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface VaultRouteDeps {
  logins: Pick<LoginRouteDeps, "list" | "botExists" | "onePassword" | "bitwarden" | "bitwardenSecrets">;
  secrets: Pick<VaultStore, "listSecrets" | "saveSecret" | "receiveSecret" | "updateSecret" | "removeSecret">;
  /** New Vault items: Login rows stay in logins, the other types live in the store's items. */
  items?: VaultItems;
  /** A linked password manager's secrets, listed beside the saved ones and changed only in the manager. */
  linked?: () => LinkedSecret[];
  /** Which MCP servers lose their key when a secret is deleted. */
  keys?: Pick<McpKeys, "usedBy">;
  /** Whose secrets this caller sees; absent: the team's, as an admin's. */
  reader?(auth: RequestAuth): VaultReader;
  /** The per-launch token Tauri sets. Reveal and unlock need it; absent: tests use loopback. */
  internalToken?: string;
}

const SECRETS = "/api/vault/secrets";
const ITEMS = "/api/vault/items";
const ID = /^[\w-]{1,128}$/u;

export const VAULT_ERRORS = {
  name: `Give the secret a name of at most ${VAULT_SECRET_NAME_MAX} characters.`,
  value: `Enter the secret. It can be at most ${VAULT_VALUE_MAX_BYTES} bytes.`,
} as const;

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function parseName(raw: unknown): Parsed<string | undefined> {
  if (raw === undefined) return { ok: true, value: undefined };
  const name = typeof raw === "string" ? [...raw].map((ch) => (ch.charCodeAt(0) < 0x20 || ch === "\u007f" ? " " : ch)).join("").trim() : "";
  return name && name.length <= VAULT_SECRET_NAME_MAX ? { ok: true, value: name } : { ok: false, error: VAULT_ERRORS.name };
}

function parseValue(raw: unknown): Parsed<string | undefined> {
  if (raw === undefined) return { ok: true, value: undefined };
  const value = typeof raw === "string" ? raw.trim() : "";
  return value && Buffer.byteLength(value) <= VAULT_VALUE_MAX_BYTES ? { ok: true, value } : { ok: false, error: VAULT_ERRORS.value };
}

function header(req: { headers: Record<string, string | string[] | undefined> }, name: string): string {
  const value = req.headers[name];
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export function createVaultRoutes(deps: VaultRouteDeps): RouteHandler {
  const nativeAllowed = (req: { headers: Record<string, string | string[] | undefined> }): boolean => {
    const expected = deps.internalToken ?? process.env.OMB_VAULT_INTERNAL_TOKEN;
    if (!expected) return true;
    return header(req, "x-vault-internal-token") === expected;
  };

  const handler: RouteHandler = async ({ req, res, path, method, auth, json, readBody }) => {
    if (path !== "/api/vault" && !path.startsWith("/api/vault/")) return PASS;
    res.setHeader("cache-control", "no-store");
    const reader = deps.reader?.(auth) ?? TEAM_READER;
    const readable = (id: string) => deps.secrets.listSecrets(reader).some((secret) => secret.id === id);

    if (path === "/api/vault") {
      if (method !== "GET") return json(res, 405, { error: "method not allowed" });
      const { bitwarden, bitwardenSecrets } = deps.logins;
      const locked = deps.items?.store.locked === true;
      if (locked) {
        return json(res, 200, { locked: true, logins: [], items: [], secrets: [], onePassword: { connected: false }, ...(bitwarden ? { bitwarden: { connected: false } } : {}), ...(bitwardenSecrets ? { bitwardenSecrets: { connected: false } } : {}) });
      }
      if (!reader.team) {
        return json(res, 200, { ...(deps.items ? { locked: false, items: deps.items.list(reader) } : {}), logins: [], secrets: deps.secrets.listSecrets(reader), onePassword: { connected: false }, ...(bitwarden ? { bitwarden: { connected: false } } : {}), ...(bitwardenSecrets ? { bitwardenSecrets: { connected: false } } : {}) });
      }
      return json(res, 200, { ...(deps.items ? { locked: false, items: deps.items.list(reader) } : {}), logins: [...deps.logins.list(), ...deps.logins.onePassword.list(), ...(bitwarden?.list() ?? []), ...(bitwardenSecrets?.list() ?? [])],
        secrets: [...deps.secrets.listSecrets(reader), ...(deps.linked?.() ?? [])], onePassword: deps.logins.onePassword.status(),
        ...(bitwarden ? { bitwarden: bitwarden.status() } : {}), ...(bitwardenSecrets ? { bitwardenSecrets: bitwardenSecrets.status() } : {}) });
    }

    if (path === "/api/vault/lock" && method === "POST") {
      if (!deps.items) return json(res, 404, { error: "not found" });
      if (!reader.team) return json(res, 403, { error: "Only an admin can lock the Vault." });
      deps.items.store.lock();
      clearCsvSessions();
      return json(res, 200, { ok: true, locked: true });
    }
    if (path === "/api/vault/unlock" && method === "POST") {
      if (!deps.items) return json(res, 404, { error: "not found" });
      if (!nativeAllowed(req)) return json(res, 403, { error: "Unlock must come from the Knowaly app." });
      deps.items.store.unlock();
      return json(res, 200, { ok: true, locked: false });
    }

    if (deps.items && path.startsWith(`${ITEMS}`)) {
      if (!deps.items.store.locked) {
        // normal item routes below
      } else {
        return json(res, 423, { error: VAULT_LOCKED_MESSAGE, locked: true });
      }
      if (method !== "GET" && method !== "DELETE" && !isJson(req)) return json(res, 415, { error: "content-type must be application/json" });
      if (method === "POST" && path === ITEMS) {
        if (!reader.team) return json(res, 403, { error: "Only an admin can add or change an item in the Vault." });
        const body = await readBody(req, 64 * 1024);
        if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "send the item as a JSON object" });
        const created = deps.items.create(body as never, reader);
        return created.ok ? json(res, 201, { item: created.item }) : json(res, created.status ?? 400, { error: created.error });
      }
      const rest = path.slice(ITEMS.length + 1);
      const [id, action] = rest.split("/");
      if (!id || !ID.test(id)) return json(res, 404, { error: "no such Vault item" });
      if (action === "reveal" && method === "POST") {
        if (!nativeAllowed(req)) return json(res, 403, { error: "Reveal must come from the Knowaly app." });
        const body = await readBody(req, 4_096);
        const field = body && typeof body === "object" && typeof (body as Record<string, unknown>).field === "string" ? String((body as Record<string, unknown>).field) : "";
        if (!field) return json(res, 400, { error: "Say which field to reveal." });
        const revealed = deps.items.reveal(id, field, reader);
        return revealed.ok ? json(res, 200, { value: revealed.value }) : json(res, revealed.status, { error: revealed.error });
      }
      if (action !== undefined) return json(res, 404, { error: "not found" });
      if (method === "DELETE") {
        if (deps.items.remove(id, reader)) return json(res, 200, { ok: true });
        return json(res, 404, { error: "no such Vault item" });
      }
      if (method !== "PATCH") return json(res, 405, { error: "method not allowed" });
      if (!reader.team) return json(res, 403, { error: "Only an admin can add or change an item in the Vault." });
      const body = await readBody(req, 64 * 1024);
      if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "send the change as a JSON object" });
      const updated = deps.items.update(id, body as never, reader);
      return updated.ok ? json(res, 200, { item: updated.item }) : json(res, updated.status ?? 400, { error: updated.error });
    }

    if (deps.items && path === "/api/vault/import/preview" && method === "POST") {
      if (deps.items.store.locked) return json(res, 423, { error: VAULT_LOCKED_MESSAGE, locked: true });
      if (!reader.team) return json(res, 403, { error: "Only an admin can import Vault items." });
      if (!isJson(req)) return json(res, 415, { error: "content-type must be application/json" });
      const body = await readBody(req, VAULT_CSV_MAX_BYTES * 2 + 32_768);
      const text = body && typeof body === "object" && typeof (body as Record<string, unknown>).text === "string" ? (body as Record<string, string>).text : "";
      const preview = previewCsv(text);
      return preview.ok ? json(res, 200, preview.preview) : json(res, 400, { error: preview.error });
    }
    if (deps.items && path === "/api/vault/import/commit" && method === "POST") {
      if (deps.items.store.locked) return json(res, 423, { error: VAULT_LOCKED_MESSAGE, locked: true });
      if (!reader.team) return json(res, 403, { error: "Only an admin can import Vault items." });
      if (!isJson(req)) return json(res, 415, { error: "content-type must be application/json" });
      const body = await readBody(req, 128 * 1024);
      if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "send the mapping as a JSON object" });
      const record = body as Record<string, unknown>;
      const result = commitCsv(String(record.sessionId ?? record.importId ?? ""), {
        type: record.type as string | undefined, mapping: record.mapping as Record<string, unknown> | undefined,
        name: record.name as string | undefined, tags: record.tags, note: record.note, access: record.access,
      }, deps.items, reader);
      return result.ok ? json(res, 200, result.result) : json(res, result.status ?? 400, { error: result.error });
    }

    if (path !== SECRETS && !path.startsWith(`${SECRETS}/`)) return json(res, 404, { error: "not found" });
    if (!reader.team && method !== "DELETE") return json(res, 403, { error: "Only an admin can add or change a secret in the Vault." });
    // JSON only, so a form posted from another local page cannot add or change one.
    if (method !== "GET" && method !== "DELETE" && !isJson(req)) return json(res, 415, { error: "content-type must be application/json" });
    if (path === SECRETS) {
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      const body = await readBody(req, VAULT_VALUE_BODY_MAX_BYTES);
      if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "send the secret as a JSON object" });
      const name = parseName(body.name);
      if (!name.ok || name.value === undefined) return json(res, 400, { error: VAULT_ERRORS.name });
      const value = parseValue(body.value);
      if (!value.ok || value.value === undefined) return json(res, 400, { error: VAULT_ERRORS.value });
      const bots = parseBots(body.bots ?? "all", deps.logins.botExists);
      if (!bots.ok) return json(res, 400, { error: bots.error });
      const fields = { name: name.value, value: value.value, bots: bots.value ?? "all" };
      if (body.id === undefined) return json(res, 201, { secret: deps.secrets.saveSecret({ ...fields, source: "settings" }) });
      // A secret arriving from this person's computer keeps that computer's id, so an MCP server's `vault:<id>` still names it.
      if (typeof body.id !== "string" || !ID.test(body.id)) return json(res, 400, { error: "send the secret's id" });
      const received = deps.secrets.receiveSecret({ ...fields, id: body.id, source: body.source === "card" ? "card" : "settings", ...(body.refOnly === true ? { refOnly: true } : {}) });
      return received ? json(res, 201, { secret: received }) : json(res, 404, { error: "no such secret" });
    }
    const id = path.slice(`${SECRETS}/`.length);
    if (!ID.test(id) || !readable(id)) return json(res, 404, { error: "no such secret" });
    if (method === "DELETE") {
      if (!deps.secrets.removeSecret(id)) return json(res, 404, { error: "no such secret" });
      const keysOff = deps.keys?.usedBy(id) ?? [];
      return json(res, 200, { ok: true, ...(keysOff.length ? { keysOff } : {}) });
    }
    if (method !== "PATCH") return json(res, 405, { error: "method not allowed" });
    const body = await readBody(req, VAULT_VALUE_BODY_MAX_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "send the change as a JSON object" });
    const name = parseName(body.name);
    if (!name.ok) return json(res, 400, { error: name.error });
    const value = parseValue(body.value);
    if (!value.ok) return json(res, 400, { error: value.error });
    const bots = parseBots(body.bots, deps.logins.botExists);
    if (!bots.ok) return json(res, 400, { error: bots.error });
    const secret = deps.secrets.updateSecret(id, {
      ...(name.value === undefined ? {} : { name: name.value }),
      ...(value.value === undefined ? {} : { value: value.value }),
      ...(bots.value === undefined ? {} : { bots: bots.value }),
    });
    return secret ? json(res, 200, { secret }) : json(res, 404, { error: "no such secret" });
  };

  return async (ctx) => {
    try {
      return await handler(ctx);
    } catch (error) {
      if (error instanceof VaultLockedError) {
        ctx.res.setHeader("cache-control", "no-store");
        return ctx.json(ctx.res, 423, { error: VAULT_LOCKED_MESSAGE, locked: true });
      }
      throw error;
    }
  };
}
