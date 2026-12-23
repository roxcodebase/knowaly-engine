// Who may use one Vault item. A caller is resolved by the server (a Worker id, an agent's
// public key, or the current Bestie); no tool argument names a caller.
import type { LoginBots } from "./logins.ts";

export type VaultGrant =
  | { kind: "bestie" }
  | { kind: "agent"; id: string }
  | { kind: "worker"; id: string };

/** Everyone in the workspace, or a selected list. An empty list means only the person. */
export type VaultAccess = { everyone: true } | { grants: VaultGrant[] };

export type VaultPrincipal =
  | { kind: "bestie" }
  | { kind: "agent"; id: string }
  | { kind: "worker"; id: string };

const ID_MAX = 128;
const cleanId = (value: unknown): string | null =>
  typeof value === "string" && /^[\w:.@-]{1,128}$/u.test(value) && value.length <= ID_MAX ? value : null;

export const OPEN_TO_EVERYONE: VaultAccess = { everyone: true };
export const ONLY_PERSON: VaultAccess = { grants: [] };

export function parseVaultAccess(raw: unknown): { ok: true; value: VaultAccess } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: ONLY_PERSON };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "access must be an object" };
  const record = raw as Record<string, unknown>;
  if (record.everyone === true) {
    if (record.grants !== undefined) return { ok: false, error: "access cannot be both everyone and a list" };
    return { ok: true, value: OPEN_TO_EVERYONE };
  }
  if (!Array.isArray(record.grants) || record.grants.length > 500) return { ok: false, error: "access must list who may use it" };
  const grants: VaultGrant[] = [];
  for (const entry of record.grants) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { ok: false, error: "access has an invalid entry" };
    const item = entry as Record<string, unknown>;
    if (item.kind === "bestie") {
      if (!grants.some((one) => one.kind === "bestie")) grants.push({ kind: "bestie" });
      continue;
    }
    if (item.kind === "agent" || item.kind === "worker") {
      const id = cleanId(item.id);
      if (!id) return { ok: false, error: "access has an invalid id" };
      if (!grants.some((one) => one.kind !== "bestie" && one.kind === item.kind && one.id === id)) grants.push({ kind: item.kind, id });
      continue;
    }
    return { ok: false, error: "access entry kind must be bestie, agent or worker" };
  }
  return { ok: true, value: { grants } };
}

/** The old bots field as access: all Workers, or those Workers. */
export function accessFromBots(bots: LoginBots): VaultAccess {
  return bots === "all" ? OPEN_TO_EVERYONE : { grants: bots.map((id) => ({ kind: "worker", id })) };
}

/** The old bots field, for code that still asks "which Workers": used so old builds and filled logins stay safe. */
export function botsFromAccess(access: VaultAccess): LoginBots {
  if ("everyone" in access) return "all";
  return access.grants.flatMap((one) => (one.kind === "worker" ? [one.id] : []));
}

export function principalKey(principal: VaultPrincipal): string {
  return principal.kind === "bestie" ? "bestie" : `${principal.kind}:${principal.id}`;
}

export function samePrincipal(a: VaultPrincipal, b: VaultPrincipal): boolean {
  return principalKey(a) === principalKey(b);
}

export function accessAllows(access: VaultAccess, principal: VaultPrincipal): boolean {
  if ("everyone" in access) return true;
  return access.grants.some((one) => {
    if (one.kind === "bestie") return principal.kind === "bestie";
    if (principal.kind !== one.kind) return false;
    return principal.id === one.id;
  });
}

/** Access for one item: its access list when present, else the legacy bots list. */
export function itemAccess(item: { access?: VaultAccess; bots: LoginBots }): VaultAccess {
  return item.access ?? accessFromBots(item.bots);
}

export function accessSummary(access: VaultAccess): string {
  if ("everyone" in access) return "Everyone in the workspace";
  if (access.grants.length === 0) return "Only you";
  return access.grants.map((one) => (one.kind === "bestie" ? "Bestie" : one.kind === "agent" ? `Agent ${one.id}` : `Worker ${one.id}`)).join(", ");
}
