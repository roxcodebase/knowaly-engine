// Shared CRM model: pure types, validation and CSV helpers used by the engine
// and copied verbatim into the app. No runtime imports.

export const CRM_DEFAULT_WORKSPACE = "default";
export const CRM_EXPORT_FORMAT = "knowaly-crm";
export const CRM_SCHEMA_VERSION = 7;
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
export const CRM_MAX_CONTACT_METHODS = 20;
export const CRM_MAX_DEAL_PRODUCTS = 50;
export const CRM_MAX_ACTIVITY_PARTICIPANTS = 50;
export const CRM_MAX_ACTIVITY_RELATIONS = 20;
export const CRM_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const CRM_MAX_QUOTE_ITEMS = 100;
export const CRM_MAX_PRODUCT_STOCK_ROWS = 100;
export const CRM_MAX_WAREHOUSE_LOCATIONS = 100;
export const CRM_MAX_TEMPLATE_BODY_CHARS = 20000;
export const CRM_MAX_CAMPAIGN_RECIPIENTS = 500;
export const CRM_MAX_CAMPAIGN_DAILY_CAP = 1000;
export const CRM_MAX_MAIL_TEXT_CHARS = 200000;
export const CRM_MAIL_VIEWS = ["inbox", "drafts", "outbox", "sent", "trash"] as const;
export type CrmMailViewName = (typeof CRM_MAIL_VIEWS)[number];
export const CRM_MAIL_EVENT_STATUSES = ["queued", "sent", "failed", "reply_received"] as const;
export type CrmMailEventStatus = (typeof CRM_MAIL_EVENT_STATUSES)[number];
export const CRM_CAMPAIGN_STATUSES = ["draft", "approved", "paused", "stopped", "completed"] as const;
export type CrmCampaignStatus = (typeof CRM_CAMPAIGN_STATUSES)[number];
export const CRM_CAMPAIGN_RECIPIENT_STATUSES = ["queued", "sent", "failed", "replied", "stopped"] as const;
export type CrmCampaignRecipientStatus = (typeof CRM_CAMPAIGN_RECIPIENT_STATUSES)[number];
export const CRM_MAIL_RECORD_TYPES = ["contact", "company", "deal", "quote"] as const;
export type CrmMailRecordType = (typeof CRM_MAIL_RECORD_TYPES)[number];
export const CRM_TEMPLATE_VARIABLES = [
  "person.name",
  "person.email",
  "person.phone",
  "organisation.name",
  "organisation.domain",
  "lead.title",
  "lead.amount",
  "quote.number",
  "quote.total",
  "workspace.name",
  "owner.name",
  "booking.time",
  "booking.joinUrl",
  "booking.cancelUrl",
  "booking.rescheduleUrl",
] as const;
export type CrmTemplateVariable = (typeof CRM_TEMPLATE_VARIABLES)[number];
export const CRM_QUOTE_STATUSES = ["draft", "sent", "accepted", "rejected", "expired"] as const;
export type CrmQuoteStatus = (typeof CRM_QUOTE_STATUSES)[number];
export type CrmQuoteDiscountType = "amount" | "percent";
export const CRM_ACTIVITY_KINDS = ["call", "meeting", "lunch", "note", "file"] as const;
export type CrmActivityKind = (typeof CRM_ACTIVITY_KINDS)[number];
export const CRM_LINK_TARGETS = ["contact", "company", "deal", "product", "warehouse"] as const;
export type CrmLinkTargetType = (typeof CRM_LINK_TARGETS)[number];
export const CRM_RELATION_TYPES = ["contact", "company"] as const;
export type CrmRelationType = (typeof CRM_RELATION_TYPES)[number];
export const CRM_LEAD_CARD_FIELDS = ["amount", "owner", "closeDate", "source", "leadType", "tags", "contact", "company", "rotten"] as const;
export type CrmLeadCardField = (typeof CRM_LEAD_CARD_FIELDS)[number];
export const CRM_DEFAULT_LEAD_CARD_FIELDS: readonly string[] = ["amount", "owner", "closeDate", "tags", "rotten"];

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

export const CRM_RECORD_TYPES = ["contact", "company", "deal", "note", "activity", "file"] as const;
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

export type CrmContactMethod = {
  id?: string;
  kind: "email" | "phone";
  label: "work" | "home" | "other";
  value: string;
  primary: boolean;
};

