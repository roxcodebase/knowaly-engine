// Shared CRM model: pure types, validation and CSV helpers used by the engine
// and copied verbatim into the app. No runtime imports.

export const CRM_DEFAULT_WORKSPACE = "default";
export const CRM_EXPORT_FORMAT = "knowaly-crm";
export const CRM_SCHEMA_VERSION = 2;
export const CRM_DEFAULT_CURRENCY = "ZAR";
export const CRM_PAGE_SIZE = 50;
export const CRM_MAX_PAGE_SIZE = 100;
export const CRM_MAX_PIPELINES = 10;
export const CRM_MAX_STAGES = 20;
export const CRM_MAX_NAME_CHARS = 120;
export const CRM_MAX_TITLE_CHARS = 160;
export const CRM_MAX_EMAIL_CHARS = 320;
export const CRM_MAX_PHONE_CHARS = 60;
export const CRM_MAX_TEXT_CHARS = 300;
export const CRM_MAX_NOTE_CHARS = 4000;
export const CRM_MAX_TAGS = 20;
export const CRM_MAX_TAG_CHARS = 40;
export const CRM_MAX_EXTRA_EMAILS = 10;
export const CRM_MAX_PHONES = 10;
export const CRM_MAX_IMPORT_ROWS = 5000;
export const CRM_MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const CRM_MAX_EXPORT_ROWS = 10000;
export const CRM_MAX_DESCRIPTION_CHARS = 4000;
export const CRM_STAGE_NAME_CHARS = 60;
export const CRM_PIPELINE_NAME_CHARS = 80;

export const CRM_DEFAULT_STAGES = [
  "New",
  "Contacted",
  "Qualified",
  "Proposal",
  "Won",
  "Lost",
] as const;

export const CRM_SCOPES = ["workspace", "organisation"] as const;
export type CrmScope = (typeof CRM_SCOPES)[number];

export const CRM_CONTACT_STATUSES = ["lead", "customer"] as const;
export type CrmContactStatus = (typeof CRM_CONTACT_STATUSES)[number];

export const CRM_IMPORT_TYPES = ["contacts", "companies", "deals"] as const;
export type CrmImportType = (typeof CRM_IMPORT_TYPES)[number];

export const CRM_RECORD_TYPES = ["contact", "company", "deal", "note"] as const;
export type CrmRecordType = (typeof CRM_RECORD_TYPES)[number];

export const CRM_CSV_COLUMNS: Record<CrmImportType, readonly string[]> = {
  contacts: [
    "name",
    "email",
    "phone",
    "title",
    "company",
    "status",
    "tags",
    "scope",
  ],
  companies: ["name", "domain", "website", "phone", "address", "tags", "scope"],
  deals: [
    "title",
    "amount",
    "currency",
    "pipeline",
    "stage",
    "contact_email",
    "company",
    "close_date",
  ],
};

