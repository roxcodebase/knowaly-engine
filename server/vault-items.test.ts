import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { accessAllows } from "../shared/vault-access.ts";
import { decryptBrowserState, encryptBrowserState } from "./browser-sites.ts";
import { VaultItems } from "./vault-items.ts";
import { LOGINS_FILE, LOGINS_KEY_FILE, TEAM_READER, VaultLockedError, VaultStore } from "./vault-store.ts";

const KEY = "ab".repeat(32);
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "omb-vault-items-"));
  dirs.push(dir);
  return dir;
};

const CARD = { number: "4111111111111234", expiry: "12/30", cvc: "123", name: "Fake Person", address: "1 Fake Street" };

describe("Vault items over the sealed store", () => {
  it("keeps every field value out of list rows and enforces the who-can-use list", () => {
    const store = new VaultStore({ dataDir: temp(), now: () => 1_000 });
    const items = new VaultItems(store);
    const created = items.create({ type: "card", name: "Travel card", tags: ["travel"], fields: CARD }, TEAM_READER);
    expect(created.ok).toBe(true);
    const item = created.ok ? created.item : null;
    expect(item).not.toBeNull();
    if (!item) return;
    expect(item.access).toEqual({ grants: [] });
    expect(JSON.stringify(items.list(TEAM_READER))).not.toMatch(/4111|12\/30|Fake Person|1 Fake Street/u);
    expect(JSON.stringify(item)).not.toContain("1234");

    expect(items.allowedByName("travel card", { kind: "worker", id: "w1" }, TEAM_READER)).toMatchObject({ ok: false });
    expect(accessAllows(item.access, { kind: "worker", id: "w1" })).toBe(false);
    expect(accessAllows(item.access, { kind: "bestie" })).toBe(false);

    const shared = items.update(item.id, { access: { grants: [{ kind: "worker", id: "w1" }, { kind: "bestie" }] } }, TEAM_READER);
    expect(shared.ok).toBe(true);
    const worker = { kind: "worker" as const, id: "w1" };
    expect(items.allowedByName("TRAVEL-CARD", worker, TEAM_READER)).toMatchObject({ ok: true, item: { id: item.id, type: "card" } });
    expect(accessAllows(shared.ok ? shared.item.access : item.access, { kind: "bestie" })).toBe(true);
    expect(accessAllows(shared.ok ? shared.item.access : item.access, { kind: "worker", id: "w2" })).toBe(false);
    expect(items.valuesFor(item, TEAM_READER)?.fields).toEqual(CARD);
    expect(store.secretValuesFor("w1")).toContain(CARD.number);
    expect(store.secretValuesFor("w2")).not.toContain(CARD.number);
  });

  it("keeps crypto secrets out of summaries and only reveals on the server", () => {
    const store = new VaultStore({ dataDir: temp(), now: () => 1_000 });
    const items = new VaultItems(store);
    const created = items.create({ type: "crypto", name: "Cold wallet", fields: { network: "Bitcoin", address: "bc1qfakeaddress", secret: "fake seed words here", secretKind: "seed" } }, TEAM_READER);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(JSON.stringify(items.list(TEAM_READER))).not.toContain("fake seed words here");
    expect(items.reveal(created.item.id, "secret", TEAM_READER)).toEqual({ ok: true, value: "fake seed words here" });
    expect(items.reveal(created.item.id, "network", TEAM_READER)).toMatchObject({ ok: false, status: 400 });
    expect(items.allowedByName("Cold wallet", { kind: "worker", id: "w1" }, TEAM_READER)).toMatchObject({ ok: false });
  });

  it("locks the store in memory, refuses reads and writes while locked, and unlocks without touching the file", () => {
    const store = new VaultStore({ dataDir: temp(), now: () => 1_000 });
    const items = new VaultItems(store);
    const created = items.create({ type: "card", name: "Locked card", fields: CARD }, TEAM_READER);
    expect(created.ok).toBe(true);
    const file = join(store["file"]);
    const before = readFileSync(file, "utf8");
    store.lock();
    expect(store.locked).toBe(true);
    expect(() => items.list(TEAM_READER)).toThrow(VaultLockedError);
    expect(() => items.create({ type: "api_key", name: "Blocked", fields: { key: "fake-key" } }, TEAM_READER)).toThrow(VaultLockedError);
    expect(readFileSync(file, "utf8")).toBe(before);
    store.unlock();
    expect(store.locked).toBe(false);
    expect(items.list(TEAM_READER).map((one) => one.name)).toEqual(["Locked card"]);
  });

  it("clears a card approval when the item is edited, and scopes it per caller", () => {
    let now = 1_000;
    const store = new VaultStore({ dataDir: temp(), now: () => now });
    const items = new VaultItems(store);
    const created = items.create({ type: "card", name: "Approval card", fields: CARD, access: { grants: [{ kind: "worker", id: "w1" }, { kind: "worker", id: "w2" }] } }, TEAM_READER);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const item = created.item;
    const w1 = { kind: "worker" as const, id: "w1" };
    const w2 = { kind: "worker" as const, id: "w2" };
    items.recordApproval(item.id, w1, item.updatedAt);
    expect(items.hasApproval(item.id, w1, item.updatedAt)).toBe(true);
    expect(items.hasApproval(item.id, w2, item.updatedAt)).toBe(false);
    now = 2_000;
    const edited = items.update(item.id, { note: "Renewed card" }, TEAM_READER);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.item.updatedAt).toBe(2_000);
    expect(items.hasApproval(item.id, w1, edited.item.updatedAt)).toBe(false);
    expect(items.hasApproval(item.id, w2, edited.item.updatedAt)).toBe(false);
  });

  it("reads a version 1 file in memory and writes version 2 on the first save, keeping every existing row", () => {
    const dir = temp();
    writeFileSync(join(dir, LOGINS_KEY_FILE), `${KEY}\n`, { mode: 0o600 });
    const previous = {
      version: 1,
      logins: [
        { id: "old-1", host: "example.com", username: "alice", password: "fake-v1-pass", source: "settings", bots: "all", createdAt: 5, updatedAt: 5 },
        { id: "old-2", host: "accounts.example.org", username: "bob", password: "fake-v1-pass-2", source: "card", bots: ["w1"], createdAt: 6, updatedAt: 6 },
      ],
      secrets: [{ id: "sec-1", name: "Old key", value: "fake-old-secret", source: "settings", bots: "all", createdAt: 5, updatedAt: 5 }],
    };
    writeFileSync(join(dir, LOGINS_FILE), encryptBrowserState(JSON.stringify(previous), KEY), { mode: 0o600 });
    const store = new VaultStore({ dataDir: dir, now: () => 9_000 });
    const items = new VaultItems(store);
    expect(items.list(TEAM_READER).map((one) => one.name)).toEqual(["alice on example.com", "bob on example.org"]);
    expect(store.listSecrets(TEAM_READER).map((one) => one.name)).toEqual(["Old key"]);

    const saved = items.create({ type: "api_key", name: "Map key", fields: { service: "Maps", key: "fake-map-key" }, extra: [{ label: "Account", value: "fake-account" }] }, TEAM_READER);
    expect(saved.ok).toBe(true);
    const onDisk = JSON.parse(decryptBrowserState(readFileSync(join(dir, LOGINS_FILE)), KEY));
    expect(onDisk.version).toBe(2);
    expect(onDisk.logins.map((login: { id: string }) => login.id)).toEqual(["old-1", "old-2"]);
    expect(onDisk.secrets.map((secret: { id: string }) => secret.id)).toEqual(["sec-1"]);
    expect(onDisk.items).toMatchObject([{ name: "Map key", type: "api_key", extra: [{ label: "Account", value: "fake-account" }] }]);
    expect(readFileSync(join(dir, LOGINS_FILE)).includes(Buffer.from("fake-map-key"))).toBe(false);
    expect(readFileSync(join(dir, LOGINS_FILE)).includes(Buffer.from(CARD.number))).toBe(false);
    expect(new VaultStore({ dataDir: dir }).secretValuesFor("w1")).toContain("fake-v1-pass-2");
    expect(new VaultStore({ dataDir: dir }).secretValuesFor("w2")).not.toContain("fake-v1-pass-2");
  });

  it("creates, updates and reveals a named Login item without breaking the saved login shape", () => {
    const store = new VaultStore({ dataDir: temp(), now: () => 1_000 });
    const items = new VaultItems(store);
    const created = items.create({ type: "login", name: "GitHub work", site: "https://github.com/login", username: "dev@example.com", password: "fake-login-pass", totp: "JBSWY3DPEHPK3PXP" }, TEAM_READER);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.item).toMatchObject({ type: "login", name: "GitHub work", site: "github.com", username: "dev@example.com", hasTotp: true });
    expect(JSON.stringify(items.list(TEAM_READER))).not.toContain("fake-login-pass");
    expect(items.reveal(created.item.id, "password", TEAM_READER)).toEqual({ ok: true, value: "fake-login-pass" });
    expect(items.reveal(created.item.id, "totp", TEAM_READER).ok).toBe(true);
    const updated = items.update(created.item.id, { name: "GitHub personal", tags: ["code"], access: { grants: [{ kind: "worker", id: "w1" }] } }, TEAM_READER);
    expect(updated).toMatchObject({ ok: true, item: { name: "GitHub personal", tags: ["code"], access: { grants: [{ kind: "worker", id: "w1" }] } } });
    expect(store.usableFor("github.com", "w1").map((login) => login.id)).toEqual([created.item.id]);
    expect(store.usableFor("github.com", "w2")).toEqual([]);
    expect(items.remove(created.item.id, TEAM_READER)).toBe(true);
    expect(items.list(TEAM_READER)).toEqual([]);
  });
});
