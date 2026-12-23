import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { decryptBrowserState, encryptBrowserState } from "../browser-sites.ts";
import { VaultLockedError, VaultStore, TEAM_READER } from "../vault-store.ts";
import { EMAIL_FILE, EmailStore, emailKey, mainSecretName, smtpSecretName } from "./store.ts";

const PASSWORD = "fake-mailbox-password-migration";
const SMTP_PASSWORD = "fake-smtp-password-migration";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function dir() { const value = mkdtempSync(join(tmpdir(), "omb-mail-store-")); dirs.push(value); return value; }

function legacyFile(dataDir: string, accounts = [{ address: "me@shop.example", username: "me", password: PASSWORD, smtpPassword: SMTP_PASSWORD, imap: { host: "imap.shop.example", port: 993, secure: true }, smtp: { host: "smtp.shop.example", port: 465, secure: true }, connectedAt: 1 }]) {
  const key = emailKey(dataDir, true)!;
  writeFileSync(join(dataDir, EMAIL_FILE), encryptBrowserState(JSON.stringify({ version: 1, accounts }), key));
  return key;
}

describe("mailbox passwords in the Vault", () => {
  it("migrates a version 1 mailbox into the Vault without losing it, and rewrites the file with no password", () => {
    const dataDir = dir();
    const key = legacyFile(dataDir);
    const vault = new VaultStore({ dataDir });
    const store = new EmailStore(dataDir, vault);
    const account = store.get("me@shop.example");
    expect(account).toMatchObject({ address: "me@shop.example", username: "me", password: PASSWORD, smtpPassword: SMTP_PASSWORD });
    const onDisk = decryptBrowserState(readFileSync(join(dataDir, EMAIL_FILE)), key);
    expect(onDisk).not.toContain(PASSWORD);
    expect(onDisk).not.toContain(SMTP_PASSWORD);
    expect(JSON.parse(onDisk)).toMatchObject({ version: 2 });
    expect(onDisk).not.toMatch(/"password"|"smtpPassword"/u);
    const secrets = vault.listSecrets(TEAM_READER);
    expect(secrets.map((secret) => secret.name).sort()).toEqual([mainSecretName("me@shop.example"), smtpSecretName("me@shop.example")].sort());
    for (const secret of secrets) {
      expect(secret).toMatchObject({ bots: [], source: "settings", refOnly: true });
      expect(["fake-mailbox-password-migration", "fake-smtp-password-migration"]).toContain(vault.secret(secret.id)!.value);
    }
    // A fresh process reads the same mailbox from the Vault, not from a password in the file.
    const reopened = new EmailStore(dataDir, new VaultStore({ dataDir }));
    expect(reopened.get("me@shop.example")?.password).toBe(PASSWORD);
    expect(JSON.stringify(reopened.listMeta())).not.toContain(PASSWORD);
    expect(JSON.stringify(reopened.listMeta())).not.toContain(SMTP_PASSWORD);
  });

  it("keeps a version 1 file untouched while the Vault is locked, then migrates after unlock", () => {
    const dataDir = dir();
    legacyFile(dataDir);
    const vault = new VaultStore({ dataDir });
    vault.lock();
    const store = new EmailStore(dataDir, vault);
    expect(() => store.get("me@shop.example")).toThrow(VaultLockedError);
    expect(store.secretValues()).toEqual([]);
    vault.unlock();
    expect(store.get("me@shop.example")?.password).toBe(PASSWORD);
  });

  it("stores new mailboxes only in the Vault and removes their secrets on disconnect", () => {
    const dataDir = dir();
    const vault = new VaultStore({ dataDir });
    const store = new EmailStore(dataDir, vault);
    store.put({ address: "new@shop.example", username: "new", password: PASSWORD, imap: { host: "imap.shop.example", port: 993, secure: true }, connectedAt: 2 });
    const key = emailKey(dataDir, false)!;
    expect(decryptBrowserState(readFileSync(join(dataDir, EMAIL_FILE)), key)).not.toContain(PASSWORD);
    expect(vault.listSecrets(TEAM_READER).filter((secret) => secret.name === mainSecretName("new@shop.example"))).toHaveLength(1);
    expect(store.remove("new@shop.example")).toBe(true);
    expect(store.list()).toEqual([]);
    expect(vault.listSecrets(TEAM_READER).filter((secret) => secret.name === mainSecretName("new@shop.example"))).toEqual([]);
  });
});