export type CrmContact = {
  id: string;
  workspaceId: string;
  scope: CrmScope;
  name: string;
  email: string;
  emails: string[];
  phones: string[];
  title: string;
  companyId: string | null;
  ownerId: string | null;
  status: CrmContactStatus;
  tags: string[];
  source: string;
  description?: string;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmCompany = {
  id: string;
  workspaceId: string;
  scope: CrmScope;
  name: string;
  domain: string;
  website: string;
  phone: string;
  address: string;
  ownerId: string | null;
  tags: string[];
  source: string;
  /** Optional v2 fields; older v1 rows serialise with safe defaults. */
  description?: string;
  city?: string;
  state?: string;
  country?: string;
  postcode?: string;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmStage = {
  id: string;
  pipelineId: string;
  name: string;
  position: number;
};

export type CrmPipeline = {
  id: string;
  workspaceId: string;
  name: string;
  isDefault: boolean;
  position: number;
  stages: CrmStage[];
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
};

export type CrmDeal = {
  id: string;
  workspaceId: string;
  title: string;
  amount: number | null;
  currency: string;
  closeDate: string | null;
  contactId: string | null;
  companyId: string | null;
  ownerId: string | null;
  pipelineId: string;
  stageId: string;
  source: string;
  /** v2 lead fields; optional so existing v1-shaped fixtures still typecheck. */
  description?: string;
  leadType?: string;
  outcome?: string;
  wonLostReason?: string;
  closedAt?: number | null;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmNote = {
  id: string;
  workspaceId: string;
  recordType: CrmRecordType;
  recordId: string;
  body: string;
  pinned: boolean;
  authorId: string;
  authorName: string;
  source: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmMailLink = {
  id: string;
  workspaceId: string;
  contactId: string;
  mailbox: string;
  folder: string;
  uid: number;
  threadKey: string;
  subject: string;
  lastAt: number;
  createdBy: string;
  createdAt: number;
};

export type CrmAuditEntry = {
  id: string;
  workspaceId: string;
  action: string;
  recordType: CrmRecordType;
  recordId: string;
  actorId: string;
  actorRole: string;
  actorKind: string;
  source: string;
  summary: string;
  at: number;
};

export type CrmPermissions = {
  actorId: string;
  actorRole: "owner" | "admin" | "member";
  actorKind: "person" | "agent" | "worker";
  canManage: boolean;
  canEdit: boolean;
};

export type CrmCounts = {
  contacts: number;
  companies: number;
  deals: number;
  notes: number;
  openDeals: number;
  openValue: number;
  wonValue: number;
};

export type CrmState = {
  workspaceId: string;
  pipelines: CrmPipeline[];
  counts: CrmCounts;
  permissions: CrmPermissions;
  defaultCurrency: string;
};

export type CrmContactDetail = {
  contact: CrmContact;
  company: CrmCompany | null;
  deals: CrmDeal[];
  mailLinks: CrmMailLink[];
  notes: CrmNote[];
  activity: CrmAuditEntry[];
};

export type CrmCompanyDetail = {
  company: CrmCompany;
  contacts: CrmContact[];
  deals: CrmDeal[];
  notes: CrmNote[];
  activity: CrmAuditEntry[];
};

export type CrmDealDetail = {
  deal: CrmDeal;
  contact: CrmContact | null;
  company: CrmCompany | null;
  pipeline: CrmPipeline | null;
  notes: CrmNote[];
  activity: CrmAuditEntry[];
};

export type CrmList<T> = {
  items: T[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
};

export type CrmBoardStage = {
  stageId: string;
  name: string;
  position: number;
  count: number;
  totalAmount: number;
  deals: CrmDeal[];
  hasMore: boolean;
};

export type CrmBoard = {
  pipeline: CrmPipeline;
  stages: CrmBoardStage[];
  totalAmount: number;
};

export type CrmMailLookup = {
  linked: CrmContact[];
  matches: CrmContact[];
};

export type CrmMailAddResult = {
  contact: CrmContact;
  link: CrmMailLink;
  createdContact: boolean;
  undo: { contactId: string; linkId: string; createdContact: boolean };
};

export type CrmCsvPreviewRow = {
  line: number;
  values: Record<string, string>;
  errors: string[];
  duplicate: boolean;
  duplicateOf?: string;
};

export type CrmCsvPreview = {
  type: CrmImportType;
  rows: number;
  valid: number;
  invalid: number;
  duplicates: number;
  columns: string[];
  sample: CrmCsvPreviewRow[];
};

export type CrmImportResult = {
  type: CrmImportType;
  imported: number;
  updated: number;
  skipped: number;
  invalid: number;
  errors: { line: number; error: string }[];
};

export type CrmJsonImportResult = {
  contacts: number;
  companies: number;
  deals: number;
  notes: number;
  pipelines: number;
  skipped: number;
};

export type CrmWorkspaceExport = {
  workspaceId: string;
  pipelines: CrmPipeline[];
  contacts: CrmContact[];
  companies: CrmCompany[];
  deals: CrmDeal[];
  notes: CrmNote[];
  mailLinks: CrmMailLink[];
};

export type CrmExport = {
  format: typeof CRM_EXPORT_FORMAT;
  version: number;
  exportedAt: number;
  scope: "workspace" | "organisation";
  workspaces: Record<string, CrmWorkspaceExport>;
};

export type CrmActor = {
  id: string;
  role: "owner" | "admin" | "member";
  kind: "person" | "agent" | "worker";
  name?: string;
  threadId?: string;
};

export type CrmToolName =
  | "crm_lookup"
  | "crm_list_pipelines"
  | "crm_save_contact"
  | "crm_save_company"
  | "crm_save_deal"
  | "crm_move_deal_stage"
  | "crm_add_note";

export type CrmToolResult =
  | { ok: true; [key: string]: unknown }
  | { ok: false; error: string };

/** Sorts and de-duplicates tags, trimming whitespace. */
export function normalizeTags(value: unknown): {
  tags: string[];
  error?: string;
} {
  const list =
    typeof value === "string"
      ? value.split(/[,;\n]/)
      : Array.isArray(value)
        ? value
        : [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const tag = item.replace(/\s+/g, " ").trim().slice(0, CRM_MAX_TAG_CHARS);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length > CRM_MAX_TAGS)
      return { tags: [], error: `Use at most ${CRM_MAX_TAGS} tags.` };
  }
  return { tags };
}

export function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  if (!value || value.length > CRM_MAX_EMAIL_CHARS) return false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return false;
  return !/[\r\n]/.test(value);
}

export function normalizeDomain(value: unknown): string {
  if (typeof value !== "string") return "";
  let raw = value.trim().toLowerCase();
  if (!raw) return "";
  raw = raw.replace(/^https?:\/\//, "").replace(/^www\./, "");
  raw = raw.split(/[/?#]/)[0] ?? "";
  raw = raw.replace(/:\d+$/, "").replace(/\.$/, "");
  if (
    raw.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
      raw,
    )
  ) {
    return "";
  }
  return raw;
}

export function domainFromEmail(value: string): string {
  const email = normalizeEmail(value);
  const at = email.lastIndexOf("@");
  if (at <= 0) return "";
  const domain = email.slice(at + 1);
  if (
    [
      "gmail.com",
      "googlemail.com",
      "outlook.com",
      "hotmail.com",
      "yahoo.com",
      "icloud.com",
      "proton.me",
      "protonmail.com",
    ].includes(domain)
  )
    return "";
  return normalizeDomain(domain);
}

export function normalizeWebsite(value: unknown): string {
  if (typeof value !== "string") return "";
  const raw = value.trim();
  if (!raw) return "";
  if (raw.length > CRM_MAX_TEXT_CHARS) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(raw))
    return `https://${raw}`;
  return "";
}

export function isCrmId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
}

export function idOrNull(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return isCrmId(value) ? value : null;
}

export function containsLikelySecret(text: string): boolean {
  return /(?:api[_-]?key|password|passwd|secret|access[_-]?token|token|bearer)\s*[:=]\s*\S{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{16,}/i.test(
    text,
  );
}

export function normalizePhones(value: unknown): {
  phones: string[];
  error?: string;
} {
  const list = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[;,\n]/)
      : [];
  const phones: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const phone = item.replace(/\s+/g, " ").trim();
    if (!phone) continue;
    if (phone.length > CRM_MAX_PHONE_CHARS)
      return {
        phones: [],
        error: `Phone numbers must be at most ${CRM_MAX_PHONE_CHARS} characters.`,
      };
    if (!phones.includes(phone)) phones.push(phone);
    if (phones.length > CRM_MAX_PHONES)
      return {
        phones: [],
        error: `Use at most ${CRM_MAX_PHONES} phone numbers.`,
      };
  }
  return { phones };
}

export function normalizeExtraEmails(
  value: unknown,
  primary: string,
): { emails: string[]; error?: string } {
  const list = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[;,\n]/)
      : [];
  const emails: string[] = [];
  for (const item of list) {
    const email = normalizeEmail(item);
    if (!email) continue;
    if (!isValidEmail(email))
      return { emails: [], error: "Enter a valid email address." };
    if (email === primary || emails.includes(email)) continue;
    emails.push(email);
    if (emails.length > CRM_MAX_EXTRA_EMAILS)
      return {
        emails: [],
        error: `Use at most ${CRM_MAX_EXTRA_EMAILS} extra email addresses.`,
      };
  }
  return { emails };
}

export function allContactEmails(
  contact: Pick<CrmContact, "email" | "emails">,
): string[] {
  return [contact.email, ...contact.emails].filter((email) => !!email);
}

export function parseMoneyInput(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    const cents = Math.round(value * 100);
    return Number.isSafeInteger(cents) ? cents : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/[,\s_]/g, "");
  if (!text) return null;
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const minor = Number(whole) * 100 + Number(`${fraction}00`.slice(0, 2));
  return Number.isSafeInteger(minor) ? minor : null;
}

