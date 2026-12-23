// Shared paid-feature entitlement record. Pure helpers only; the app keeps an
// identical copy in src/features/entitlements/model.ts. The organisation plan
// signs this record and the engine verifies it before CRM can be used.

export const CRM_FEATURE = "crm" as const;

export type PaidFeature = typeof CRM_FEATURE;

export type CrmEntitlementPayload = {
  feature: typeof CRM_FEATURE;
  /** Organisation (or account) the plan belongs to. */
  subject: string;
  plan: string;
  active: boolean;
  issuedAt: number;
  expiresAt: number | null;
};

export type SignedCrmEntitlement = CrmEntitlementPayload & {
  /** Base64url ECDSA P-256 SHA-256 signature over the canonical payload. */
  signature: string;
  keyId?: string;
};

export type EntitlementCheck =
  | { active: true }
  | { active: false; reason: string };

const MAX_SUBJECT = 200;
const MAX_PLAN = 80;
const MAX_SIGNATURE = 512;
const MAX_KEY_ID = 80;
const FUTURE_SKEW_MS = 5 * 60 * 1000;

/** The exact bytes that are signed and verified. */
export function crmEntitlementSigningText(
  record: CrmEntitlementPayload,
): string {
  return JSON.stringify({
    feature: record.feature,
    subject: record.subject,
    plan: record.plan,
    active: record.active,
    issuedAt: record.issuedAt,
    expiresAt: record.expiresAt,
  });
}

export function parseSignedCrmEntitlement(
  raw: unknown,
): SignedCrmEntitlement | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.feature !== CRM_FEATURE) return null;
  if (typeof value.subject !== "string") return null;
  const subject = value.subject.trim();
  if (!subject || subject.length > MAX_SUBJECT) return null;
  if (typeof value.plan !== "string") return null;
  const plan = value.plan.trim();
  if (!plan || plan.length > MAX_PLAN) return null;
  if (typeof value.active !== "boolean") return null;
  if (
    typeof value.issuedAt !== "number" ||
    !Number.isFinite(value.issuedAt) ||
    value.issuedAt <= 0
  ) {
    return null;
  }
  const expiresAt =
    value.expiresAt === null || value.expiresAt === undefined
      ? null
      : typeof value.expiresAt === "number" && Number.isFinite(value.expiresAt)
        ? value.expiresAt
        : Number.NaN;
  if (typeof expiresAt === "number" && Number.isNaN(expiresAt)) return null;
  if (typeof value.signature !== "string") return null;
  const signature = value.signature.trim();
  if (!signature || signature.length > MAX_SIGNATURE) return null;
  const keyId =
    typeof value.keyId === "string" && value.keyId.trim()
      ? value.keyId.trim().slice(0, MAX_KEY_ID)
      : undefined;
  return {
    feature: CRM_FEATURE,
    subject,
    plan,
    active: value.active,
    issuedAt: value.issuedAt,
    expiresAt,
    signature,
    ...(keyId ? { keyId } : {}),
  };
}

/** Local checks after the signature has been verified. */
export function checkCrmEntitlement(
  record: CrmEntitlementPayload,
  options: { now: number; subject?: string | null },
): EntitlementCheck {
  if (!record.active) return { active: false, reason: "not_active" };
  if (record.issuedAt > options.now + FUTURE_SKEW_MS) {
    return { active: false, reason: "not_yet_valid" };
  }
  if (record.expiresAt !== null && options.now >= record.expiresAt) {
    return { active: false, reason: "expired" };
  }
  if (
    options.subject !== undefined &&
    options.subject !== null &&
    options.subject !== "" &&
    record.subject !== options.subject
  ) {
    return { active: false, reason: "wrong_subject" };
  }
  return { active: true };
}
