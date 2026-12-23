/**
 * The Vault: saved logins (shared/logins.ts) and saved secrets, kept
 * encrypted on the computer OpenMausBot runs on. A bot uses a saved secret
 * through a one-use reference or a private file and never sees it. Clients
 * see a saved secret as a list row, never its value.
 */
import { CUSTOM_SECRET_LABEL_MAX } from "./credential-request.ts";
import type { LoginBots, OnePasswordItemRef } from "./logins.ts";
import type { VaultAccess } from "./vault-access.ts";

export type { VaultAccess, VaultGrant, VaultPrincipal } from "./vault-access.ts";

/** The new Vault item types. Login items reuse the saved-login records. */
export const VAULT_ITEM_TYPES = ["card", "contact", "api_key", "crypto"] as const;
export type VaultItemType = (typeof VAULT_ITEM_TYPES)[number];
export type VaultItemKind = VaultItemType | "login";

/** Fields a person must unlock the device to see. */
export const VAULT_SENSITIVE_FIELDS: Readonly<Record<VaultItemKind, readonly string[]>> = {
  login: ["password", "totp"],
  card: ["name", "number", "expiry", "cvc", "address"],
  contact: ["name", "phone", "email", "address"],
  api_key: ["key"],
  crypto: ["secret"],
};

/** Label shown in the app for each type. */
export const VAULT_TYPE_LABELS: Readonly<Record<VaultItemKind, string>> = {
  login: "Login",
  card: "Card",
  contact: "Contact",
  api_key: "API key",
  crypto: "Crypto",
};

/** What a list row may carry: no field values. */
export interface VaultItemSummary {
  id: string;
  type: VaultItemKind;
  name: string;
  tags: string[];
  note: string;
  access: VaultAccess;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
  source?: "card" | "settings" | "import";
  /** Login list hint: its site and username are already shown by the login list. */
  site?: string;
  username?: string;
  hasTotp?: boolean;
  hasPassword?: boolean;
  /** Extra fields of an API key, by label. Values are never listed. */
  extraFields?: string[];
}

/** The validated fields one item stores, per type. Every value is a string. */
export interface VaultItemRecord {
  id: string;
  type: VaultItemType;
  name: string;
  tags: string[];
  note: string;
  access: VaultAccess;
  fields: Record<string, string>;
  extra: Array<{ label: string; value: string }>;
  source: "settings" | "import";
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
  person?: string;
}

export const VAULT_ITEM_NAME_MAX = 120;
export const VAULT_ITEM_TAGS_MAX = 20;
export const VAULT_ITEM_TAG_MAX = 40;
export const VAULT_ITEM_NOTE_MAX = 2_000;
export const VAULT_ITEM_FIELD_MAX_BYTES = 4_096;
export const VAULT_ITEMS_MAX = 2_000;
export const VAULT_CSV_MAX_BYTES = 10 * 1024 * 1024;
export const VAULT_CSV_MAX_ROWS = 5_000;

/** The field keys each type accepts. */
export const VAULT_TYPE_FIELDS: Readonly<Record<VaultItemType, readonly string[]>> = {
  card: ["name", "number", "expiry", "cvc", "address"],
  contact: ["name", "phone", "email", "address", "company"],
  api_key: ["service", "key"],
  crypto: ["address", "secret", "secretKind", "network"],
};

/** Fields that are secret for every type. Other fields (service, network, tags, note) are metadata. */
export const VAULT_SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  "password", "totp", "name", "number", "expiry", "cvc", "address", "phone", "email", "key", "secret",
]);

export const VAULT_LOCKED_MESSAGE = "The Vault is locked on this computer. Ask the person to unlock it in the Vault page.";
export const VAULT_ACCESS_REFUSAL = "You are not on the who-can-use list for this Vault item.";

/** One saved secret as Settings shows it. There is no value field, and no
 * route ever returns one: a saved value is only ever replaced. */
export interface VaultSecret {
  id: string;
  /** What the person or the asking bot called it, such as Stripe secret key. */
  name: string;
  /** A bot's secure card, or Settings. */
  source: "card" | "settings";
  bots: LoginBots;
  /** Given on a card for OpenMausBot's own tools only, so it is never written to a file a bot's commands read. */
  refOnly?: true;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
}

export const VAULT_SECRET_NAME_MAX = CUSTOM_SECRET_LABEL_MAX;
export const SECRET_VALUE_MAX_BYTES = 4_096;

/** The form two secret names are compared in: "Stripe secret key" and "stripe-secret-key" are one name. */
export function vaultNameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** A secret from a linked password manager, as the Vault lists it: its name and field names, never a value. It is
 * changed in the manager, and its group in the manager says which bots may use it. */
export interface LinkedSecret {
  id: string;
  name: string;
  /** Its other fields, each asked for as "<name> <field>"; the name alone is its main value. */
  fields: string[];
  source: "linked";
  /** Who it is linked from, such as 1password. */
  provider: string;
  bots: LoginBots;
  readOnly: true;
  lastUsedAt?: number;
  /** From 1Password: its item, and whether its bots are its own choice rather than its vault's. */
  onePassword?: OnePasswordItemRef;
}

/** A saved item a secure card offers under "Use a saved one": its name only. Picking it lets the asking bot use it. */
export interface VaultChoice {
  id: string;
  name: string;
  /** Who it is linked from, such as 1password; absent for one saved in the Vault. */
  provider?: string;
}
