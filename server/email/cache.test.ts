import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { decryptBrowserState } from "../browser-sites.ts";
import { EmailCache, EMAIL_CACHE_BODIES_MAX, EMAIL_CACHE_BODY_CHARS, EMAIL_CACHE_FILE, EMAIL_CACHE_FOLDERS_PER_ACCOUNT, EMAIL_CACHE_FOLDERS_MAX, EMAIL_CACHE_HEADERS_MAX } from "./cache.ts";
import { emailKey } from "./store.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const dir = () => { const value = mkdtempSync(join(tmpdir(), "omb-mail-cache-")); dirs.push(value); return value; };
const address = "me@shop.example";
const folder = (path: string) => ({ path, name: path, selectable: true, unread: 1, total: 2 });
const summary = (uid: number) => ({ uid, from: "a@b.example", to: [address], subject: `Subject ${uid}`, date: null, unread: true });
const body = (uid: number, text = "Hello from the cache") => ({ uid, from: "a@b.example", to: [address], subject: `Subject ${uid}`, date: null, unread: true, cc: [], replyTo: [], text, truncated: false, attachments: [] });

describe("the sealed mail cache", () => {
  it("keeps folders, headers and opened bodies across restarts, and no plaintext body or password is on disk", () => {
    const dataDir = dir();
    const cache = new EmailCache(dataDir);
    cache.setFolders(address, [folder("INBOX")]);
    cache.setHeaders(address, "INBOX", [summary(1)]);
    cache.setBody(address, "INBOX", 1, body(1, "private body text"));
    const raw = readFileSync(join(dataDir, EMAIL_CACHE_FILE));
    expect(raw.toString("utf8")).not.toContain("private body text");
    expect(raw.toString("utf8")).not.toContain(address);
    const opened = decryptBrowserState(raw, emailKey(dataDir, false)!);
    expect(opened).toContain("private body text");
    const reopened = new EmailCache(dataDir);
    expect(reopened.folders(address)?.folders).toEqual([folder("INBOX")]);
    expect(reopened.headers(address, "INBOX")?.messages).toEqual([summary(1)]);
    expect(reopened.body(address, "INBOX", 1)?.body.text).toBe("private body text");
  });

  it("caps body text, bodies, folders and headers", () => {
    const dataDir = dir();
    const cache = new EmailCache(dataDir);
    cache.setBody(address, "INBOX", 1, body(1, "x".repeat(EMAIL_CACHE_BODY_CHARS + 500)));
    expect(cache.body(address, "INBOX", 1)?.body).toMatchObject({ truncated: true, text: "x".repeat(EMAIL_CACHE_BODY_CHARS) });
    for (let uid = 0; uid < EMAIL_CACHE_BODIES_MAX + 5; uid++) cache.setBody(address, "INBOX", 100 + uid, body(100 + uid));
    expect(cache.body(address, "INBOX", 1)).toBeNull();
    cache.setHeaders(address, "INBOX", Array.from({ length: EMAIL_CACHE_HEADERS_MAX + 5 }, (_, i) => summary(i + 1)));
    expect(cache.headers(address, "INBOX")?.messages).toHaveLength(EMAIL_CACHE_HEADERS_MAX);
    for (let i = 0; i < EMAIL_CACHE_FOLDERS_PER_ACCOUNT + 2; i++) cache.setHeaders(address, `Box${i}`, [summary(1)]);
    expect(cache.headers(address, "Box0")).toBeNull();
    for (let i = 2; i < EMAIL_CACHE_FOLDERS_PER_ACCOUNT + 2; i++) expect(cache.headers(address, `Box${i}`)).not.toBeNull();
    cache.setFolders(address, Array.from({ length: EMAIL_CACHE_FOLDERS_MAX + 5 }, (_, i) => folder(`F${i}`)));
    expect(cache.folders(address)?.folders).toHaveLength(EMAIL_CACHE_FOLDERS_MAX);
  });

  it("stays under the size cap by dropping the oldest stored data first", () => {
    const dataDir = dir();
    const cache = new EmailCache(dataDir);
    cache.setFolders(address, [folder("INBOX")]);
    cache.setHeaders(address, "INBOX", [{ ...summary(1), subject: "x".repeat(9 * 1024 * 1024) }]);
    expect(cache.headers(address, "INBOX")).toBeNull();
    expect(cache.folders(address)?.folders).toEqual([folder("INBOX")]);
  });

  it("removes one recipient's mail and clears everything on disconnect", () => {
    const dataDir = dir();
    const cache = new EmailCache(dataDir);
    cache.setFolders(address, [folder("INBOX")]);
    cache.setHeaders(address, "INBOX", [summary(1)]);
    cache.setBody(address, "INBOX", 1, body(1));
    cache.setFolders("other@shop.example", [folder("INBOX")]);
    cache.setHeaders("other@shop.example", "INBOX", [summary(2)]);
    cache.removeRecipient(address.toUpperCase());
    expect(cache.folders(address)).toBeNull();
    expect(cache.headers(address, "INBOX")).toBeNull();
    expect(cache.body(address, "INBOX", 1)).toBeNull();
    expect(cache.headers("other@shop.example", "INBOX")).not.toBeNull();
    cache.clear();
    expect(cache.headers("other@shop.example", "INBOX")).toBeNull();
    expect(existsSync(join(dataDir, EMAIL_CACHE_FILE))).toBe(false);
  });
});