export function formatMinorInput(minor: number | null): string {
  if (minor === null) return "";
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
}

export function formatMinor(minor: number | null, currency: string): string {
  if (minor === null) return "";
  const code = /^[A-Z]{3}$/.test(currency) ? currency : CRM_DEFAULT_CURRENCY;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
    }).format(minor / 100);
  } catch {
    return `${code} ${formatMinorInput(minor)}`;
  }
}

export function normalizeCurrency(value: unknown): string | null {
  if (value === undefined || value === null || value === "")
    return CRM_DEFAULT_CURRENCY;
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

export function normalizeDate(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const date = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return undefined;
  return new Date(parsed).toISOString().slice(0, 10) === date
    ? date
    : undefined;
}

export type ContactInput = {
  name: string;
  email: string;
  emails: string[];
  phones: string[];
  title: string;
  companyId: string | null;
  ownerId: string | null;
  status: CrmContactStatus;
  tags: string[];
  scope?: CrmScope;
};

export function validateContactInput(
  raw: Record<string, unknown>,
):
  | { ok: true; value: ContactInput }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name =
    typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  const email = normalizeEmail(raw.email);
  if (name.length > CRM_MAX_NAME_CHARS)
    errors.name = `Name must be at most ${CRM_MAX_NAME_CHARS} characters.`;
  if (!name && !email) errors.name = "Add a name or an email address.";
  if (email && !isValidEmail(email))
    errors.email = "Enter a valid email address.";
  const extra = normalizeExtraEmails(raw.emails, email);
  if (extra.error) errors.emails = extra.error;
  const phones = normalizePhones(raw.phones);
  if (phones.error) errors.phones = phones.error;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (title.length > CRM_MAX_NAME_CHARS)
    errors.title = `Title must be at most ${CRM_MAX_NAME_CHARS} characters.`;
  let companyId: string | null = null;
  if (
    raw.companyId !== undefined &&
    raw.companyId !== null &&
    raw.companyId !== ""
  ) {
    if (!isCrmId(raw.companyId)) errors.companyId = "Choose a valid company.";
    else companyId = raw.companyId;
  }
  let ownerId: string | null = null;
  if (raw.ownerId !== undefined && raw.ownerId !== null && raw.ownerId !== "") {
    if (!isCrmId(raw.ownerId)) errors.ownerId = "Choose a valid owner.";
    else ownerId = raw.ownerId;
  }
  const status =
    raw.status === undefined || raw.status === "" ? "lead" : raw.status;
  if (status !== "lead" && status !== "customer")
    errors.status = "Choose lead or customer.";
  const tags = normalizeTags(raw.tags);
  if (tags.error) errors.tags = tags.error;
  let scope: CrmScope | undefined;
  if (raw.scope !== undefined && raw.scope !== "") {
    if (raw.scope !== "workspace" && raw.scope !== "organisation")
      errors.scope = "Choose workspace or organisation sharing.";
    else scope = raw.scope;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      email,
      emails: extra.emails,
      phones: phones.phones,
      title,
      companyId,
      ownerId,
      status: status as CrmContactStatus,
      tags: tags.tags,
      ...(scope ? { scope } : {}),
    },
  };
}

