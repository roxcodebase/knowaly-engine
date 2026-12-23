// CSV import for the Vault. Parsing happens in memory only; values never reach a log,
// a temp file or an error line. A preview masks every value that could be a secret.
import { randomUUID } from "node:crypto";
import Papa from "papaparse";

import { VAULT_CSV_MAX_BYTES, VAULT_CSV_MAX_ROWS } from "../../shared/vault.ts";
import type { VaultReader } from "../vault-store.ts";
import type { VaultItems, VaultItemInput } from "../vault-items.ts";

const SESSION_MS = 10 * 60_000;
const MAX_COLUMNS = 80;

interface CsvSession {
  id: string;
  columns: string[];
  rows: string[][];
  createdAt: number;
}

const sessions = new Map<string, CsvSession>();

export interface CsvPreview {
  importId: string;
  sessionId: string;
  columns: string[];
  rowCount: number;
  rows: Array<Record<string, string>>;
  suggestedMapping: Record<string, string>;
}

export interface CsvImportResult {
  imported: number;
  failed: Array<{ row: number; reason: string }>;
}

const SECRET_HEADER = /pass|secret|key|token|card|ccv|cvc|number|totp|otp|seed|pin|code|phone|email|e-mail|address|user|login/i;

function cleanHeader(value: string, index: number): string {
  const text = value.replace(/^\uFEFF/u, "").replaceAll(String.fromCharCode(0), "").trim().slice(0, 120);
  return text || `Column ${index + 1}`;
}

function sweep(now = Date.now()): void {
  for (const [id, session] of sessions) if (now - session.createdAt > SESSION_MS) sessions.delete(id);
}

function maskValue(header: string, value: string): string {
  if (!value) return "";
  if (!SECRET_HEADER.test(header)) return value.length > 120 ? `${value.slice(0, 117)}…` : value;
  return value.length > 4 ? `••••••••${value.slice(-2)}` : "••••••••";
}

function guessMapping(columns: string[]): Record<string, string> {
  const find = (pattern: RegExp) => columns.find((column) => pattern.test(column));
  const mapping: Record<string, string> = {};
  const set = (field: string, column: string | undefined) => { if (column) mapping[field] = column; };
  set("name", find(/^(name|title|label)$/i));
  set("site", find(/^(url|website|site|origin|web ?site|uri)$/i));
  set("username", find(/^(username|user|login|login ?name|email|e-?mail)$/i));
  set("password", find(/^(password|pass|passwd|pwd)$/i));
  set("totp", find(/^(totp|otp|2fa|two.?factor|secret ?key)$/i));
  return mapping;
}

export function previewCsv(text: string): { ok: true; preview: CsvPreview } | { ok: false; error: string } {
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "Choose a CSV file with at least a header row and one data row." };
  if (Buffer.byteLength(text) > VAULT_CSV_MAX_BYTES) return { ok: false, error: "The CSV file can be at most 10 MB." };
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/u, ""), { header: false, skipEmptyLines: "greedy" });
  const table = parsed.data.filter((row) => Array.isArray(row) && row.some((cell) => typeof cell === "string" && cell.trim() !== ""));
  if (table.length < 2) return { ok: false, error: "The CSV file needs a header row and at least one data row." };
  const header = table[0]!.slice(0, MAX_COLUMNS);
  if (!header.length) return { ok: false, error: "The CSV file has no columns." };
  const seen = new Map<string, number>();
  const columns = header.map((raw, index) => {
    const base = cleanHeader(String(raw ?? ""), index);
    const count = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), count);
    return count === 1 ? base : `${base} (${count})`;
  });
  const rows = table.slice(1, VAULT_CSV_MAX_ROWS + 1).map((row) => columns.map((_, index) => String(row[index] ?? "")));
  if (rows.length === 0) return { ok: false, error: "The CSV file has no data rows." };
  sweep();
  const id = randomUUID();
  sessions.set(id, { id, columns, rows, createdAt: Date.now() });
  const sample = rows.slice(0, 5).map((row) => Object.fromEntries(columns.map((column, index) => [column, maskValue(column, row[index] ?? "")])));
  return {
    ok: true,
    preview: { importId: id, sessionId: id, columns, rowCount: rows.length, rows: sample, suggestedMapping: guessMapping(columns) },
  };
}

