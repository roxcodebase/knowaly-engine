// CRM paid-feature gate. The signed organisation record is cached in the
// account data directory. CRM stays completely off (no database, no routes,
// no agent tools) unless the record verifies and is active.
import { createPublicKey, verify } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  checkCrmEntitlement,
  crmEntitlementSigningText,
  parseSignedCrmEntitlement,
  type SignedCrmEntitlement,
} from "../shared/entitlements.ts";

export const CRM_GATE_FILE = "entitlements/crm.json";

export interface CrmGateOptions {
  dataDir: string;
  /** Base64 SPKI DER or PEM P-256 public key. Missing means CRM is off. */
  publicKey?: string | undefined;
  now?: () => number;
  /** Only honoured by tests; never enable in production code. */
  devOverride?: boolean;
}

export type CrmGateCheck =
  | { active: true; record: SignedCrmEntitlement }
  | { active: false; reason: string; record?: SignedCrmEntitlement };

export function crmGatePath(dataDir: string): string {
  return join(dataDir, CRM_GATE_FILE);
}

function publicKeyPem(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.includes("BEGIN PUBLIC KEY")) return trimmed;
  const compact = trimmed.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(compact)) return null;
  const lines = compact.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----\n`;
}

/** Verify the record signature with Node's crypto (P-256 / SHA-256, P1363). */
export function verifyCrmEntitlement(
  raw: unknown,
  options: { publicKey?: string | undefined; now?: number; subject?: string | null },
): { active: true; record: SignedCrmEntitlement } | { active: false; reason: string; record?: SignedCrmEntitlement } {
  const record = parseSignedCrmEntitlement(raw);
  if (!record) return { active: false, reason: "malformed" };
  if (!options.publicKey) return { active: false, reason: "no_public_key", record };
  const pem = publicKeyPem(options.publicKey);
  if (!pem) return { active: false, reason: "bad_public_key", record };
  let valid = false;
  try {
    const signature = Buffer.from(record.signature, "base64url");
    if (!signature.length || signature.length > 256) {
      return { active: false, reason: "bad_signature", record };
    }
    valid = verify(
      "sha256",
      Buffer.from(crmEntitlementSigningText(record), "utf8"),
      { key: createPublicKey(pem), dsaEncoding: "ieee-p1363" },
      signature,
    );
  } catch {
    valid = false;
  }
  if (!valid) return { active: false, reason: "bad_signature", record };
  const checked = checkCrmEntitlement(record, {
    now: options.now ?? Date.now(),
    subject: options.subject,
  });
  if (!checked.active) return { active: false, reason: checked.reason, record };
  return { active: true, record };
}

export function readCrmGate(options: CrmGateOptions): CrmGateCheck {
  if (options.devOverride === true && process.env.NODE_ENV === "test") {
    return {
      active: true,
      record: {
        feature: "crm",
        subject: "test",
        plan: "test",
        active: true,
        issuedAt: 0,
        expiresAt: null,
        signature: "",
      },
    };
  }
  const file = crmGatePath(options.dataDir);
  if (!existsSync(file)) return { active: false, reason: "no_entitlement" };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { active: false, reason: "unreadable" };
  }
  return verifyCrmEntitlement(raw, {
    publicKey: options.publicKey,
    now: options.now?.(),
  });
}

export function crmGateActive(options: CrmGateOptions): boolean {
  return readCrmGate(options).active;
}

/** Store a verified signed record. Invalid records are refused. */
export function writeCrmGate(
  options: CrmGateOptions,
  raw: unknown,
): { ok: true; enabled: boolean; record: SignedCrmEntitlement } | { ok: false; error: string } {
  const checked = verifyCrmEntitlement(raw, {
    publicKey: options.publicKey,
    now: options.now?.(),
  });
  // An inactive but correctly signed record is still cacheable (it says "off");
  // a bad signature is always refused.
  if (!checked.record) return { ok: false, error: "The entitlement record is invalid." };
  if (!checked.active && checked.reason === "bad_signature") {
    return { ok: false, error: "The entitlement signature is invalid." };
  }
  if (!checked.active && checked.reason === "no_public_key") {
    return { ok: false, error: "No CRM entitlement public key is configured." };
  }
  const file = crmGatePath(options.dataDir);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(checked.record, null, 2)}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Ignore filesystems without POSIX modes.
  }
  return { ok: true, enabled: checked.active, record: checked.record };
}

export function clearCrmGate(dataDir: string): void {
  const file = crmGatePath(dataDir);
  try {
    rmSync(file, { force: true });
  } catch {
    // Already gone.
  }
}

/** Env wiring shared by status checks and tests. */
export function crmGateOptionsFromEnv(dataDir: string, env: NodeJS.ProcessEnv = process.env): CrmGateOptions {
  return {
    dataDir,
    publicKey: env.KNOWALY_CRM_ENTITLEMENT_PUBLIC_KEY,
    now: Date.now,
    devOverride: env.NODE_ENV === "test" && env.KNOWALY_CRM_DEV_OVERRIDE === "1",
  };
}
