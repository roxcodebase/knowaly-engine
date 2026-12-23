// A small sealed cache of mail headers, folders and opened bodies so Mail still opens offline. It never holds attachment
// bytes, passwords or anything a log can read. The file sits beside email.json.enc and uses the same email-key.
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import { decryptBrowserState, encryptBrowserState } from "../browser-sites.ts";
import { emailKey } from "./store.ts";

export const EMAIL_CACHE_FILE = "email-cache.enc";
export const EMAIL_CACHE_MAX_BYTES = 8 * 1024 * 1024;
export const EMAIL_CACHE_FOLDERS_MAX = 300;
export const EMAIL_CACHE_HEADERS_MAX = 150;
export const EMAIL_CACHE_FOLDERS_PER_ACCOUNT = 5;
export const EMAIL_CACHE_BODIES_MAX = 30;
export const EMAIL_CACHE_BODY_CHARS = 40_000;

const folderSchema = z.object({ path: z.string().max(500), name: z.string().max(500), role: z.string().max(60).optional(), selectable: z.boolean(), unread: z.number().int().min(0), total: z.number().int().min(0) });
const summarySchema = z.object({
  uid: z.number().int().min(1), from: z.string(), to: z.array(z.string()), subject: z.string(), date: z.string().nullable(),
  unread: z.boolean(), size: z.number().optional(), messageId: z.string().optional(), inReplyTo: z.string().optional(), references: z.array(z.string()).optional(),
});
const bodySchema = z.object({
  uid: z.number().int().min(1), from: z.string(), to: z.array(z.string()), subject: z.string(), date: z.string().nullable(), unread: z.boolean(),
  cc: z.array(z.string()), replyTo: z.array(z.string()), messageId: z.string().optional(), inReplyTo: z.string().optional(), references: z.array(z.string()).optional(),
  text: z.string().max(EMAIL_CACHE_BODY_CHARS + 1), truncated: z.boolean(),
  attachments: z.array(z.object({ index: z.number().int().min(0), filename: z.string(), contentType: z.string(), size: z.number() })),
});
const cacheSchema = z.object({
  version: z.literal(1),
  folders: z.record(z.string(), z.object({ at: z.number(), folders: z.array(folderSchema) })),
  headers: z.record(z.string(), z.object({ at: z.number(), mailbox: z.string(), messages: z.array(summarySchema) })),
  bodies: z.record(z.string(), z.object({ at: z.number(), body: bodySchema })),
});
export type EmailCacheData = z.infer<typeof cacheSchema>;
type Folder = z.infer<typeof folderSchema>;
type Summary = z.infer<typeof summarySchema>;
type Body = z.infer<typeof bodySchema>;

const EMPTY = (): EmailCacheData => ({ version: 1, folders: {}, headers: {}, bodies: {} });
const folderKey = (address: string, mailbox: string) => `${address.toLowerCase()}\u0000${mailbox}`;
const bodyKey = (address: string, mailbox: string, uid: number) => `${address.toLowerCase()}\u0000${mailbox}\u0000${uid}`;

export class EmailCache {
  private readonly dataDir: string;
  private readonly file: string;
  private data: EmailCacheData | null = null;
  private warned = false;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.file = join(dataDir, EMAIL_CACHE_FILE);
  }

  private read(): EmailCacheData {
    if (this.data) return this.data;
    let data = EMPTY();
    if (existsSync(this.file)) {
      try {
        const key = emailKey(this.dataDir, false);
        if (!key) throw new Error("missing key");
        data = cacheSchema.parse(JSON.parse(decryptBrowserState(readFileSync(this.file), key)));
      } catch {
        if (!this.warned) console.warn("Email: the saved mail cache could not be opened; it is being rebuilt");
        this.warned = true;
        data = EMPTY();
      }
    }
    this.data = data;
    return data;
  }

  private write(): void {
    const data = this.read();
    // Keep the file under its cap: bodies go first, oldest first; then headers; then folders.
    const size = () => Buffer.byteLength(JSON.stringify(data), "utf8");
    const oldest = (record: Record<string, { at: number }>) => Object.entries(record).sort((a, b) => a[1].at - b[1].at)[0]?.[0];
    while (size() > EMAIL_CACHE_MAX_BYTES) {
      const key = oldest(data.bodies);
      if (key) { delete data.bodies[key]; continue; }
      const header = oldest(data.headers);
      if (header) { delete data.headers[header]; continue; }
      const folder = oldest(data.folders);
      if (folder) { delete data.folders[folder]; continue; }
      break;
    }
    const key = emailKey(this.dataDir, true)!;
    mkdirSync(this.dataDir, { recursive: true });
    writeFileAtomic(this.file, encryptBrowserState(JSON.stringify(data), key), { mode: 0o600 });
  }

  folders(address: string): { folders: Folder[]; at: number } | null {
    return this.read().folders[address.toLowerCase()] ?? null;
  }

  setFolders(address: string, folders: Folder[]): void {
    const data = this.read();
    data.folders[address.toLowerCase()] = { at: Date.now(), folders: folders.slice(0, EMAIL_CACHE_FOLDERS_MAX) };
    this.write();
  }

  headers(address: string, mailbox: string): { mailbox: string; messages: Summary[]; at: number } | null {
    return this.read().headers[folderKey(address, mailbox)] ?? null;
  }

  setHeaders(address: string, mailbox: string, messages: Summary[]): void {
    const data = this.read();
    const key = folderKey(address, mailbox);
    // Keep five recent folders per account so the file stays small.
    const prefix = `${address.toLowerCase()}\u0000`;
    const mine = Object.entries(data.headers).filter(([entry]) => entry.startsWith(prefix)).sort((a, b) => b[1].at - a[1].at);
    for (const [entry] of mine.slice(EMAIL_CACHE_FOLDERS_PER_ACCOUNT - 1)) if (entry !== key) delete data.headers[entry];
    data.headers[key] = { at: Date.now(), mailbox, messages: messages.slice(0, EMAIL_CACHE_HEADERS_MAX) };
    this.write();
  }

  body(address: string, mailbox: string, uid: number): { body: Body; at: number } | null {
    return this.read().bodies[bodyKey(address, mailbox, uid)] ?? null;
  }

  setBody(address: string, mailbox: string, uid: number, body: Body): void {
    const data = this.read();
    const key = bodyKey(address, mailbox, uid);
    // Same body written again moves it to newest.
    delete data.bodies[key];
    data.bodies[key] = {
      at: Date.now(),
      body: {
        ...body,
        text: body.text.slice(0, EMAIL_CACHE_BODY_CHARS),
        truncated: body.truncated || body.text.length > EMAIL_CACHE_BODY_CHARS,
        attachments: body.attachments.slice(0, 50),
      },
    };
    const entries = Object.entries(data.bodies).sort((a, b) => b[1].at - a[1].at);
    for (const [old] of entries.slice(EMAIL_CACHE_BODIES_MAX)) delete data.bodies[old];
    this.write();
  }

  removeRecipient(address: string): void {
    const data = this.read();
    const prefix = address.toLowerCase();
    let changed = false;
    if (data.folders[prefix]) { delete data.folders[prefix]; changed = true; }
    for (const record of [data.headers, data.bodies]) {
      for (const key of Object.keys(record)) if (key.toLowerCase().startsWith(`${prefix}\u0000`)) { delete record[key]; changed = true; }
    }
    if (changed) this.write();
  }

  clear(): void {
    this.data = EMPTY();
    rmSync(this.file, { force: true });
  }
}