export type CompanyInput = {
  name: string;
  domain: string;
  website: string;
  phone: string;
  address: string;
  ownerId: string | null;
  tags: string[];
  scope?: CrmScope;
};

export function validateCompanyInput(
  raw: Record<string, unknown>,
):
  | { ok: true; value: CompanyInput }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name =
    typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  if (!name) errors.name = "Add a company name.";
  if (name.length > CRM_MAX_NAME_CHARS)
    errors.name = `Name must be at most ${CRM_MAX_NAME_CHARS} characters.`;
  const websiteRaw = typeof raw.website === "string" ? raw.website.trim() : "";
  const website = normalizeWebsite(websiteRaw);
  if (websiteRaw && !website) errors.website = "Enter a valid website address.";
  let domainRaw = typeof raw.domain === "string" ? raw.domain.trim() : "";
  if (!domainRaw && website) domainRaw = website;
  let domain = "";
  if (domainRaw) {
    domain = normalizeDomain(domainRaw);
    if (!domain)
      errors.domain = "Enter a valid domain, for example example.com.";
  }
  const phone = typeof raw.phone === "string" ? raw.phone.trim() : "";
  if (phone.length > CRM_MAX_PHONE_CHARS)
    errors.phone = `Phone must be at most ${CRM_MAX_PHONE_CHARS} characters.`;
  const address = typeof raw.address === "string" ? raw.address.trim() : "";
  if (address.length > CRM_MAX_TEXT_CHARS)
    errors.address = `Address must be at most ${CRM_MAX_TEXT_CHARS} characters.`;
  let ownerId: string | null = null;
  if (raw.ownerId !== undefined && raw.ownerId !== null && raw.ownerId !== "") {
    if (!isCrmId(raw.ownerId)) errors.ownerId = "Choose a valid owner.";
    else ownerId = raw.ownerId;
  }
  const tags = normalizeTags(raw.tags);
  if (tags.error) errors.tags = tags.error;
  let scope: CrmScope | undefined;
  if (raw.scope !== undefined && raw.scope !== "") {
    if (raw.scope !== "workspace" && raw.scope !== "organisation")
      errors.scope = "Choose workspace or organisation sharing.";
    else scope = raw.scope;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      domain,
      website,
      phone,
      address,
      ownerId,
      tags: tags.tags,
      ...(scope ? { scope } : {}),
    },
  };
}