function columnIndex(columns: string[], source: unknown): number | null {
  if (typeof source !== "string") return null;
  if (/^\d+$/u.test(source)) {
    const index = Number(source);
    return index >= 0 && index < columns.length ? index : null;
  }
  const found = columns.findIndex((column) => column === source);
  return found < 0 ? null : found;
}

function requiredMapping(type: string, mapping: Record<string, unknown>): string | null {
  if (type === "login") {
    if (!mapping.site) return "Map a column to the site URL.";
    if (!mapping.password) return "Map a column to the password.";
    return null;
  }
  if (type === "card" && !mapping.number) return "Map a column to the card number.";
  if (type === "contact" && !mapping.name) return "Map a column to the contact name.";
  if (type === "api_key" && !mapping.key) return "Map a column to the API key.";
  if (type === "crypto" && !mapping.address && !mapping.secret) return "Map a column to the wallet address or secret.";
  return null;
}

export function commitCsv(
  importId: string,
  input: { type?: string; mapping?: Record<string, unknown>; name?: string; tags?: unknown; note?: unknown; access?: unknown },
  items: VaultItems,
  reader: VaultReader,
): { ok: true; result: CsvImportResult } | { ok: false; error: string; status?: number } {
  sweep();
  const session = sessions.get(importId);
  if (!session) return { ok: false, error: "That import preview expired. Choose the CSV file again.", status: 410 };
  const type = typeof input.type === "string" ? input.type : "login";
  if (!["login", "card", "contact", "api_key", "crypto"].includes(type)) return { ok: false, error: "Choose a supported item type.", status: 400 };
  if (!input.mapping || typeof input.mapping !== "object" || Array.isArray(input.mapping)) return { ok: false, error: "Map the CSV columns to the item fields.", status: 400 };
  const mapping = input.mapping as Record<string, unknown>;
  const missing = requiredMapping(type, mapping);
  if (missing) return { ok: false, error: missing, status: 400 };
  const source = (field: string): number | null => columnIndex(session.columns, mapping[field]);
  const cell = (row: string[], field: string): string => {
    const index = source(field);
    return index === null ? "" : (row[index] ?? "").trim();
  };
  const failed: CsvImportResult["failed"] = [];
  let imported = 0;
  // Remove the session before saving so a failed import cannot be replayed and values do not linger.
  sessions.delete(importId);
  for (let index = 0; index < session.rows.length; index++) {
    const row = session.rows[index]!;
    const rowNumber = index + 2;
    if (!row.some((value) => value.trim() !== "")) continue;
    let body: VaultItemInput;
    if (type === "login") {
      body = {
        type: "login", name: cell(row, "name") || cell(row, "itemName") || input.name, site: cell(row, "site"), username: cell(row, "username"),
        password: cell(row, "password"), ...(cell(row, "totp") ? { totp: cell(row, "totp") } : {}),
        tags: input.tags, note: input.note, access: input.access, source: "settings",
      };
    } else {
      const fields: Record<string, string> = {};
      for (const [field, column] of Object.entries(mapping)) {
        if (field === "itemName" || field === "tags" || field === "note" || field === "totp") continue;
        if (typeof column === "string" && column !== "") fields[field] = cell(row, field);
      }
      body = { type: type as VaultItemInput["type"], name: cell(row, "itemName") || input.name, fields, tags: input.tags, note: input.note, access: input.access, source: "import" };
    }
    const saved = items.create(body, reader);
    if (saved.ok) imported++;
    else failed.push({ row: rowNumber, reason: saved.error });
  }
  return { ok: true, result: { imported, failed } };
}

export function clearCsvSessions(): void {
  sessions.clear();
}
