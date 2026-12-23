// The person's mailboxes: server settings and a pointer to each password in the Vault. No password lives in this file.
// Version 1 files (password sealed under email-key) are moved into the Vault once, then rewritten as version 2 without
// passwords. The store keeps the same email.json.enc and email-key for non-secret account metadata and the cache key.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import { decryptBrowserState, encryptBrowserState } from "../browser-sites.ts";
import { VaultLockedError, VaultStore } from "../vault-store.ts";

export const EMAIL_FILE = "email.json.enc";
export const EMAIL_KEY_FILE = "email-key";
export const MAX_EMAIL_ACCOUNTS = 10;

const serverSchema = z.object({ host: z.string().min(1).max(253), port: z.number().int().min(1).max(65_535), secure: z.boolean() });
const common = {
  address: z.string().min(3).max(320),
  username: z.string().min(1).max(320),
  imap: serverSchema,
  smtp: serverSchema.optional(),
  smtpUsername: z.string().min(1).max(320).optional(),
  connectedAt: z.number(),
  problem: z.string().max(400).optional(),
  sendingProblem: z.string().max(400).optional(),
  smtpTried: serverSchema.optional(),
};
const legacyAccountSchema = z.object({
  ...common,
  password: z.string().min(1).max(4_096),
  smtpPassword: z.string().min(1).max(4_096).optional(),
});
const metaAccountSchema = z.object({
  ...common,
  secretId: z.string().min(1).max(200),
  smtpSecretId: z.string().min(1).max(200).optional(),
});
const legacyFileSchema = z.object({ version: z.literal(1), accounts: z.array(legacyAccountSchema).max(MAX_EMAIL_ACCOUNTS) });
const fileSchema = z.object({ version: z.literal(2), accounts: z.array(metaAccountSchema).max(MAX_EMAIL_ACCOUNTS) });

export type EmailServer = z.infer<typeof serverSchema>;
export type StoredEmailAccount = z.infer<typeof metaAccountSchema>;
/** One mailbox as the client sees it, with its passwords resolved from the Vault for this call only. Never serialized. */
export type EmailAccount = Omit<StoredEmailAccount, "secretId" | "smtpSecretId"> & {
  password: string;
  smtpPassword?: string;
  secretId?: string;
  smtpSecretId?: string;
};
type MetaFile = z.infer<typeof fileSchema>;

const EMPTY: MetaFile = { version: 2, accounts: [] };

export const mainSecretName = (address: string) => `Work email: ${address}`;
export const smtpSecretName = (address: string) => `Work email sending: ${address}`;

/** A mailbox from an older computer or a cloud move, with its password; null if not one. */
export function parseEmailAccount(value: unknown): EmailAccount | null {
  const parsed = legacyAccountSchema.safeParse(value);
  return parsed.success ? withoutReadOnlyProblem(parsed.data) : null;
}