export type DealInput = {
  title: string;
  amount: number | null;
  currency: string;
  closeDate: string | null;
  contactId: string | null;
  companyId: string | null;
  ownerId: string | null;
  pipelineId: string;
  stageId: string;
};

export function validateDealInput(
  raw: Record<string, unknown>,
):
  | { ok: true; value: DealInput }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const title =
    typeof raw.title === "string" ? raw.title.replace(/\s+/g, " ").trim() : "";
  if (!title) errors.title = "Add a deal title.";
  if (title.length > CRM_MAX_TITLE_CHARS)
    errors.title = `Title must be at most ${CRM_MAX_TITLE_CHARS} characters.`;
  let amount: number | null = null;
  if (raw.amount !== undefined && raw.amount !== null && raw.amount !== "") {
    amount = parseMoneyInput(raw.amount);
    if (amount === null)
      errors.amount = "Enter a valid amount, for example 1250.00.";
    if (amount !== null && amount > 9_999_999_999)
      errors.amount = "Amount is too large.";
  }
  const currency = normalizeCurrency(raw.currency);
  if (!currency)
    errors.currency = "Use a 3-letter currency code, for example ZAR.";
  let closeDate: string | null = null;
  if (raw.closeDate !== undefined) {
    const parsed = normalizeDate(raw.closeDate);
    if (parsed === undefined) errors.closeDate = "Use a date as YYYY-MM-DD.";
    else closeDate = parsed;
  }
  let contactId: string | null = null;
  if (
    raw.contactId !== undefined &&
    raw.contactId !== null &&
    raw.contactId !== ""
  ) {
    if (!isCrmId(raw.contactId)) errors.contactId = "Choose a valid contact.";
    else contactId = raw.contactId;
  }
  let companyId: string | null = null;
  if (
    raw.companyId !== undefined &&
    raw.companyId !== null &&
    raw.companyId !== ""
  ) {
    if (!isCrmId(raw.companyId)) errors.companyId = "Choose a valid company.";
    else companyId = raw.companyId;
  }
  let ownerId: string | null = null;
  if (raw.ownerId !== undefined && raw.ownerId !== null && raw.ownerId !== "") {
    if (!isCrmId(raw.ownerId)) errors.ownerId = "Choose a valid owner.";
    else ownerId = raw.ownerId;
  }
  const pipelineId = typeof raw.pipelineId === "string" ? raw.pipelineId : "";
  const stageId = typeof raw.stageId === "string" ? raw.stageId : "";
  if (!isCrmId(pipelineId)) errors.pipelineId = "Choose a pipeline.";
  if (!isCrmId(stageId)) errors.stageId = "Choose a stage.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      title,
      amount,
      currency: currency as string,
      closeDate,
      contactId,
      companyId,
      ownerId,
      pipelineId,
      stageId,
    },
  };
}