export type CrmContact = {
  attributes?: Record<string, string>;
  id: string;
  workspaceId: string;
  scope: CrmScope;
  name: string;
  email: string;
  emails: string[];
  phones: string[];
  methods: CrmContactMethod[];
  title: string;
  companyId: string | null;
  ownerId: string | null;
  status: CrmContactStatus;
  tags: string[];
  source: string;
  description: string;
  address: string;
  city: string;
  state: string;
  country: string;
  postcode: string;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmCompany = {
  attributes?: Record<string, string>;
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
  rottenDays: number;
  replyStageId?: string | null;
  stages: CrmStage[];
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
};

export type CrmDeal = {
  attributes?: Record<string, string>;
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
  description: string;
  leadType: string;
  outcome: string;
  wonLostReason: string;
  closedAt: number | null;
  tags: string[];
  products: CrmLeadProduct[];
  stageEnteredAt: number;
  lastActivityAt: number;
  rotten: boolean;
  rottenDays: number;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmLeadProduct = {
  id?: string;
  productId: string | null;
  name: string;
  quantity: number;
  price: number;
  currency: string;
  total: number;
};

export type CrmDealHistoryEntry = {
  id: string;
  dealId: string;
  kind: "stage" | "owner" | "value" | "outcome" | "created" | "reopen";
  fromValue: string;
  toValue: string;
  actorId: string;
  actorRole: string;
  note: string;
  at: number;
};

export type CrmRelation = {
  id: string;
  recordType: CrmRelationType;
  recordId: string;
  relatedType: CrmRelationType;
  relatedId: string;
  relation: string;
  name: string;
  subtitle: string;
};

export type CrmTimelineEntry = {
  id: string;
  kind: "audit" | "note" | "activity" | "file" | "mail" | "history";
  title: string;
  body: string;
  at: number;
  actorId: string;
  actorName: string;
  recordType: string;
  recordId: string;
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

export type CrmEmailTemplate = {
  id: string;
  workspaceId: string;
  name: string;
  subject: string;
  body: string;
  category: string;
  active: boolean;
  isDefault: boolean;
  ownerId: string | null;
  tags: string[];
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmRenderedTemplate = {
  subject: string;
  body: string;
  html: string;
  variables: Record<string, string>;
};

export type CrmMailThreadLink = {
  id: string;
  workspaceId: string;
  mailbox: string;
  threadKey: string;
  recordType: CrmMailRecordType;
  recordId: string;
  name: string;
  subtitle: string;
  createdBy: string;
  createdAt: number;
};

export type CrmMailPanelRecord = {
  linkId: string;
  recordType: CrmMailRecordType;
  recordId: string;
  name: string;
  subtitle: string;
  email: string;
  stage: string;
  owner: string;
  value: string;
  lastTouch: number | null;
  lastActivity: number | null;
};

export type CrmMailPanelCandidate = {
  recordType: "contact" | "deal";
  recordId: string;
  name: string;
  subtitle: string;
  email: string;
  stage: string;
  owner: string;
  value: string;
};

export type CrmMailPanel = {
  enabled: true;
  links: CrmMailPanelRecord[];
  candidates: CrmMailPanelCandidate[];
  canEdit: boolean;
};

export type CrmMailEvent = {
  id: string;
  workspaceId: string;
  mailbox: string;
  threadKey: string;
  messageId: string;
  direction: "outbound" | "inbound";
  status: CrmMailEventStatus;
  subject: string;
  text: string;
  fromAddress: string;
  toAddresses: string[];
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
  quoteId: string | null;
  templateId: string | null;
  campaignId: string | null;
  campaignRecipientId: string | null;
  error: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
};

export type CrmMailAttachment = {
  index: number;
  filename: string;
  contentType: string;
  size: number;
};

export type CrmMailItem = {
  account: string;
  folder: string;
  uid: number;
  threadKey: string;
  subject: string;
  from: string;
  to: string[];
  date: string | null;
  unread: boolean;
  labels: string[];
  links: CrmMailThreadLink[];
  eventId?: string;
  eventStatus?: CrmMailEventStatus;
};

export type CrmMailView = {
  view: CrmMailViewName;
  all: boolean;
  accounts: string[];
  connected: boolean;
  notice?: string;
  items: CrmMailItem[];
  total: number;
};

export type CrmMailMessage = {
  account: string;
  folder: string;
  uid: number;
  threadKey: string;
  from: string;
  to: string[];
  cc: string[];
  replyTo: string[];
  subject: string;
  date: string | null;
  unread: boolean;
  text: string;
  html: string;
  attachments: CrmMailAttachment[];
};

export type CrmMailThreadDetail = {
  message: CrmMailMessage;
  messages: CrmMailItem[];
  events: CrmMailEvent[];
  links: CrmMailThreadLink[];
  labels: string[];
};

export type CrmMailAccountStatus = {
  connected: boolean;
  accounts: string[];
  error?: string;
  syncIntervalMinutes?: number;
};

export type CrmCampaignRecipient = {
  id: string;
  campaignId: string;
  recipientType: "contact" | "deal";
  recipientId: string;
  contactId: string | null;
  name: string;
  email: string;
  subject: string;
  body: string;
  html: string;
  status: CrmCampaignRecipientStatus;
  error: string;
  eventId: string | null;
  sentAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type CrmCampaign = {
  id: string;
  workspaceId: string;
  name: string;
  templateId: string;
  templateName: string;
  mailbox: string;
  sendAt: number | null;
  dailyCap: number;
  status: CrmCampaignStatus;
  ownerId: string | null;
  recipientsTotal: number;
  recipientsQueued: number;
  recipientsSent: number;
  recipientsFailed: number;
  recipientsReplied: number;
  recipientsStopped: number;
  approvedAt: number | null;
  approvedBy: string;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmCampaignDetail = {
  campaign: CrmCampaign;
  recipients: CrmCampaignRecipient[];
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
  relations: CrmRelation[];
  timeline: CrmTimelineEntry[];
};

export type CrmCompanyDetail = {
  company: CrmCompany;
  contacts: CrmContact[];
  deals: CrmDeal[];
  notes: CrmNote[];
  activity: CrmAuditEntry[];
  relations: CrmRelation[];
  timeline: CrmTimelineEntry[];
};

export type CrmDealDetail = {
  deal: CrmDeal;
  contact: CrmContact | null;
  company: CrmCompany | null;
  pipeline: CrmPipeline | null;
  notes: CrmNote[];
  activity: CrmAuditEntry[];
  history: CrmDealHistoryEntry[];
  timeline: CrmTimelineEntry[];
};

export type CrmActivityParticipant = {
  type: "user" | "contact";
  id: string;
  name: string;
};

export type CrmActivityRelation = {
  recordType: CrmLinkTargetType;
  recordId: string;
  title: string;
};

export type CrmFile = {
  id: string;
  workspaceId: string;
  recordType: string;
  recordId: string;
  name: string;
  mime: string;
  size: number;
  uploadedBy: string;
  createdAt: number;
};

export type CrmProductStock = {
  warehouseId: string;
  warehouseName: string;
  locationId: string;
  locationName: string;
  quantity: number;
};

export type CrmProduct = {
  attributes?: Record<string, string>;
  id: string;
  workspaceId: string;
  name: string;
  sku: string;
  description: string;
  price: number;
  currency: string;
  quantity: number;
  active: boolean;
  ownerId: string | null;
  tags: string[];
  stock: CrmProductStock[];
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmLocation = {
  id: string;
  workspaceId: string;
  warehouseId: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
};

export type CrmWarehouseStock = {
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  locationId: string;
  locationName: string;
};

export type CrmWarehouse = {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  address: string;
  city: string;
  state: string;
  country: string;
  postcode: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  active: boolean;
  locations: CrmLocation[];
  stock: CrmWarehouseStock[];
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmQuoteItemComputed = {
  productId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  discountType: CrmQuoteDiscountType;
  /** Minor units for an amount discount; percent (0-100) for a percent discount. */
  discountValue: number;
  discountAmount: number;
  taxRate: number;
  taxAmount: number;
  lineTotal: number;
};

export type CrmQuoteItem = CrmQuoteItemComputed & {
  id: string;
};

export type CrmQuote = {
  attributes?: Record<string, string>;
  id: string;
  workspaceId: string;
  number: string;
  subject: string;
  status: CrmQuoteStatus;
  currency: string;
  dealId: string | null;
  contactId: string | null;
  companyId: string | null;
  leadTitle: string;
  contactName: string;
  ownerId: string | null;
  billingAddress: string;
  shippingAddress: string;
  description: string;
  notes: string;
  validUntil: string | null;
  items: CrmQuoteItem[];
  subtotal: number;
  discount: number;
  tax: number;
  adjustment: number;
  grandTotal: number;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deletedAt: number | null;
};

export type CrmActivity = {
  attributes?: Record<string, string>;
  id: string;
  workspaceId: string;
  kind: CrmActivityKind;
  title: string;
  body: string;
  startsAt: number | null;
  endsAt: number | null;
  location: string;
  reminderAt: number | null;
  completedAt: number | null;
  ownerId: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  participants: CrmActivityParticipant[];
  relations: CrmActivityRelation[];
  files: CrmFile[];
};

export type CrmActivityList = {
  items: CrmActivity[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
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
  deal: CrmDeal | null;
  dealLink: CrmMailThreadLink | null;
  createdContact: boolean;
  createdDeal: boolean;
  undo: {
    contactId: string;
    linkId: string;
    createdContact: boolean;
    dealId?: string | null;
    dealLinkId?: string | null;
    createdDeal?: boolean;
    mailbox?: string;
    threadKey?: string;
  };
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
  | "crm_search"
  | "crm_create"
  | "crm_update"
  | "crm_move_stage"
  | "crm_log_activity"
  | "crm_log_mail"
  | "crm_mark_reply"
  | "crm_mark_lost"
  | "crm_book_meeting"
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

export function formatSignedMinorInput(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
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
  methods: CrmContactMethod[];
  title: string;
  companyId: string | null;
  ownerId: string | null;
  status: CrmContactStatus;
  tags: string[];
  description: string;
  address: string;
  city: string;
  state: string;
  country: string;
  postcode: string;
  scope?: CrmScope;
};

export function normalizeContactMethods(
  value: unknown,
): { methods: CrmContactMethod[]; error?: string } {
  if (value === undefined) return { methods: [] };
  if (!Array.isArray(value))
    return { methods: [], error: "Send contact methods as a list." };
  const methods: CrmContactMethod[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const kind = item.kind === "phone" ? "phone" : item.kind === "email" ? "email" : null;
    if (!kind) return { methods: [], error: "Choose email or phone for each contact method." };
    const label = item.label === "home" ? "home" : item.label === "other" ? "other" : "work";
    let text = typeof item.value === "string" ? item.value.trim() : "";
    if (kind === "email") {
      text = normalizeEmail(text);
      if (!text) continue;
      if (!isValidEmail(text)) return { methods: [], error: "Enter a valid email address." };
    } else {
      text = text.replace(/\s+/g, " ");
      if (!text) continue;
      if (text.length > CRM_MAX_PHONE_CHARS)
        return { methods: [], error: `Phone numbers must be at most ${CRM_MAX_PHONE_CHARS} characters.` };
    }
    const key = `${kind}:${text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    methods.push({ kind, label, value: text, primary: item.primary === true });
    if (methods.length > CRM_MAX_CONTACT_METHODS)
      return { methods: [], error: `Use at most ${CRM_MAX_CONTACT_METHODS} contact methods.` };
  }
  for (const kind of ["email", "phone"] as const) {
    const group = methods.filter((method) => method.kind === kind);
    if (!group.length) continue;
    const primaryIndex = group.findIndex((method) => method.primary);
    const chosen = primaryIndex >= 0 ? primaryIndex : 0;
    group.forEach((method, index) => {
      method.primary = index === chosen;
    });
  }
  return { methods };
}

export function deriveContactMethods(
  email: string,
  emails: string[],
  phones: string[],
): CrmContactMethod[] {
  const methods: CrmContactMethod[] = [];
  if (email) methods.push({ kind: "email", label: "work", value: email, primary: true });
  for (const extra of emails) {
    if (extra && !methods.some((m) => m.kind === "email" && m.value === extra))
      methods.push({ kind: "email", label: "other", value: extra, primary: false });
  }
  phones.forEach((phone, index) => {
    if (phone) methods.push({ kind: "phone", label: index === 0 ? "work" : "other", value: phone, primary: index === 0 });
  });
  return methods.slice(0, CRM_MAX_CONTACT_METHODS);
}

export function validateContactInput(
  raw: Record<string, unknown>,
):
  | { ok: true; value: ContactInput }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name =
    typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  let email = normalizeEmail(raw.email);
  let extra = normalizeExtraEmails(raw.emails, email);
  let phones = normalizePhones(raw.phones);
  const methodCheck = normalizeContactMethods(raw.methods);
  if (methodCheck.error) errors.methods = methodCheck.error;
  let methods: CrmContactMethod[];
  if (raw.methods === undefined) {
    methods = deriveContactMethods(email, extra.emails, phones.phones);
  } else {
    methods = methodCheck.methods;
    if (!methodCheck.error) {
      const methodEmails = methods.filter((method) => method.kind === "email").map((method) => method.value);
      const methodPhones = methods.filter((method) => method.kind === "phone").map((method) => method.value);
      if (!email) email = methods.find((method) => method.kind === "email" && method.primary)?.value ?? methodEmails[0] ?? "";
      if (raw.emails === undefined) extra = normalizeExtraEmails(methodEmails.filter((value) => value !== email), email);
      if (raw.phones === undefined) phones = normalizePhones(methodPhones);
    }
  }
  if (name.length > CRM_MAX_NAME_CHARS)
    errors.name = `Name must be at most ${CRM_MAX_NAME_CHARS} characters.`;
  if (!name && !email) errors.name = "Add a name or an email address.";
  if (email && !isValidEmail(email))
    errors.email = "Enter a valid email address.";
  if (extra.error) errors.emails = extra.error;
  if (phones.error) errors.phones = phones.error;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (title.length > CRM_MAX_NAME_CHARS)
    errors.title = `Title must be at most ${CRM_MAX_NAME_CHARS} characters.`;
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > CRM_MAX_DESCRIPTION_CHARS)
    errors.description = `Description must be at most ${CRM_MAX_DESCRIPTION_CHARS} characters.`;
  const addressFields: Record<string, string> = {};
  for (const key of ["address", "city", "state", "country", "postcode"] as const) {
    const text = typeof raw[key] === "string" ? raw[key].trim() : "";
    const max = key === "address" ? CRM_MAX_TEXT_CHARS : 80;
    if (text.length > max) errors[key] = `Use at most ${max} characters.`;
    addressFields[key] = text;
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
      methods,
      title,
      companyId,
      ownerId,
      status: status as CrmContactStatus,
      tags: tags.tags,
      description,
      address: addressFields.address ?? "",
      city: addressFields.city ?? "",
      state: addressFields.state ?? "",
      country: addressFields.country ?? "",
      postcode: addressFields.postcode ?? "",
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
  city: string;
  state: string;
  country: string;
  postcode: string;
  description: string;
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
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > CRM_MAX_DESCRIPTION_CHARS)
    errors.description = `Description must be at most ${CRM_MAX_DESCRIPTION_CHARS} characters.`;
  const addressFields: Record<string, string> = {};
  for (const key of ["city", "state", "country", "postcode"] as const) {
    const text = typeof raw[key] === "string" ? raw[key].trim() : "";
    if (text.length > 80) errors[key] = "Use at most 80 characters.";
    addressFields[key] = text;
  }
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
      city: addressFields.city ?? "",
      state: addressFields.state ?? "",
      country: addressFields.country ?? "",
      postcode: addressFields.postcode ?? "",
      description,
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
  description: string;
  leadType: string;
  source: string;
  tags: string[];
  products: CrmLeadProduct[];
};

export function normalizeLeadProducts(
  value: unknown,
  currency: string,
): { products: CrmLeadProduct[]; error?: string } {
  if (value === undefined) return { products: [] };
  if (!Array.isArray(value))
    return { products: [], error: "Send product lines as a list." };
  const products: CrmLeadProduct[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim() : "";
    if (!name) return { products: [], error: "Each product line needs a name." };
    if (name.length > CRM_MAX_NAME_CHARS)
      return { products: [], error: `Product names must be at most ${CRM_MAX_NAME_CHARS} characters.` };
    const price = parseMoneyInput(item.price ?? 0);
    if (price === null) return { products: [], error: "Enter a valid product price." };
    const qtyRaw = item.quantity ?? 1;
    const quantity = typeof qtyRaw === "number" ? qtyRaw : Number(qtyRaw);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000)
      return { products: [], error: "Product quantity must be between 0 and 1,000,000." };
    const lineCurrency = item.currency === undefined ? currency : normalizeCurrency(item.currency);
    if (!lineCurrency) return { products: [], error: "Use a 3-letter currency code." };
    const total = Math.round(price * quantity);
    if (!Number.isSafeInteger(total)) return { products: [], error: "Product total is too large." };
    const productId = typeof item.productId === "string" && isCrmId(item.productId) ? item.productId : null;
    products.push({ productId, name, quantity, price, currency: lineCurrency, total });
    if (products.length > CRM_MAX_DEAL_PRODUCTS)
      return { products: [], error: `Use at most ${CRM_MAX_DEAL_PRODUCTS} product lines.` };
  }
  return { products };
}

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
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > CRM_MAX_DESCRIPTION_CHARS)
    errors.description = `Description must be at most ${CRM_MAX_DESCRIPTION_CHARS} characters.`;
  const leadTypeRaw = raw.leadType !== undefined ? raw.leadType : raw.type;
  const leadType = typeof leadTypeRaw === "string" ? leadTypeRaw.trim().slice(0, 60) : "";
  const source = typeof raw.source === "string" ? raw.source.trim().slice(0, 60) : "";
  const tags = normalizeTags(raw.tags);
  if (tags.error) errors.tags = tags.error;
  const productCheck = normalizeLeadProducts(raw.products, (currency as string) || CRM_DEFAULT_CURRENCY);
  if (productCheck.error) errors.products = productCheck.error;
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
      description,
      leadType,
      source,
      tags: tags.tags,
      products: productCheck.products,
    },
  };
}

function parsePercentValue(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return 0;
  if (typeof value === "string") {
    const text = value.trim().replace(/%$/, "").trim();
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(text)) return null;
    const n = Number(text);
    return Number.isFinite(n) && n >= 0 && n <= 100
      ? Math.round(n * 100) / 100
      : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value >= 0 && value <= 100 ? Math.round(value * 100) / 100 : null;
  }
  return null;
}

function parseQuantityValue(value: unknown, allowZero: boolean): number | null {
  let n: number;
  if (typeof value === "number") {
    n = value;
  } else if (typeof value === "string") {
    const text = value.trim();
    if (!/^\d{1,7}(?:\.\d{1,4})?$/.test(text)) return null;
    n = Number(text);
  } else {
    return null;
  }
  if (!Number.isFinite(n) || n > 1_000_000 || (allowZero ? n < 0 : n <= 0)) return null;
  return Math.round(n * 10000) / 10000;
}

/** Parses a signed money input into integer cents; negative values are allowed. */
export function parseSignedMoneyInput(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const cents = Math.round(value * 100);
    return Number.isSafeInteger(cents) ? cents : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/[,\s_]/g, "");
  if (!/^-?\d{1,10}(?:\.\d{1,2})?$/.test(text)) return null;
  const negative = text.startsWith("-");
  const positive = parseMoneyInput(negative ? text.slice(1) : text);
  if (positive === null) return null;
  return negative ? -positive : positive;
}

export type CrmProductStockInput = {
  warehouseId: string;
  locationId: string;
  quantity: number;
};

export function normalizeProductStock(
  value: unknown,
): { stock: CrmProductStockInput[]; error?: string } {
  if (value === undefined) return { stock: [] };
  if (!Array.isArray(value)) return { stock: [], error: "Send stock rows as a list." };
  const combined = new Map<string, CrmProductStockInput>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { stock: [], error: "Each stock row must be an object." };
    }
    const item = raw as Record<string, unknown>;
    if (!isCrmId(item.warehouseId)) return { stock: [], error: "Choose a warehouse for each stock row." };
    let locationId = "";
    if (item.locationId !== undefined && item.locationId !== null && item.locationId !== "") {
      if (!isCrmId(item.locationId)) return { stock: [], error: "Choose a valid location for each stock row." };
      locationId = item.locationId;
    }
    const quantity = parseQuantityValue(item.quantity, true);
    if (quantity === null) return { stock: [], error: "Stock quantity must be between 0 and 1,000,000." };
    const key = `${item.warehouseId}:${locationId}`;
    const current = combined.get(key);
    if (current) current.quantity = Math.round((current.quantity + quantity) * 10000) / 10000;
    else combined.set(key, { warehouseId: item.warehouseId, locationId, quantity });
    if (combined.size > CRM_MAX_PRODUCT_STOCK_ROWS) {
      return { stock: [], error: `Use at most ${CRM_MAX_PRODUCT_STOCK_ROWS} stock rows.` };
    }
  }
  return { stock: [...combined.values()] };
}

export type ProductInput = {
  name: string;
  sku: string;
  description: string;
  price: number;
  currency: string;
  active: boolean;
  ownerId: string | null;
  tags: string[];
  stock: CrmProductStockInput[];
};

export function validateProductInput(
  raw: Record<string, unknown>,
): { ok: true; value: ProductInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  if (!name) errors.name = "Add a product name.";
  if (name.length > CRM_MAX_NAME_CHARS) errors.name = `Name must be at most ${CRM_MAX_NAME_CHARS} characters.`;
  const sku = typeof raw.sku === "string" ? raw.sku.trim().slice(0, 60) : "";
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > CRM_MAX_DESCRIPTION_CHARS) errors.description = `Description must be at most ${CRM_MAX_DESCRIPTION_CHARS} characters.`;
  let price: number | null;
  if (raw.price === undefined || raw.price === null || raw.price === "") price = 0;
  else price = parseMoneyInput(raw.price);
  if (price === null) errors.price = "Enter a valid price.";
  const currency = normalizeCurrency(raw.currency);
  if (!currency) errors.currency = "Use a three-letter currency code, for example ZAR.";
  const active = !(raw.active === false || raw.active === "false" || raw.active === 0 || raw.active === "0");
  let ownerId: string | null = null;
  if (raw.ownerId !== undefined && raw.ownerId !== null && raw.ownerId !== "") {
    if (!isCrmId(raw.ownerId)) errors.ownerId = "Choose a valid owner.";
    else ownerId = raw.ownerId;
  }
  const tags = normalizeTags(raw.tags);
  if (tags.error) errors.tags = tags.error;
  const stockCheck = normalizeProductStock(raw.stock);
  if (stockCheck.error) errors.stock = stockCheck.error;
  if (Object.keys(errors).length || price === null || !currency) return { ok: false, errors };
  return {
    ok: true,
    value: { name, sku, description, price, currency, active, ownerId, tags: tags.tags, stock: stockCheck.stock },
  };
}

export type WarehouseLocationInput = {
  id: string | null;
  name: string;
  description: string;
};

export type WarehouseInput = {
  name: string;
  description: string;
  address: string;
  city: string;
  state: string;
  country: string;
  postcode: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  active: boolean;
  locations: WarehouseLocationInput[];
};

export function validateWarehouseInput(
  raw: Record<string, unknown>,
): { ok: true; value: WarehouseInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  if (!name) errors.name = "Add a warehouse name.";
  if (name.length > CRM_MAX_NAME_CHARS) errors.name = `Name must be at most ${CRM_MAX_NAME_CHARS} characters.`;
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > CRM_MAX_DESCRIPTION_CHARS) errors.description = `Description must be at most ${CRM_MAX_DESCRIPTION_CHARS} characters.`;
  const address = typeof raw.address === "string" ? raw.address.trim() : "";
  if (address.length > CRM_MAX_TEXT_CHARS) errors.address = `Address must be at most ${CRM_MAX_TEXT_CHARS} characters.`;
  const addressFields: Record<string, string> = {};
  for (const key of ["city", "state", "country", "postcode"] as const) {
    const text = typeof raw[key] === "string" ? raw[key].trim() : "";
    if (text.length > 80) errors[key] = "Use at most 80 characters.";
    addressFields[key] = text;
  }
  const contactName = typeof raw.contactName === "string" ? raw.contactName.trim().slice(0, CRM_MAX_NAME_CHARS) : "";
  const contactEmail = normalizeEmail(raw.contactEmail);
  if (contactEmail && !isValidEmail(contactEmail)) errors.contactEmail = "Enter a valid email address.";
  const contactPhone = typeof raw.contactPhone === "string" ? raw.contactPhone.trim() : "";
  if (contactPhone.length > CRM_MAX_PHONE_CHARS) errors.contactPhone = `Phone must be at most ${CRM_MAX_PHONE_CHARS} characters.`;
  const active = !(raw.active === false || raw.active === "false" || raw.active === 0 || raw.active === "0");
  const locations: WarehouseLocationInput[] = [];
  const seenLocations = new Set<string>();
  if (raw.locations !== undefined && !Array.isArray(raw.locations)) {
    errors.locations = "Send locations as a list.";
  } else if (Array.isArray(raw.locations)) {
    if (raw.locations.length > CRM_MAX_WAREHOUSE_LOCATIONS) {
      errors.locations = `Use at most ${CRM_MAX_WAREHOUSE_LOCATIONS} locations.`;
    }
    const seenIds = new Set<string>();
    for (const entry of raw.locations) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        errors.locations = "Each location must be an object.";
        break;
      }
      const item = entry as Record<string, unknown>;
      let id: string | null = null;
      if (item.id !== undefined && item.id !== null && item.id !== "") {
        if (!isCrmId(item.id)) { errors.locations = "Choose a valid location."; break; }
        id = item.id;
        if (seenIds.has(id)) { errors.locations = "Each location can only appear once."; break; }
        seenIds.add(id);
      }
      const locationName = typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim() : "";
      if (!locationName) { errors.locations = "Add a name for each location."; break; }
      if (locationName.length > CRM_MAX_NAME_CHARS) { errors.locations = `Location names must be at most ${CRM_MAX_NAME_CHARS} characters.`; break; }
      const locationDescription = typeof item.description === "string" ? item.description.trim() : "";
      if (locationDescription.length > CRM_MAX_TEXT_CHARS) { errors.locations = `Location descriptions must be at most ${CRM_MAX_TEXT_CHARS} characters.`; break; }
      const key = locationName.toLowerCase();
      if (seenLocations.has(key)) { errors.locations = "Location names must be unique in a warehouse."; break; }
      seenLocations.add(key);
      locations.push({ id, name: locationName, description: locationDescription });
      if (locations.length > CRM_MAX_WAREHOUSE_LOCATIONS) break;
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name, description, address,
      city: addressFields.city ?? "",
      state: addressFields.state ?? "",
      country: addressFields.country ?? "",
      postcode: addressFields.postcode ?? "",
      contactName, contactEmail, contactPhone, active, locations,
    },
  };
}

export type CrmQuoteComputation = {
  items: CrmQuoteItemComputed[];
  subtotal: number;
  discount: number;
  tax: number;
  adjustment: number;
  grandTotal: number;
};

export function computeQuoteTotals(
  input: { items?: unknown; adjustment?: unknown },
): { ok: true; value: CrmQuoteComputation } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!Array.isArray(input.items)) return { ok: false, errors: { items: "Add at least one line item." } };
  if (input.items.length < 1) return { ok: false, errors: { items: "Add at least one line item." } };
  if (input.items.length > CRM_MAX_QUOTE_ITEMS) {
    return { ok: false, errors: { items: `Use at most ${CRM_MAX_QUOTE_ITEMS} line items.` } };
  }
  const items: CrmQuoteItemComputed[] = [];
  for (let index = 0; index < input.items.length; index += 1) {
    const raw = input.items[index];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors[`items.${index}`] = "Check this line item.";
      continue;
    }
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim() : "";
    if (!name) errors[`items.${index}.name`] = "Add a line item name.";
    else if (name.length > CRM_MAX_NAME_CHARS) errors[`items.${index}.name`] = `Line names must be at most ${CRM_MAX_NAME_CHARS} characters.`;
    let productId: string | null = null;
    if (item.productId !== undefined && item.productId !== null && item.productId !== "") {
      if (!isCrmId(item.productId)) errors[`items.${index}.productId`] = "Choose a valid product.";
      else productId = item.productId;
    }
    const quantity = parseQuantityValue(item.quantity, false);
    if (quantity === null) errors[`items.${index}.quantity`] = "Quantity must be more than 0 and at most 1,000,000.";
    const unitPrice = parseMoneyInput(item.unitPrice);
    if (unitPrice === null) errors[`items.${index}.unitPrice`] = "Enter a valid unit price.";
    let discountType: CrmQuoteDiscountType = "amount";
    if (item.discountType !== undefined && item.discountType !== null && item.discountType !== "") {
      if (item.discountType === "amount" || item.discountType === "percent") discountType = item.discountType;
      else errors[`items.${index}.discountType`] = "Choose an amount or percent discount.";
    }
    let discountValue: number | null;
    if (discountType === "percent") discountValue = parsePercentValue(item.discountValue);
    else discountValue = item.discountValue === undefined || item.discountValue === null || item.discountValue === "" ? 0 : parseMoneyInput(item.discountValue);
    if (discountValue === null) {
      errors[`items.${index}.discountValue`] = discountType === "percent" ? "Discount percent must be between 0 and 100." : "Enter a valid discount amount.";
    }
    const taxRate = parsePercentValue(item.taxRate);
    if (taxRate === null) errors[`items.${index}.taxRate`] = "Tax rate must be between 0 and 100.";
    if (quantity === null || unitPrice === null || discountValue === null || taxRate === null) continue;
    const base = Math.round(quantity * unitPrice);
    if (!Number.isSafeInteger(base)) {
      errors[`items.${index}.unitPrice`] = "Line amount is too large.";
      continue;
    }
    let discountAmount = discountType === "percent"
      ? Math.round((base * Math.round(discountValue * 100)) / 10000)
      : Math.min(base, discountValue);
    discountAmount = Math.max(0, Math.min(base, discountAmount));
    const taxable = base - discountAmount;
    const taxAmount = Math.round((taxable * Math.round(taxRate * 100)) / 10000);
    const lineTotal = taxable + taxAmount;
    if (!Number.isSafeInteger(lineTotal)) {
      errors[`items.${index}.unitPrice`] = "Line amount is too large.";
      continue;
    }
    items.push({ productId, name, quantity, unitPrice, discountType, discountValue, discountAmount, taxRate, taxAmount, lineTotal });
  }
  const adjustment = input.adjustment === undefined || input.adjustment === null || input.adjustment === ""
    ? 0
    : parseSignedMoneyInput(input.adjustment);
  if (adjustment === null) errors.adjustment = "Enter a valid adjustment.";
  if (Object.keys(errors).length || adjustment === null) return { ok: false, errors };
  let subtotal = 0;
  let discount = 0;
  let tax = 0;
  for (const item of items) {
    subtotal += Math.round(item.quantity * item.unitPrice);
    discount += item.discountAmount;
    tax += item.taxAmount;
  }
  const grandTotal = subtotal - discount + tax + adjustment;
  if (![subtotal, discount, tax, grandTotal].every(Number.isSafeInteger) || grandTotal < 0) {
    return { ok: false, errors: { grandTotal: "The grand total must be zero or more and not too large." } };
  }
  return { ok: true, value: { items, subtotal, discount, tax, adjustment, grandTotal } };
}

export type QuoteInput = {
  number: string | null;
  subject: string;
  dealId: string | null;
  contactId: string | null;
  companyId: string | null;
  ownerId: string | null;
  billingAddress: string;
  shippingAddress: string;
  description: string;
  notes: string;
  validUntil: string | null;
  currency: string;
  items: CrmQuoteItemComputed[];
  subtotal: number;
  discount: number;
  tax: number;
  adjustment: number;
  grandTotal: number;
};

export function validateQuoteInput(
  raw: Record<string, unknown>,
): { ok: true; value: QuoteInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const subjectRaw = raw.subject !== undefined ? raw.subject : raw.title;
  const subject = typeof subjectRaw === "string" ? subjectRaw.replace(/\s+/g, " ").trim() : "";
  if (!subject) errors.subject = "Add a quote subject.";
  if (subject.length > CRM_MAX_TITLE_CHARS) errors.subject = `Subject must be at most ${CRM_MAX_TITLE_CHARS} characters.`;
  const numberRaw = raw.number !== undefined ? raw.number : raw.quoteNumber;
  let number: string | null = null;
  if (numberRaw !== undefined && numberRaw !== null && numberRaw !== "") {
    if (typeof numberRaw !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/.test(numberRaw.trim())) {
      errors.number = "Use up to 40 letters, numbers, dots, dashes, underscores or slashes.";
    } else {
      number = numberRaw.trim().toUpperCase();
    }
  }
  const dealRaw = raw.dealId !== undefined ? raw.dealId : raw.leadId;
  let dealId: string | null = null;
  if (dealRaw !== undefined && dealRaw !== null && dealRaw !== "") {
    if (!isCrmId(dealRaw)) errors.dealId = "Choose a valid lead.";
    else dealId = dealRaw;
  }
  const contactRaw = raw.contactId !== undefined ? raw.contactId : raw.personId;
  let contactId: string | null = null;
  if (contactRaw !== undefined && contactRaw !== null && contactRaw !== "") {
    if (!isCrmId(contactRaw)) errors.contactId = "Choose a valid person.";
    else contactId = contactRaw;
  }
  if (!dealId && !contactId && !errors.dealId && !errors.contactId) {
    errors.link = "Choose a lead or a person for this quote.";
  }
  let companyId: string | null = null;
  if (raw.companyId !== undefined && raw.companyId !== null && raw.companyId !== "") {
    if (!isCrmId(raw.companyId)) errors.companyId = "Choose a valid company.";
    else companyId = raw.companyId;
  }
  let ownerId: string | null = null;
  if (raw.ownerId !== undefined && raw.ownerId !== null && raw.ownerId !== "") {
    if (!isCrmId(raw.ownerId)) errors.ownerId = "Choose a valid owner.";
    else ownerId = raw.ownerId;
  }
  const billingAddress = typeof raw.billingAddress === "string" ? raw.billingAddress.trim() : "";
  if (billingAddress.length > CRM_MAX_TEXT_CHARS) errors.billingAddress = `Billing address must be at most ${CRM_MAX_TEXT_CHARS} characters.`;
  const shippingAddress = typeof raw.shippingAddress === "string" ? raw.shippingAddress.trim() : "";
  if (shippingAddress.length > CRM_MAX_TEXT_CHARS) errors.shippingAddress = `Shipping address must be at most ${CRM_MAX_TEXT_CHARS} characters.`;
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > CRM_MAX_DESCRIPTION_CHARS) errors.description = `Description must be at most ${CRM_MAX_DESCRIPTION_CHARS} characters.`;
  const notes = typeof raw.notes === "string" ? raw.notes.trim() : "";
  if (notes.length > CRM_MAX_DESCRIPTION_CHARS) errors.notes = `Notes must be at most ${CRM_MAX_DESCRIPTION_CHARS} characters.`;
  let validUntil: string | null = null;
  if (raw.validUntil !== undefined && raw.validUntil !== null && raw.validUntil !== "") {
    const date = normalizeDate(raw.validUntil);
    if (!date) errors.validUntil = "Enter a valid date, for example 2026-12-31.";
    else validUntil = date;
  }
  const currency = normalizeCurrency(raw.currency);
  if (!currency) errors.currency = "Use a three-letter currency code, for example ZAR.";
  const totals = computeQuoteTotals({ items: raw.items, adjustment: raw.adjustment });
  if (!totals.ok) Object.assign(errors, totals.errors);
  if (Object.keys(errors).length || !currency || !totals.ok) return { ok: false, errors };
  return {
    ok: true,
    value: {
      number, subject, dealId, contactId, companyId, ownerId,
      billingAddress, shippingAddress, description, notes, validUntil, currency,
      items: totals.value.items,
      subtotal: totals.value.subtotal,
      discount: totals.value.discount,
      tax: totals.value.tax,
      adjustment: totals.value.adjustment,
      grandTotal: totals.value.grandTotal,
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
  target: "person" | "lead";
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
  const target = raw.target === "lead" ? "lead" : "person";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      contactId: contactId ?? null,
      target,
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

export function escapeCrmHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function crmThreadKey(message: {
  uid?: number;
  messageId?: string;
  inReplyTo?: string;
  references?: readonly string[];
}): string {
  const normalize = (value: string | undefined) =>
    value?.trim().replace(/^<|>$/gu, "").toLowerCase() ?? "";
  const root = message.references?.[0] ?? message.inReplyTo ?? message.messageId;
  const key = normalize(root);
  return key ? `thread:${key}` : `uid:${message.uid ?? 0}`;
}

export function crmTemplateVariables(
  subject: string,
  body: string,
): string[] {
  const found: string[] = [];
  const pattern = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;
  for (const source of [subject, body]) {
    for (const match of source.matchAll(pattern)) {
      const name = match[1] ?? "";
      if (name && !found.includes(name)) found.push(name);
    }
  }
  return found;
}

export function fillCrmTemplate(
  subjectTemplate: string,
  bodyTemplate: string,
  context: Record<string, string>,
): CrmRenderedTemplate {
  const values: Record<string, string> = {};
  for (const name of CRM_TEMPLATE_VARIABLES) values[name] = context[name] ?? "";
  for (const key of Object.keys(context)) {
    if (!(key in values)) values[key] = context[key] ?? "";
  }
  const replace = (text: string, oneLine: boolean) =>
    text.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (match, rawKey: string) => {
      if (!(rawKey in values)) return match;
      const value = values[rawKey] ?? "";
      return oneLine ? value.replace(/[\r\n]+/g, " ") : value;
    });
  const subject = replace(subjectTemplate, true).replace(/[\r\n]+/g, " ").trim();
  const body = replace(bodyTemplate, false);
  const html = `<div>${body
    .split(/\r?\n/)
    .map((line) => escapeCrmHtml(line))
    .join("<br>")}</div>`;
  return { subject, body, html, variables: values };
}

export type EmailTemplateInput = {
  name: string;
  subject: string;
  body: string;
  category: string;
  active: boolean;
  isDefault: boolean;
  ownerId: string | null;
  tags: string[];
};

export function validateEmailTemplateInput(
  raw: Record<string, unknown>,
): { ok: true; value: EmailTemplateInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  if (!name) errors.name = "Add a template name.";
  if (name.length > CRM_MAX_NAME_CHARS) errors.name = `Name must be at most ${CRM_MAX_NAME_CHARS} characters.`;
  const subject = typeof raw.subject === "string" ? raw.subject.replace(/[\r\n]+/g, " ").trim() : "";
  if (!subject) errors.subject = "Add a subject.";
  if (subject.length > 500) errors.subject = "Subject must be at most 500 characters.";
  const body = typeof raw.body === "string" ? raw.body : "";
  if (!body.trim()) errors.body = "Add a body.";
  if (body.length > CRM_MAX_TEMPLATE_BODY_CHARS) errors.body = `Body must be at most ${CRM_MAX_TEMPLATE_BODY_CHARS} characters.`;
  const category = typeof raw.category === "string" ? raw.category.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  for (const variable of crmTemplateVariables(subject, body)) {
    if (!(CRM_TEMPLATE_VARIABLES as readonly string[]).includes(variable)) {
      errors.variables = `Unknown variable: {{${variable}}}.`;
      break;
    }
  }
  const active = !(raw.active === false || raw.active === "false" || raw.active === 0 || raw.active === "0");
  const isDefault = raw.isDefault === true || raw.isDefault === "true" || raw.isDefault === 1;
  let ownerId: string | null = null;
  if (raw.ownerId !== undefined && raw.ownerId !== null && raw.ownerId !== "") {
    if (isCrmId(raw.ownerId)) ownerId = raw.ownerId;
    else errors.ownerId = "Choose a valid owner.";
  }
  const tags = normalizeTags(raw.tags);
  if (tags.error) errors.tags = tags.error;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, subject, body, category, active, isDefault, ownerId, tags: tags.tags } };
}

export type MailComposeInput = {
  account: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html: string;
  contactId: string | null;
  dealId: string | null;
  companyId: string | null;
  quoteId: string | null;
  templateId: string | null;
  replyToUid: number | null;
  replyAll: boolean;
  folder: string;
  threadKey: string;
};

export function validateMailComposeInput(
  raw: Record<string, unknown>,
): { ok: true; value: MailComposeInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const list = (value: unknown, label: string) => {
    const out: string[] = [];
    if (value === undefined || value === null || value === "") return out;
    const items = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,;\n]/) : [];
    if (!Array.isArray(value) && typeof value !== "string") {
      errors[label] = "Send a list of email addresses.";
      return out;
    }
    for (const item of items) {
      const email = normalizeEmail(item);
      if (!email) continue;
      if (!isValidEmail(email)) {
        errors[label] = `Enter valid email addresses in ${label}.`;
        return [];
      }
      if (!out.includes(email)) out.push(email);
    }
    if (out.length > 50) errors[label] = "Use at most 50 addresses.";
    return out;
  };
  const account = normalizeEmail(raw.account);
  if (!isValidEmail(account)) errors.account = "Choose a connected mailbox.";
  const to = list(raw.to, "to");
  const cc = list(raw.cc, "cc");
  const bcc = list(raw.bcc, "bcc");
  const replyToUid = typeof raw.replyToUid === "number" && Number.isFinite(raw.replyToUid) && raw.replyToUid > 0 ? Math.trunc(raw.replyToUid) : null;
  const subject = typeof raw.subject === "string" ? raw.subject.replace(/[\r\n]+/g, " ").trim() : "";
  if (subject.length > 500) errors.subject = "Subject must be at most 500 characters.";
  const text = typeof raw.text === "string" ? raw.text : "";
  if (text.length > CRM_MAX_MAIL_TEXT_CHARS) errors.text = "Message is too long.";
  const html = typeof raw.html === "string" ? raw.html : "";
  if (html.length > CRM_MAX_MAIL_TEXT_CHARS) errors.html = "HTML is too long.";
  const optionalId = (key: string, label: string) => {
    const value = raw[key];
    if (value === undefined || value === null || value === "") return null;
    if (!isCrmId(value)) {
      errors[key] = `Choose a valid ${label}.`;
      return null;
    }
    return value;
  };
  const contactId = optionalId("contactId", "person");
  const dealId = optionalId("dealId", "lead");
  const companyId = optionalId("companyId", "organisation");
  const quoteId = optionalId("quoteId", "quote");
  const templateId = optionalId("templateId", "template");
  const folder = typeof raw.folder === "string" && raw.folder.trim() ? raw.folder.trim().slice(0, 200) : "INBOX";
  const threadKey = typeof raw.threadKey === "string" ? raw.threadKey.trim().slice(0, 300) : "";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      account, to, cc, bcc, subject, text, html, contactId, dealId, companyId, quoteId, templateId,
      replyToUid, replyAll: raw.replyAll === true, folder, threadKey,
    },
  };
}

export type MailThreadLinkInput = {
  mailbox: string;
  threadKey: string;
  folder: string;
  uid: number;
  subject: string;
  lastAt: number;
  recordType: CrmMailRecordType;
  recordId: string;
};

export function validateMailThreadLinkInput(
  raw: Record<string, unknown>,
): { ok: true; value: MailThreadLinkInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const mailbox = normalizeEmail(raw.mailbox);
  if (!mailbox || !isValidEmail(mailbox)) errors.mailbox = "Choose a mailbox first.";
  const threadKey = typeof raw.threadKey === "string" ? raw.threadKey.trim() : "";
  if (!threadKey || threadKey.length > 300) errors.threadKey = "This thread has no thread key.";
  const folder = typeof raw.folder === "string" && raw.folder.trim() ? raw.folder.trim().slice(0, 200) : "INBOX";
  const uid = typeof raw.uid === "number" && Number.isFinite(raw.uid) ? Math.max(0, Math.trunc(raw.uid)) : 0;
  const subject = typeof raw.subject === "string" ? raw.subject.replace(/\s+/g, " ").trim().slice(0, CRM_MAX_TEXT_CHARS) : "";
  const lastAt = typeof raw.lastAt === "number" && Number.isFinite(raw.lastAt) ? Math.trunc(raw.lastAt) : 0;
  const rawType = raw.recordType === "person" ? "contact" : raw.recordType === "organisation" ? "company" : raw.recordType === "lead" ? "deal" : raw.recordType;
  const recordType = (CRM_MAIL_RECORD_TYPES as readonly unknown[]).includes(rawType) ? (rawType as CrmMailRecordType) : null;
  if (!recordType) errors.recordType = "Choose a person, organisation, lead or quote.";
  const recordId = isCrmId(raw.recordId) ? raw.recordId : "";
  if (!recordId) errors.recordId = "Choose a valid CRM record.";
  if (Object.keys(errors).length || !recordType || !recordId) return { ok: false, errors };
  return { ok: true, value: { mailbox, threadKey, folder, uid, subject, lastAt, recordType, recordId } };
}

export type CampaignRecipientInput = { recipientType: "contact" | "deal"; recipientId: string };

export type CampaignInput = {
  name: string;
  templateId: string;
  mailbox: string;
  recipients: CampaignRecipientInput[];
  sendAt: number | null;
  dailyCap: number;
};

export function validateCampaignInput(
  raw: Record<string, unknown>,
): { ok: true; value: CampaignInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  if (!name) errors.name = "Add a campaign name.";
  if (name.length > CRM_MAX_NAME_CHARS) errors.name = `Name must be at most ${CRM_MAX_NAME_CHARS} characters.`;
  const templateId = raw.templateId;
  if (!isCrmId(templateId)) errors.templateId = "Choose an active template.";
  const mailbox = normalizeEmail(raw.mailbox);
  if (mailbox && !isValidEmail(mailbox)) errors.mailbox = "Choose a valid mailbox.";
  let sendAt: number | null = null;
  if (raw.sendAt !== undefined && raw.sendAt !== null && raw.sendAt !== "") {
    const parsed = typeof raw.sendAt === "number" ? raw.sendAt : Date.parse(String(raw.sendAt));
    if (!Number.isFinite(parsed)) errors.sendAt = "Choose a valid send time.";
    else sendAt = Math.trunc(parsed);
  }
  const capRaw = raw.dailyCap === undefined || raw.dailyCap === null || raw.dailyCap === "" ? 100 : Number(raw.dailyCap);
  const dailyCap = Number.isFinite(capRaw) ? Math.trunc(capRaw) : NaN;
  if (!Number.isInteger(dailyCap) || dailyCap < 1 || dailyCap > CRM_MAX_CAMPAIGN_DAILY_CAP) errors.dailyCap = `Use a daily cap from 1 to ${CRM_MAX_CAMPAIGN_DAILY_CAP}.`;
  const list = raw.recipients;
  const recipients: CampaignRecipientInput[] = [];
  const seen = new Set<string>();
  if (list !== undefined && !Array.isArray(list)) errors.recipients = "Send recipients as a list.";
  else if (Array.isArray(list)) {
    for (const entry of list) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        errors.recipients = "Choose valid recipients.";
        break;
      }
      const item = entry as Record<string, unknown>;
      const typeRaw = item.type ?? item.recipientType;
      const idRaw = item.id ?? item.recipientId;
      const type = typeRaw === "person" || typeRaw === "contact" ? "contact" : typeRaw === "lead" || typeRaw === "deal" ? "deal" : null;
      if (!type || !isCrmId(idRaw)) {
        errors.recipients = "Choose valid people or leads.";
        break;
      }
      const key = `${type}:${idRaw}`;
      if (seen.has(key)) continue;
      seen.add(key);
      recipients.push({ recipientType: type, recipientId: idRaw });
      if (recipients.length > CRM_MAX_CAMPAIGN_RECIPIENTS) {
        errors.recipients = `Use at most ${CRM_MAX_CAMPAIGN_RECIPIENTS} recipients.`;
        break;
      }
    }
  }
  if (Object.keys(errors).length || typeof templateId !== "string" || !Number.isInteger(dailyCap)) return { ok: false, errors };
  return { ok: true, value: { name, templateId, mailbox, recipients, sendAt, dailyCap } };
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

export const CRM_GRID_IDS = ["contacts", "companies", "deals", "products", "warehouses", "quotes"] as const;
export type CrmGridId = (typeof CRM_GRID_IDS)[number];

export type CrmGridSettings = {
  columns: string[];
  sort: string;
  dir: "asc" | "desc";
  pageSize: number;
};

export type CrmCardSettings = { fields: string[] };

export const BOOKING_DAY_MINUTES = 24 * 60;
export type BookingAvailability = {
  workingDays: number[];
  startTime: string;
  endTime: string;
  slotLengthMinutes: number;
  bufferMinutes: number;
  timeZone: string;
  dailyCap: number;
  minNoticeMinutes: number;
};
export type BookingPreferences = {
  token: string;
  availability: BookingAvailability;
  stageId: string | null;
  pipelineId: string | null;
  displayName: string;
  role: "owner" | "admin" | "member";
  linkCreatedAt: number;
};
export const CRM_DEFAULT_BOOKING_AVAILABILITY: BookingAvailability = {
  workingDays: [1, 2, 3, 4, 5],
  startTime: "09:00",
  endTime: "17:00",
  slotLengthMinutes: 30,
  bufferMinutes: 10,
  timeZone: "UTC",
  dailyCap: 5,
  minNoticeMinutes: 120,
};
export function isValidBookingTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim() || value.length > 80) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value.trim() }).format(0);
    return true;
  } catch {
    return false;
  }
}
function bookingClock(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return fallback;
  return `${match[1]}:${match[2]}`;
}
function bookingClockMinutes(value: string): number {
  const [hour, minute] = value.split(":").map((part) => Number(part));
  return (hour || 0) * 60 + (minute || 0);
}
function bookingInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}
export function normalizeBookingAvailability(raw: unknown): BookingAvailability {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const defaults = CRM_DEFAULT_BOOKING_AVAILABILITY;
  let workingDays = defaults.workingDays;
  if (Array.isArray(input.workingDays)) {
    const days = [...new Set(input.workingDays.map((day) => Number(day)).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))].sort((a, b) => a - b);
    if (days.length) workingDays = days;
  }
  const startTime = bookingClock(input.startTime, defaults.startTime);
  let endTime = bookingClock(input.endTime, defaults.endTime);
  if (bookingClockMinutes(endTime) <= bookingClockMinutes(startTime)) endTime = defaults.endTime;
  return {
    workingDays,
    startTime,
    endTime,
    slotLengthMinutes: bookingInt(input.slotLengthMinutes, 5, 240, defaults.slotLengthMinutes),
    bufferMinutes: bookingInt(input.bufferMinutes, 0, 120, defaults.bufferMinutes),
    timeZone: isValidBookingTimeZone(input.timeZone) ? input.timeZone.trim() : defaults.timeZone,
    dailyCap: bookingInt(input.dailyCap, 1, 50, defaults.dailyCap),
    minNoticeMinutes: bookingInt(input.minNoticeMinutes, 0, 10080, defaults.minNoticeMinutes),
  };
}
const BOOKING_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
export function normalizeBookingPreferences(raw: unknown): BookingPreferences | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const input = raw as Record<string, unknown>;
  const token = typeof input.token === "string" && BOOKING_TOKEN_PATTERN.test(input.token) ? input.token : "";
  const role = input.role === "owner" || input.role === "admin" || input.role === "member" ? input.role : "member";
  const stageId = typeof input.stageId === "string" && input.stageId.trim() ? input.stageId.trim().slice(0, 128) : null;
  const pipelineId = typeof input.pipelineId === "string" && input.pipelineId.trim() ? input.pipelineId.trim().slice(0, 128) : null;
  return {
    token,
    availability: normalizeBookingAvailability(input.availability),
    stageId,
    pipelineId,
    displayName: typeof input.displayName === "string" ? input.displayName.replace(/\s+/g, " ").trim().slice(0, 80) : "",
    role,
    linkCreatedAt: typeof input.linkCreatedAt === "number" && Number.isFinite(input.linkCreatedAt) ? Math.trunc(input.linkCreatedAt) : 0,
  };
}
export function isValidBookingToken(token: unknown): token is string {
  return typeof token === "string" && BOOKING_TOKEN_PATTERN.test(token);
}

export type CrmPreferences = {
  grids: Partial<Record<CrmGridId, CrmGridSettings>>;
  cards?: Partial<Record<CrmGridId, CrmCardSettings>>;
  booking?: BookingPreferences;
};

export const CRM_GRID_COLUMNS: Record<CrmGridId, readonly string[]> = {
  contacts: ["name", "email", "phone", "title", "status", "tags", "scope", "updated"],
  companies: ["name", "domain", "website", "phone", "address", "tags", "scope", "updated"],
  deals: ["title", "amount", "stage", "owner", "source", "leadType", "tags", "contact", "company", "closeDate", "rotten", "updated"],
  products: ["name", "sku", "price", "quantity", "stock", "active", "owner", "tags", "updated"],
  warehouses: ["name", "active", "address", "contact", "locations", "stock", "updated"],
  quotes: ["number", "subject", "status", "contactName", "leadTitle", "validUntil", "grandTotal", "updated"],
};

export const CRM_DEFAULT_PREFERENCES: CrmPreferences = {
  grids: {
    contacts: { columns: [...CRM_GRID_COLUMNS.contacts], sort: "updated", dir: "desc", pageSize: 25 },
    companies: { columns: [...CRM_GRID_COLUMNS.companies], sort: "updated", dir: "desc", pageSize: 25 },
    deals: { columns: [...CRM_GRID_COLUMNS.deals], sort: "updated", dir: "desc", pageSize: 25 },
    products: { columns: [...CRM_GRID_COLUMNS.products], sort: "updated", dir: "desc", pageSize: 25 },
    warehouses: { columns: [...CRM_GRID_COLUMNS.warehouses], sort: "updated", dir: "desc", pageSize: 25 },
    quotes: { columns: [...CRM_GRID_COLUMNS.quotes], sort: "updated", dir: "desc", pageSize: 25 },
  },
  cards: { deals: { fields: [...CRM_DEFAULT_LEAD_CARD_FIELDS] } },
};

function defaultGridSettings(id: CrmGridId): CrmGridSettings {
  return CRM_DEFAULT_PREFERENCES.grids[id] ?? { columns: [...CRM_GRID_COLUMNS[id]], sort: "updated", dir: "desc", pageSize: 25 };
}

export function gridSettingsFor(preferences: CrmPreferences, id: CrmGridId): CrmGridSettings {
  const defaults = defaultGridSettings(id);
  const saved = preferences.grids[id];
  return saved ? { ...saved, columns: [...saved.columns] } : { ...defaults, columns: [...defaults.columns] };
}

/** Parse stored per-user grid settings, dropping unknown grids, columns, sorts and sizes. */
export function normalizeCrmPreferences(raw: unknown): CrmPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { grids: {} };
  const gridsRaw = (raw as Record<string, unknown>).grids;
  const cardsRaw = (raw as Record<string, unknown>).cards;
  const booking = normalizeBookingPreferences((raw as Record<string, unknown>).booking);
  const cards: Partial<Record<CrmGridId, CrmCardSettings>> = {};
  if (cardsRaw && typeof cardsRaw === "object" && !Array.isArray(cardsRaw)) {
    const deals = (cardsRaw as Record<string, unknown>).deals;
    if (deals && typeof deals === "object" && !Array.isArray(deals)) {
      const fields = Array.isArray((deals as Record<string, unknown>).fields)
        ? [
            ...new Set(
              ((deals as Record<string, unknown>).fields as unknown[]).filter(
                (field): field is string =>
                  typeof field === "string" && (CRM_LEAD_CARD_FIELDS as readonly string[]).includes(field),
              ),
            ),
          ]
        : [...CRM_DEFAULT_LEAD_CARD_FIELDS];
      cards.deals = { fields: fields.length ? fields : [...CRM_DEFAULT_LEAD_CARD_FIELDS] };
    }
  }
  if (!gridsRaw || typeof gridsRaw !== "object" || Array.isArray(gridsRaw)) return { grids: {}, ...(Object.keys(cards).length ? { cards } : {}), ...(booking ? { booking } : {}) };
  const grids: Partial<Record<CrmGridId, CrmGridSettings>> = {};
  for (const id of CRM_GRID_IDS) {
    const value = (gridsRaw as Record<string, unknown>)[id];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    const defaults = defaultGridSettings(id);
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
  return { grids, ...(Object.keys(cards).length ? { cards } : {}), ...(booking ? { booking } : {}) };
}

export function cardFieldsFor(preferences: CrmPreferences, id: CrmGridId = "deals"): string[] {
  const saved = preferences.cards?.[id]?.fields;
  return saved?.length ? [...saved] : [...CRM_DEFAULT_LEAD_CARD_FIELDS];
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


// ---- A8: custom attributes, permission grid, roles, groups and settings ----

export const CRM_ATTRIBUTE_ENTITIES = [
  "lead",
  "person",
  "organisation",
  "product",
  "quote",
  "activity",
] as const;
export type CrmAttributeEntity = (typeof CRM_ATTRIBUTE_ENTITIES)[number];
export const CRM_ATTRIBUTE_TYPES = [
  "text",
  "longtext",
  "email",
  "phone",
  "number",
  "price",
  "date",
  "datetime",
  "time",
  "boolean",
  "select",
  "multiselect",
  "checklist",
  "lookup",
  "file",
] as const;
export type CrmAttributeType = (typeof CRM_ATTRIBUTE_TYPES)[number];
export type CrmAttribute = {
  id: string;
  workspaceId: string;
  entity: CrmAttributeEntity;
  label: string;
  key: string;
  type: CrmAttributeType;
  options: string[];
  lookupEntity: CrmAttributeEntity | null;
  required: boolean;
  defaultValue: string;
  position: number;
  showInTable: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
};
export type CrmAttributeInput = {
  entity: CrmAttributeEntity;
  label: string;
  key: string;
  type: CrmAttributeType;
  options: string[];
  lookupEntity: CrmAttributeEntity | null;
  required: boolean;
  defaultValue: string;
  position: number;
  showInTable: boolean;
};

export function crmAttributeRecordType(entity: CrmAttributeEntity): string {
  return entity === "lead"
    ? "deal"
    : entity === "person"
      ? "contact"
      : entity === "organisation"
        ? "company"
        : entity;
}

export function crmEntityForRecordType(recordType: string): CrmAttributeEntity | null {
  return recordType === "deal"
    ? "lead"
    : recordType === "contact"
      ? "person"
      : recordType === "company"
        ? "organisation"
        : (CRM_ATTRIBUTE_ENTITIES as readonly string[]).includes(recordType)
          ? (recordType as CrmAttributeEntity)
          : null;
}

export function crmAttributeTypeNeedsOptions(type: CrmAttributeType): boolean {
  return type === "select" || type === "multiselect" || type === "checklist";
}

export function crmAttributeOptionList(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\n,;]/)
      : [];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const text = entry.replace(/\s+/g, " ").trim().slice(0, 80);
    if (text && !out.includes(text)) out.push(text);
  }
  return out.slice(0, 100);
}

export function crmAttributeValueIsEmpty(value: string | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  const text = String(value).trim();
  return !text || text === "[]" || text === "null";
}

export function validateCrmAttributeValue(
  type: CrmAttributeType,
  raw: unknown,
  options: readonly string[] = [],
): { ok: true; value: string } | { ok: false; error: string } {
  const empty = raw === null || raw === undefined || raw === "";
  if (empty) return { ok: true, value: "" };
  const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
  const text = (limit: number, label: string) => {
    if (typeof raw !== "string" && typeof raw !== "number") return fail(`${label} must be text.`);
    const value = String(raw).trim();
    if (value.length > limit) return fail(`${label} is too long.`);
    return { ok: true as const, value };
  };
  if (type === "text" || type === "longtext") {
    if (typeof raw !== "string" && typeof raw !== "number") return fail("Enter text.");
    const value = type === "text" ? String(raw).replace(/\s+/g, " ").trim() : String(raw).trim();
    const max = type === "text" ? CRM_MAX_TEXT_CHARS : 20000;
    if (value.length > max) return fail(`Value must be at most ${max} characters.`);
    return { ok: true, value };
  }
  if (type === "email") {
    if (typeof raw !== "string") return fail("Enter a valid email address.");
    const email = normalizeEmail(raw);
    if (!isValidEmail(email)) return fail("Enter a valid email address.");
    return { ok: true, value: email };
  }
  if (type === "phone") {
    const checked = text(CRM_MAX_PHONE_CHARS, "Phone");
    if (!checked.ok) return checked;
    if (!/[0-9]/u.test(checked.value) || !/^[0-9+()\-.\s]+$/u.test(checked.value)) return fail("Enter a valid phone number.");
    return checked;
  }
  if (type === "number") {
    if (typeof raw === "boolean") return fail("Enter a number.");
    const n = typeof raw === "number" ? raw : Number(String(raw).trim());
    if (!Number.isFinite(n)) return fail("Enter a number.");
    if (Math.abs(n) > 1e15) return fail("That number is too large.");
    return { ok: true, value: String(n) };
  }
  if (type === "price") {
    if (typeof raw === "boolean") return fail("Enter a price.");
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, "").trim());
    if (!Number.isFinite(n) || n < 0) return fail("Enter a price of zero or more.");
    return { ok: true, value: String(Math.round(n * 100) / 100) };
  }
  if (type === "date") {
    const date = normalizeDate(raw);
    if (!date) return fail("Enter a valid date, for example 2026-12-31.");
    return { ok: true, value: date };
  }
  if (type === "datetime") {
    const ms = typeof raw === "number" ? raw : Date.parse(String(raw));
    if (!Number.isFinite(ms)) return fail("Enter a valid date and time.");
    return { ok: true, value: new Date(ms).toISOString() };
  }
  if (type === "time") {
    if (typeof raw !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/u.test(raw.trim())) return fail("Enter a time as HH:MM.");
    return { ok: true, value: raw.trim() };
  }
  if (type === "boolean") {
    if (raw === true || raw === "true" || raw === 1 || raw === "1") return { ok: true, value: "true" };
    if (raw === false || raw === "false" || raw === 0 || raw === "0") return { ok: true, value: "false" };
    return fail("Choose true or false.");
  }
  if (type === "select") {
    if (typeof raw !== "string") return fail("Choose one of the options.");
    const value = raw.trim();
    if (!options.includes(value)) return fail("Choose one of the options.");
    return { ok: true, value };
  }
  if (type === "multiselect" || type === "checklist") {
    let items: unknown[];
    if (Array.isArray(raw)) items = raw;
    else if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (!trimmed) return { ok: true, value: "" };
      if (trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed);
          items = Array.isArray(parsed) ? parsed : [trimmed];
        } catch {
          return fail("Choose valid options.");
        }
      } else items = trimmed.split(/[,;\n]/);
    } else return fail("Choose options from the list.");
    const picked: string[] = [];
    for (const item of items) {
      if (typeof item !== "string") return fail("Choose options from the list.");
      const value = item.trim();
      if (!value) continue;
      if (!options.includes(value)) return fail("Choose options from the list.");
      if (!picked.includes(value)) picked.push(value);
    }
    return { ok: true, value: picked.length ? JSON.stringify(picked) : "" };
  }
  if (type === "lookup") {
    if (typeof raw !== "string" || !isCrmId(raw.trim())) return fail("Choose a linked record.");
    return { ok: true, value: raw.trim() };
  }
  if (type === "file") {
    const checked = text(500, "File");
    if (!checked.ok) return checked;
    if (/[\u0000-\u001f]/u.test(checked.value)) return fail("That file reference is not valid.");
    return checked;
  }
  return fail("Choose a valid attribute type.");
}

export function validateCrmAttributeInput(
  raw: Record<string, unknown>,
): { ok: true; value: CrmAttributeInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const entity = (CRM_ATTRIBUTE_ENTITIES as readonly string[]).includes(String(raw.entity))
    ? (raw.entity as CrmAttributeEntity)
    : null;
  if (!entity) errors.entity = "Choose a CRM record type.";
  const labelRaw = raw.label !== undefined ? raw.label : raw.name;
  const label = typeof labelRaw === "string" ? labelRaw.replace(/\s+/g, " ").trim() : "";
  if (!label) errors.label = "Add an attribute label.";
  if (label.length > CRM_MAX_NAME_CHARS) errors.label = "The label is too long.";
  const keyRaw = raw.key !== undefined ? raw.key : raw.code;
  const key = typeof keyRaw === "string" ? keyRaw.trim().toLowerCase() : "";
  if (!/^[a-z][a-z0-9_]{0,40}$/u.test(key)) errors.key = "Use a lowercase key such as lead_score, starting with a letter.";
  const type = (CRM_ATTRIBUTE_TYPES as readonly string[]).includes(String(raw.type))
    ? (raw.type as CrmAttributeType)
    : null;
  if (!type) errors.type = "Choose an attribute type.";
  const options = type && crmAttributeTypeNeedsOptions(type) ? crmAttributeOptionList(raw.options) : [];
  if (type && crmAttributeTypeNeedsOptions(type) && options.length === 0) errors.options = "Add at least one option.";
  let lookupEntity: CrmAttributeEntity | null = null;
  if (type === "lookup") {
    if ((CRM_ATTRIBUTE_ENTITIES as readonly string[]).includes(String(raw.lookupEntity))) lookupEntity = raw.lookupEntity as CrmAttributeEntity;
    else errors.lookupEntity = "Choose the record type this attribute looks up.";
  }
  const required = raw.required === true || raw.required === "true" || raw.required === 1 || raw.required === "1";
  const showInTable = raw.showInTable === true || raw.showInTable === "true" || raw.showInTable === 1 || raw.showInTable === "1";
  const positionRaw = raw.position === undefined || raw.position === null || raw.position === "" ? 0 : Number(raw.position);
  const position = Number.isFinite(positionRaw) ? Math.trunc(positionRaw) : NaN;
  if (!Number.isInteger(position) || position < 0 || position > 10000) errors.position = "Order must be a whole number from 0 to 10000.";
  let defaultValue = "";
  if (type && raw.defaultValue !== undefined && raw.defaultValue !== null && raw.defaultValue !== "") {
    const checkedDefault = validateCrmAttributeValue(type, raw.defaultValue, options);
    if (!checkedDefault.ok) errors.defaultValue = `Default value: ${checkedDefault.error}`;
    else defaultValue = checkedDefault.value;
  }
  if (Object.keys(errors).length || !entity || !type) return { ok: false, errors };
  return { ok: true, value: { entity, label, key, type, options, lookupEntity, required, defaultValue, position, showInTable } };
}

export const CRM_PERMISSION_ENTITIES = [
  { key: "leads", label: "Leads" },
  { key: "persons", label: "Persons" },
  { key: "organisations", label: "Organisations" },
  { key: "activities", label: "Activities" },
  { key: "products", label: "Products" },
  { key: "warehouses", label: "Warehouses" },
  { key: "quotes", label: "Quotes" },
  { key: "mail", label: "Mail" },
  { key: "templates", label: "Templates" },
  { key: "campaigns", label: "Campaigns" },
  { key: "settings", label: "Settings" },
] as const;
export type CrmPermissionEntity = (typeof CRM_PERMISSION_ENTITIES)[number]["key"];
export const CRM_PERMISSION_ACTIONS = ["view", "create", "edit", "delete", "export"] as const;
export type CrmPermissionAction = (typeof CRM_PERMISSION_ACTIONS)[number];
export const CRM_PERMISSION_EXTRAS = [
  { key: "campaigns.send", label: "Send campaigns" },
  { key: "settings.change", label: "Change settings" },
] as const;
export const CRM_ALL_PERMISSION_KEYS: readonly string[] = [
  ...CRM_PERMISSION_ENTITIES.flatMap((entity) => CRM_PERMISSION_ACTIONS.map((action) => `${entity.key}.${action}`)),
  ...CRM_PERMISSION_EXTRAS.map((extra) => extra.key),
];
export function normalizeCrmPermissionKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && CRM_ALL_PERMISSION_KEYS.includes(item) && !out.includes(item)) out.push(item);
  }
  return out;
}
export function fullCrmPermissionKeys(): string[] {
  return [...CRM_ALL_PERMISSION_KEYS];
}
export function legacyMemberPermissionKeys(): string[] {
  return [
    "leads.view", "leads.create", "leads.edit",
    "persons.view", "persons.create", "persons.edit",
    "organisations.view", "organisations.create", "organisations.edit",
    "activities.view", "activities.create", "activities.edit", "activities.delete",
    "products.view", "products.create", "products.edit",
    "warehouses.view", "warehouses.create", "warehouses.edit",
    "quotes.view", "quotes.create", "quotes.edit",
    "mail.view", "mail.create", "mail.edit",
    "templates.view", "templates.create", "templates.edit", "templates.delete",
    "campaigns.view", "campaigns.create", "campaigns.edit", "campaigns.delete", "campaigns.send",
    "settings.view",
  ];
}
export function crmHasPermission(keys: readonly string[], key: string): boolean {
  return keys.includes(key);
}

export type CrmRole = {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  permissions: string[];
  memberIds: string[];
  createdAt: number;
  updatedAt: number;
};
export type CrmGroup = {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  permissions: string[];
  memberIds: string[];
  createdAt: number;
  updatedAt: number;
};
export type CrmEffectivePermissions = {
  userId: string;
  baseRole: string;
  full: boolean;
  source: "owner" | "admin" | "role-group" | "legacy";
  role: { id: string; name: string; permissions: string[] } | null;
  groups: Array<{ id: string; name: string; permissions: string[] }>;
  permissions: string[];
};
export type CrmSettings = {
  workspaceId: string;
  defaultPipelineId: string;
  defaultRottenDays: number;
  defaultQuoteTaxRate: number;
  quotePrefix: string;
  quoteNextNumber: number;
  defaultTemplateId: string;
  campaignDailyCap: number;
  mailSyncIntervalMinutes: number;
  updatedAt: number;
};


/* ----------------------------- A9: webhooks and webforms ----------------------------- */

export const CRM_WEBHOOK_EVENTS = [
  "lead.created",
  "lead.updated",
  "lead.stage_moved",
  "lead.won",
  "lead.lost",
  "person.created",
  "activity.created",
  "mail.sent",
  "mail.reply_received",
  "quote.sent",
  "quote.accepted",
] as const;
export type CrmWebhookEvent = (typeof CRM_WEBHOOK_EVENTS)[number];
export const CRM_WEBHOOK_TEST_EVENT = "webhook.test";
export const CRM_MAX_WEBHOOK_ENDPOINTS = 20;
export const CRM_MAX_WEBHOOK_PAYLOAD_BYTES = 64 * 1024;
export const CRM_WEBHOOK_RETRY_DELAYS_MS = [1000, 5000] as const;
export const CRM_WEBHOOK_MAX_ATTEMPTS = 3;
export const CRM_WEBHOOK_TIMEOUT_MS = 10_000;
export const CRM_WEBHOOK_DELIVERY_LIMIT = 100;

export type CrmWebhookEndpoint = {
  id: string;
  workspaceId: string;
  name: string;
  url: string;
  active: boolean;
  events: CrmWebhookEvent[];
  createdAt: number;
  updatedAt: number;
};
export type CrmWebhookEndpointWithSecret = CrmWebhookEndpoint & { secret: string };
export type CrmWebhookDeliveryStatus = "pending" | "retrying" | "success" | "failed";
export type CrmWebhookDelivery = {
  id: string;
  workspaceId: string;
  endpointId: string;
  endpointName?: string;
  event: string;
  url: string;
  status: CrmWebhookDeliveryStatus;
  responseCode: number | null;
  attempts: number;
  triesLeft: number;
  lastError: string;
  createdAt: number;
  updatedAt: number;
  nextAttemptAt: number | null;
  deliveredAt: number | null;
};
export type CrmWebhookRecord = {
  id: string;
  type: "lead" | "person" | "activity" | "mail" | "quote" | "webhook";
  linkCount: number;
  [key: string]: unknown;
};
export type CrmWebhookPayload = {
  id: string;
  type: string;
  time: number;
  workspaceId: string;
  record: CrmWebhookRecord;
};

export function validateCrmWebhookInput(
  raw: Record<string, unknown>,
): { ok: true; value: { name: string; url: string; active: boolean; events: CrmWebhookEvent[] } } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  if (!name) errors.name = "Add an endpoint name.";
  if (name.length > 80) errors.name = "Name must be at most 80 characters.";
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  let urlOk = false;
  if (!url) errors.url = "Add an endpoint URL.";
  else if (url.length > 2048 || /[\u0000-\u001f\s]/u.test(url)) errors.url = "Enter a valid URL.";
  else {
    try {
      const parsed = new URL(url);
      urlOk = (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
      if (!urlOk) errors.url = "Use an http or https URL without a username or password.";
    } catch {
      errors.url = "Enter a valid URL.";
    }
  }
  const rawEvents = Array.isArray(raw.events) ? raw.events : [];
  const events: CrmWebhookEvent[] = [];
  for (const item of rawEvents) {
    if (typeof item === "string" && (CRM_WEBHOOK_EVENTS as readonly string[]).includes(item) && !events.includes(item as CrmWebhookEvent)) events.push(item as CrmWebhookEvent);
  }
  if (events.length === 0) errors.events = "Pick at least one CRM event.";
  const active = raw.active === undefined ? true : raw.active === true || raw.active === "true" || raw.active === 1 || raw.active === "1";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, url, active, events } };
}

export const CRM_WEBFORM_FIELD_TYPES = [...CRM_ATTRIBUTE_TYPES] as const;
export type CrmWebformFieldType = (typeof CRM_WEBFORM_FIELD_TYPES)[number];
export const CRM_MAX_WEBFORMS = 50;
export const CRM_MAX_WEBFORM_FIELDS = 50;
export const CRM_WEBFORM_HONEYPOT_FIELD = "_website";
export const CRM_WEBFORM_MIN_FILL_MS = 1500;
export const CRM_WEBFORM_RATE_WINDOW_MS = 60_000;
export const CRM_WEBFORM_TOKEN_LIMIT = 10;
export const CRM_WEBFORM_ADDRESS_LIMIT = 5;
export const CRM_WEBFORM_SUBMISSION_LIMIT = 100;
export const CRM_WEBFORM_DEFAULT_THANKS = "Thank you. We will be in touch soon.";

export const CRM_WEBFORM_LEAD_FIELDS = [
  { key: "title", label: "Lead title" },
  { key: "description", label: "Lead description" },
  { key: "leadType", label: "Lead type" },
  { key: "amount", label: "Lead value" },
  { key: "currency", label: "Currency" },
  { key: "closeDate", label: "Expected close date" },
  { key: "tags", label: "Lead tags" },
] as const;
export const CRM_WEBFORM_PERSON_FIELDS = [
  { key: "name", label: "Person name" },
  { key: "email", label: "Person email" },
  { key: "phone", label: "Person phone" },
  { key: "title", label: "Person title" },
  { key: "description", label: "Person description" },
  { key: "tags", label: "Person tags" },
] as const;

export type CrmWebformMapping =
  | { target: "lead"; key: string }
  | { target: "person"; key: string }
  | { target: "custom"; entity: "lead" | "person"; key: string };
export type CrmWebformField = {
  id: string;
  label: string;
  key: string;
  type: CrmWebformFieldType;
  required: boolean;
  position: number;
  options: string[];
  mapping: CrmWebformMapping;
};
export type CrmWebform = {
  id: string;
  workspaceId: string;
  name: string;
  active: boolean;
  token: string;
  fields: CrmWebformField[];
  targetPipelineId: string;
  targetStageId: string;
  ownerId: string;
  source: string;
  tags: string[];
  thankYouMessage: string;
  redirectUrl: string;
  createdAt: number;
  updatedAt: number;
};
export type CrmWebformSubmission = {
  id: string;
  workspaceId: string;
  formId: string;
  at: number;
  values: Record<string, string>;
  status: "created" | "rejected";
  reason: string;
  leadId: string | null;
  personId: string | null;
};
export type CrmWebformSubmitResult = {
  ok: true;
  message: string;
  redirectUrl: string | null;
  leadId: string | null;
  personId: string | null;
};

export type CrmWebformInput = {
  name: string;
  active: boolean;
  fields: CrmWebformField[];
  targetPipelineId: string;
  targetStageId: string;
  ownerId: string;
  source: string;
  tags: string[];
  thankYouMessage: string;
  redirectUrl: string;
};

export function validateCrmWebformInput(
  raw: Record<string, unknown>,
): { ok: true; value: CrmWebformInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  if (!name) errors.name = "Add a form name.";
  if (name.length > 80) errors.name = "Name must be at most 80 characters.";
  const active = raw.active === undefined ? true : raw.active === true || raw.active === "true" || raw.active === 1 || raw.active === "1";
  const fields: CrmWebformField[] = [];
  const rawFields = raw.fields;
  if (rawFields !== undefined && !Array.isArray(rawFields)) errors.fields = "Send the fields as a list.";
  const list = Array.isArray(rawFields) ? rawFields : [];
  if (list.length > CRM_MAX_WEBFORM_FIELDS) errors.fields = `A form can have at most ${CRM_MAX_WEBFORM_FIELDS} fields.`;
  const seenKeys = new Set<string>();
  const seenMappings = new Set<string>();
  list.slice(0, CRM_MAX_WEBFORM_FIELDS).forEach((entry, index) => {
    const item = entry && typeof entry === "object" && !Array.isArray(entry) ? entry as Record<string, unknown> : {};
    const label = typeof item.label === "string" ? item.label.replace(/\s+/g, " ").trim() : "";
    if (!label) errors[`fields.${index}.label`] = "Add a field label.";
    if (label.length > 80) errors[`fields.${index}.label`] = "The label is too long.";
    const key = (typeof item.key === "string" ? item.key.trim().toLowerCase() : "") || `field_${index + 1}`;
    if (!/^[a-z][a-z0-9_]{0,40}$/u.test(key)) errors[`fields.${index}.key`] = "Use a lowercase key starting with a letter.";
    if (seenKeys.has(key)) errors[`fields.${index}.key`] = "Use a different field key.";
    seenKeys.add(key);
    const type = (CRM_WEBFORM_FIELD_TYPES as readonly string[]).includes(String(item.type)) ? item.type as CrmWebformFieldType : null;
    if (!type) errors[`fields.${index}.type`] = "Choose a field type.";
    const options = type && crmAttributeTypeNeedsOptions(type) ? crmAttributeOptionList(item.options) : [];
    if (type && crmAttributeTypeNeedsOptions(type) && options.length === 0) errors[`fields.${index}.options`] = "Add at least one option.";
    const required = item.required === true || item.required === "true" || item.required === 1 || item.required === "1";
    const positionRaw = item.position === undefined || item.position === null || item.position === "" ? index : Number(item.position);
    const position = Number.isFinite(positionRaw) ? Math.trunc(positionRaw) : NaN;
    if (!Number.isInteger(position) || position < 0 || position > 10000) errors[`fields.${index}.position`] = "Order must be a whole number from 0 to 10000.";
    const rawMap = item.mapping && typeof item.mapping === "object" && !Array.isArray(item.mapping) ? item.mapping as Record<string, unknown> : {};
    const target = rawMap.target === "lead" || rawMap.target === "person" || rawMap.target === "custom" ? rawMap.target : null;
    if (!target) errors[`fields.${index}.mapping`] = "Choose where this field saves.";
    const mapKey = typeof rawMap.key === "string" ? rawMap.key.trim() : "";
    let mapping: CrmWebformMapping | null = null;
    if (target === "lead") {
      if (!CRM_WEBFORM_LEAD_FIELDS.some((field) => field.key === mapKey)) errors[`fields.${index}.mapping`] = "Choose a lead field.";
      else mapping = { target: "lead", key: mapKey };
    } else if (target === "person") {
      if (!CRM_WEBFORM_PERSON_FIELDS.some((field) => field.key === mapKey)) errors[`fields.${index}.mapping`] = "Choose a person field.";
      else mapping = { target: "person", key: mapKey };
    } else if (target === "custom") {
      const entity = rawMap.entity === "lead" || rawMap.entity === "person" ? rawMap.entity : null;
      if (!entity) errors[`fields.${index}.mapping`] = "Choose the record type for this custom attribute.";
      else if (!/^[a-z][a-z0-9_]{0,40}$/u.test(mapKey)) errors[`fields.${index}.mapping`] = "Choose a custom attribute.";
      else mapping = { target: "custom", entity, key: mapKey };
    }
    if (mapping) {
      const mapId = mapping.target === "custom" ? `${mapping.entity}.${mapping.key}` : `${mapping.target}.${mapping.key}`;
      if (seenMappings.has(mapId)) errors[`fields.${index}.mapping`] = "Two fields cannot save to the same place.";
      seenMappings.add(mapId);
    }
    if (label && key && type && mapping && position >= 0 && position <= 10000) {
      fields.push({
        id: typeof item.id === "string" && isCrmId(item.id) ? item.id : `field_${index + 1}`,
        label, key, type, required, position, options, mapping,
      });
    }
  });
  const targetPipelineId = typeof raw.targetPipelineId === "string" ? raw.targetPipelineId.trim() : "";
  const targetStageId = typeof raw.targetStageId === "string" ? raw.targetStageId.trim() : "";
  if (targetPipelineId && !isCrmId(targetPipelineId)) errors.targetPipelineId = "Choose a pipeline.";
  if (targetStageId && !isCrmId(targetStageId)) errors.targetStageId = "Choose a stage.";
  const ownerId = typeof raw.ownerId === "string" ? raw.ownerId.trim().slice(0, 80) : "";
  if (raw.ownerId !== undefined && raw.ownerId !== null && typeof raw.ownerId !== "string") errors.ownerId = "The owner must be a user id.";
  const source = typeof raw.source === "string" ? raw.source.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  let tags: string[] = [];
  if (Array.isArray(raw.tags)) tags = raw.tags.filter((tag): tag is string => typeof tag === "string").map((tag) => tag.replace(/\s+/g, " ").trim()).filter(Boolean);
  else if (typeof raw.tags === "string") tags = raw.tags.split(/[,\n;]/u).map((tag) => tag.replace(/\s+/g, " ").trim()).filter(Boolean);
  tags = [...new Set(tags)].slice(0, 20);
  let thankYouMessage = typeof raw.thankYouMessage === "string" ? raw.thankYouMessage.trim() : "";
  if (!thankYouMessage) thankYouMessage = CRM_WEBFORM_DEFAULT_THANKS;
  if (thankYouMessage.length > 1000) errors.thankYouMessage = "Keep the thank-you message under 1000 characters.";
  const redirectUrl = typeof raw.redirectUrl === "string" ? raw.redirectUrl.trim() : "";
  if (redirectUrl) {
    if (redirectUrl.length > 2048) errors.redirectUrl = "Enter a valid URL.";
    else {
      try {
        const parsed = new URL(redirectUrl);
        if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) errors.redirectUrl = "Use an http or https URL without a username or password.";
      } catch {
        errors.redirectUrl = "Enter a valid URL.";
      }
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, active, fields, targetPipelineId, targetStageId, ownerId, source, tags, thankYouMessage, redirectUrl } };
}

// ---- A10: dashboard, CSV import/export and document capture ----
export const CRM_DASHBOARD_SCOPES = ["mine", "workspace"] as const;
export type CrmDashboardScope = (typeof CRM_DASHBOARD_SCOPES)[number];
export const CRM_DASHBOARD_CARDS = [
  "openLeads",
  "leadsWonThisMonth",
  "pipelineValue",
  "quotesSent",
  "quotesAccepted",
  "activitiesDueToday",
  "mailSentThisWeek",
] as const;
export type CrmDashboard = {
  workspaceId: string;
  from: string;
  to: string;
  scope: CrmDashboardScope;
  generatedAt: number;
  cards: {
    openLeads: number;
    leadsWonThisMonth: number;
    pipelineValue: number;
    pipelineCurrency: string;
    quotesSent: number;
    quotesAccepted: number;
    activitiesDueToday: number;
    mailSentThisWeek: number;
  };
  charts: {
    leadsByStage: { id: string; label: string; count: number }[];
    leadsBySource: { label: string; count: number }[];
    wonLostByMonth: { month: string; won: number; lost: number }[];
    activitiesByType: { kind: string; label: string; count: number }[];
  };
};

export const CRM_IMPORT_ENTITIES = ["leads", "persons", "organisations", "products"] as const;
export type CrmImportEntity = (typeof CRM_IMPORT_ENTITIES)[number];
export type CrmImportField = { key: string; label: string; required?: boolean };
export const CRM_IMPORT_FIELDS: Record<CrmImportEntity, CrmImportField[]> = {
  leads: [
    { key: "title", label: "Lead title", required: true },
    { key: "amount", label: "Amount" },
    { key: "currency", label: "Currency" },
    { key: "closeDate", label: "Close date" },
    { key: "stage", label: "Stage" },
    { key: "pipeline", label: "Pipeline" },
    { key: "source", label: "Source" },
    { key: "leadType", label: "Lead type" },
    { key: "description", label: "Description" },
    { key: "tags", label: "Tags" },
    { key: "personEmail", label: "Person email" },
    { key: "companyName", label: "Organisation name" },
  ],
  persons: [
    { key: "name", label: "Name" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
    { key: "title", label: "Job title" },
    { key: "status", label: "Status" },
    { key: "source", label: "Source" },
    { key: "description", label: "Description" },
    { key: "tags", label: "Tags" },
    { key: "companyName", label: "Organisation name" },
  ],
  organisations: [
    { key: "name", label: "Name", required: true },
    { key: "domain", label: "Domain" },
    { key: "website", label: "Website" },
    { key: "phone", label: "Phone" },
    { key: "address", label: "Address" },
    { key: "description", label: "Description" },
    { key: "tags", label: "Tags" },
  ],
  products: [
    { key: "name", label: "Name", required: true },
    { key: "sku", label: "SKU" },
    { key: "description", label: "Description" },
    { key: "price", label: "Price" },
    { key: "currency", label: "Currency" },
    { key: "active", label: "Active (yes/no)" },
    { key: "tags", label: "Tags" },
  ],
};
export const CRM_IMPORT_CUSTOM_PREFIX = "custom:";
export type CrmImportMapping = Record<string, string>;
export type CrmImportChoice = "skip" | "create";
export type CrmImportDuplicateField = "email" | "phone" | "name";
export type CrmImportPlanRow = {
  line: number;
  raw: Record<string, string>;
  mapped: Record<string, string>;
  attributes: Record<string, string>;
  errors: string[];
  duplicateField: CrmImportDuplicateField | null;
  duplicateOf: string | null;
  action: "create" | "skip" | "invalid";
};
export type CrmImportPlan = {
  entity: CrmImportEntity;
  columns: string[];
  mapping: CrmImportMapping;
  rows: CrmImportPlanRow[];
  sample: CrmImportPlanRow[];
  summary: { rows: number; wouldCreate: number; wouldSkip: number; invalid: number; duplicates: number };
  caps: { maxBytes: number; maxRows: number };
};
export type CrmImportRunRow = {
  line: number;
  status: "created" | "skipped" | "invalid";
  recordId?: string;
  error?: string;
};
export type CrmImportRunResult = {
  entity: CrmImportEntity;
  imported: number;
  skipped: number;
  invalid: number;
  results: CrmImportRunRow[];
  summary: { rows: number; created: number; skipped: number; invalid: number };
  caps: { maxBytes: number; maxRows: number };
};

export const CRM_EXPORT_ENTITIES = ["leads", "persons", "organisations", "products", "quotes", "activities"] as const;
export type CrmExportEntity = (typeof CRM_EXPORT_ENTITIES)[number];
export const CRM_EXPORT_FIELDS: Record<CrmExportEntity, CrmImportField[]> = {
  leads: [
    { key: "title", label: "Title" },
    { key: "stage", label: "Stage" },
    { key: "pipeline", label: "Pipeline" },
    { key: "amount", label: "Amount" },
    { key: "currency", label: "Currency" },
    { key: "outcome", label: "Outcome" },
    { key: "source", label: "Source" },
    { key: "ownerId", label: "Owner" },
    { key: "closeDate", label: "Close date" },
    { key: "createdAt", label: "Created" },
    { key: "updatedAt", label: "Updated" },
  ],
  persons: [
    { key: "name", label: "Name" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
    { key: "title", label: "Job title" },
    { key: "companyName", label: "Organisation" },
    { key: "status", label: "Status" },
    { key: "source", label: "Source" },
    { key: "ownerId", label: "Owner" },
    { key: "tags", label: "Tags" },
    { key: "createdAt", label: "Created" },
    { key: "updatedAt", label: "Updated" },
  ],
  organisations: [
    { key: "name", label: "Name" },
    { key: "domain", label: "Domain" },
    { key: "website", label: "Website" },
    { key: "phone", label: "Phone" },
    { key: "address", label: "Address" },
    { key: "tags", label: "Tags" },
    { key: "ownerId", label: "Owner" },
    { key: "createdAt", label: "Created" },
    { key: "updatedAt", label: "Updated" },
  ],
  products: [
    { key: "name", label: "Name" },
    { key: "sku", label: "SKU" },
    { key: "price", label: "Price" },
    { key: "currency", label: "Currency" },
    { key: "active", label: "Active" },
    { key: "tags", label: "Tags" },
    { key: "ownerId", label: "Owner" },
    { key: "createdAt", label: "Created" },
    { key: "updatedAt", label: "Updated" },
  ],
  quotes: [
    { key: "number", label: "Number" },
    { key: "subject", label: "Subject" },
    { key: "status", label: "Status" },
    { key: "total", label: "Total" },
    { key: "currency", label: "Currency" },
    { key: "ownerId", label: "Owner" },
    { key: "createdAt", label: "Created" },
    { key: "updatedAt", label: "Updated" },
  ],
  activities: [
    { key: "kind", label: "Type" },
    { key: "title", label: "Title" },
    { key: "dueAt", label: "Due" },
    { key: "completedAt", label: "Completed" },
    { key: "ownerId", label: "Owner" },
    { key: "createdAt", label: "Created" },
    { key: "updatedAt", label: "Updated" },
  ],
};
export type CrmExportResult = {
  entity: CrmExportEntity;
  filename: string;
  csv: string;
  count: number;
  columns: { key: string; label: string }[];
};

export const CRM_DOCUMENT_MAX_BYTES = 1 * 1024 * 1024;
export const CRM_DOCUMENT_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"] as const;
export type CrmDocumentType = (typeof CRM_DOCUMENT_TYPES)[number];
export type CrmCaptureEntity = "lead" | "person";
export type CrmCaptureStatus = { available: boolean; maxBytes: number; types: readonly string[] };
export type CrmCaptureFields = {
  title: string;
  description: string;
  amount: string;
  currency: string;
  closeDate: string;
  leadType: string;
  name: string;
  email: string;
  phone: string;
  jobTitle: string;
  companyName: string;
};
export type CrmCaptureResult = {
  entity: CrmCaptureEntity;
  fields: CrmCaptureFields;
  saved: false;
};