function withoutReadOnlyProblem<T extends { smtp?: EmailServer; problem?: string }>(account: T): T {
  if (account.smtp || !account.problem?.startsWith("Reading works.")) return account;
  const { problem: _problem, ...rest } = account;
  return rest as T;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Reads the email key, creating it when asked. The same key seals account metadata and the mail cache. */
export function emailKey(dataDir: string, create: boolean): string | null {
  const keyFile = join(dataDir, EMAIL_KEY_FILE);
  try {
    const existing = readFileSync(keyFile, "utf8").trim();
    if (/^[0-9a-f]{64}$/u.test(existing)) return existing;
  } catch {}
  if (!create) return null;
  const key = randomBytes(32).toString("hex");
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  writeFileAtomic(keyFile, `${key}\n`, { mode: 0o600 });
  return key;
}

export class EmailStore {
  private readonly dataDir: string;
  private readonly file: string;
  private metaCache: MetaFile | null = null;
  private unreadableWarned = false;
  private vaultStore: VaultStore | null;

  constructor(dataDir: string, vault?: VaultStore) {
    this.dataDir = dataDir;
    this.file = join(dataDir, EMAIL_FILE);
    this.vaultStore = vault ?? null;
  }

  private vault(): VaultStore {
    this.vaultStore ??= new VaultStore({ dataDir: this.dataDir });
    return this.vaultStore;
  }

  private read(): MetaFile {
    if (this.metaCache) return this.metaCache;
    let data: MetaFile = EMPTY;
    if (existsSync(this.file)) {
      const key = emailKey(this.dataDir, false);
      try {
        if (!key) throw new Error("missing key");
        const raw = JSON.parse(decryptBrowserState(readFileSync(this.file), key)) as { version?: unknown };
        if (raw.version === 2) {
          data = fileSchema.parse(raw);
          data = { ...data, accounts: data.accounts.map((account) => withoutReadOnlyProblem(account)) };
        } else {
          const legacy = legacyFileSchema.parse(raw);
          data = this.migrate(legacy.accounts);
        }
      } catch (error) {
        // A locked Vault must not lose or hide a version 1 file: keep it untouched and try again after unlock.
        if (error instanceof VaultLockedError) throw error;
        // Never log an unreadable file's contents.
        if (!this.unreadableWarned) console.warn("Email: the saved mailboxes could not be opened; connect them again");
        this.unreadableWarned = true;
      }
    }
    this.metaCache = data;
    return data;
  }

  /** Moves passwords out of a version 1 file into the Vault, then rewrites the file without them. */
  private migrate(accounts: z.infer<typeof legacyAccountSchema>[]): MetaFile {
    const vault = this.vault();
    const migrated: StoredEmailAccount[] = accounts.map((legacy) => {
      const main = vault.saveSecret({ name: mainSecretName(legacy.address), value: legacy.password, source: "settings", bots: [], refOnly: true });
      const distinct = legacy.smtpPassword && legacy.smtpPassword !== legacy.password ? legacy.smtpPassword : undefined;
      const smtp = distinct ? vault.saveSecret({ name: smtpSecretName(legacy.address), value: distinct, source: "settings", bots: [], refOnly: true }) : undefined;
      const { password: _password, smtpPassword: _smtpPassword, ...rest } = legacy;
      return { ...rest, secretId: main.id, ...(smtp ? { smtpSecretId: smtp.id } : {}) };
    });
    const data: MetaFile = { version: 2, accounts: migrated.map((account) => withoutReadOnlyProblem(account)) };
    this.writeMeta(data.accounts);
    return data;
  }

  private writeMeta(accounts: StoredEmailAccount[]): void {
    const parsed = fileSchema.parse({ version: 2, accounts });
    const key = emailKey(this.dataDir, true)!;
    mkdirSync(this.dataDir, { recursive: true });
    writeFileAtomic(this.file, encryptBrowserState(JSON.stringify(parsed), key), { mode: 0o600 });
    this.metaCache = parsed;
  }

  private hydrate(meta: StoredEmailAccount): EmailAccount {
    const vault = this.vault();
    const main = vault.secret(meta.secretId);
    if (!main) throw new Error("The mailbox password is missing from the Vault. Connect the mailbox again.");
    const smtp = meta.smtpSecretId ? vault.secret(meta.smtpSecretId) : null;
    if (meta.smtpSecretId && !smtp) throw new Error("The outgoing password is missing from the Vault. Check the outgoing server again.");
    const { secretId, smtpSecretId, ...rest } = meta;
    return { ...rest, password: main.value, ...(smtp ? { smtpPassword: smtp.value } : {}), secretId, ...(smtpSecretId ? { smtpSecretId } : {}) };
  }

  /** Non-secret account rows; these still work while the Vault is locked. */
  listMeta(): readonly StoredEmailAccount[] {
    return this.read().accounts;
  }

  list(): readonly EmailAccount[] {
    return this.listMeta().map((account) => this.hydrate(account));
  }

  get(address: string): EmailAccount | null {
    const meta = this.listMeta().find((account) => same(account.address, address));
    return meta ? this.hydrate(meta) : null;
  }

  /** Adds a mailbox, or replaces the one at that address. Passwords go straight into the Vault. */
  put(account: EmailAccount): void {
    const current = this.listMeta().find((other) => same(other.address, account.address));
    const vault = this.vault();
    let secretId = current?.secretId;
    const existingMain = secretId ? vault.secret(secretId) : null;
    if (existingMain) {
      if (existingMain.value !== account.password) vault.updateSecret(existingMain.id, { value: account.password });
    } else {
      const saved = vault.saveSecret({ name: mainSecretName(account.address), value: account.password, source: "settings", bots: [], refOnly: true });
      secretId = saved.id;
      if (current?.secretId && current.secretId !== saved.id) vault.removeSecret(current.secretId);
    }
    let smtpSecretId = current?.smtpSecretId;
    const distinct = account.smtpPassword && account.smtpPassword !== account.password ? account.smtpPassword : undefined;
    if (distinct) {
      const existingSmtp = smtpSecretId ? vault.secret(smtpSecretId) : null;
      if (existingSmtp) {
        if (existingSmtp.value !== distinct) vault.updateSecret(existingSmtp.id, { value: distinct });
      } else {
        const saved = vault.saveSecret({ name: smtpSecretName(account.address), value: distinct, source: "settings", bots: [], refOnly: true });
        smtpSecretId = saved.id;
      }
    } else if (smtpSecretId) {
      vault.removeSecret(smtpSecretId);
      smtpSecretId = undefined;
    }
    const { password: _password, smtpPassword: _smtpPassword, secretId: _secretId, smtpSecretId: _smtpSecretId, ...rest } = account;
    const meta: StoredEmailAccount = { ...rest, secretId: secretId!, ...(smtpSecretId ? { smtpSecretId } : {}) };
    this.writeMeta([...this.listMeta().filter((other) => !same(other.address, account.address)), meta]);
  }

  remove(address: string): boolean {
    const current = this.listMeta().find((account) => same(account.address, address));
    const kept = this.listMeta().filter((account) => !same(account.address, address));
    if (!current) return false;
    const vault = this.vault();
    vault.removeSecret(current.secretId);
    if (current.smtpSecretId) vault.removeSecret(current.smtpSecretId);
    if (kept.length) this.writeMeta(kept);
    else { this.metaCache = EMPTY; rmSync(this.file, { force: true }); }
    return true;
  }

  /** Says the password stopped working, only while it is still the one that failed. */
  markProblem(address: string, password: string, problem: string | undefined): void {
    const current = this.get(address);
    if (!current || current.password !== password || current.problem === problem) return;
    const { problem: _problem, ...rest } = current;
    this.put({ ...rest, ...(problem ? { problem } : {}) });
  }

  /** Says sending stopped working, only while the outgoing server and its password are still the ones that failed. */
  markSendingProblem(failed: Pick<EmailAccount, "address" | "password" | "smtp" | "smtpPassword">, problem: string): void {
    const current = this.get(failed.address);
    if (!current || current.password !== failed.password || current.smtpPassword !== failed.smtpPassword || current.smtp?.host !== failed.smtp?.host || current.smtp?.port !== failed.smtp?.port || current.sendingProblem === problem) return;
    this.put({ ...current, sendingProblem: problem });
  }

  /** The saved mailbox passwords, for secret redaction. Never throws while the Vault is locked. */
  secretValues(): string[] {
    try {
      const vault = this.vault();
      const values: string[] = [];
      for (const account of this.listMeta()) {
        const main = vault.secret(account.secretId)?.value;
        if (main) values.push(main);
        const smtp = account.smtpSecretId ? vault.secret(account.smtpSecretId)?.value : undefined;
        if (smtp) values.push(smtp);
      }
      return values;
    } catch (error) {
      if (error instanceof VaultLockedError) return [];
      return [];
    }
  }
}