export function validateNoteInput(
  raw: Record<string, unknown>,
):
  | { ok: true; value: { body: string; pinned: boolean } }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const body = typeof raw.body === "string" ? raw.body.trim() : "";
  if (!body) errors.body = "Write a note first.";
  if (body.length > CRM_MAX_NOTE_CHARS)
    errors.body = `Notes must be at most ${CRM_MAX_NOTE_CHARS} characters.`;
  if (body && containsLikelySecret(body))
    errors.body =
      "Do not store passwords or keys in notes. Use a Vault pointer (vault:<id>).";
  const pinned = raw.pinned === true;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { body, pinned } };
}

export function validatePipelineName(
  value: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  const name =
    typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!name) return { ok: false, error: "Add a pipeline name." };
  if (name.length > CRM_PIPELINE_NAME_CHARS)
    return {
      ok: false,
      error: `Pipeline names must be at most ${CRM_PIPELINE_NAME_CHARS} characters.`,
    };
  return { ok: true, value: name };
}

export function validateStageName(
  value: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  const name =
    typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!name) return { ok: false, error: "Add a stage name." };
  if (name.length > CRM_STAGE_NAME_CHARS)
    return {
      ok: false,
      error: `Stage names must be at most ${CRM_STAGE_NAME_CHARS} characters.`,
    };
  return { ok: true, value: name };
}

export type MailLinkInput = {
  contactId: string | null;
  name: string;
  email: string;
  mailbox: string;
  folder: string;
  uid: number;
  threadKey: string;
  subject: string;
  lastAt: number;
};

export function validateMailLinkInput(
  raw: Record<string, unknown>,
):
  | { ok: true; value: MailLinkInput }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const contactId =
    raw.contactId === undefined ||
    raw.contactId === null ||
    raw.contactId === ""
      ? null
      : isCrmId(raw.contactId)
        ? raw.contactId
        : undefined;
  if (contactId === undefined) errors.contactId = "Choose a valid contact.";
  const name =
    typeof raw.name === "string"
      ? raw.name.replace(/\s+/g, " ").trim().slice(0, CRM_MAX_NAME_CHARS)
      : "";
  const email = normalizeEmail(raw.email);
  if (!email) errors.email = "This message has no sender email address.";
  else if (!isValidEmail(email))
    errors.email = "Enter a valid sender email address.";
  const mailbox = normalizeEmail(raw.mailbox);
  if (!mailbox || !isValidEmail(mailbox))
    errors.mailbox = "Choose a mailbox first.";
  const folder =
    typeof raw.folder === "string" && raw.folder.trim()
      ? raw.folder.trim().slice(0, 120)
      : "INBOX";
  const uidValue =
    typeof raw.uid === "number" && Number.isFinite(raw.uid)
      ? Math.max(0, Math.trunc(raw.uid))
      : 0;
  const threadKey =
    typeof raw.threadKey === "string" ? raw.threadKey.trim() : "";
  if (!threadKey || threadKey.length > 300)
    errors.threadKey = "This message has no thread key.";
  const subject =
    typeof raw.subject === "string"
      ? raw.subject.replace(/\s+/g, " ").trim().slice(0, CRM_MAX_TEXT_CHARS)
      : "";
  const lastAt =
    typeof raw.lastAt === "number" && Number.isFinite(raw.lastAt)
      ? Math.trunc(raw.lastAt)
      : 0;
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      contactId: contactId ?? null,
      name,
      email,
      mailbox,
      folder,
      uid: uidValue,
      threadKey,
      subject,
      lastAt,
    },
  };
}

export function contactDisplayName(
  contact: Pick<CrmContact, "name" | "email">,
): string {
  if (contact.name.trim()) return contact.name.trim();
  const local = contact.email.split("@")[0] ?? "";
  return local || "Unnamed contact";
}

export function companyDisplayName(company: Pick<CrmCompany, "name">): string {
  return company.name.trim() || "Unnamed company";
}

export function stageIsWon(name: string): boolean {
  return /^(won|closed won|closed)$/i.test(name.trim());
}

export function stageIsLost(name: string): boolean {
  return /^(lost|closed lost)$/i.test(name.trim());
}

export function crmPermissions(actor: CrmActor): CrmPermissions {
  const canManage =
    actor.kind === "person" &&
    (actor.role === "owner" || actor.role === "admin");
  return {
    actorId: actor.id,
    actorRole: actor.role,
    actorKind: actor.kind,
    canManage,
    canEdit:
      actor.kind === "person" ||
      actor.kind === "agent" ||
      actor.kind === "worker",
  };
}

/** CSV parsing that handles quotes, escaped quotes and newlines inside cells. */
export function parseCsv(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell === "") {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (char === "\r") {
      if (input[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\r\n]/.test(text) || /^\s|\s$/.test(text))
    return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(
  rows: readonly (readonly (string | number | null | undefined)[])[],
): string {
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
}

export function normalizeCsvHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export function csvColumn(
  headers: readonly string[],
  names: readonly string[],
): number {
  for (const name of names) {
    const index = headers.indexOf(name);
    if (index >= 0) return index;
  }
  return -1;
}

export const CRM_GRID_IDS = ["contacts", "companies", "deals"] as const;
export type CrmGridId = (typeof CRM_GRID_IDS)[number];

export type CrmGridSettings = {
  columns: string[];
  sort: string;
  dir: "asc" | "desc";
  pageSize: number;
};

export type CrmPreferences = {
  grids: Partial<Record<CrmGridId, CrmGridSettings>>;
};

export const CRM_GRID_COLUMNS: Record<CrmGridId, readonly string[]> = {
  contacts: ["name", "email", "phone", "title", "status", "tags", "scope", "updated"],
  companies: ["name", "domain", "website", "phone", "address", "tags", "scope", "updated"],
  deals: ["title", "amount", "stage", "contact", "company", "closeDate", "updated"],
};

export const CRM_DEFAULT_PREFERENCES: CrmPreferences = {
  grids: {
    contacts: { columns: [...CRM_GRID_COLUMNS.contacts], sort: "updated", dir: "desc", pageSize: 25 },
    companies: { columns: [...CRM_GRID_COLUMNS.companies], sort: "updated", dir: "desc", pageSize: 25 },
    deals: { columns: [...CRM_GRID_COLUMNS.deals], sort: "updated", dir: "desc", pageSize: 25 },
  },
};

export function gridSettingsFor(preferences: CrmPreferences, id: CrmGridId): CrmGridSettings {
  const defaults = CRM_DEFAULT_PREFERENCES.grids[id]!;
  const saved = preferences.grids[id];
  return saved ? { ...saved, columns: [...saved.columns] } : { ...defaults, columns: [...defaults.columns] };
}

/** Parse stored per-user grid settings, dropping unknown grids, columns, sorts and sizes. */
export function normalizeCrmPreferences(raw: unknown): CrmPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { grids: {} };
  const gridsRaw = (raw as Record<string, unknown>).grids;
  if (!gridsRaw || typeof gridsRaw !== "object" || Array.isArray(gridsRaw)) return { grids: {} };
  const grids: Partial<Record<CrmGridId, CrmGridSettings>> = {};
  for (const id of CRM_GRID_IDS) {
    const value = (gridsRaw as Record<string, unknown>)[id];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    const defaults = CRM_DEFAULT_PREFERENCES.grids[id]!;
    const allowed = CRM_GRID_COLUMNS[id];
    const columns = Array.isArray(item.columns)
      ? [...new Set(item.columns.filter((c): c is string => typeof c === "string" && allowed.includes(c)))]
      : [...allowed];
    const sort = typeof item.sort === "string" && allowed.includes(item.sort) ? item.sort : defaults.sort;
    const dir = item.dir === "asc" ? "asc" : "desc";
    const size = typeof item.pageSize === "number" ? Math.trunc(item.pageSize) : defaults.pageSize;
    const pageSize = [10, 25, 50, 100].includes(size) ? size : defaults.pageSize;
    grids[id] = { columns: columns.length ? columns : [...allowed], sort, dir, pageSize };
  }
  return { grids };
}

export type CrmNotification = {
  id: string;
  workspaceId: string;
  userId: string;
  kind: string;
  recordType: CrmRecordType;
  recordId: string;
  title: string;
  body: string;
  createdAt: number;
  readAt: number | null;
};

export type CrmSearchResult = {
  type: CrmRecordType;
  id: string;
  /** The record to open (for a note, the contact/company/deal it belongs to). */
  recordId: string;
  /** For a note result: which kind of record it belongs to. */
  targetType?: "contact" | "company" | "deal";
  title: string;
  subtitle: string;
};
