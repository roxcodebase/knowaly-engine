// Built-in CRM store: one SQLite database (crm.db) per engine organisation folder.
// Every screen and tool goes through this manager, which checks roles and scope.
import { chmodSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { DATA_DIR } from "./config.ts";
import { buildQuotePdf, quotePdfChunks } from "./crm-pdf.ts";
import { buildDashboardPdf, dashboardPdfChunks } from "./crm-dashboard-pdf.ts";
import type { CrmMailTransport } from "./crm-mail.ts";
import {
  CRM_CSV_COLUMNS,
  CRM_DEFAULT_CURRENCY,
  CRM_DEFAULT_STAGES,
  CRM_DEFAULT_WORKSPACE,
  CRM_EXPORT_FORMAT,
  CRM_ATTRIBUTE_ENTITIES,
  CRM_WEBHOOK_EVENTS,
  CRM_WEBHOOK_TEST_EVENT,
  CRM_MAX_WEBHOOK_ENDPOINTS,
  CRM_MAX_WEBHOOK_PAYLOAD_BYTES,
  CRM_WEBHOOK_RETRY_DELAYS_MS,
  CRM_WEBHOOK_MAX_ATTEMPTS,
  CRM_WEBHOOK_TIMEOUT_MS,
  CRM_WEBHOOK_DELIVERY_LIMIT,
  CRM_MAX_WEBFORMS,
  CRM_WEBFORM_HONEYPOT_FIELD,
  CRM_WEBFORM_MIN_FILL_MS,
  CRM_WEBFORM_RATE_WINDOW_MS,
  CRM_WEBFORM_TOKEN_LIMIT,
  CRM_WEBFORM_ADDRESS_LIMIT,
  CRM_WEBFORM_SUBMISSION_LIMIT,
  validateCrmWebhookInput,
  validateCrmWebformInput,
  crmAttributeRecordType,
  crmAttributeValueIsEmpty,
  crmHasPermission,
  fullCrmPermissionKeys,
  legacyMemberPermissionKeys,
  normalizeCrmPermissionKeys,
  validateCrmAttributeInput,
  validateCrmAttributeValue,
  CRM_MAX_EXPORT_ROWS,
  CRM_IMPORT_FIELDS,
  CRM_IMPORT_CUSTOM_PREFIX,
  CRM_EXPORT_ENTITIES,
  CRM_EXPORT_FIELDS,
  CRM_DOCUMENT_MAX_BYTES,
  CRM_DOCUMENT_TYPES,
  CRM_MAX_IMPORT_BYTES,
  CRM_MAX_IMPORT_ROWS,
  CRM_MAX_PAGE_SIZE,
  CRM_MAX_PIPELINES,
  CRM_MAX_STAGES,
  CRM_MAX_ACTIVITY_PARTICIPANTS,
  CRM_MAX_ACTIVITY_RELATIONS,
  CRM_MAX_FILE_BYTES,
  CRM_ACTIVITY_KINDS,
  CRM_LINK_TARGETS,
  CRM_QUOTE_STATUSES,
  CRM_PAGE_SIZE,
  CRM_SCHEMA_VERSION,
  stageIsWon,
  stageIsLost,
  contactDisplayName,
  csvColumn,
  crmPermissions,
  crmThreadKey,
  fillCrmTemplate,
  formatMinorInput,
  formatSignedMinorInput,
  isCrmId,
  isValidEmail,
  normalizeCsvHeader,
  normalizeCurrency,
  normalizeDate,
  normalizeDomain,
  normalizeEmail,
  parseCsv,
  parseMoneyInput,
  toCsv,
  validateCampaignInput,
  validateCompanyInput,
  validateContactInput,
  validateEmailTemplateInput,
  validateMailComposeInput,
  validateMailThreadLinkInput,
  validateDealInput,
  validateMailLinkInput,
  validateNoteInput,
  validatePipelineName,
  validateProductInput,
  validateQuoteInput,
  validateStageName,
  validateWarehouseInput,
  type CrmActor,
  type CrmDashboard,
  type CrmDashboardScope,
  type CrmImportEntity,
  type CrmImportMapping,
  type CrmImportPlan,
  type CrmImportPlanRow,
  type CrmImportRunResult,
  type CrmImportRunRow,
  type CrmImportChoice,
  type CrmImportDuplicateField,
  type CrmExportEntity,
  type CrmExportResult,
  type CrmCaptureEntity,
  type CrmCaptureFields,
  type CrmCaptureResult,
  type CrmCaptureStatus,
  type CrmActivity,
  type CrmAttribute,
  type CrmAttributeEntity,
  type CrmAttributeType,
  type CrmEffectivePermissions,
  type CrmGroup,
  type CrmRole,
  type CrmSettings,
  type CrmActivityKind,
  type CrmActivityList,
  type CrmActivityParticipant,
  type CrmActivityRelation,
  type CrmAuditEntry,
  type CrmCampaign,
  type CrmCampaignDetail,
  type CrmCampaignRecipient,
  type CrmCampaignRecipientStatus,
  type CrmCampaignStatus,
  type CrmEmailTemplate,
  type CrmLocation,
  type CrmMailAccountStatus,
  type CrmMailAttachment,
  type CrmMailEvent,
  type CrmMailEventStatus,
  type CrmMailItem,
  type CrmMailMessage,
  type CrmMailPanel,
  type CrmMailPanelCandidate,
  type CrmMailPanelRecord,
  type CrmMailRecordType,
  type CrmMailThreadDetail,
  type CrmMailThreadLink,
  type CrmMailView,
  type CrmMailViewName,
  type CrmProduct,
  type CrmProductStock,
  type CrmQuote,
  type CrmQuoteItem,
  type CrmQuoteStatus,
  type CrmWarehouse,
  type CrmWarehouseStock,
  type CrmWebhookEvent,
  type CrmWebhookEndpoint,
  type CrmWebhookDelivery,
  type CrmWebhookDeliveryStatus,
  type CrmWebhookPayload,
  type CrmWebhookRecord,
  type CrmWebform,
  type CrmWebformField,
  type CrmWebformSubmission,
  type CrmWebformSubmitResult,
  type CrmWebformInput,
  type CrmBoard,
  type CrmCompany,
  type CrmCompanyDetail,
  type CrmContact,
  type CrmContactDetail,
  type CrmCounts,
  type CrmCsvPreview,
  type CrmCsvPreviewRow,
  type CrmDeal,
  type CrmDealDetail,
  type CrmDealHistoryEntry,
  type CrmContactMethod,
  type CrmFile,
  type CrmLeadProduct,
  type CrmLinkTargetType,
  type CrmRelation,
  type CrmRelationType,
  type CrmTimelineEntry,
  type CrmExport,
  type CrmImportResult,
  type CrmImportType,
  type CrmJsonImportResult,
  type CrmList,
  type CrmMailAddResult,
  type CrmMailLink,
  type CrmMailLookup,
  type CrmNote,
  type CrmNotification,
  type CrmPipeline,
  type CrmPreferences,
  type CrmRecordType,
  type CrmScope,
  type CrmSearchResult,
  type CrmStage,
  type CrmState,
  type CrmWorkspaceExport,
  normalizeCrmPreferences,
} from "../shared/crm.ts";
import type { WorkflowTriggerName } from "../shared/workflows.ts";
import type { WorkflowTriggerEvent } from "./workflows/triggers.ts";
import { localDayKey, type ProactivityCrmNudge, type ProactivityCrmSignal } from "../shared/proactivity.ts";
import { crmProactivityAction, crmProactivityKey } from "./crm-proactivity.ts";
import type { CrmLearningSnapshot } from "./crm-learning.ts";

const CRM_TRIGGER_DAY_MS = 86_400_000;
const CRM_PROACTIVITY_DEFAULT_NO_REPLY_DAYS = 3;

export class CrmError extends Error {
  readonly status: number;
  readonly errors?: Record<string, string>;

  constructor(status: number, message: string, errors?: Record<string, string>) {
    super(message);
    this.name = "CrmError";
    this.status = status;
    this.errors = errors;
  }
}

export type CrmWebhookSender = (input: {
  url: string;
  body: string;
  headers: Record<string, string>;
  timeoutMs: number;
}) => Promise<{ status: number; error?: string }>;

export type CrmDocumentExtractor = (input: {
  entity: "lead" | "person";
  fileName: string;
  mime: string;
  dataBase64: string;
}) => Promise<string | null>;

export interface CrmManagerOptions {
  /** Defaults to crm.db in the engine's data folder. */
  file?: string;
  /** Defaults to crm-files in the engine's data folder. */
  filesDir?: string;
  now?: () => number;
  /** Module 3 mail adapter. No adapter means CRM mail views stay empty. */
  mail?: CrmMailTransport | null;
  /** Test seam for webhook HTTP delivery. Defaults to fetch. */
  webhookSender?: CrmWebhookSender;
  /** Test seam for webhook retry timers. Defaults to unref'd setTimeout. */
  webhookSchedule?: (task: () => void, delayMs: number) => void;
  /** Test overrides for public webform throttling. */
  webformRateLimit?: Partial<{ tokenLimit: number; addressLimit: number; windowMs: number; minFillMs: number }>;
  /** Existing engine AI provider for document capture. Absent means manual entry only. */
  documentExtractor?: CrmDocumentExtractor | null;
  /** Flows trigger sink. Called after CRM writes commit. */
  onTrigger?: (event: WorkflowTriggerEvent) => void;
}

type Row = Record<string, unknown>;
type SqlParam = string | number | null;

export interface CrmListQuery {
  q?: string;
  page?: number;
  limit?: number;
  companyId?: string;
  status?: string;
  pipelineId?: string;
  stageId?: string;
  contactId?: string;
  recordType?: string;
  recordId?: string;
  scope?: string;
  sort?: string;
  dir?: string;
  ownerId?: string;
  leadType?: string;
  source?: string;
  tags?: string;
  expectedCloseFrom?: string;
  expectedCloseTo?: string;
  createdFrom?: string;
  createdTo?: string;
  rotten?: string;
  outcome?: string;
  kind?: string;
  kinds?: string;
  view?: string;
  from?: string;
  to?: string;
  creatorId?: string;
  completed?: string;
  warehouseId?: string;
  productId?: string;
  dealId?: string;
}

export interface CrmStageInput {
  stageId: string;
  pipelineId?: string;
  wonLostReason?: string;
}

export interface CrmActivityQuery extends CrmListQuery {
  kinds?: string;
}

export interface CrmNoteInput {
  recordType: string;
  recordId: string;
  body: string;
  pinned?: boolean;
}

export interface CrmToolEnvelope {
  tool?: unknown;
  args?: unknown;
  [key: string]: unknown;
}

function normalizeWorkspaceId(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return CRM_DEFAULT_WORKSPACE;
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(value)) return null;
  return value;
}

export function crmWorkspaceId(raw: unknown): string {
  const value = normalizeWorkspaceId(raw);
  if (!value) throw new CrmError(400, "Workspace id is not valid.");
  return value;
}

function requireActor(actor: CrmActor): CrmActor {
  if (!actor || typeof actor.id !== "string" || !actor.id.trim()) {
    throw new CrmError(401, "Sign in to use the CRM.");
  }
  if (actor.role !== "owner" && actor.role !== "admin" && actor.role !== "member") {
    throw new CrmError(403, "This role cannot use the CRM.");
  }
  if (actor.kind !== "person" && actor.kind !== "agent" && actor.kind !== "worker") {
    throw new CrmError(403, "This actor cannot use the CRM.");
  }
  return actor;
}

function effectiveRole(actor: CrmActor): CrmActor["role"] {
  return actor.kind === "person" ? actor.role : "member";
}

function isAdmin(actor: CrmActor): boolean {
  return actor.kind === "person" && (actor.role === "owner" || actor.role === "admin");
}

function requireAdmin(actor: CrmActor, action: string): void {
  if (!isAdmin(actor)) throw new CrmError(403, `Only an owner or admin can ${action}.`);
}

function requirePerson(actor: CrmActor, action: string): void {
  if (actor.kind !== "person") throw new CrmError(403, `Only people can ${action}.`);
}

function requireWritable(actor: CrmActor): void {
  requireActor(actor);
}

function quoteStatusOf(value: unknown): CrmQuoteStatus | null {
  return (CRM_QUOTE_STATUSES as readonly string[]).includes(String(value))
    ? (value as CrmQuoteStatus)
    : null;
}

function sourceOf(actor: CrmActor, source?: string): string {
  if (source) return source.slice(0, 40);
  return actor.kind === "agent" || actor.kind === "worker" ? actor.kind : "person";
}

function jsonArray(value: unknown): string[] {
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function intOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nullableStr(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function normalizePage(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

function normalizeLimit(value: unknown, fallback = CRM_PAGE_SIZE, max = CRM_MAX_PAGE_SIZE): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, Math.floor(n));
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function searchTerms(q: unknown): string[] {
  const text = typeof q === "string" ? q.trim().toLowerCase() : "";
  if (!text) return [];
  return text.split(/\s+/).filter(Boolean).slice(0, 8);
}

function listOrder(
  query: CrmListQuery,
  columns: Record<string, string>,
  fallback: string,
): string {
  const sort = typeof query.sort === "string" && query.sort in columns ? query.sort : fallback;
  const direction = query.dir === "asc" ? "ASC" : "DESC";
  return `${columns[sort]} ${direction}`;
}

function contactSearchText(input: {
  name: string;
  email: string;
  emails: string[];
  phones: string[];
  methods?: CrmContactMethod[];
  title: string;
  status: string;
  tags: string[];
  address?: string;
  city?: string;
  country?: string;
}): string {
  return [
    input.name,
    input.email,
    input.emails.join(" "),
    input.phones.join(" "),
    (input.methods ?? []).map((method) => method.value).join(" "),
    input.title,
    input.status,
    input.tags.join(" "),
    input.address ?? "",
    input.city ?? "",
    input.country ?? "",
  ]
    .join(" ")
    .toLowerCase();
}

function companySearchText(input: {
  name: string;
  domain: string;
  website: string;
  phone: string;
  address: string;
  city?: string;
  state?: string;
  country?: string;
  postcode?: string;
  description?: string;
  tags: string[];
}): string {
  return [input.name, input.domain, input.website, input.phone, input.address, input.city ?? "", input.state ?? "", input.country ?? "", input.postcode ?? "", input.description ?? "", input.tags.join(" ")]
    .join(" ")
    .toLowerCase();
}

function dealSearchText(input: { title: string; currency: string; source: string; tags?: string[]; leadType?: string; description?: string; products?: CrmLeadProduct[] }): string {
  return [
    input.title,
    input.currency,
    input.source,
    (input.tags ?? []).join(" "),
    input.leadType ?? "",
    input.description ?? "",
    (input.products ?? []).map((product) => product.name).join(" "),
  ]
    .join(" ")
    .toLowerCase();
}

function parseRottenDays(value: unknown, fallback = 14): number {
  if (value === undefined || value === null || value === "") return fallback;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num < 0 || num > 365) return fallback;
  return Math.trunc(num);
}

function parseTime(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function rowToContact(row: Row): CrmContact {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    scope: (row.scope === "organisation" ? "organisation" : "workspace") as CrmScope,
    name: str(row.name),
    email: str(row.email),
    emails: jsonArray(row.emails),
    phones: jsonArray(row.phones),
    methods: [],
    title: str(row.title),
    companyId: nullableStr(row.company_id),
    ownerId: nullableStr(row.owner_id),
    status: row.status === "customer" ? "customer" : "lead",
    tags: jsonArray(row.tags),
    source: str(row.source, "person"),
    description: str(row.description),
    address: str(row.address),
    city: str(row.city),
    state: str(row.state),
    country: str(row.country),
    postcode: str(row.postcode),
    createdBy: str(row.created_by),
    updatedBy: str(row.updated_by),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    revision: num(row.revision, 1),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToCompany(row: Row): CrmCompany {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    scope: (row.scope === "organisation" ? "organisation" : "workspace") as CrmScope,
    name: str(row.name),
    domain: str(row.domain),
    website: str(row.website),
    phone: str(row.phone),
    address: str(row.address),
    description: str(row.description),
    city: str(row.city),
    state: str(row.state),
    country: str(row.country),
    postcode: str(row.postcode),
    ownerId: nullableStr(row.owner_id),
    tags: jsonArray(row.tags),
    source: str(row.source, "person"),
    createdBy: str(row.created_by),
    updatedBy: str(row.updated_by),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    revision: num(row.revision, 1),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToStage(row: Row): CrmStage {
  return {
    id: str(row.id),
    pipelineId: str(row.pipeline_id),
    name: str(row.name),
    position: num(row.position),
  };
}

function rowToDeal(row: Row): CrmDeal {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    title: str(row.title),
    amount: intOrNull(row.amount),
    currency: str(row.currency, CRM_DEFAULT_CURRENCY),
    closeDate: nullableStr(row.close_date),
    contactId: nullableStr(row.contact_id),
    companyId: nullableStr(row.company_id),
    ownerId: nullableStr(row.owner_id),
    pipelineId: str(row.pipeline_id),
    stageId: str(row.stage_id),
    source: str(row.source, "person"),
    description: str(row.description),
    leadType: str(row.lead_type),
    outcome: str(row.outcome),
    wonLostReason: str(row.won_lost_reason),
    closedAt: intOrNull(row.closed_at),
    tags: jsonArray(row.tags),
    products: [],
    stageEnteredAt: intOrNull(row.stage_entered_at) ?? num(row.updated_at, num(row.created_at)),
    lastActivityAt: intOrNull(row.last_activity_at) ?? num(row.updated_at, num(row.created_at)),
    rotten: false,
    rottenDays: 0,
    createdBy: str(row.created_by),
    updatedBy: str(row.updated_by),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    revision: num(row.revision, 1),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToHistory(row: Row): CrmDealHistoryEntry {
  return {
    id: str(row.id),
    dealId: str(row.deal_id),
    kind: str(row.kind) as CrmDealHistoryEntry["kind"],
    fromValue: str(row.from_value),
    toValue: str(row.to_value),
    actorId: str(row.actor_id),
    actorRole: str(row.actor_role),
    note: str(row.note),
    at: num(row.at),
  };
}

function rowToFile(row: Row): CrmFile {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    recordType: str(row.record_type),
    recordId: str(row.record_id),
    name: str(row.name),
    mime: str(row.mime),
    size: num(row.size),
    uploadedBy: str(row.uploaded_by),
    createdAt: num(row.created_at),
  };
}

function rowToLocation(row: Row): CrmLocation {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    warehouseId: str(row.warehouse_id),
    name: str(row.name),
    description: str(row.description),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToProduct(row: Row, stock: CrmProductStock[]): CrmProduct {
  const quantity = stock.reduce((sum, entry) => sum + entry.quantity, 0);
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    name: str(row.name),
    sku: str(row.sku),
    description: str(row.description),
    price: num(row.price),
    currency: str(row.currency, CRM_DEFAULT_CURRENCY),
    quantity: Math.round(quantity * 10000) / 10000,
    active: num(row.active, 1) === 1,
    ownerId: nullableStr(row.owner_id),
    tags: jsonArray(row.tags),
    stock,
    createdBy: str(row.created_by),
    updatedBy: str(row.updated_by),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    revision: num(row.revision, 1),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToWarehouse(
  row: Row,
  locations: CrmLocation[],
  stock: CrmWarehouseStock[],
): CrmWarehouse {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    name: str(row.name),
    description: str(row.description),
    address: str(row.address),
    city: str(row.city),
    state: str(row.state),
    country: str(row.country),
    postcode: str(row.postcode),
    contactName: str(row.contact_name),
    contactEmail: str(row.contact_email),
    contactPhone: str(row.contact_phone),
    active: num(row.active, 1) === 1,
    locations,
    stock,
    createdBy: str(row.created_by),
    updatedBy: str(row.updated_by),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    revision: num(row.revision, 1),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToQuoteItem(row: Row): CrmQuoteItem {
  return {
    id: str(row.id),
    productId: nullableStr(row.product_id),
    name: str(row.name) || str(row.description),
    quantity: num(row.quantity, 1),
    unitPrice: num(row.unit_price),
    discountType: str(row.discount_type) === "percent" ? "percent" : "amount",
    discountValue: num(row.discount_value),
    discountAmount: num(row.discount_amount),
    taxRate: num(row.tax_rate),
    taxAmount: num(row.tax_amount),
    lineTotal: num(row.line_total),
  };
}

function rowToQuote(row: Row, items: CrmQuoteItem[], leadTitle: string, contactName: string): CrmQuote {
  const status = quoteStatusOf(row.status) ?? "draft";
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    number: str(row.number),
    subject: str(row.subject) || str(row.title),
    status,
    currency: str(row.currency, CRM_DEFAULT_CURRENCY),
    dealId: nullableStr(row.deal_id),
    contactId: nullableStr(row.contact_id),
    companyId: nullableStr(row.company_id),
    leadTitle,
    contactName,
    ownerId: nullableStr(row.owner_id),
    billingAddress: str(row.billing_address),
    shippingAddress: str(row.shipping_address),
    description: str(row.description),
    notes: str(row.notes),
    validUntil: nullableStr(row.valid_until),
    items,
    subtotal: num(row.subtotal),
    discount: num(row.discount_total),
    tax: num(row.tax_total),
    adjustment: num(row.adjustment),
    grandTotal: num(row.grand_total) || num(row.total),
    createdBy: str(row.created_by),
    updatedBy: str(row.updated_by),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    revision: num(row.revision, 1),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToNote(row: Row): CrmNote {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    recordType: str(row.record_type) as CrmRecordType,
    recordId: str(row.record_id),
    body: str(row.body),
    pinned: num(row.pinned) === 1,
    authorId: str(row.author_id),
    authorName: str(row.author_name),
    source: str(row.source, "person"),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    revision: num(row.revision, 1),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToMailLink(row: Row): CrmMailLink {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    contactId: str(row.contact_id),
    mailbox: str(row.mailbox),
    folder: str(row.folder, "INBOX"),
    uid: num(row.uid),
    threadKey: str(row.thread_key),
    subject: str(row.subject),
    lastAt: num(row.last_at),
    createdBy: str(row.created_by),
    createdAt: num(row.created_at),
  };
}

function rowToEmailTemplate(row: Row): CrmEmailTemplate {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    name: str(row.name),
    subject: str(row.subject),
    body: str(row.body),
    category: str(row.category),
    active: num(row.active, 1) === 1,
    isDefault: num(row.is_default) === 1,
    ownerId: nullableStr(row.owner_id),
    tags: jsonArray(row.tags),
    createdBy: str(row.created_by),
    updatedBy: str(row.updated_by),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    revision: num(row.revision, 1),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToMailThreadLink(row: Row): CrmMailThreadLink {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    mailbox: str(row.mailbox),
    threadKey: str(row.thread_key),
    recordType: str(row.record_type) as CrmMailRecordType,
    recordId: str(row.record_id),
    name: "",
    subtitle: "",
    createdBy: str(row.created_by),
    createdAt: num(row.created_at),
  };
}

function rowToMailEvent(row: Row): CrmMailEvent {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    mailbox: str(row.mailbox),
    threadKey: str(row.thread_key),
    messageId: str(row.message_id),
    direction: str(row.direction, "outbound") === "inbound" ? "inbound" : "outbound",
    status: (str(row.status, "queued") as CrmMailEventStatus),
    subject: str(row.subject),
    text: str(row.text),
    fromAddress: str(row.from_address),
    toAddresses: jsonArray(row.to_addresses),
    contactId: nullableStr(row.contact_id),
    companyId: nullableStr(row.company_id),
    dealId: nullableStr(row.deal_id),
    quoteId: nullableStr(row.quote_id),
    templateId: nullableStr(row.template_id),
    campaignId: nullableStr(row.campaign_id),
    campaignRecipientId: nullableStr(row.campaign_recipient_id),
    error: str(row.error),
    createdBy: str(row.created_by),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
  };
}

function rowToCampaignRecipient(row: Row): CrmCampaignRecipient {
  return {
    id: str(row.id),
    campaignId: str(row.campaign_id),
    recipientType: str(row.recipient_type) === "deal" ? "deal" : "contact",
    recipientId: str(row.recipient_id),
    contactId: nullableStr(row.contact_id),
    name: str(row.name),
    email: str(row.email),
    subject: str(row.subject),
    body: str(row.body),
    html: str(row.html),
    status: (str(row.status, "queued") as CrmCampaignRecipientStatus),
    error: str(row.error),
    eventId: nullableStr(row.event_id),
    sentAt: intOrNull(row.sent_at),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
  };
}

function rowToCampaign(row: Row, counts?: Pick<CrmCampaign, "recipientsTotal" | "recipientsQueued" | "recipientsSent" | "recipientsFailed" | "recipientsReplied" | "recipientsStopped">): CrmCampaign {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    name: str(row.name),
    templateId: str(row.template_id),
    templateName: str(row.template_name),
    mailbox: str(row.mailbox),
    sendAt: intOrNull(row.send_at),
    dailyCap: num(row.daily_cap, 100),
    status: (str(row.status, "draft") as CrmCampaignStatus),
    ownerId: nullableStr(row.owner_id),
    recipientsTotal: counts?.recipientsTotal ?? 0,
    recipientsQueued: counts?.recipientsQueued ?? 0,
    recipientsSent: counts?.recipientsSent ?? 0,
    recipientsFailed: counts?.recipientsFailed ?? 0,
    recipientsReplied: counts?.recipientsReplied ?? 0,
    recipientsStopped: counts?.recipientsStopped ?? 0,
    approvedAt: intOrNull(row.approved_at),
    approvedBy: str(row.approved_by),
    createdBy: str(row.created_by),
    updatedBy: str(row.updated_by),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    revision: num(row.revision, 1),
    deletedAt: intOrNull(row.deleted_at),
  };
}

function rowToAudit(row: Row): CrmAuditEntry {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    action: str(row.action),
    recordType: str(row.record_type) as CrmRecordType,
    recordId: str(row.record_id),
    actorId: str(row.actor_id),
    actorRole: str(row.actor_role),
    actorKind: str(row.actor_kind),
    source: str(row.source),
    summary: str(row.summary),
    at: num(row.at),
  };
}

async function defaultWebhookSender(input: {
  url: string;
  body: string;
  headers: Record<string, string>;
  timeoutMs: number;
}): Promise<{ status: number; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  try {
    const response = await fetch(input.url, {
      method: "POST",
      headers: input.headers,
      body: input.body,
      signal: controller.signal,
      redirect: "manual",
    });
    if (!response.ok) return { status: response.status, error: `HTTP ${response.status}` };
    return { status: response.status };
  } catch (error) {
    return { status: 0, error: error instanceof Error ? error.message : "The webhook request failed." };
  } finally {
    clearTimeout(timer);
  }
}

export class CrmManager {
  readonly file: string;
  readonly filesDir: string;
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private readonly mail: CrmMailTransport | null;
  private readonly documentExtractor: CrmDocumentExtractor | null;
  private readonly webhookSender: CrmWebhookSender;
  private readonly webhookSchedule: (task: () => void, delayMs: number) => void;
  private readonly webformRate: { tokenLimit: number; addressLimit: number; windowMs: number; minFillMs: number };
  private readonly onTrigger: ((event: WorkflowTriggerEvent) => void) | null;
  private readonly webformAttempts = new Map<string, number[]>();
  private closed = false;

  constructor(options: CrmManagerOptions = {}) {
    this.file = options.file ?? join(DATA_DIR, "crm.db");
    this.filesDir = options.filesDir ?? join(DATA_DIR, "crm-files");
    this.now = options.now ?? Date.now;
    this.mail = options.mail ?? null;
    this.documentExtractor = options.documentExtractor ?? null;
    this.onTrigger = options.onTrigger ?? null;
    this.webhookSender = options.webhookSender ?? defaultWebhookSender;
    this.webhookSchedule = options.webhookSchedule ?? ((task, delayMs) => {
      const timer = setTimeout(task, delayMs);
      if (typeof timer.unref === "function") timer.unref();
    });
    this.webformRate = {
      tokenLimit: options.webformRateLimit?.tokenLimit ?? CRM_WEBFORM_TOKEN_LIMIT,
      addressLimit: options.webformRateLimit?.addressLimit ?? CRM_WEBFORM_ADDRESS_LIMIT,
      windowMs: options.webformRateLimit?.windowMs ?? CRM_WEBFORM_RATE_WINDOW_MS,
      minFillMs: options.webformRateLimit?.minFillMs ?? CRM_WEBFORM_MIN_FILL_MS,
    };
    mkdirSync(dirname(this.file), { recursive: true });
    this.db = new DatabaseSync(this.file);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA synchronous = NORMAL");
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA busy_timeout = 2000");
    this.migrate();
    try {
      // Best effort: keep the CRM database readable only by this account.
      chmodSync(this.file, 0o600);
    } catch {
      // Ignore filesystems without POSIX modes.
    }
  }

  close(): void {
    this.closed = true;
    try {
      this.db.close();
    } catch {
      // Already closed.
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS crm_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_contacts (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'workspace',
        name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        emails TEXT NOT NULL DEFAULT '[]',
        phones TEXT NOT NULL DEFAULT '[]',
        title TEXT NOT NULL DEFAULT '',
        company_id TEXT,
        owner_id TEXT,
        status TEXT NOT NULL DEFAULT 'lead',
        tags TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'person',
        search_text TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        deleted_at INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_contacts_email_idx
        ON crm_contacts(workspace_id, email)
        WHERE deleted_at IS NULL AND email <> '';
      CREATE INDEX IF NOT EXISTS crm_contacts_ws_idx
        ON crm_contacts(workspace_id, deleted_at, updated_at);
      CREATE INDEX IF NOT EXISTS crm_contacts_company_idx
        ON crm_contacts(workspace_id, company_id);
      CREATE INDEX IF NOT EXISTS crm_contacts_org_idx
        ON crm_contacts(scope, deleted_at);
      CREATE TABLE IF NOT EXISTS crm_companies (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'workspace',
        name TEXT NOT NULL DEFAULT '',
        domain TEXT NOT NULL DEFAULT '',
        website TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        owner_id TEXT,
        tags TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'person',
        search_text TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        deleted_at INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_companies_domain_idx
        ON crm_companies(workspace_id, domain)
        WHERE deleted_at IS NULL AND domain <> '';
      CREATE INDEX IF NOT EXISTS crm_companies_ws_idx
        ON crm_companies(workspace_id, deleted_at, updated_at);
      CREATE INDEX IF NOT EXISTS crm_companies_org_idx
        ON crm_companies(scope, deleted_at);
      CREATE TABLE IF NOT EXISTS crm_pipelines (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        position INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        deleted_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS crm_pipelines_ws_idx
        ON crm_pipelines(workspace_id, deleted_at, position);
      CREATE TABLE IF NOT EXISTS crm_stages (
        id TEXT PRIMARY KEY,
        pipeline_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS crm_stages_pipeline_idx
        ON crm_stages(pipeline_id, position);
      CREATE TABLE IF NOT EXISTS crm_deals (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        amount INTEGER,
        currency TEXT NOT NULL DEFAULT 'ZAR',
        close_date TEXT,
        contact_id TEXT,
        company_id TEXT,
        owner_id TEXT,
        pipeline_id TEXT NOT NULL,
        stage_id TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'person',
        search_text TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        deleted_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS crm_deals_ws_idx
        ON crm_deals(workspace_id, deleted_at, updated_at);
      CREATE INDEX IF NOT EXISTS crm_deals_pipeline_idx
        ON crm_deals(workspace_id, pipeline_id, stage_id, deleted_at);
      CREATE INDEX IF NOT EXISTS crm_deals_contact_idx
        ON crm_deals(workspace_id, contact_id);
      CREATE INDEX IF NOT EXISTS crm_deals_company_idx
        ON crm_deals(workspace_id, company_id);
      CREATE TABLE IF NOT EXISTS crm_notes (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        body TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'person',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        deleted_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS crm_notes_record_idx
        ON crm_notes(workspace_id, record_type, record_id, deleted_at);
      CREATE TABLE IF NOT EXISTS crm_mail_links (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        mailbox TEXT NOT NULL,
        folder TEXT NOT NULL DEFAULT 'INBOX',
        uid INTEGER NOT NULL DEFAULT 0,
        thread_key TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT '',
        last_at INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_mail_links_unique_idx
        ON crm_mail_links(workspace_id, mailbox, thread_key, contact_id);
      CREATE INDEX IF NOT EXISTS crm_mail_links_thread_idx
        ON crm_mail_links(workspace_id, mailbox, thread_key);
      CREATE INDEX IF NOT EXISTS crm_mail_links_contact_idx
        ON crm_mail_links(contact_id);
      CREATE TABLE IF NOT EXISTS crm_audit (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        action TEXT NOT NULL,
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        actor_kind TEXT NOT NULL,
        source TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS crm_audit_record_idx
        ON crm_audit(workspace_id, record_type, record_id, at);
    `);
    const version = this.db.prepare("SELECT value FROM crm_meta WHERE key = 'schema_version'").get() as Row | undefined;
    const currentVersion = version ? Number(version.value) || 0 : 0;
    // v2: full core Krayin tables plus reserved paid add-on tables. Fresh and
    // v1 databases both converge on this shape; existing rows are kept.
    const ensureColumn = (table: string, column: string, definition: string) => {
      const columns = (this.db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((row) => str(row.name));
      if (!columns.includes(column)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    };
    ensureColumn("crm_contacts", "description", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_companies", "description", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_companies", "city", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_companies", "state", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_companies", "country", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_companies", "postcode", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_deals", "description", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_deals", "lead_type", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_deals", "outcome", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_deals", "won_lost_reason", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_deals", "closed_at", "INTEGER");
    ensureColumn("crm_deals", "last_activity_at", "INTEGER");
    ensureColumn("crm_deals", "tags", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn("crm_deals", "stage_entered_at", "INTEGER");
    ensureColumn("crm_pipelines", "rotten_days", "INTEGER NOT NULL DEFAULT 14");
    ensureColumn("crm_pipelines", "reply_stage_id", "TEXT");
    ensureColumn("crm_deals", "reply_at", "INTEGER");
    ensureColumn("crm_contacts", "reply_at", "INTEGER");
    ensureColumn("crm_contacts", "address", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_contacts", "city", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_contacts", "state", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_contacts", "country", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_contacts", "postcode", "TEXT NOT NULL DEFAULT ''");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS crm_deal_history (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        deal_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        from_value TEXT NOT NULL DEFAULT '',
        to_value TEXT NOT NULL DEFAULT '',
        actor_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS crm_deal_history_deal_idx ON crm_deal_history(workspace_id, deal_id, at);
      CREATE INDEX IF NOT EXISTS crm_deals_owner_idx ON crm_deals(workspace_id, owner_id, deleted_at);
      CREATE INDEX IF NOT EXISTS crm_deals_close_idx ON crm_deals(workspace_id, close_date, deleted_at);
      CREATE INDEX IF NOT EXISTS crm_deals_source_idx ON crm_deals(workspace_id, source, deleted_at);
    `);
    this.db.exec(`
      UPDATE crm_deals SET stage_entered_at = COALESCE(stage_entered_at, updated_at, created_at) WHERE stage_entered_at IS NULL;
      UPDATE crm_deals SET last_activity_at = COALESCE(last_activity_at, updated_at, created_at) WHERE last_activity_at IS NULL;
      UPDATE crm_pipelines SET rotten_days = 14 WHERE rotten_days IS NULL;
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS crm_contact_methods (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'email',
        label TEXT NOT NULL DEFAULT '',
        value TEXT NOT NULL DEFAULT '',
        is_primary INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS crm_contact_methods_contact_idx ON crm_contact_methods(workspace_id, contact_id);
      CREATE TABLE IF NOT EXISTS crm_relations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        related_type TEXT NOT NULL,
        related_id TEXT NOT NULL,
        relation TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS crm_relations_record_idx ON crm_relations(workspace_id, record_type, record_id);
      CREATE TABLE IF NOT EXISTS crm_activities (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        record_type TEXT NOT NULL DEFAULT '',
        record_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'task',
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        due_at INTEGER,
        completed_at INTEGER,
        owner_id TEXT,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS crm_activities_record_idx ON crm_activities(workspace_id, record_type, record_id, deleted_at);
      CREATE TABLE IF NOT EXISTS crm_activity_participants (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        activity_id TEXT NOT NULL,
        participant_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_activity_relations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        activity_id TEXT NOT NULL,
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_files (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        record_type TEXT NOT NULL DEFAULT '',
        record_id TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        mime TEXT NOT NULL DEFAULT '',
        size INTEGER NOT NULL DEFAULT 0,
        path TEXT NOT NULL DEFAULT '',
        uploaded_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_products (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        sku TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        price INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'ZAR',
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS crm_deal_products (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        deal_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 1,
        price INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'ZAR',
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_warehouses (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS crm_locations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS crm_inventory (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        warehouse_id TEXT NOT NULL,
        location_id TEXT NOT NULL DEFAULT '',
        product_id TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 0,
        reserved REAL NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_quotes (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        deal_id TEXT,
        contact_id TEXT,
        company_id TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        currency TEXT NOT NULL DEFAULT 'ZAR',
        total INTEGER NOT NULL DEFAULT 0,
        valid_until TEXT,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS crm_quote_items (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        quote_id TEXT NOT NULL,
        product_id TEXT,
        description TEXT NOT NULL DEFAULT '',
        quantity REAL NOT NULL DEFAULT 1,
        unit_price INTEGER NOT NULL DEFAULT 0,
        total INTEGER NOT NULL DEFAULT 0,
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS crm_tags (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_tags_name_idx ON crm_tags(workspace_id, name COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS crm_sources (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_sources_name_idx ON crm_sources(workspace_id, name COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS crm_types (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_types_name_idx ON crm_types(workspace_id, name COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS crm_attribute_groups (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS crm_attributes (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        group_id TEXT,
        name TEXT NOT NULL,
        code TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL DEFAULT 'text',
        options TEXT NOT NULL DEFAULT '[]',
        required INTEGER NOT NULL DEFAULT 0,
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS crm_attribute_values (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        attribute_id TEXT NOT NULL,
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        value TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS crm_templates (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS crm_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        title TEXT NOT NULL,
        starts_at INTEGER NOT NULL,
        ends_at INTEGER,
        record_type TEXT NOT NULL DEFAULT '',
        record_id TEXT NOT NULL DEFAULT '',
        owner_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS crm_campaigns (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS crm_webforms (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        slug TEXT NOT NULL DEFAULT '',
        fields TEXT NOT NULL DEFAULT '[]',
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_webhooks (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        events TEXT NOT NULL DEFAULT '[]',
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_roles (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        permissions TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_roles_name_idx ON crm_roles(workspace_id, name COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS crm_groups (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_groups_name_idx ON crm_groups(workspace_id, name COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS crm_group_members (
        group_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        PRIMARY KEY (group_id, member_id)
      );
      CREATE TABLE IF NOT EXISTS crm_user_prefs (
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        prefs TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (workspace_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS crm_notifications (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT '',
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        read_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS crm_notifications_user_idx ON crm_notifications(workspace_id, user_id, created_at);
      -- Reserved for paid add-ons (Inventory Transfer and Purchase Orders).
      -- Core routes do not touch these tables until those add-ons are shipped.
      CREATE TABLE IF NOT EXISTS crm_stock_transfers (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        reference TEXT NOT NULL DEFAULT '',
        product_id TEXT NOT NULL,
        from_warehouse_id TEXT NOT NULL,
        to_warehouse_id TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'draft',
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_stock_transfer_items (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        transfer_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS crm_suppliers (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS crm_purchase_orders (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        reference TEXT NOT NULL DEFAULT '',
        supplier_id TEXT NOT NULL,
        warehouse_id TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        currency TEXT NOT NULL DEFAULT 'ZAR',
        total INTEGER NOT NULL DEFAULT 0,
        ordered_at INTEGER,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_purchase_order_items (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        purchase_order_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 1,
        unit_price INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS crm_email_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        mailbox TEXT NOT NULL DEFAULT '',
        thread_key TEXT NOT NULL DEFAULT '',
        message_id TEXT NOT NULL DEFAULT '',
        direction TEXT NOT NULL DEFAULT 'outbound',
        status TEXT NOT NULL DEFAULT 'queued',
        subject TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL DEFAULT '',
        from_address TEXT NOT NULL DEFAULT '',
        to_addresses TEXT NOT NULL DEFAULT '[]',
        cc_addresses TEXT NOT NULL DEFAULT '[]',
        bcc_addresses TEXT NOT NULL DEFAULT '[]',
        contact_id TEXT,
        company_id TEXT,
        deal_id TEXT,
        quote_id TEXT,
        template_id TEXT,
        campaign_id TEXT,
        campaign_recipient_id TEXT,
        error TEXT NOT NULL DEFAULT '',
        reply_to_uid INTEGER,
        reply_all INTEGER NOT NULL DEFAULT 0,
        draft_mailbox TEXT NOT NULL DEFAULT '',
        draft_uid INTEGER,
        folder TEXT NOT NULL DEFAULT 'INBOX',
        message_uid INTEGER,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS crm_email_events_thread_idx ON crm_email_events(workspace_id, mailbox, thread_key, deleted_at);
      CREATE INDEX IF NOT EXISTS crm_email_events_campaign_idx ON crm_email_events(workspace_id, campaign_id);
      CREATE TABLE IF NOT EXISTS crm_mail_thread_links (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        mailbox TEXT NOT NULL,
        thread_key TEXT NOT NULL,
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_mail_thread_links_unique_idx
        ON crm_mail_thread_links(workspace_id, mailbox, thread_key, record_type, record_id)
        WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS crm_mail_thread_links_record_idx
        ON crm_mail_thread_links(workspace_id, record_type, record_id, deleted_at);
      CREATE TABLE IF NOT EXISTS crm_mail_thread_meta (
        workspace_id TEXT NOT NULL,
        mailbox TEXT NOT NULL,
        thread_key TEXT NOT NULL,
        labels TEXT NOT NULL DEFAULT '[]',
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (workspace_id, mailbox, thread_key)
      );
      CREATE TABLE IF NOT EXISTS crm_mail_thread_suggestions (
        workspace_id TEXT NOT NULL,
        mailbox TEXT NOT NULL,
        thread_key TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT '',
        sender_name TEXT NOT NULL DEFAULT '',
        sender_email TEXT NOT NULL DEFAULT '',
        candidates TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL DEFAULT 'none',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (workspace_id, mailbox, thread_key)
      );
      CREATE TABLE IF NOT EXISTS crm_campaign_recipients (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        campaign_id TEXT NOT NULL,
        recipient_type TEXT NOT NULL DEFAULT 'contact',
        recipient_id TEXT NOT NULL,
        contact_id TEXT,
        name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        html TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'queued',
        error TEXT NOT NULL DEFAULT '',
        event_id TEXT,
        sent_at INTEGER,
        position INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS crm_campaign_recipients_email_idx
        ON crm_campaign_recipients(campaign_id, email);
      CREATE INDEX IF NOT EXISTS crm_campaign_recipients_campaign_idx
        ON crm_campaign_recipients(campaign_id, position);
    `);
    ensureColumn("crm_attributes", "entity", "TEXT NOT NULL DEFAULT 'lead'");
    ensureColumn("crm_attributes", "default_value", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_attributes", "show_in_table", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_attributes", "lookup_entity", "TEXT");
    ensureColumn("crm_attributes", "created_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_attributes", "updated_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_attributes", "created_at", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_attributes", "updated_at", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_attributes", "deleted_at", "INTEGER");
    ensureColumn("crm_attribute_values", "created_at", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_attribute_values", "updated_at", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_roles", "description", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_roles", "updated_at", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_roles", "deleted_at", "INTEGER");
    ensureColumn("crm_groups", "permissions", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn("crm_groups", "updated_at", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_groups", "deleted_at", "INTEGER");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS crm_attribute_history (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        attribute_id TEXT NOT NULL,
        attribute_key TEXT NOT NULL DEFAULT '',
        attribute_label TEXT NOT NULL DEFAULT '',
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        from_value TEXT NOT NULL DEFAULT '',
        to_value TEXT NOT NULL DEFAULT '',
        changed_by TEXT NOT NULL DEFAULT '',
        changed_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS crm_attribute_history_record_idx ON crm_attribute_history(workspace_id, record_type, record_id, changed_at);
      CREATE TABLE IF NOT EXISTS crm_user_roles (
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        assigned_at INTEGER NOT NULL,
        PRIMARY KEY (workspace_id, user_id, role_id)
      );
      CREATE TABLE IF NOT EXISTS crm_settings (
        workspace_id TEXT PRIMARY KEY,
        data TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS crm_webhook_deliveries (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        endpoint_id TEXT NOT NULL,
        event TEXT NOT NULL,
        payload TEXT NOT NULL,
        url TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        response_code INTEGER,
        attempts INTEGER NOT NULL DEFAULT 0,
        tries_left INTEGER NOT NULL DEFAULT 3,
        last_error TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        next_attempt_at INTEGER,
        delivered_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS crm_webhook_deliveries_endpoint_idx ON crm_webhook_deliveries(workspace_id, endpoint_id, created_at);
      CREATE TABLE IF NOT EXISTS crm_webform_submissions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        form_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        values_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        lead_id TEXT,
        person_id TEXT,
        address TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS crm_webform_submissions_form_idx ON crm_webform_submissions(workspace_id, form_id, at);
    `);
    ensureColumn("crm_webhooks", "secret", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webhooks", "created_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webhooks", "updated_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webhooks", "deleted_at", "INTEGER");
    ensureColumn("crm_webforms", "token", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webforms", "target_pipeline_id", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webforms", "target_stage_id", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webforms", "owner_id", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webforms", "source", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webforms", "tags", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn("crm_webforms", "thank_you_message", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webforms", "redirect_url", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webforms", "created_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webforms", "updated_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_webforms", "deleted_at", "INTEGER");
    ensureColumn("crm_templates", "subject", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_templates", "category", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_templates", "active", "INTEGER NOT NULL DEFAULT 1");
    ensureColumn("crm_templates", "is_default", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_templates", "owner_id", "TEXT");
    ensureColumn("crm_templates", "tags", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn("crm_templates", "created_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_templates", "updated_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_templates", "revision", "INTEGER NOT NULL DEFAULT 1");
    ensureColumn("crm_campaigns", "template_id", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_campaigns", "mailbox", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_campaigns", "send_at", "INTEGER");
    ensureColumn("crm_campaigns", "daily_cap", "INTEGER NOT NULL DEFAULT 100");
    ensureColumn("crm_campaigns", "owner_id", "TEXT");
    ensureColumn("crm_campaigns", "approved_at", "INTEGER");
    ensureColumn("crm_campaigns", "approved_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_campaigns", "created_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_campaigns", "updated_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_campaigns", "revision", "INTEGER NOT NULL DEFAULT 1");
    ensureColumn("crm_email_events", "cc_addresses", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn("crm_email_events", "bcc_addresses", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn("crm_deal_products", "name", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_activities", "starts_at", "INTEGER");
    ensureColumn("crm_activities", "ends_at", "INTEGER");
    ensureColumn("crm_activities", "location", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_activities", "reminder_at", "INTEGER");
    ensureColumn("crm_activities", "reminded_at", "INTEGER");
    ensureColumn("crm_activity_participants", "participant_type", "TEXT NOT NULL DEFAULT 'user'");
    ensureColumn("crm_activity_participants", "name", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_products", "owner_id", "TEXT");
    ensureColumn("crm_products", "updated_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_products", "tags", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn("crm_products", "revision", "INTEGER NOT NULL DEFAULT 1");
    ensureColumn("crm_warehouses", "description", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "address", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "city", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "state", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "country", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "postcode", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "contact_name", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "contact_email", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "contact_phone", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "created_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "updated_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_warehouses", "revision", "INTEGER NOT NULL DEFAULT 1");
    ensureColumn("crm_locations", "warehouse_id", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_locations", "description", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_quote_items", "name", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_quote_items", "discount_type", "TEXT NOT NULL DEFAULT 'amount'");
    ensureColumn("crm_quote_items", "discount_value", "REAL NOT NULL DEFAULT 0");
    ensureColumn("crm_quote_items", "discount_amount", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_quote_items", "tax_rate", "REAL NOT NULL DEFAULT 0");
    ensureColumn("crm_quote_items", "tax_amount", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_quote_items", "line_total", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_quotes", "number", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_quotes", "subject", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_quotes", "owner_id", "TEXT");
    ensureColumn("crm_quotes", "billing_address", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_quotes", "shipping_address", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_quotes", "description", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_quotes", "notes", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_quotes", "subtotal", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_quotes", "discount_total", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_quotes", "tax_total", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_quotes", "adjustment", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_quotes", "grand_total", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn("crm_quotes", "updated_by", "TEXT NOT NULL DEFAULT ''");
    ensureColumn("crm_quotes", "revision", "INTEGER NOT NULL DEFAULT 1");
    // Application-level duplicate checks stay in place; explicit createAnyway copies need duplicates to be storable.
    this.db.exec("DROP INDEX IF EXISTS crm_contacts_email_idx; DROP INDEX IF EXISTS crm_companies_domain_idx;");
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS crm_relations_related_idx ON crm_relations(workspace_id, related_type, related_id);
      CREATE INDEX IF NOT EXISTS crm_activities_start_idx ON crm_activities(workspace_id, deleted_at, starts_at);
      CREATE INDEX IF NOT EXISTS crm_activities_reminder_idx ON crm_activities(reminder_at);
      CREATE INDEX IF NOT EXISTS crm_activity_participants_activity_idx ON crm_activity_participants(activity_id);
      CREATE INDEX IF NOT EXISTS crm_activity_relations_activity_idx ON crm_activity_relations(activity_id);
      CREATE INDEX IF NOT EXISTS crm_files_record_idx ON crm_files(workspace_id, record_type, record_id);
      CREATE INDEX IF NOT EXISTS crm_products_workspace_idx ON crm_products(workspace_id, deleted_at, updated_at);
      CREATE INDEX IF NOT EXISTS crm_warehouses_workspace_idx ON crm_warehouses(workspace_id, deleted_at, updated_at);
      CREATE INDEX IF NOT EXISTS crm_locations_warehouse_idx ON crm_locations(workspace_id, warehouse_id, deleted_at);
      CREATE INDEX IF NOT EXISTS crm_inventory_product_idx ON crm_inventory(workspace_id, product_id);
      CREATE INDEX IF NOT EXISTS crm_inventory_warehouse_idx ON crm_inventory(workspace_id, warehouse_id);
      CREATE INDEX IF NOT EXISTS crm_quotes_workspace_idx ON crm_quotes(workspace_id, deleted_at, updated_at);
      CREATE UNIQUE INDEX IF NOT EXISTS crm_quotes_number_idx ON crm_quotes(workspace_id, number COLLATE NOCASE) WHERE number <> '';
    `);
    if (!version) {
      this.db.prepare("INSERT INTO crm_meta (key, value) VALUES ('schema_version', ?)").run(String(CRM_SCHEMA_VERSION));
    } else if (currentVersion < CRM_SCHEMA_VERSION) {
      this.db.prepare("UPDATE crm_meta SET value = ? WHERE key = 'schema_version'").run(String(CRM_SCHEMA_VERSION));
    }
  }

  private get<T = Row>(sql: string, ...params: SqlParam[]): T | undefined {
    return this.db.prepare(sql).get(...params) as unknown as T | undefined;
  }

  private all(sql: string, ...params: SqlParam[]): Row[] {
    return this.db.prepare(sql).all(...params) as unknown as Row[];
  }

  private run(sql: string, ...params: SqlParam[]): void {
    this.db.prepare(sql).run(...params);
  }

  private audit(
    workspaceId: string,
    action: string,
    recordType: string,
    recordId: string,
    actor: CrmActor,
    summary = "",
    source = "",
  ): void {
    this.run(
      `INSERT INTO crm_audit (id, workspace_id, action, record_type, record_id, actor_id, actor_role, actor_kind, source, summary, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      workspaceId,
      action,
      recordType,
      recordId,
      actor.id,
      effectiveRole(actor),
      actor.kind,
      source || sourceOf(actor),
      summary.slice(0, 300),
      this.now(),
    );
  }

  private ensureWorkspace(workspaceId: string, actor?: CrmActor): void {
    const existing = this.get("SELECT id FROM crm_pipelines WHERE workspace_id = ? AND deleted_at IS NULL LIMIT 1", workspaceId);
    if (existing) return;
    const at = this.now();
    const by = actor?.id ?? "system";
    const pipelineId = randomUUID();
    this.run(
      `INSERT INTO crm_pipelines (id, workspace_id, name, is_default, position, rotten_days, created_by, updated_by, created_at, updated_at, revision)
       VALUES (?, ?, ?, 1, 0, 14, ?, ?, ?, ?, 1)`,
      pipelineId,
      workspaceId,
      "Sales pipeline",
      by,
      by,
      at,
      at,
    );
    CRM_DEFAULT_STAGES.forEach((name, position) => {
      this.run(
        "INSERT INTO crm_stages (id, pipeline_id, workspace_id, name, position) VALUES (?, ?, ?, ?, ?)",
        randomUUID(),
        pipelineId,
        workspaceId,
        name,
        position,
      );
    });
  }

  private stageRows(pipelineId: string): Row[] {
    return this.all("SELECT * FROM crm_stages WHERE pipeline_id = ? ORDER BY position, name", pipelineId);
  }

  private stageRowsForWorkspace(workspaceId: string): Row[] {
    return this.all(
      `SELECT s.* FROM crm_stages s JOIN crm_pipelines p ON p.id = s.pipeline_id
       WHERE p.workspace_id = ? AND p.deleted_at IS NULL ORDER BY s.pipeline_id, s.position, s.name`,
      workspaceId,
    );
  }

  private pipelinesOf(workspaceId: string): CrmPipeline[] {
    const rows = this.all(
      "SELECT * FROM crm_pipelines WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY is_default DESC, position, created_at",
      workspaceId,
    );
    const stages = this.stageRowsForWorkspace(workspaceId);
    const byPipeline = new Map<string, CrmStage[]>();
    for (const row of stages) {
      const stage = rowToStage(row);
      const list = byPipeline.get(stage.pipelineId);
      if (list) list.push(stage);
      else byPipeline.set(stage.pipelineId, [stage]);
    }
    return rows.map((row) => ({
      id: str(row.id),
      workspaceId: str(row.workspace_id),
      name: str(row.name),
      isDefault: num(row.is_default) === 1,
      position: num(row.position),
      rottenDays: num(row.rotten_days, 14),
      replyStageId: nullableStr(row.reply_stage_id),
      stages: byPipeline.get(str(row.id)) ?? [],
      createdBy: str(row.created_by),
      updatedBy: str(row.updated_by),
      createdAt: num(row.created_at),
      updatedAt: num(row.updated_at),
      revision: num(row.revision, 1),
    }));
  }

  private pipelineOf(workspaceId: string, id: string): CrmPipeline | null {
    const row = this.get(
      "SELECT * FROM crm_pipelines WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
      id,
      workspaceId,
    );
    if (!row) return null;
    return {
      id: str(row.id),
      workspaceId: str(row.workspace_id),
      name: str(row.name),
      isDefault: num(row.is_default) === 1,
      position: num(row.position),
      rottenDays: num(row.rotten_days, 14),
      replyStageId: nullableStr(row.reply_stage_id),
      stages: this.stageRows(id).map(rowToStage),
      createdBy: str(row.created_by),
      updatedBy: str(row.updated_by),
      createdAt: num(row.created_at),
      updatedAt: num(row.updated_at),
      revision: num(row.revision, 1),
    };
  }

  private requirePipeline(workspaceId: string, id: string): CrmPipeline {
    const pipeline = isCrmId(id) ? this.pipelineOf(workspaceId, id) : null;
    if (!pipeline) throw new CrmError(404, "Pipeline not found.");
    return pipeline;
  }

  private defaultPipeline(workspaceId: string): CrmPipeline {
    this.ensureWorkspace(workspaceId);
    const pipelines = this.pipelinesOf(workspaceId);
    return pipelines.find((pipeline) => pipeline.isDefault) ?? pipelines[0]!;
  }

  private requireStageInPipeline(pipeline: CrmPipeline, stageId: string): CrmStage {
    const stage = pipeline.stages.find((item) => item.id === stageId);
    if (!stage) throw new CrmError(400, "Choose a stage in this pipeline.", { stageId: "Choose a stage in this pipeline." });
    return stage;
  }

  private stageName(stageId: string): string {
    const row = this.get("SELECT name FROM crm_stages WHERE id = ?", stageId);
    return str(row?.name);
  }

  private contactRowHome(workspaceId: string, id: string): Row | null {
    return (
      this.get(
        "SELECT * FROM crm_contacts WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        id,
        workspaceId,
      ) ?? null
    );
  }

  private contactRowVisible(workspaceId: string, id: string): Row | null {
    return (
      this.get(
        "SELECT * FROM crm_contacts WHERE id = ? AND deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation')",
        id,
        workspaceId,
      ) ?? null
    );
  }

  private companyRowHome(workspaceId: string, id: string): Row | null {
    return (
      this.get(
        "SELECT * FROM crm_companies WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        id,
        workspaceId,
      ) ?? null
    );
  }

  private companyRowVisible(workspaceId: string, id: string): Row | null {
    return (
      this.get(
        "SELECT * FROM crm_companies WHERE id = ? AND deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation')",
        id,
        workspaceId,
      ) ?? null
    );
  }

  private dealRowHome(workspaceId: string, id: string): Row | null {
    return (
      this.get(
        "SELECT * FROM crm_deals WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        id,
        workspaceId,
      ) ?? null
    );
  }

  private noteRow(workspaceId: string, id: string): Row | null {
    return (
      this.get(
        "SELECT * FROM crm_notes WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        id,
        workspaceId,
      ) ?? null
    );
  }

  private contactByEmail(workspaceId: string, email: string, includeShared = false): CrmContact | null {
    if (!email) return null;
    const row = includeShared
      ? this.get(
          "SELECT * FROM crm_contacts WHERE lower(email) = ? AND deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') ORDER BY workspace_id = ? DESC, updated_at DESC LIMIT 1",
          email,
          workspaceId,
          workspaceId,
        )
      : this.get(
          "SELECT * FROM crm_contacts WHERE lower(email) = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1",
          email,
          workspaceId,
        );
    return row ? rowToContact(row) : null;
  }

  private contactsMatchingEmail(workspaceId: string, email: string, limit = 5): CrmContact[] {
    if (!email) return [];
    const escaped = escapeLike(email);
    const rows = this.all(
      `SELECT * FROM crm_contacts WHERE deleted_at IS NULL
       AND (workspace_id = ? OR scope = 'organisation')
       AND (lower(email) = ? OR lower(emails) LIKE ? ESCAPE '\\')
       ORDER BY workspace_id = ? DESC, updated_at DESC LIMIT ?`,
      workspaceId,
      email,
      `%"${escaped}"%`,
      workspaceId,
      limit,
    );
    return rows.map(rowToContact);
  }

  private companyByName(workspaceId: string, name: string): CrmCompany | null {
    const trimmed = name.trim().toLowerCase();
    if (!trimmed) return null;
    const rows = this.all(
      "SELECT * FROM crm_companies WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') ORDER BY workspace_id = ? DESC",
      workspaceId,
      workspaceId,
    );
    const found = rows.find((row) => str(row.name).trim().toLowerCase() === trimmed);
    return found ? rowToCompany(found) : null;
  }

  private companyByDomain(workspaceId: string, domain: string, includeShared = true): CrmCompany | null {
    if (!domain) return null;
    const row = includeShared
      ? this.get(
          "SELECT * FROM crm_companies WHERE lower(domain) = ? AND deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') ORDER BY workspace_id = ? DESC, updated_at DESC LIMIT 1",
          domain,
          workspaceId,
          workspaceId,
        )
      : this.get(
          "SELECT * FROM crm_companies WHERE lower(domain) = ? AND workspace_id = ? AND deleted_at IS NULL LIMIT 1",
          domain,
          workspaceId,
        );
    return row ? rowToCompany(row) : null;
  }

  private auditFor(workspaceId: string, recordType: string, recordId: string, limit = 30): CrmAuditEntry[] {
    return this.all(
      "SELECT * FROM crm_audit WHERE workspace_id = ? AND record_type = ? AND record_id = ? ORDER BY at DESC LIMIT ?",
      workspaceId,
      recordType,
      recordId,
      limit,
    ).map(rowToAudit);
  }

  private notesForRecord(workspaceId: string, recordType: string, recordId: string, limit = 100): CrmNote[] {
    return this.all(
      "SELECT * FROM crm_notes WHERE workspace_id = ? AND record_type = ? AND record_id = ? AND deleted_at IS NULL ORDER BY pinned DESC, created_at DESC LIMIT ?",
      workspaceId,
      recordType,
      recordId,
      limit,
    ).map(rowToNote);
  }

  private contactMethods(workspaceId: string, contactId: string): CrmContactMethod[] {
    return this.all(
      "SELECT * FROM crm_contact_methods WHERE workspace_id = ? AND contact_id = ? ORDER BY CASE kind WHEN 'email' THEN 0 ELSE 1 END, is_primary DESC, created_at",
      workspaceId,
      contactId,
    ).map((row) => ({
      id: str(row.id),
      kind: str(row.kind) === "phone" ? "phone" as const : "email" as const,
      label: str(row.label) === "home" ? "home" as const : str(row.label) === "other" ? "other" as const : "work" as const,
      value: str(row.value),
      primary: num(row.is_primary) === 1,
    }));
  }

  private decorateContact(contact: CrmContact): CrmContact {
    return { ...contact, methods: this.contactMethods(contact.workspaceId, contact.id) };
  }

  private saveContactMethods(workspaceId: string, contactId: string, methods: CrmContactMethod[], at: number): void {
    this.run("DELETE FROM crm_contact_methods WHERE workspace_id = ? AND contact_id = ?", workspaceId, contactId);
    for (const method of methods) {
      this.run(
        "INSERT INTO crm_contact_methods (id, workspace_id, contact_id, kind, label, value, is_primary, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        randomUUID(),
        workspaceId,
        contactId,
        method.kind,
        method.label,
        method.value,
        method.primary ? 1 : 0,
        at,
        at,
      );
    }
  }

  private productsForDeals(dealIds: string[]): Map<string, CrmLeadProduct[]> {
    const result = new Map<string, CrmLeadProduct[]>();
    if (!dealIds.length) return result;
    const rows = this.all(
      `SELECT * FROM crm_deal_products WHERE deal_id IN (${dealIds.map(() => "?").join(",")}) ORDER BY created_at, id`,
      ...dealIds,
    );
    for (const row of rows) {
      const quantity = num(row.quantity, 1);
      const price = num(row.price, 0);
      const item: CrmLeadProduct = {
        id: str(row.id),
        productId: nullableStr(row.product_id) || null,
        name: str(row.name),
        quantity,
        price,
        currency: str(row.currency, CRM_DEFAULT_CURRENCY),
        total: Math.round(price * quantity),
      };
      const dealId = str(row.deal_id);
      const list = result.get(dealId);
      if (list) list.push(item);
      else result.set(dealId, [item]);
    }
    return result;
  }

  private decorateDeal(deal: CrmDeal, pipelines?: Map<string, CrmPipeline>, products?: Map<string, CrmLeadProduct[]>): CrmDeal {
    const pipeline = (pipelines ?? new Map(this.pipelinesOf(deal.workspaceId).map((item) => [item.id, item]))).get(deal.pipelineId);
    const stage = pipeline?.stages.find((item) => item.id === deal.stageId);
    const outcome = deal.outcome || (stage && stageIsWon(stage.name) ? "won" : stage && stageIsLost(stage.name) ? "lost" : "");
    const rottenDays = pipeline?.rottenDays ?? 0;
    const closed = outcome === "won" || outcome === "lost";
    const lastTouch = Math.max(deal.stageEnteredAt || 0, deal.lastActivityAt || 0, deal.createdAt);
    const rotten = !closed && rottenDays > 0 && this.now() - lastTouch > rottenDays * 86_400_000;
    return {
      ...deal,
      outcome,
      products: products ? products.get(deal.id) ?? [] : this.productsForDeals([deal.id]).get(deal.id) ?? [],
      rotten,
      rottenDays,
    };
  }

  private decorateDeals(rows: Row[], workspaceId: string): CrmDeal[] {
    const pipelines = new Map(this.pipelinesOf(workspaceId).map((item) => [item.id, item]));
    const deals = rows.map(rowToDeal);
    const products = this.productsForDeals(deals.map((deal) => deal.id));
    return deals.map((deal) => this.withAttributes("lead", this.decorateDeal(deal, pipelines, products)));
  }

  private dealHistory(workspaceId: string, dealId: string): CrmDealHistoryEntry[] {
    return this.all(
      "SELECT * FROM crm_deal_history WHERE workspace_id = ? AND deal_id = ? ORDER BY at DESC, rowid DESC LIMIT 200",
      workspaceId,
      dealId,
    ).map(rowToHistory);
  }

  private recordDealHistory(
    workspaceId: string,
    dealId: string,
    kind: CrmDealHistoryEntry["kind"],
    fromValue: string,
    toValue: string,
    actor: CrmActor,
    note = "",
  ): void {
    this.run(
      "INSERT INTO crm_deal_history (id, workspace_id, deal_id, kind, from_value, to_value, actor_id, actor_role, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      randomUUID(),
      workspaceId,
      dealId,
      kind,
      fromValue.slice(0, 300),
      toValue.slice(0, 300),
      actor.id,
      effectiveRole(actor),
      note.slice(0, 300),
      this.now(),
    );
  }

  private formatDealValue(amount: number | null, currency: string): string {
    return amount === null ? "" : `${currency} ${formatMinorInput(amount)}`;
  }

  private touchDeal(workspaceId: string, recordType: string, recordId: string, at: number): void {
    if (recordType !== "deal") return;
    this.run("UPDATE crm_deals SET last_activity_at = ? WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", at, recordId, workspaceId);
  }

  private touchDealsFromActivity(workspaceId: string, activityId: string, at: number): void {
    const relations = this.all(
      "SELECT record_type, record_id FROM crm_activity_relations WHERE workspace_id = ? AND activity_id = ? UNION SELECT record_type, record_id FROM crm_activities WHERE workspace_id = ? AND id = ? AND record_type <> ''",
      workspaceId,
      activityId,
      workspaceId,
      activityId,
    );
    for (const row of relations) this.touchDeal(workspaceId, str(row.record_type), str(row.record_id), at);
  }

  private transitionDealOutcome(
    existing: CrmDeal | null,
    pipeline: CrmPipeline,
    stage: CrmStage,
    reasonRaw: unknown,
    actor: CrmActor,
    at: number,
  ): { outcome: string; wonLostReason: string; closedAt: number | null; stageEnteredAt: number; reopen: boolean; changed: boolean } {
    const target = stageIsWon(stage.name) ? "won" : stageIsLost(stage.name) ? "lost" : "";
    const existingStage = existing && pipeline.stages.find((item) => item.id === existing.stageId);
    const existingOutcome = existing ? existing.outcome || (existingStage && stageIsWon(existingStage.name) ? "won" : existingStage && stageIsLost(existingStage.name) ? "lost" : "") : "";
    const sameStage = !!existing && existing.pipelineId === pipeline.id && existing.stageId === stage.id;
    const reason = typeof reasonRaw === "string" ? reasonRaw.trim().slice(0, 300) : "";
    if (sameStage && existing) {
      if (target && reason && reason !== existing.wonLostReason) {
        return { outcome: target, wonLostReason: reason, closedAt: existing.closedAt ?? at, stageEnteredAt: existing.stageEnteredAt, reopen: false, changed: false };
      }
      return { outcome: existingOutcome, wonLostReason: existing.wonLostReason, closedAt: existing.closedAt, stageEnteredAt: existing.stageEnteredAt, reopen: false, changed: false };
    }
    if (target) {
      const useReason = reason || existing?.wonLostReason || "";
      if (!useReason) throw new CrmError(400, "Add a reason before marking this lead won or lost.", { wonLostReason: "Add a reason." });
      return {
        outcome: target,
        wonLostReason: useReason,
        closedAt: existing && existingOutcome === target && existing.closedAt ? existing.closedAt : at,
        stageEnteredAt: at,
        reopen: false,
        changed: true,
      };
    }
    if (existingOutcome) {
      requireAdmin(actor, "reopen closed leads");
      return { outcome: "", wonLostReason: "", closedAt: null, stageEnteredAt: at, reopen: true, changed: true };
    }
    return { outcome: "", wonLostReason: reason, closedAt: null, stageEnteredAt: at, reopen: false, changed: true };
  }

  private relationsFor(workspaceId: string, recordType: CrmRelationType, recordId: string): CrmRelation[] {
    const rows = this.all(
      `SELECT * FROM crm_relations WHERE workspace_id = ? AND
       ((record_type = ? AND record_id = ?) OR (related_type = ? AND related_id = ?))
       ORDER BY created_at DESC LIMIT 100`,
      workspaceId,
      recordType,
      recordId,
      recordType,
      recordId,
    );
    const relations: CrmRelation[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const own = str(row.record_type) === recordType && str(row.record_id) === recordId;
      const otherType = (own ? str(row.related_type) : str(row.record_type)) as CrmRelationType;
      const otherId = own ? str(row.related_id) : str(row.record_id);
      if (otherType !== "contact" && otherType !== "company") continue;
      if (seen.has(`${otherType}:${otherId}`)) continue;
      seen.add(`${otherType}:${otherId}`);
      const other = otherType === "contact" ? this.contactRowVisible(workspaceId, otherId) : this.companyRowVisible(workspaceId, otherId);
      relations.push({
        id: str(row.id),
        recordType,
        recordId,
        relatedType: otherType,
        relatedId: otherId,
        relation: str(row.relation),
        name: other ? (otherType === "contact" ? contactDisplayName(rowToContact(other)) : str(other.name)) : "Unavailable record",
        subtitle: other ? (otherType === "contact" ? str(other.email) : str(other.domain)) : "",
      });
    }
    return relations;
  }

  listRelations(workspaceId: string, recordTypeRaw: unknown, recordIdRaw: unknown, actor?: CrmActor): CrmRelation[] {
    this.ensureWorkspace(workspaceId);
    const recordType = recordTypeRaw === "company" ? "company" : recordTypeRaw === "contact" ? "contact" : null;
    if (!recordType || typeof recordIdRaw !== "string" || !isCrmId(recordIdRaw)) throw new CrmError(400, "Choose a contact or company.");
    let permissions: string[] | null = null;
    if (actor) {
      requireActor(actor);
      this.ensureWorkspace(workspaceId, actor);
      permissions = this.effectivePermissions(workspaceId, actor).permissions;
      const homeKey = `${this.permissionEntityForRecord(recordType)}.view`;
      if (!crmHasPermission(permissions, homeKey)) throw new CrmError(403, `You do not have permission for this action. Missing right: ${homeKey}.`);
    }
    const row = recordType === "contact" ? this.contactRowVisible(workspaceId, recordIdRaw) : this.companyRowVisible(workspaceId, recordIdRaw);
    if (!row) throw new CrmError(404, "Record not found.");
    const canView = (type: string) => !permissions || crmHasPermission(permissions, `${this.permissionEntityForRecord(type)}.view`);
    return this.relationsFor(workspaceId, recordType, recordIdRaw).filter((item) => canView(item.recordType) && canView(item.relatedType));
  }

  saveRelation(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmRelation {
    requireWritable(actor);
    this.ensureWorkspace(workspaceId, actor);
    const recordType = payload.recordType === "company" ? "company" : payload.recordType === "contact" ? "contact" : null;
    const relatedType = payload.relatedType === "company" ? "company" : payload.relatedType === "contact" ? "contact" : null;
    const recordId = typeof payload.recordId === "string" ? payload.recordId : "";
    const relatedId = typeof payload.relatedId === "string" ? payload.relatedId : "";
    if (!recordType || !relatedType || !isCrmId(recordId) || !isCrmId(relatedId)) throw new CrmError(400, "Choose two contacts or companies to link.");
    if (recordId === relatedId) throw new CrmError(400, "A record cannot relate to itself.");
    this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(recordType)}.edit`);
    this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(relatedType)}.edit`);
    const home = recordType === "contact" ? this.contactRowHome(workspaceId, recordId) : this.companyRowHome(workspaceId, recordId);
    if (!home) {
      const visible = recordType === "contact" ? this.contactRowVisible(workspaceId, recordId) : this.companyRowVisible(workspaceId, recordId);
      if (visible) throw new CrmError(403, "Open this shared record in its home workspace to change relations.");
      throw new CrmError(404, "Record not found.");
    }
    const related = relatedType === "contact" ? this.contactRowVisible(workspaceId, relatedId) : this.companyRowVisible(workspaceId, relatedId);
    if (!related) throw new CrmError(404, "Related record not found.");
    const relation = typeof payload.relation === "string" ? payload.relation.trim().slice(0, 60) : "";
    const existing = this.get(
      `SELECT id FROM crm_relations WHERE workspace_id = ? AND ((record_type = ? AND record_id = ? AND related_type = ? AND related_id = ?) OR (record_type = ? AND record_id = ? AND related_type = ? AND related_id = ?))`,
      workspaceId,
      recordType,
      recordId,
      relatedType,
      relatedId,
      relatedType,
      relatedId,
      recordType,
      recordId,
    );
    if (existing) {
      this.run("UPDATE crm_relations SET relation = ? WHERE id = ?", relation, str(existing.id));
    } else {
      this.run(
        "INSERT INTO crm_relations (id, workspace_id, record_type, record_id, related_type, related_id, relation, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        randomUUID(),
        workspaceId,
        recordType,
        recordId,
        relatedType,
        relatedId,
        relation,
        this.now(),
      );
    }
    this.audit(workspaceId, "relation_save", recordType, recordId, actor, `Linked ${relatedType} ${relation ? `(${relation})` : ""}`.trim());
    return this.relationsFor(workspaceId, recordType, recordId).find((item) => item.relatedType === relatedType && item.relatedId === relatedId)!;
  }

  removeRelation(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireWritable(actor);
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.get("SELECT * FROM crm_relations WHERE id = ? AND workspace_id = ?", id, workspaceId) : undefined;
    if (!row) throw new CrmError(404, "Relation not found.");
    const recordType = str(row.record_type) === "company" ? "company" : "contact";
    const relatedType = str(row.related_type) === "company" ? "company" : "contact";
    this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(recordType)}.edit`);
    this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(relatedType)}.edit`);
    const recordId = str(row.record_id);
    const home = recordType === "contact" ? this.contactRowHome(workspaceId, recordId) : this.companyRowHome(workspaceId, recordId);
    if (!home) throw new CrmError(403, "Open this shared record in its home workspace to change relations.");
    this.run("DELETE FROM crm_relations WHERE id = ? AND workspace_id = ?", id, workspaceId);
    this.audit(workspaceId, "relation_delete", recordType, recordId, actor, "Removed a relation");
    return { ok: true };
  }

  checkDuplicates(workspaceId: string, query: Record<string, unknown>, actor?: CrmActor): { matches: Array<{ type: "contact" | "company" | "deal"; id: string; title: string; subtitle: string; reason: string }> } {
    this.ensureWorkspace(workspaceId);
    const type = query.type === "company" ? "company" : query.type === "deal" ? "deal" : "contact";
    let permissions: string[] | null = null;
    if (actor) {
      requireActor(actor);
      this.ensureWorkspace(workspaceId, actor);
      permissions = this.effectivePermissions(workspaceId, actor).permissions;
      const needed = `${this.permissionEntityForRecord(type)}.view`;
      if (!crmHasPermission(permissions, needed)) throw new CrmError(403, `You do not have permission for this action. Missing right: ${needed}.`);
    }
    const excludeId = typeof query.excludeId === "string" ? query.excludeId : "";
    const matches: Array<{ type: "contact" | "company" | "deal"; id: string; title: string; subtitle: string; reason: string }> = [];
    const seen = new Set<string>();
    const canSee = (kind: "contact" | "company" | "deal") => !permissions || crmHasPermission(permissions, `${this.permissionEntityForRecord(kind)}.view`);
    const add = (kind: "contact" | "company" | "deal", row: Row, title: string, subtitle: string, reason: string) => {
      if (!canSee(kind)) return;
      const id = str(row.id);
      const key = `${kind}:${id}`;
      if (!id || id === excludeId || seen.has(key)) return;
      seen.add(key);
      matches.push({ type: kind, id, title, subtitle, reason });
    };
    const email = normalizeEmail(query.email);
    const phone = typeof query.phone === "string" ? query.phone.trim().toLowerCase() : "";
    const domain = normalizeDomain(query.domain);
    const name = typeof query.name === "string" ? query.name.trim().toLowerCase() : "";
    if (type === "contact") {
      if (email) {
        const rows = this.all(
          "SELECT * FROM crm_contacts WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') AND (lower(email) = ? OR lower(emails) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM crm_contact_methods m WHERE m.contact_id = crm_contacts.id AND m.kind = 'email' AND lower(m.value) = ?))",
          workspaceId,
          email,
          `%"${escapeLike(email)}"%`,
          email,
        );
        for (const row of rows) add("contact", row, contactDisplayName(rowToContact(row)), str(row.email), "Same email address");
      }
      if (phone) {
        const rows = this.all(
          "SELECT * FROM crm_contacts WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') AND (lower(phones) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM crm_contact_methods m WHERE m.contact_id = crm_contacts.id AND m.kind = 'phone' AND lower(m.value) LIKE ? ESCAPE '\\'))",
          workspaceId,
          `%${escapeLike(phone)}%`,
          `%${escapeLike(phone)}%`,
        );
        for (const row of rows) add("contact", row, contactDisplayName(rowToContact(row)), str(row.email), "Same phone number");
      }
    } else if (type === "company") {
      if (domain) {
        const rows = this.all(
          "SELECT * FROM crm_companies WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') AND lower(domain) = ?",
          workspaceId,
          domain,
        );
        for (const row of rows) add("company", row, str(row.name), str(row.domain), "Same domain");
      }
      if (name) {
        const rows = this.all(
          "SELECT * FROM crm_companies WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') AND lower(name) = ?",
          workspaceId,
          name,
        );
        for (const row of rows) add("company", row, str(row.name), str(row.domain), "Same name");
      }
    } else {
      if (name) {
        const rows = this.all(
          "SELECT * FROM crm_deals WHERE deleted_at IS NULL AND workspace_id = ? AND lower(title) = ?",
          workspaceId,
          name,
        );
        for (const row of rows) add("deal", row, str(row.title), this.stageName(str(row.stage_id)), "Same title in this workspace");
      }
    }
    return { matches: matches.slice(0, 20) };
  }

  timeline(workspaceId: string, recordTypeRaw: unknown, recordIdRaw: unknown, actor: CrmActor): CrmTimelineEntry[] {
    requireActor(actor);
    this.ensureWorkspace(workspaceId);
    const recordType = recordTypeRaw === "company" ? "company" : recordTypeRaw === "deal" ? "deal" : recordTypeRaw === "contact" ? "contact" : null;
    if (!recordType || typeof recordIdRaw !== "string" || !isCrmId(recordIdRaw)) throw new CrmError(400, "Choose a contact, company or lead.");
    if (recordType === "deal") {
      if (!this.dealRowHome(workspaceId, recordIdRaw)) throw new CrmError(404, "Lead not found.");
    } else {
      const row = recordType === "contact" ? this.contactRowVisible(workspaceId, recordIdRaw) : this.companyRowVisible(workspaceId, recordIdRaw);
      if (!row) throw new CrmError(404, "Record not found.");
    }
    const entries: CrmTimelineEntry[] = [];
    for (const audit of this.all(
      "SELECT * FROM crm_audit WHERE workspace_id = ? AND record_type = ? AND record_id = ? ORDER BY at DESC LIMIT 100",
      workspaceId,
      recordType,
      recordIdRaw,
    )) {
      const entry = rowToAudit(audit);
      entries.push({ id: entry.id, kind: "audit", title: entry.summary || entry.action, body: entry.action, at: entry.at, actorId: entry.actorId, actorName: entry.actorRole, recordType, recordId: recordIdRaw });
    }
    for (const note of this.all(
      "SELECT * FROM crm_notes WHERE workspace_id = ? AND record_type = ? AND record_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100",
      workspaceId,
      recordType,
      recordIdRaw,
    )) {
      const item = rowToNote(note);
      entries.push({ id: item.id, kind: "note", title: item.pinned ? "Pinned note" : "Note", body: item.body, at: item.createdAt, actorId: item.authorId, actorName: item.authorName, recordType, recordId: recordIdRaw });
    }
    for (const row of this.all(
      `SELECT DISTINCT a.* FROM crm_activities a LEFT JOIN crm_activity_relations r ON r.activity_id = a.id
       WHERE a.workspace_id = ? AND a.deleted_at IS NULL AND ((a.record_type = ? AND a.record_id = ?) OR (r.record_type = ? AND r.record_id = ?)) ORDER BY a.created_at DESC LIMIT 100`,
      workspaceId,
      recordType,
      recordIdRaw,
      recordType,
      recordIdRaw,
    )) {
      const activity = this.decorateActivity(row);
      entries.push({ id: activity.id, kind: "activity", title: `${activity.kind[0]!.toUpperCase()}${activity.kind.slice(1)}: ${activity.title}`, body: [activity.location, activity.body].filter(Boolean).join(" · "), at: activity.startsAt ?? activity.createdAt, actorId: activity.createdBy, actorName: "", recordType, recordId: recordIdRaw });
    }
    for (const file of this.all(
      "SELECT * FROM crm_files WHERE workspace_id = ? AND record_type = ? AND record_id = ? ORDER BY created_at DESC LIMIT 100",
      workspaceId,
      recordType,
      recordIdRaw,
    )) {
      const item = rowToFile(file);
      entries.push({ id: item.id, kind: "file", title: `File: ${item.name}`, body: `${item.mime} · ${item.size} bytes`, at: item.createdAt, actorId: item.uploadedBy, actorName: "", recordType, recordId: recordIdRaw });
    }
    if (recordType === "contact") {
      for (const row of this.all(
        "SELECT * FROM crm_mail_links WHERE workspace_id = ? AND contact_id = ? ORDER BY last_at DESC LIMIT 50",
        workspaceId,
        recordIdRaw,
      )) {
        const item = rowToMailLink(row);
        entries.push({ id: item.id, kind: "mail", title: item.subject || "Mail thread", body: `${item.mailbox} · ${item.folder}`, at: item.lastAt || item.createdAt, actorId: item.createdBy, actorName: "", recordType, recordId: recordIdRaw });
      }
    }
    for (const row of this.all(
      "SELECT * FROM crm_mail_thread_links WHERE workspace_id = ? AND record_type = ? AND record_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50",
      workspaceId, recordType, recordIdRaw,
    )) {
      const mailbox = str(row.mailbox);
      const threadKey = str(row.thread_key);
      if (recordType === "contact") {
        const legacy = this.get(
          "SELECT 1 AS n FROM crm_mail_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND contact_id = ?",
          workspaceId, mailbox, threadKey, recordIdRaw,
        );
        if (legacy) continue;
      }
      const event = this.get(
        "SELECT subject FROM crm_email_events WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1",
        workspaceId, mailbox, threadKey,
      );
      entries.push({
        id: `thread:${str(row.id)}`, kind: "mail", title: `Linked mail: ${str(event?.subject) || "Mail thread"}`,
        body: `${mailbox} · ${threadKey}`, at: num(row.created_at), actorId: str(row.created_by), actorName: "", recordType, recordId: recordIdRaw,
      });
    }
    if (recordType === "contact" || recordType === "deal" || recordType === "company") {
      const column = recordType === "contact" ? "contact_id" : recordType === "deal" ? "deal_id" : "company_id";
      for (const row of this.all(
        `SELECT * FROM crm_email_events WHERE workspace_id = ? AND deleted_at IS NULL AND ${column} = ? ORDER BY updated_at DESC LIMIT 100`,
        workspaceId, recordIdRaw,
      )) {
        const event = rowToMailEvent(row);
        const label = event.status === "reply_received" ? "Reply received" : event.status === "sent" ? "Email sent" : event.status === "failed" ? "Email failed" : "Email queued";
        entries.push({
          id: `email:${event.id}`, kind: "mail", title: `${label}: ${event.subject || "(no subject)"}`,
          body: [event.toAddresses.join(", ") || event.fromAddress, event.error].filter(Boolean).join(" · "),
          at: event.updatedAt || event.createdAt, actorId: event.createdBy, actorName: "", recordType, recordId: recordIdRaw,
        });
      }
    }
    for (const row of this.all(
      "SELECT * FROM crm_attribute_history WHERE workspace_id = ? AND record_type = ? AND record_id = ? ORDER BY changed_at DESC LIMIT 100",
      workspaceId, recordType, recordIdRaw,
    )) {
      entries.push({
        id: `attribute:${str(row.id)}`, kind: "history", title: `Attribute: ${str(row.attribute_label)}`,
        body: `${str(row.from_value) || "—"} → ${str(row.to_value) || "—"}`, at: num(row.changed_at),
        actorId: str(row.changed_by), actorName: "", recordType, recordId: recordIdRaw,
      });
    }
    if (recordType === "deal") {
      for (const item of this.dealHistory(workspaceId, recordIdRaw)) {
        entries.push({ id: `history:${item.id}`, kind: "history", title: `${item.kind[0]!.toUpperCase()}${item.kind.slice(1)} change`, body: [item.fromValue !== item.toValue ? `${item.fromValue || "—"} → ${item.toValue || "—"}` : item.toValue, item.note].filter(Boolean).join(" · "), at: item.at, actorId: item.actorId, actorName: item.actorRole, recordType, recordId: recordIdRaw });
      }
    }
    if (actor.id !== "system") {
      const permissions = this.effectivePermissions(workspaceId, actor).permissions;
      const recordKey = `${this.permissionEntityForRecord(recordType)}.view`;
      if (!crmHasPermission(permissions, recordKey)) throw new CrmError(403, `You do not have permission for this action. Missing right: ${recordKey}.`);
      const canMail = crmHasPermission(permissions, "mail.view");
      const canActivities = crmHasPermission(permissions, "activities.view");
      return entries
        .filter((entry) => (entry.kind !== "mail" || canMail) && (entry.kind !== "activity" || canActivities))
        .sort((a, b) => b.at - a.at)
        .slice(0, 200);
    }
    return entries.sort((a, b) => b.at - a.at).slice(0, 200);
  }

  state(workspaceId: string, actor: CrmActor): CrmState {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    const permissions = this.effectivePermissions(workspaceId, actor).permissions;
    const canView = (key: string) => crmHasPermission(permissions, key);
    const canLeads = canView("leads.view");
    const canPersons = canView("persons.view");
    const canOrgs = canView("organisations.view");
    const pipelines = canLeads ? this.pipelinesOf(workspaceId) : [];
    const contacts = canPersons
      ? num(
          this.get(
            "SELECT COUNT(*) AS n FROM crm_contacts WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation')",
            workspaceId,
          )?.n,
        )
      : 0;
    const companies = canOrgs
      ? num(
          this.get(
            "SELECT COUNT(*) AS n FROM crm_companies WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation')",
            workspaceId,
          )?.n,
        )
      : 0;
    const deals = canLeads ? num(this.get("SELECT COUNT(*) AS n FROM crm_deals WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId)?.n) : 0;
    const noteTypes = [
      ...(canPersons ? ["contact"] : []),
      ...(canOrgs ? ["company"] : []),
      ...(canLeads ? ["deal"] : []),
    ];
    const notes = noteTypes.length
      ? num(
          this.get(
            `SELECT COUNT(*) AS n FROM crm_notes WHERE workspace_id = ? AND deleted_at IS NULL AND record_type IN (${noteTypes.map(() => "?").join(", ")})`,
            workspaceId,
            ...noteTypes,
          )?.n,
        )
      : 0;
    const allDeals = canLeads ? this.all("SELECT amount, stage_id FROM crm_deals WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId) : [];
    const wonIds = new Set<string>();
    const lostIds = new Set<string>();
    for (const pipeline of pipelines) {
      for (const stage of pipeline.stages) {
        if (/^(won|closed won|closed)$/i.test(stage.name.trim())) wonIds.add(stage.id);
        if (/^(lost|closed lost)$/i.test(stage.name.trim())) lostIds.add(stage.id);
      }
    }
    let openDeals = 0;
    let openValue = 0;
    let wonValue = 0;
    for (const row of allDeals) {
      const stageId = str(row.stage_id);
      const amount = intOrNull(row.amount) ?? 0;
      if (wonIds.has(stageId)) {
        wonValue += amount;
        continue;
      }
      if (lostIds.has(stageId)) continue;
      openDeals += 1;
      openValue += amount;
    }
    const counts: CrmCounts = { contacts, companies, deals, notes, openDeals, openValue, wonValue };
    return {
      workspaceId,
      pipelines,
      counts,
      permissions: crmPermissions({ ...actor, role: effectiveRole(actor) }),
      defaultCurrency: CRM_DEFAULT_CURRENCY,
    };
  }

  listContacts(workspaceId: string, query: CrmListQuery = {}): CrmList<CrmContact> {
    this.ensureWorkspace(workspaceId);
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const where: string[] = ["c.deleted_at IS NULL", "(c.workspace_id = ? OR c.scope = 'organisation')"];
    const params: SqlParam[] = [workspaceId];
    if (query.companyId && isCrmId(query.companyId)) {
      where.push("c.company_id = ?");
      params.push(query.companyId);
    }
    if (query.status === "lead" || query.status === "customer") {
      where.push("c.status = ?");
      params.push(query.status);
    }
    if (query.scope === "workspace" || query.scope === "organisation") {
      where.push("c.scope = ?");
      params.push(query.scope);
    }
    for (const term of searchTerms(query.q)) {
      const pattern = `%${escapeLike(term)}%`;
      where.push(
        `(c.search_text LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM crm_companies co WHERE co.id = c.company_id AND co.deleted_at IS NULL AND lower(co.name) LIKE ? ESCAPE '\\'))`,
      );
      params.push(pattern, pattern);
    }
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_contacts c WHERE ${clause}`, ...params)?.n);
    const order = listOrder(
      query,
      {
        name: "c.name COLLATE NOCASE",
        email: "c.email COLLATE NOCASE",
        title: "c.title COLLATE NOCASE",
        status: "c.status",
        phone: "c.phones",
        updated: "c.updated_at",
        created: "c.created_at",
      },
      "updated",
    );
    const rows = this.all(
      `SELECT c.* FROM crm_contacts c WHERE ${clause} ORDER BY ${order}, c.name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      (page - 1) * limit,
    );
    return { items: rows.map((row) => this.withAttributes("person", this.decorateContact(rowToContact(row)))), total, page, limit, hasMore: page * limit < total };
  }

  private visibleContacts(workspaceId: string, limit: number): CrmContact[] {
    return this.all(
      "SELECT * FROM crm_contacts WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') ORDER BY updated_at DESC LIMIT ?",
      workspaceId,
      limit,
    ).map((row) => this.decorateContact(rowToContact(row)));
  }

  private visibleCompanies(workspaceId: string, limit: number): CrmCompany[] {
    return this.all(
      "SELECT * FROM crm_companies WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') ORDER BY updated_at DESC LIMIT ?",
      workspaceId,
      limit,
    ).map(rowToCompany);
  }

  getContact(workspaceId: string, id: string, actor?: CrmActor): CrmContactDetail {
    this.ensureWorkspace(workspaceId);
    const row = isCrmId(id) ? this.contactRowVisible(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Contact not found.");
    const permissions = actor ? this.effectivePermissions(workspaceId, actor).permissions : null;
    if (permissions && !crmHasPermission(permissions, "persons.view")) {
      throw new CrmError(403, "You do not have permission for this action. Missing right: persons.view.");
    }
    const can = (key: string) => !permissions || crmHasPermission(permissions, key);
    const relationVisible = (item: CrmRelation) => can(`${this.permissionEntityForRecord(item.recordType)}.view`) && can(`${this.permissionEntityForRecord(item.relatedType)}.view`);
    const contact = this.decorateContact(rowToContact(row));
    const companyRow = contact.companyId && can("organisations.view") ? this.companyRowVisible(workspaceId, contact.companyId) : null;
    const company = companyRow ? rowToCompany(companyRow) : null;
    const dealRows = can("leads.view")
      ? this.all(
          "SELECT * FROM crm_deals WHERE workspace_id = ? AND contact_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100",
          workspaceId,
          contact.id,
        )
      : [];
    const mailLinks = can("mail.view")
      ? this.all(
          "SELECT * FROM crm_mail_links WHERE workspace_id = ? AND contact_id = ? ORDER BY last_at DESC, created_at DESC LIMIT 100",
          workspaceId,
          contact.id,
        ).map(rowToMailLink)
      : [];
    const notes = this.notesForRecord(workspaceId, "contact", contact.id);
    const activity = contact.workspaceId === workspaceId ? this.auditFor(workspaceId, "contact", contact.id) : [];
    const relations = contact.workspaceId === workspaceId ? this.relationsFor(workspaceId, "contact", contact.id).filter(relationVisible) : [];
    const timeline = this.timeline(workspaceId, "contact", contact.id, actor ?? { id: "system", role: "owner", kind: "person" });
    return { contact: this.withAttributes("person", contact), company, deals: this.decorateDeals(dealRows, workspaceId), mailLinks, notes, activity, relations, timeline };
  }

  saveContact(
    workspaceId: string,
    id: string | null,
    payload: Record<string, unknown>,
    actor: CrmActor,
    options: { source?: string; allowDuplicate?: boolean } = {},
  ): CrmContact {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, id ? "persons.edit" : "persons.create");
    this.ensureWorkspace(workspaceId, actor);
    if (actor.kind !== "person") {
      if (payload.scope !== undefined) throw new CrmError(403, "Agents and workers cannot change sharing scope.");
      if (payload.ownerId !== undefined) throw new CrmError(403, "Agents and workers cannot change owners.");
    }
    const existingRow = id ? this.contactRowHome(workspaceId, id) : null;
    if (id && !existingRow) throw new CrmError(404, "Contact not found in this workspace.");
    const existing = existingRow ? this.decorateContact(rowToContact(existingRow)) : null;
    const incomingScope = payload.scope !== undefined ? payload.scope : existing?.scope ?? "workspace";
    if (existing && incomingScope !== existing.scope) {
      requireAdmin(actor, "change sharing scope");
    } else if (!existing && incomingScope === "organisation") {
      requireAdmin(actor, "share contacts with the organisation");
    }
    const merged = {
      name: payload.name !== undefined ? payload.name : existing?.name ?? "",
      email: payload.email !== undefined ? payload.email : existing?.email ?? "",
      emails: payload.emails !== undefined ? payload.emails : existing?.emails ?? [],
      phones: payload.phones !== undefined ? payload.phones : existing?.phones ?? [],
      title: payload.title !== undefined ? payload.title : existing?.title ?? "",
      companyId: payload.companyId !== undefined ? payload.companyId : existing?.companyId ?? null,
      ownerId:
        payload.ownerId !== undefined
          ? payload.ownerId
          : existing?.ownerId ?? (actor.kind === "person" ? actor.id : null),
      status: payload.status !== undefined ? payload.status : existing?.status ?? "lead",
      tags: payload.tags !== undefined ? payload.tags : existing?.tags ?? [],
      description: payload.description !== undefined ? payload.description : existing?.description ?? "",
      address: payload.address !== undefined ? payload.address : existing?.address ?? "",
      city: payload.city !== undefined ? payload.city : existing?.city ?? "",
      state: payload.state !== undefined ? payload.state : existing?.state ?? "",
      country: payload.country !== undefined ? payload.country : existing?.country ?? "",
      postcode: payload.postcode !== undefined ? payload.postcode : existing?.postcode ?? "",
      ...(payload.methods !== undefined ? { methods: payload.methods } : existing?.methods.length ? { methods: existing.methods } : {}),
      scope: incomingScope,
    };
    const checked = validateContactInput(merged);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the contact details.", checked.errors);
    const value = checked.value;
    const attributeChanges = this.prepareAttributes(workspaceId, "person", existing?.id ?? null, payload.attributes, actor);
    const scope: CrmScope = value.scope ?? existing?.scope ?? "workspace";
    if (value.companyId) {
      const company = this.companyRowVisible(workspaceId, value.companyId);
      if (!company) throw new CrmError(400, "Choose a company in this workspace.", { companyId: "Company not found." });
    }
    for (const emailValue of options.allowDuplicate ? [] : [...new Set([value.email, ...value.methods.filter((method) => method.kind === "email").map((method) => method.value)].filter(Boolean))]) {
      const duplicate = this.get(
        "SELECT id FROM crm_contacts WHERE workspace_id = ? AND lower(email) = ? AND deleted_at IS NULL AND id <> ?",
        workspaceId,
        emailValue,
        id ?? "",
      ) ?? this.get(
        "SELECT c.id FROM crm_contacts c WHERE c.workspace_id = ? AND c.deleted_at IS NULL AND c.id <> ? AND (lower(c.emails) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM crm_contact_methods m WHERE m.contact_id = c.id AND m.kind = 'email' AND lower(m.value) = ?))",
        workspaceId,
        id ?? "",
        `%"${escapeLike(emailValue)}"%`,
        emailValue,
      );
      if (duplicate) {
        throw new CrmError(409, "A contact with this email already exists in this workspace.", { email: "This email is already in use." });
      }
    }
    const at = this.now();
    const text = contactSearchText(value);
    const source = sourceOf(actor, options.source);
    let contactId: string;
    if (existing) {
      contactId = existing.id;
      const scopeChanged = scope !== existing.scope;
      this.run(
        `UPDATE crm_contacts SET scope = ?, name = ?, email = ?, emails = ?, phones = ?, title = ?, company_id = ?, owner_id = ?, status = ?, tags = ?, description = ?, address = ?, city = ?, state = ?, country = ?, postcode = ?, search_text = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
        scope,
        value.name,
        value.email,
        JSON.stringify(value.emails),
        JSON.stringify(value.phones),
        value.title,
        value.companyId,
        value.ownerId,
        value.status,
        JSON.stringify(value.tags),
        value.description,
        value.address,
        value.city,
        value.state,
        value.country,
        value.postcode,
        text,
        actor.id,
        at,
        contactId,
      );
      this.saveContactMethods(workspaceId, contactId, value.methods, at);
      this.audit(
        workspaceId,
        scopeChanged ? "scope" : "update",
        "contact",
        contactId,
        actor,
        scopeChanged
          ? `Sharing: ${scope === "organisation" ? "organisation" : "workspace"}`
          : `Updated ${contactDisplayName(value)}`,
      );
    } else {
      contactId = randomUUID();
      this.run(
        `INSERT INTO crm_contacts (id, workspace_id, scope, name, email, emails, phones, title, company_id, owner_id, status, tags, source, description, address, city, state, country, postcode, search_text, created_by, updated_by, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        contactId,
        workspaceId,
        scope,
        value.name,
        value.email,
        JSON.stringify(value.emails),
        JSON.stringify(value.phones),
        value.title,
        value.companyId,
        value.ownerId,
        value.status,
        JSON.stringify(value.tags),
        source,
        value.description,
        value.address,
        value.city,
        value.state,
        value.country,
        value.postcode,
        text,
        actor.id,
        actor.id,
        at,
        at,
      );
      this.saveContactMethods(workspaceId, contactId, value.methods, at);
      this.audit(workspaceId, "create", "contact", contactId, actor, `Added ${contactDisplayName(value)}`);
    }
    this.commitAttributes(workspaceId, "person", contactId, attributeChanges, actor, at, Boolean(existingRow));
    const savedContact = this.withAttributes("person", this.decorateContact(rowToContact(this.contactRowHome(workspaceId, contactId)!)));
    if (!existingRow) this.emitWebhookEvent(workspaceId, "person.created", this.personWebhookRecord(workspaceId, savedContact));
    return savedContact;
  }

  removeContact(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requireAdmin(actor, "delete contacts");
    const row = isCrmId(id) ? this.contactRowHome(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Contact not found in this workspace.");
    const at = this.now();
    this.run("UPDATE crm_deals SET contact_id = NULL, updated_at = ? WHERE contact_id = ? AND deleted_at IS NULL", at, id);
    this.run("DELETE FROM crm_mail_links WHERE contact_id = ?", id);
    this.run("UPDATE crm_notes SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE record_type = 'contact' AND record_id = ? AND deleted_at IS NULL", at, at, id);
    this.run("UPDATE crm_contacts SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, at, id);
    this.audit(workspaceId, "delete", "contact", id, actor, `Deleted ${contactDisplayName(rowToContact(row))}`);
    return { ok: true };
  }

  listCompanies(workspaceId: string, query: CrmListQuery = {}): CrmList<CrmCompany> {
    this.ensureWorkspace(workspaceId);
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const where: string[] = ["c.deleted_at IS NULL", "(c.workspace_id = ? OR c.scope = 'organisation')"];
    const params: SqlParam[] = [workspaceId];
    if (query.scope === "workspace" || query.scope === "organisation") {
      where.push("c.scope = ?");
      params.push(query.scope);
    }
    for (const term of searchTerms(query.q)) {
      where.push("c.search_text LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(term)}%`);
    }
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_companies c WHERE ${clause}`, ...params)?.n);
    const order = listOrder(
      query,
      {
        name: "c.name COLLATE NOCASE",
        domain: "c.domain COLLATE NOCASE",
        website: "c.website COLLATE NOCASE",
        phone: "c.phone COLLATE NOCASE",
        updated: "c.updated_at",
        created: "c.created_at",
      },
      "updated",
    );
    const rows = this.all(
      `SELECT c.* FROM crm_companies c WHERE ${clause} ORDER BY ${order}, c.name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      (page - 1) * limit,
    );
    return { items: rows.map((row) => this.withAttributes("organisation", rowToCompany(row))), total, page, limit, hasMore: page * limit < total };
  }

  getCompany(workspaceId: string, id: string, actor?: CrmActor): CrmCompanyDetail {
    this.ensureWorkspace(workspaceId);
    const row = isCrmId(id) ? this.companyRowVisible(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Company not found.");
    const permissions = actor ? this.effectivePermissions(workspaceId, actor).permissions : null;
    if (permissions && !crmHasPermission(permissions, "organisations.view")) {
      throw new CrmError(403, "You do not have permission for this action. Missing right: organisations.view.");
    }
    const can = (key: string) => !permissions || crmHasPermission(permissions, key);
    const relationVisible = (item: CrmRelation) => can(`${this.permissionEntityForRecord(item.recordType)}.view`) && can(`${this.permissionEntityForRecord(item.relatedType)}.view`);
    const company = rowToCompany(row);
    const contacts = can("persons.view")
      ? this.all(
          "SELECT * FROM crm_contacts WHERE company_id = ? AND deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') ORDER BY updated_at DESC LIMIT 200",
          company.id,
          workspaceId,
        ).map((row) => this.decorateContact(rowToContact(row)))
      : [];
    const dealRows = can("leads.view")
      ? this.all(
          "SELECT * FROM crm_deals WHERE workspace_id = ? AND company_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100",
          workspaceId,
          company.id,
        )
      : [];
    const notes = this.notesForRecord(workspaceId, "company", company.id);
    const activity = company.workspaceId === workspaceId ? this.auditFor(workspaceId, "company", company.id) : [];
    const relations = company.workspaceId === workspaceId ? this.relationsFor(workspaceId, "company", company.id).filter(relationVisible) : [];
    const timeline = this.timeline(workspaceId, "company", company.id, actor ?? { id: "system", role: "owner", kind: "person" });
    return { company: this.withAttributes("organisation", company), contacts, deals: this.decorateDeals(dealRows, workspaceId), notes, activity, relations, timeline };
  }

  saveCompany(
    workspaceId: string,
    id: string | null,
    payload: Record<string, unknown>,
    actor: CrmActor,
    options: { source?: string; allowDuplicate?: boolean } = {},
  ): CrmCompany {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, id ? "organisations.edit" : "organisations.create");
    this.ensureWorkspace(workspaceId, actor);
    if (actor.kind !== "person") {
      if (payload.scope !== undefined) throw new CrmError(403, "Agents and workers cannot change sharing scope.");
      if (payload.ownerId !== undefined) throw new CrmError(403, "Agents and workers cannot change owners.");
    }
    const existingRow = id ? this.companyRowHome(workspaceId, id) : null;
    if (id && !existingRow) throw new CrmError(404, "Company not found in this workspace.");
    const existing = existingRow ? rowToCompany(existingRow) : null;
    const incomingScope = payload.scope !== undefined ? payload.scope : existing?.scope ?? "workspace";
    if (existing && incomingScope !== existing.scope) requireAdmin(actor, "change sharing scope");
    else if (!existing && incomingScope === "organisation") requireAdmin(actor, "share companies with the organisation");
    const merged = {
      name: payload.name !== undefined ? payload.name : existing?.name ?? "",
      domain: payload.domain !== undefined ? payload.domain : existing?.domain ?? "",
      website: payload.website !== undefined ? payload.website : existing?.website ?? "",
      phone: payload.phone !== undefined ? payload.phone : existing?.phone ?? "",
      address: payload.address !== undefined ? payload.address : existing?.address ?? "",
      city: payload.city !== undefined ? payload.city : existing?.city ?? "",
      state: payload.state !== undefined ? payload.state : existing?.state ?? "",
      country: payload.country !== undefined ? payload.country : existing?.country ?? "",
      postcode: payload.postcode !== undefined ? payload.postcode : existing?.postcode ?? "",
      description: payload.description !== undefined ? payload.description : existing?.description ?? "",
      ownerId:
        payload.ownerId !== undefined
          ? payload.ownerId
          : existing?.ownerId ?? (actor.kind === "person" ? actor.id : null),
      tags: payload.tags !== undefined ? payload.tags : existing?.tags ?? [],
      scope: incomingScope,
    };
    const checked = validateCompanyInput(merged);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the company details.", checked.errors);
    const value = checked.value;
    const attributeChanges = this.prepareAttributes(workspaceId, "organisation", existingRow ? str(existingRow.id) : null, payload.attributes, actor);
    const scope: CrmScope = value.scope ?? existing?.scope ?? "workspace";
    if (value.domain && !options.allowDuplicate) {
      const duplicate = this.get(
        "SELECT id FROM crm_companies WHERE workspace_id = ? AND lower(domain) = ? AND deleted_at IS NULL AND id <> ?",
        workspaceId,
        value.domain,
        id ?? "",
      );
      if (duplicate) {
        throw new CrmError(409, "A company with this domain already exists in this workspace.", { domain: "This domain is already in use." });
      }
    }
    const at = this.now();
    const source = sourceOf(actor, options.source);
    const text = companySearchText(value);
    let companyId: string;
    if (existing) {
      companyId = existing.id;
      const scopeChanged = scope !== existing.scope;
      this.run(
        `UPDATE crm_companies SET scope = ?, name = ?, domain = ?, website = ?, phone = ?, address = ?, city = ?, state = ?, country = ?, postcode = ?, description = ?, owner_id = ?, tags = ?, search_text = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
        scope,
        value.name,
        value.domain,
        value.website,
        value.phone,
        value.address,
        value.city,
        value.state,
        value.country,
        value.postcode,
        value.description,
        value.ownerId,
        JSON.stringify(value.tags),
        text,
        actor.id,
        at,
        companyId,
      );
      this.audit(
        workspaceId,
        scopeChanged ? "scope" : "update",
        "company",
        companyId,
        actor,
        scopeChanged
          ? `Sharing: ${scope === "organisation" ? "organisation" : "workspace"}`
          : `Updated ${value.name}`,
      );
    } else {
      companyId = randomUUID();
      this.run(
        `INSERT INTO crm_companies (id, workspace_id, scope, name, domain, website, phone, address, city, state, country, postcode, description, owner_id, tags, source, search_text, created_by, updated_by, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        companyId,
        workspaceId,
        scope,
        value.name,
        value.domain,
        value.website,
        value.phone,
        value.address,
        value.city,
        value.state,
        value.country,
        value.postcode,
        value.description,
        value.ownerId,
        JSON.stringify(value.tags),
        source,
        text,
        actor.id,
        actor.id,
        at,
        at,
      );
      this.audit(workspaceId, "create", "company", companyId, actor, `Added ${value.name}`);
    }
    this.commitAttributes(workspaceId, "organisation", companyId, attributeChanges, actor, at, Boolean(existingRow));
    return this.withAttributes("organisation", rowToCompany(this.companyRowHome(workspaceId, companyId)!));
  }

  removeCompany(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requireAdmin(actor, "delete companies");
    const row = isCrmId(id) ? this.companyRowHome(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Company not found in this workspace.");
    const at = this.now();
    this.run("UPDATE crm_contacts SET company_id = NULL, updated_at = ?, revision = revision + 1 WHERE company_id = ? AND deleted_at IS NULL", at, id);
    this.run("UPDATE crm_deals SET company_id = NULL, updated_at = ? WHERE company_id = ? AND deleted_at IS NULL", at, id);
    this.run("UPDATE crm_notes SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE record_type = 'company' AND record_id = ? AND deleted_at IS NULL", at, at, id);
    this.run("UPDATE crm_companies SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, at, id);
    this.audit(workspaceId, "delete", "company", id, actor, `Deleted ${str(row.name)}`);
    return { ok: true };
  }

  private dealFilters(workspaceId: string, query: CrmListQuery): { where: string[]; params: SqlParam[] } {
    const where: string[] = ["d.deleted_at IS NULL", "d.workspace_id = ?"];
    const params: SqlParam[] = [workspaceId];
    if (query.pipelineId && isCrmId(query.pipelineId)) {
      where.push("d.pipeline_id = ?");
      params.push(query.pipelineId);
    }
    if (query.stageId && isCrmId(query.stageId)) {
      where.push("d.stage_id = ?");
      params.push(query.stageId);
    }
    if (query.contactId && isCrmId(query.contactId)) {
      where.push("d.contact_id = ?");
      params.push(query.contactId);
    }
    if (query.companyId && isCrmId(query.companyId)) {
      where.push("d.company_id = ?");
      params.push(query.companyId);
    }
    if (query.ownerId && isCrmId(query.ownerId)) {
      where.push("d.owner_id = ?");
      params.push(query.ownerId);
    }
    if (query.leadType) {
      where.push("lower(d.lead_type) = lower(?)");
      params.push(query.leadType.slice(0, 60));
    }
    if (query.source) {
      where.push("lower(d.source) = lower(?)");
      params.push(query.source.slice(0, 60));
    }
    if (query.outcome === "won" || query.outcome === "lost") {
      where.push("d.outcome = ?");
      params.push(query.outcome);
    } else if (query.outcome === "open") {
      where.push("(d.outcome = '' OR d.outcome IS NULL)");
    }
    if (query.tags) {
      const tags = query.tags.split(/[,;]/).map((tag) => tag.trim().toLowerCase()).filter(Boolean).slice(0, 10);
      for (const tag of tags) {
        where.push("lower(d.tags) LIKE ? ESCAPE '\\'");
        params.push(`%"${escapeLike(tag)}"%`);
      }
    }
    if (query.expectedCloseFrom && /^\d{4}-\d{2}-\d{2}$/.test(query.expectedCloseFrom)) {
      where.push("d.close_date IS NOT NULL AND d.close_date >= ?");
      params.push(query.expectedCloseFrom);
    }
    if (query.expectedCloseTo && /^\d{4}-\d{2}-\d{2}$/.test(query.expectedCloseTo)) {
      where.push("d.close_date IS NOT NULL AND d.close_date <= ?");
      params.push(query.expectedCloseTo);
    }
    const fromAt = query.createdFrom ? Date.parse(`${query.createdFrom}T00:00:00Z`) : NaN;
    if (Number.isFinite(fromAt)) {
      where.push("d.created_at >= ?");
      params.push(fromAt);
    }
    const toAt = query.createdTo ? Date.parse(`${query.createdTo}T23:59:59.999Z`) : NaN;
    if (Number.isFinite(toAt)) {
      where.push("d.created_at <= ?");
      params.push(toAt);
    }
    for (const term of searchTerms(query.q)) {
      where.push("d.search_text LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(term)}%`);
    }
    const rottenExpression = "(p.rotten_days > 0 AND COALESCE(d.outcome, '') = '' AND (? - COALESCE(d.last_activity_at, d.stage_entered_at, d.updated_at, d.created_at)) > p.rotten_days * 86400000)";
    if (query.rotten === "1" || query.rotten === "true" || query.rotten === "rotten") {
      where.push(rottenExpression);
      params.push(this.now());
    } else if (query.rotten === "0" || query.rotten === "false") {
      where.push(`NOT ${rottenExpression}`);
      params.push(this.now());
    }
    return { where, params };
  }

  listDeals(workspaceId: string, query: CrmListQuery = {}): CrmList<CrmDeal> {
    this.ensureWorkspace(workspaceId);
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const { where, params } = this.dealFilters(workspaceId, query);
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_deals d LEFT JOIN crm_pipelines p ON p.id = d.pipeline_id WHERE ${clause}`, ...params)?.n);
    const order = listOrder(
      query,
      {
        title: "d.title COLLATE NOCASE",
        amount: "COALESCE(d.amount, 0)",
        closeDate: "COALESCE(d.close_date, '')",
        stage: "COALESCE((SELECT s.name FROM crm_stages s WHERE s.id = d.stage_id), '')",
        owner: "COALESCE(d.owner_id, '')",
        source: "d.source COLLATE NOCASE",
        leadType: "d.lead_type COLLATE NOCASE",
        tags: "d.tags COLLATE NOCASE",
        outcome: "d.outcome",
        updated: "d.updated_at",
        created: "d.created_at",
      },
      "updated",
    );
    const rows = this.all(
      `SELECT d.* FROM crm_deals d LEFT JOIN crm_pipelines p ON p.id = d.pipeline_id WHERE ${clause} ORDER BY ${order}, d.title COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      (page - 1) * limit,
    );
    return { items: this.decorateDeals(rows, workspaceId), total, page, limit, hasMore: page * limit < total };
  }

  board(workspaceId: string, query: CrmListQuery = {}): CrmBoard {
    this.ensureWorkspace(workspaceId);
    const pipeline = query.pipelineId ? this.requirePipeline(workspaceId, query.pipelineId) : this.defaultPipeline(workspaceId);
    const terms = searchTerms(query.q);
    const params: SqlParam[] = [workspaceId, pipeline.id];
    let searchSql = "";
    for (const term of terms) {
      searchSql += " AND d.search_text LIKE ? ESCAPE '\\'";
      params.push(`%${escapeLike(term)}%`);
    }
    const { where, params: filterParams } = this.dealFilters(workspaceId, { ...query, pipelineId: pipeline.id });
    const clause = `${where.join(" AND ")}${searchSql}`;
    const boardParams = [...filterParams, ...params.slice(2)];
    let totalAmount = 0;
    const stages = pipeline.stages.map((stage) => {
      const aggregate = this.get(
        `SELECT COUNT(*) AS n, COALESCE(SUM(d.amount), 0) AS total FROM crm_deals d LEFT JOIN crm_pipelines p ON p.id = d.pipeline_id WHERE ${clause} AND d.stage_id = ?`,
        ...boardParams,
        stage.id,
      );
      const count = num(aggregate?.n);
      const stageTotal = num(aggregate?.total);
      totalAmount += stageTotal;
      const rows = this.all(
        `SELECT d.* FROM crm_deals d LEFT JOIN crm_pipelines p ON p.id = d.pipeline_id WHERE ${clause} AND d.stage_id = ?
         ORDER BY d.updated_at DESC LIMIT 10`,
        ...boardParams,
        stage.id,
      );
      return {
        stageId: stage.id,
        name: stage.name,
        position: stage.position,
        count,
        totalAmount: stageTotal,
        deals: this.decorateDeals(rows, workspaceId),
        hasMore: count > rows.length,
      };
    });
    return { pipeline, stages, totalAmount };
  }

  getDeal(workspaceId: string, id: string, actor?: CrmActor): CrmDealDetail {
    this.ensureWorkspace(workspaceId);
    const row = isCrmId(id) ? this.dealRowHome(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Deal not found.");
    const permissions = actor ? this.effectivePermissions(workspaceId, actor).permissions : null;
    if (permissions && !crmHasPermission(permissions, "leads.view")) {
      throw new CrmError(403, "You do not have permission for this action. Missing right: leads.view.");
    }
    const can = (key: string) => !permissions || crmHasPermission(permissions, key);
    const deal = this.withAttributes("lead", this.decorateDeal(rowToDeal(row)));
    const contactRow = deal.contactId && can("persons.view") ? this.contactRowVisible(workspaceId, deal.contactId) : null;
    const companyRow = deal.companyId && can("organisations.view") ? this.companyRowVisible(workspaceId, deal.companyId) : null;
    const pipeline = this.pipelineOf(workspaceId, deal.pipelineId);
    return {
      deal,
      contact: contactRow ? this.decorateContact(rowToContact(contactRow)) : null,
      company: companyRow ? rowToCompany(companyRow) : null,
      pipeline,
      notes: this.notesForRecord(workspaceId, "deal", deal.id),
      activity: this.auditFor(workspaceId, "deal", deal.id),
      history: this.dealHistory(workspaceId, deal.id),
      timeline: this.timeline(workspaceId, "deal", deal.id, actor ?? { id: "system", role: "owner", kind: "person" }),
    };
  }

  private saveDealProducts(workspaceId: string, dealId: string, products: CrmLeadProduct[], at: number): void {
    this.run("DELETE FROM crm_deal_products WHERE workspace_id = ? AND deal_id = ?", workspaceId, dealId);
    for (const product of products) {
      this.run(
        "INSERT INTO crm_deal_products (id, workspace_id, deal_id, product_id, name, quantity, price, currency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        randomUUID(),
        workspaceId,
        dealId,
        product.productId ?? "",
        product.name,
        product.quantity,
        product.price,
        product.currency,
        at,
      );
    }
  }

  saveDeal(
    workspaceId: string,
    id: string | null,
    payload: Record<string, unknown>,
    actor: CrmActor,
    options: { source?: string } = {},
  ): CrmDeal {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, id ? "leads.edit" : "leads.create");
    this.ensureWorkspace(workspaceId, actor);
    if (actor.kind !== "person" && payload.ownerId !== undefined) {
      throw new CrmError(403, "Agents and workers cannot change deal owners.");
    }
    const existingRow = id ? this.dealRowHome(workspaceId, id) : null;
    if (id && !existingRow) throw new CrmError(404, "Deal not found in this workspace.");
    const existing = existingRow ? this.decorateDeal(rowToDeal(existingRow)) : null;
    const fallbackPipeline = this.defaultPipeline(workspaceId);
    const pipelineId =
      typeof payload.pipelineId === "string" && payload.pipelineId
        ? payload.pipelineId
        : existing?.pipelineId ?? fallbackPipeline.id;
    const pipeline = this.requirePipeline(workspaceId, pipelineId);
    const stageId =
      typeof payload.stageId === "string" && payload.stageId
        ? payload.stageId
        : existing && existing.pipelineId === pipeline.id
          ? existing.stageId
          : pipeline.stages[0]?.id ?? "";
    const existingOwner =
      payload.ownerId !== undefined
        ? payload.ownerId
        : existing?.ownerId ?? (actor.kind === "person" ? actor.id : null);
    const merged = {
      title: payload.title !== undefined ? payload.title : existing?.title ?? "",
      amount:
        payload.amount !== undefined
          ? payload.amount
          : existing?.amount !== null && existing?.amount !== undefined
            ? formatMinorInput(existing.amount)
            : null,
      currency: payload.currency !== undefined ? payload.currency : existing?.currency ?? CRM_DEFAULT_CURRENCY,
      closeDate: payload.closeDate !== undefined ? payload.closeDate : existing?.closeDate ?? null,
      contactId: payload.contactId !== undefined ? payload.contactId : existing?.contactId ?? null,
      companyId: payload.companyId !== undefined ? payload.companyId : existing?.companyId ?? null,
      ownerId: existingOwner,
      pipelineId,
      stageId,
      description: payload.description !== undefined ? payload.description : existing?.description ?? "",
      leadType: payload.leadType !== undefined ? payload.leadType : payload.type !== undefined ? payload.type : existing?.leadType ?? "",
      source: payload.source !== undefined ? payload.source : existing?.source === "person" ? "" : existing?.source ?? "",
      tags: payload.tags !== undefined ? payload.tags : existing?.tags ?? [],
      products: payload.products !== undefined ? payload.products : existing?.products ?? [],
    };
    const checked = validateDealInput(merged);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the deal details.", checked.errors);
    const value = checked.value;
    const attributeChanges = this.prepareAttributes(workspaceId, "lead", existingRow ? str(existingRow.id) : null, payload.attributes, actor);
    const stage = this.requireStageInPipeline(pipeline, value.stageId);
    if (value.contactId && !this.contactRowVisible(workspaceId, value.contactId)) {
      throw new CrmError(400, "Choose a contact in this workspace.", { contactId: "Contact not found." });
    }
    if (value.companyId && !this.companyRowVisible(workspaceId, value.companyId)) {
      throw new CrmError(400, "Choose a company in this workspace.", { companyId: "Company not found." });
    }
    const at = this.now();
    const reasonInput = payload.wonLostReason !== undefined ? payload.wonLostReason : payload.reason;
    const outcome = this.transitionDealOutcome(existing, pipeline, stage, reasonInput, actor, at);
    const source = value.source || (existing && existing.source !== "person" ? existing.source : sourceOf(actor, options.source));
    let dealId: string;
    if (existing) {
      dealId = existing.id;
      const oldStageName = this.stageName(existing.stageId) || "Previous";
      this.run(
        `UPDATE crm_deals SET title = ?, amount = ?, currency = ?, close_date = ?, contact_id = ?, company_id = ?, owner_id = ?, pipeline_id = ?, stage_id = ?, source = ?, description = ?, lead_type = ?, outcome = ?, won_lost_reason = ?, closed_at = ?, tags = ?, stage_entered_at = ?, search_text = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
        value.title,
        value.amount,
        value.currency,
        value.closeDate,
        value.contactId,
        value.companyId,
        value.ownerId,
        value.pipelineId,
        value.stageId,
        source,
        value.description,
        value.leadType,
        outcome.outcome,
        outcome.wonLostReason,
        outcome.closedAt,
        JSON.stringify(value.tags),
        outcome.stageEnteredAt,
        dealSearchText({ title: value.title, currency: value.currency, source, tags: value.tags, leadType: value.leadType, description: value.description, products: value.products }),
        actor.id,
        at,
        dealId,
      );
      this.saveDealProducts(workspaceId, dealId, value.products, at);
      if (existing.stageId !== value.stageId || existing.pipelineId !== value.pipelineId) {
        this.run("UPDATE crm_deals SET last_activity_at = ? WHERE id = ?", at, dealId);
        const newStageName = stage.name;
        this.recordDealHistory(workspaceId, dealId, "stage", oldStageName, newStageName, actor);
        this.audit(workspaceId, "stage_move", "deal", dealId, actor, `${oldStageName} → ${newStageName}`);
      } else {
        this.audit(workspaceId, "update", "deal", dealId, actor, `Updated ${value.title}`);
      }
      if ((existing.ownerId ?? "") !== (value.ownerId ?? "")) {
        this.recordDealHistory(workspaceId, dealId, "owner", existing.ownerId ?? "", value.ownerId ?? "", actor);
        if (value.ownerId && value.ownerId !== actor.id) {
          this.notify(workspaceId, value.ownerId, { kind: "lead_assigned", recordType: "deal", recordId: dealId, title: `Lead assigned: ${value.title}`, body: `Assigned by ${actor.name || actor.id}` });
        }
      }
      if ((existing.amount ?? null) !== (value.amount ?? null) || existing.currency !== value.currency) {
        this.recordDealHistory(workspaceId, dealId, "value", this.formatDealValue(existing.amount, existing.currency), this.formatDealValue(value.amount, value.currency), actor);
      }
      const beforeOutcome = existing.outcome || "";
      if (outcome.reopen) {
        this.recordDealHistory(workspaceId, dealId, "reopen", beforeOutcome, "open", actor, outcome.wonLostReason);
        this.audit(workspaceId, "lead_reopen", "deal", dealId, actor, "Reopened lead");
      } else if (outcome.outcome && beforeOutcome !== outcome.outcome) {
        this.recordDealHistory(workspaceId, dealId, "outcome", beforeOutcome || "open", outcome.outcome, actor, outcome.wonLostReason);
        this.audit(workspaceId, outcome.outcome === "won" ? "lead_won" : "lead_lost", "deal", dealId, actor, outcome.wonLostReason);
      } else if (outcome.changed && outcome.outcome) {
        this.recordDealHistory(workspaceId, dealId, "outcome", beforeOutcome || "open", outcome.outcome, actor, outcome.wonLostReason);
      }
    } else {
      dealId = randomUUID();
      const initialOutcome = outcome.outcome;
      this.run(
        `INSERT INTO crm_deals (id, workspace_id, title, amount, currency, close_date, contact_id, company_id, owner_id, pipeline_id, stage_id, source, description, lead_type, outcome, won_lost_reason, closed_at, tags, stage_entered_at, last_activity_at, search_text, created_by, updated_by, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        dealId,
        workspaceId,
        value.title,
        value.amount,
        value.currency,
        value.closeDate,
        value.contactId,
        value.companyId,
        value.ownerId,
        value.pipelineId,
        value.stageId,
        source,
        value.description,
        value.leadType,
        initialOutcome,
        outcome.wonLostReason,
        outcome.closedAt,
        JSON.stringify(value.tags),
        at,
        at,
        dealSearchText({ title: value.title, currency: value.currency, source, tags: value.tags, leadType: value.leadType, description: value.description, products: value.products }),
        actor.id,
        actor.id,
        at,
        at,
      );
      this.saveDealProducts(workspaceId, dealId, value.products, at);
      this.recordDealHistory(workspaceId, dealId, "created", "", value.title, actor);
      if (value.ownerId) this.recordDealHistory(workspaceId, dealId, "owner", "", value.ownerId, actor);
      if (value.amount !== null) this.recordDealHistory(workspaceId, dealId, "value", "", this.formatDealValue(value.amount, value.currency), actor);
      if (initialOutcome) this.recordDealHistory(workspaceId, dealId, "outcome", "open", initialOutcome, actor, outcome.wonLostReason);
      this.audit(workspaceId, "create", "deal", dealId, actor, `Added ${value.title}`);
    }
    this.commitAttributes(workspaceId, "lead", dealId, attributeChanges, actor, at, Boolean(existingRow));
    const savedDeal = this.withAttributes("lead", this.decorateDeal(rowToDeal(this.dealRowHome(workspaceId, dealId)!)));
    const record = this.dealWebhookRecord(workspaceId, savedDeal);
    if (!existing) {
      this.emitWebhookEvent(workspaceId, "lead.created", record);
      this.emitCrmTrigger(workspaceId, "crm.lead.created", `lead.created:${savedDeal.id}`, this.dealTriggerPayload(savedDeal, {
        source: savedDeal.source,
        amount: savedDeal.amount,
        currency: savedDeal.currency,
        createdAt: savedDeal.createdAt,
      }));
      if (savedDeal.outcome === "won" || savedDeal.outcome === "lost") {
        this.emitDealOutcomeTrigger(workspaceId, savedDeal);
      }
    } else {
      this.emitWebhookEvent(workspaceId, "lead.updated", record);
      if (existing.stageId !== savedDeal.stageId || existing.pipelineId !== savedDeal.pipelineId) {
        this.emitWebhookEvent(workspaceId, "lead.stage_moved", record);
        this.emitCrmTrigger(workspaceId, "crm.lead.stage_moved", `lead.stage_moved:${savedDeal.id}:${savedDeal.revision}`, this.stageMovedPayload(savedDeal, {
          pipelineId: existing.pipelineId,
          stageId: existing.stageId,
          stageName: this.stageName(existing.stageId),
        }, this.stageName(savedDeal.stageId)));
      }
      if ((existing.outcome || "") !== savedDeal.outcome) {
        if (savedDeal.outcome === "won") this.emitWebhookEvent(workspaceId, "lead.won", record);
        if (savedDeal.outcome === "lost") this.emitWebhookEvent(workspaceId, "lead.lost", record);
        if (savedDeal.outcome === "won" || savedDeal.outcome === "lost") this.emitDealOutcomeTrigger(workspaceId, savedDeal);
      }
    }
    return savedDeal;
  }

  moveDealStage(workspaceId: string, dealId: string, input: CrmStageInput, actor: CrmActor): CrmDeal {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, "leads.edit");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(dealId) ? this.dealRowHome(workspaceId, dealId) : null;
    if (!row) throw new CrmError(404, "Deal not found in this workspace.");
    const existing = this.decorateDeal(rowToDeal(row));
    const pipelineId = input.pipelineId || existing.pipelineId;
    const pipeline = this.requirePipeline(workspaceId, pipelineId);
    const stageId = typeof input.stageId === "string" ? input.stageId : "";
    if (!isCrmId(stageId)) throw new CrmError(400, "Choose a stage.", { stageId: "Choose a stage." });
    const stage = this.requireStageInPipeline(pipeline, stageId);
    if (existing.pipelineId === pipeline.id && existing.stageId === stage.id) return existing;
    const oldName = this.stageName(existing.stageId) || "Previous";
    const at = this.now();
    const outcome = this.transitionDealOutcome(existing, pipeline, stage, input.wonLostReason, actor, at);
    const beforeOutcome = existing.outcome || "";
    this.run(
      "UPDATE crm_deals SET pipeline_id = ?, stage_id = ?, outcome = ?, won_lost_reason = ?, closed_at = ?, stage_entered_at = ?, last_activity_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
      pipeline.id,
      stage.id,
      outcome.outcome,
      outcome.wonLostReason,
      outcome.closedAt,
      outcome.stageEnteredAt,
      at,
      actor.id,
      at,
      existing.id,
    );
    this.recordDealHistory(workspaceId, existing.id, "stage", oldName, stage.name, actor, outcome.wonLostReason);
    this.audit(workspaceId, "stage_move", "deal", existing.id, actor, `${oldName} → ${stage.name}`);
    if (outcome.reopen) {
      this.recordDealHistory(workspaceId, existing.id, "reopen", beforeOutcome, "open", actor, outcome.wonLostReason);
      this.audit(workspaceId, "lead_reopen", "deal", existing.id, actor, "Reopened lead");
    } else if (outcome.outcome) {
      this.recordDealHistory(workspaceId, existing.id, "outcome", beforeOutcome || "open", outcome.outcome, actor, outcome.wonLostReason);
      this.audit(workspaceId, outcome.outcome === "won" ? "lead_won" : "lead_lost", "deal", existing.id, actor, outcome.wonLostReason);
    }
    if (existing.ownerId && existing.ownerId !== actor.id) {
      this.notify(workspaceId, existing.ownerId, {
        kind: "deal_stage",
        recordType: "deal",
        recordId: existing.id,
        title: `Deal moved: ${existing.title}`,
        body: `${oldName} → ${stage.name}`,
      });
    }
    const movedDeal = this.decorateDeal(rowToDeal(this.dealRowHome(workspaceId, existing.id)!));
    const movedRecord = this.dealWebhookRecord(workspaceId, movedDeal);
    this.emitWebhookEvent(workspaceId, "lead.stage_moved", movedRecord);
    this.emitCrmTrigger(workspaceId, "crm.lead.stage_moved", `lead.stage_moved:${movedDeal.id}:${movedDeal.revision}`, this.stageMovedPayload(movedDeal, {
      pipelineId: existing.pipelineId,
      stageId: existing.stageId,
      stageName: this.stageName(existing.stageId),
    }, stage.name));
    if ((existing.outcome || "") !== movedDeal.outcome) {
      if (movedDeal.outcome === "won") this.emitWebhookEvent(workspaceId, "lead.won", movedRecord);
      if (movedDeal.outcome === "lost") this.emitWebhookEvent(workspaceId, "lead.lost", movedRecord);
      if (movedDeal.outcome === "won" || movedDeal.outcome === "lost") this.emitDealOutcomeTrigger(workspaceId, movedDeal);
    }
    return movedDeal;
  }

  removeDeal(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requireAdmin(actor, "delete deals");
    const row = isCrmId(id) ? this.dealRowHome(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Deal not found in this workspace.");
    const at = this.now();
    this.run("UPDATE crm_notes SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE record_type = 'deal' AND record_id = ? AND deleted_at IS NULL", at, at, id);
    this.run("DELETE FROM crm_deal_products WHERE workspace_id = ? AND deal_id = ?", workspaceId, id);
    this.run("UPDATE crm_deals SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, at, id);
    this.audit(workspaceId, "delete", "deal", id, actor, `Deleted ${str(row.title)}`);
    return { ok: true };
  }

  private productRow(workspaceId: string, id: string): Row | null {
    return this.get(
      "SELECT * FROM crm_products WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
      id,
      workspaceId,
    ) ?? null;
  }

  private productStock(workspaceId: string, productId: string): CrmProductStock[] {
    return this.all(
      `SELECT i.warehouse_id, i.location_id, i.quantity, w.name AS warehouse_name, COALESCE(l.name, '') AS location_name
       FROM crm_inventory i
       JOIN crm_warehouses w ON w.id = i.warehouse_id AND w.workspace_id = i.workspace_id AND w.deleted_at IS NULL
       LEFT JOIN crm_locations l ON l.id = i.location_id AND l.workspace_id = i.workspace_id
       WHERE i.workspace_id = ? AND i.product_id = ? AND i.quantity > 0
       ORDER BY w.name COLLATE NOCASE, l.name COLLATE NOCASE`,
      workspaceId,
      productId,
    ).map((row) => ({
      warehouseId: str(row.warehouse_id),
      warehouseName: str(row.warehouse_name),
      locationId: str(row.location_id),
      locationName: str(row.location_name),
      quantity: num(row.quantity),
    }));
  }

  private decorateProduct(row: Row): CrmProduct {
    return rowToProduct(row, this.productStock(str(row.workspace_id), str(row.id)));
  }

  listProducts(workspaceId: string, query: CrmListQuery = {}, actor?: CrmActor): CrmList<CrmProduct> {
    if (actor) requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const where: string[] = ["p.deleted_at IS NULL", "p.workspace_id = ?"];
    const params: SqlParam[] = [workspaceId];
    const status = String(query.status ?? "").toLowerCase();
    if (status === "active" || status === "1" || status === "true") {
      where.push("p.active = 1");
    } else if (status === "inactive" || status === "archived" || status === "0" || status === "false") {
      where.push("p.active = 0");
    }
    if (query.ownerId && isCrmId(query.ownerId)) {
      where.push("p.owner_id = ?");
      params.push(query.ownerId);
    }
    if (query.tags) {
      for (const tag of query.tags.split(/[,;]/).map((item) => item.trim().toLowerCase()).filter(Boolean).slice(0, 10)) {
        where.push("lower(p.tags) LIKE ? ESCAPE '\\'");
        params.push(`%\"${escapeLike(tag)}\"%`);
      }
    }
    for (const term of searchTerms(query.q)) {
      const pattern = `%${escapeLike(term)}%`;
      where.push("(lower(p.name) LIKE ? ESCAPE '\\' OR lower(p.sku) LIKE ? ESCAPE '\\' OR lower(p.description) LIKE ? ESCAPE '\\' OR lower(p.tags) LIKE ? ESCAPE '\\')");
      params.push(pattern, pattern, pattern, pattern);
    }
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_products p WHERE ${clause}`, ...params)?.n);
    const order = listOrder(
      query,
      {
        name: "p.name COLLATE NOCASE",
        sku: "p.sku COLLATE NOCASE",
        price: "p.price",
        quantity: "COALESCE((SELECT SUM(i.quantity) FROM crm_inventory i WHERE i.workspace_id = p.workspace_id AND i.product_id = p.id), 0)",
        active: "p.active",
        updated: "p.updated_at",
        created: "p.created_at",
      },
      "updated",
    );
    const rows = this.all(
      `SELECT p.* FROM crm_products p WHERE ${clause} ORDER BY ${order}, p.name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      (page - 1) * limit,
    );
    return { items: rows.map((row) => this.withAttributes("product", this.decorateProduct(row))), total, page, limit, hasMore: page * limit < total };
  }

  getProduct(workspaceId: string, id: string, actor: CrmActor): CrmProduct {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.productRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Product not found in this workspace.");
    return this.withAttributes("product", this.decorateProduct(row));
  }

  saveProduct(workspaceId: string, id: string | null, payload: Record<string, unknown>, actor: CrmActor): CrmProduct {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, id ? "products.edit" : "products.create");
    this.ensureWorkspace(workspaceId, actor);
    if (actor.kind !== "person" && payload.ownerId !== undefined) {
      throw new CrmError(403, "Agents and workers cannot change product owners.");
    }
    const existingRow = id ? this.productRow(workspaceId, id) : null;
    if (id && !existingRow) throw new CrmError(404, "Product not found in this workspace.");
    const existing = existingRow ? this.decorateProduct(existingRow) : null;
    const merged = {
      name: payload.name !== undefined ? payload.name : existing?.name ?? "",
      sku: payload.sku !== undefined ? payload.sku : existing?.sku ?? "",
      description: payload.description !== undefined ? payload.description : existing?.description ?? "",
      price: payload.price !== undefined ? payload.price : existing ? formatMinorInput(existing.price) : 0,
      currency: payload.currency !== undefined ? payload.currency : existing?.currency ?? CRM_DEFAULT_CURRENCY,
      active: payload.active !== undefined ? payload.active : existing?.active ?? true,
      ownerId: payload.ownerId !== undefined ? payload.ownerId : existing?.ownerId ?? (actor.kind === "person" ? actor.id : null),
      tags: payload.tags !== undefined ? payload.tags : existing?.tags ?? [],
      stock: payload.stock !== undefined
        ? payload.stock
        : existing?.stock.map((entry) => ({ warehouseId: entry.warehouseId, locationId: entry.locationId, quantity: entry.quantity })) ?? [],
    };
    const checked = validateProductInput(merged);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the product details.", checked.errors);
    const value = checked.value;
    const attributeChanges = this.prepareAttributes(workspaceId, "product", existingRow ? str(existingRow.id) : null, payload.attributes, actor);
    for (const row of value.stock) {
      const warehouse = this.get("SELECT id FROM crm_warehouses WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", row.warehouseId, workspaceId);
      if (!warehouse) throw new CrmError(400, "Choose a warehouse in this workspace.", { stock: "Warehouse not found." });
      if (row.locationId) {
        const location = this.get(
          "SELECT id FROM crm_locations WHERE id = ? AND workspace_id = ? AND warehouse_id = ? AND deleted_at IS NULL",
          row.locationId,
          workspaceId,
          row.warehouseId,
        );
        if (!location) throw new CrmError(400, "Choose a location in that warehouse.", { stock: "Location not found." });
      }
    }
    const at = this.now();
    let productId: string;
    if (existing) {
      productId = existing.id;
      this.run(
        `UPDATE crm_products SET name = ?, sku = ?, description = ?, price = ?, currency = ?, active = ?, owner_id = ?, tags = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND workspace_id = ?`,
        value.name,
        value.sku,
        value.description,
        value.price,
        value.currency,
        value.active ? 1 : 0,
        value.ownerId,
        JSON.stringify(value.tags),
        actor.id,
        at,
        productId,
        workspaceId,
      );
      this.audit(workspaceId, "update", "product", productId, actor, `Updated ${value.name}`);
    } else {
      productId = randomUUID();
      this.run(
        `INSERT INTO crm_products (id, workspace_id, name, sku, description, price, currency, active, owner_id, tags, created_by, updated_by, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        productId,
        workspaceId,
        value.name,
        value.sku,
        value.description,
        value.price,
        value.currency,
        value.active ? 1 : 0,
        value.ownerId,
        JSON.stringify(value.tags),
        actor.id,
        actor.id,
        at,
        at,
      );
      this.audit(workspaceId, "create", "product", productId, actor, `Added ${value.name}`);
    }
    this.run("DELETE FROM crm_inventory WHERE workspace_id = ? AND product_id = ?", workspaceId, productId);
    for (const row of value.stock) {
      if (row.quantity <= 0) continue;
      this.run(
        "INSERT INTO crm_inventory (id, workspace_id, warehouse_id, location_id, product_id, quantity, reserved, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
        randomUUID(),
        workspaceId,
        row.warehouseId,
        row.locationId,
        productId,
        row.quantity,
        at,
      );
    }
    this.commitAttributes(workspaceId, "product", productId, attributeChanges, actor, at, Boolean(existingRow));
    return this.withAttributes("product", this.decorateProduct(this.productRow(workspaceId, productId)!));
  }

  removeProduct(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requireAdmin(actor, "archive products");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.productRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Product not found in this workspace.");
    const at = this.now();
    this.run("UPDATE crm_products SET deleted_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND workspace_id = ?", at, actor.id, at, id, workspaceId);
    this.audit(workspaceId, "archive", "product", id, actor, `Archived ${str(row.name)}`);
    return { ok: true };
  }

  private warehouseRow(workspaceId: string, id: string): Row | null {
    return this.get(
      "SELECT * FROM crm_warehouses WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
      id,
      workspaceId,
    ) ?? null;
  }

  private warehouseStock(workspaceId: string, warehouseId: string): CrmWarehouseStock[] {
    return this.all(
      `SELECT i.product_id, i.location_id, i.quantity, p.name AS product_name, p.sku, COALESCE(l.name, '') AS location_name
       FROM crm_inventory i
       JOIN crm_products p ON p.id = i.product_id AND p.workspace_id = i.workspace_id AND p.deleted_at IS NULL
       LEFT JOIN crm_locations l ON l.id = i.location_id AND l.workspace_id = i.workspace_id
       WHERE i.workspace_id = ? AND i.warehouse_id = ? AND i.quantity > 0
       ORDER BY p.name COLLATE NOCASE, l.name COLLATE NOCASE`,
      workspaceId,
      warehouseId,
    ).map((row) => ({
      productId: str(row.product_id),
      productName: str(row.product_name),
      sku: str(row.sku),
      quantity: num(row.quantity),
      locationId: str(row.location_id),
      locationName: str(row.location_name),
    }));
  }

  private decorateWarehouse(row: Row): CrmWarehouse {
    const id = str(row.id);
    const workspaceId = str(row.workspace_id);
    const locations = this.all(
      "SELECT * FROM crm_locations WHERE workspace_id = ? AND warehouse_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE, created_at",
      workspaceId,
      id,
    ).map(rowToLocation);
    return rowToWarehouse(row, locations, this.warehouseStock(workspaceId, id));
  }

  listWarehouses(workspaceId: string, query: CrmListQuery = {}, actor?: CrmActor): CrmList<CrmWarehouse> {
    if (actor) requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const where: string[] = ["w.deleted_at IS NULL", "w.workspace_id = ?"];
    const params: SqlParam[] = [workspaceId];
    const status = String(query.status ?? "").toLowerCase();
    if (status === "active" || status === "1" || status === "true") where.push("w.active = 1");
    else if (status === "inactive" || status === "archived" || status === "0" || status === "false") where.push("w.active = 0");
    for (const term of searchTerms(query.q)) {
      const pattern = `%${escapeLike(term)}%`;
      where.push("(lower(w.name) LIKE ? ESCAPE '\\' OR lower(w.description) LIKE ? ESCAPE '\\' OR lower(w.address) LIKE ? ESCAPE '\\' OR lower(w.contact_name) LIKE ? ESCAPE '\\')");
      params.push(pattern, pattern, pattern, pattern);
    }
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_warehouses w WHERE ${clause}`, ...params)?.n);
    const order = listOrder(query, { name: "w.name COLLATE NOCASE", active: "w.active", updated: "w.updated_at", created: "w.created_at" }, "updated");
    const rows = this.all(
      `SELECT w.* FROM crm_warehouses w WHERE ${clause} ORDER BY ${order}, w.name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      (page - 1) * limit,
    );
    return { items: rows.map((row) => this.decorateWarehouse(row)), total, page, limit, hasMore: page * limit < total };
  }

  getWarehouse(workspaceId: string, id: string, actor: CrmActor): CrmWarehouse {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.warehouseRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Warehouse not found in this workspace.");
    return this.decorateWarehouse(row);
  }

  saveWarehouse(workspaceId: string, id: string | null, payload: Record<string, unknown>, actor: CrmActor): CrmWarehouse {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, id ? "warehouses.edit" : "warehouses.create");
    this.ensureWorkspace(workspaceId, actor);
    const existingRow = id ? this.warehouseRow(workspaceId, id) : null;
    if (id && !existingRow) throw new CrmError(404, "Warehouse not found in this workspace.");
    const existing = existingRow ? this.decorateWarehouse(existingRow) : null;
    const merged = {
      name: payload.name !== undefined ? payload.name : existing?.name ?? "",
      description: payload.description !== undefined ? payload.description : existing?.description ?? "",
      address: payload.address !== undefined ? payload.address : existing?.address ?? "",
      city: payload.city !== undefined ? payload.city : existing?.city ?? "",
      state: payload.state !== undefined ? payload.state : existing?.state ?? "",
      country: payload.country !== undefined ? payload.country : existing?.country ?? "",
      postcode: payload.postcode !== undefined ? payload.postcode : existing?.postcode ?? "",
      contactName: payload.contactName !== undefined ? payload.contactName : existing?.contactName ?? "",
      contactEmail: payload.contactEmail !== undefined ? payload.contactEmail : existing?.contactEmail ?? "",
      contactPhone: payload.contactPhone !== undefined ? payload.contactPhone : existing?.contactPhone ?? "",
      active: payload.active !== undefined ? payload.active : existing?.active ?? true,
      locations: payload.locations !== undefined
        ? payload.locations
        : existing?.locations.map((location) => ({ id: location.id, name: location.name, description: location.description })) ?? [],
    };
    const checked = validateWarehouseInput(merged);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the warehouse details.", checked.errors);
    const value = checked.value;
    const existingLocations = new Map((existing?.locations ?? []).map((location) => [location.id, location]));
    for (const location of value.locations) {
      if (location.id && !existingLocations.has(location.id)) {
        throw new CrmError(400, "Choose a location in this warehouse.", { locations: "Location not found in this warehouse." });
      }
    }
    const keepIds = new Set(value.locations.map((location) => location.id).filter((locationId): locationId is string => !!locationId));
    for (const location of existing?.locations ?? []) {
      if (keepIds.has(location.id)) continue;
      const stock = num(this.get(
        "SELECT COALESCE(SUM(quantity), 0) AS n FROM crm_inventory WHERE workspace_id = ? AND location_id = ? AND quantity > 0",
        workspaceId,
        location.id,
      )?.n);
      if (stock > 0) {
        throw new CrmError(409, "Move stock before removing this location.", { locations: "This location still has stock." });
      }
    }
    const at = this.now();
    let warehouseId: string;
    if (existing) {
      warehouseId = existing.id;
      this.run(
        `UPDATE crm_warehouses SET name = ?, description = ?, address = ?, city = ?, state = ?, country = ?, postcode = ?, contact_name = ?, contact_email = ?, contact_phone = ?, active = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND workspace_id = ?`,
        value.name,
        value.description,
        value.address,
        value.city,
        value.state,
        value.country,
        value.postcode,
        value.contactName,
        value.contactEmail,
        value.contactPhone,
        value.active ? 1 : 0,
        actor.id,
        at,
        warehouseId,
        workspaceId,
      );
    } else {
      warehouseId = randomUUID();
      this.run(
        `INSERT INTO crm_warehouses (id, workspace_id, name, description, address, city, state, country, postcode, contact_name, contact_email, contact_phone, active, created_by, updated_by, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        warehouseId,
        workspaceId,
        value.name,
        value.description,
        value.address,
        value.city,
        value.state,
        value.country,
        value.postcode,
        value.contactName,
        value.contactEmail,
        value.contactPhone,
        value.active ? 1 : 0,
        actor.id,
        actor.id,
        at,
        at,
      );
      this.audit(workspaceId, "create", "warehouse", warehouseId, actor, `Added ${value.name}`);
    }
    for (const location of existing?.locations ?? []) {
      if (keepIds.has(location.id)) continue;
      this.run("UPDATE crm_locations SET deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?", at, at, location.id, workspaceId);
    }
    for (const location of value.locations) {
      if (location.id) {
        this.run(
          "UPDATE crm_locations SET warehouse_id = ?, name = ?, description = ?, updated_at = ?, deleted_at = NULL WHERE id = ? AND workspace_id = ? AND warehouse_id = ?",
          warehouseId,
          location.name,
          location.description,
          at,
          location.id,
          workspaceId,
          warehouseId,
        );
      } else {
        this.run(
          "INSERT INTO crm_locations (id, workspace_id, warehouse_id, name, description, address, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, '', ?, ?, NULL)",
          randomUUID(),
          workspaceId,
          warehouseId,
          location.name,
          location.description,
          at,
          at,
        );
      }
    }
    if (existing) this.audit(workspaceId, "update", "warehouse", warehouseId, actor, `Updated ${value.name}`);
    return this.decorateWarehouse(this.warehouseRow(workspaceId, warehouseId)!);
  }

  removeWarehouse(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requireAdmin(actor, "archive warehouses");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.warehouseRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Warehouse not found in this workspace.");
    const stock = num(this.get(
      "SELECT COALESCE(SUM(quantity), 0) AS n FROM crm_inventory WHERE workspace_id = ? AND warehouse_id = ? AND quantity > 0",
      workspaceId,
      id,
    )?.n);
    if (stock > 0) throw new CrmError(409, "Move stock before archiving this warehouse.");
    const at = this.now();
    this.run("UPDATE crm_warehouses SET deleted_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND workspace_id = ?", at, actor.id, at, id, workspaceId);
    this.run("UPDATE crm_locations SET deleted_at = ?, updated_at = ? WHERE warehouse_id = ? AND workspace_id = ? AND deleted_at IS NULL", at, at, id, workspaceId);
    this.audit(workspaceId, "archive", "warehouse", id, actor, `Archived ${str(row.name)}`);
    return { ok: true };
  }

  private quoteRowHome(workspaceId: string, id: string): Row | null {
    return this.get(
      "SELECT * FROM crm_quotes WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
      id,
      workspaceId,
    ) ?? null;
  }

  private quoteItems(workspaceId: string, quoteId: string): CrmQuoteItem[] {
    return this.all(
      "SELECT * FROM crm_quote_items WHERE workspace_id = ? AND quote_id = ? ORDER BY position, id",
      workspaceId,
      quoteId,
    ).map(rowToQuoteItem);
  }

  private decorateQuote(row: Row): CrmQuote {
    const workspaceId = str(row.workspace_id);
    const contactId = nullableStr(row.contact_id);
    const dealId = nullableStr(row.deal_id);
    const contactRow = contactId ? this.contactRowVisible(workspaceId, contactId) ?? this.contactRowHome(workspaceId, contactId) : null;
    const dealRow = dealId ? this.dealRowHome(workspaceId, dealId) : null;
    return rowToQuote(
      row,
      this.quoteItems(workspaceId, str(row.id)),
      dealRow ? str(dealRow.title) : "",
      contactRow ? contactDisplayName(rowToContact(contactRow)) : "",
    );
  }

  private syncExpiredQuotes(workspaceId: string, at: number): void {
    const today = new Date(at).toISOString().slice(0, 10);
    this.run(
      "UPDATE crm_quotes SET status = 'expired', updated_at = ?, revision = revision + 1 WHERE workspace_id = ? AND deleted_at IS NULL AND status = 'sent' AND valid_until IS NOT NULL AND valid_until <> '' AND valid_until < ?",
      at,
      workspaceId,
      today,
    );
  }

  private nextQuoteNumber(workspaceId: string): string {
    const settings = this.settingsOf(workspaceId);
    for (let n = settings.quoteNextNumber; n < settings.quoteNextNumber + 100000; n += 1) {
      const candidate = `${settings.quotePrefix}${String(n).padStart(4, "0")}`;
      const existing = this.get(
        "SELECT id FROM crm_quotes WHERE workspace_id = ? AND lower(number) = lower(?)",
        workspaceId,
        candidate,
      );
      if (!existing) return candidate;
    }
    return `Q-${Date.now().toString(36).toUpperCase()}`;
  }

  listQuotes(workspaceId: string, query: CrmListQuery = {}, actor?: CrmActor): CrmList<CrmQuote> {
    if (actor) {
      requireActor(actor);
      this.requirePermission(workspaceId, actor, "quotes.view");
    }
    this.ensureWorkspace(workspaceId, actor);
    this.syncExpiredQuotes(workspaceId, this.now());
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const where: string[] = ["q.deleted_at IS NULL", "q.workspace_id = ?"];
    const params: SqlParam[] = [workspaceId];
    const status = quoteStatusOf(query.status);
    if (status) {
      where.push("q.status = ?");
      params.push(status);
    }
    if (query.contactId && isCrmId(query.contactId)) {
      where.push("q.contact_id = ?");
      params.push(query.contactId);
    }
    if (query.dealId && isCrmId(query.dealId)) {
      where.push("q.deal_id = ?");
      params.push(query.dealId);
    }
    if (query.ownerId && isCrmId(query.ownerId)) {
      where.push("q.owner_id = ?");
      params.push(query.ownerId);
    }
    for (const term of searchTerms(query.q)) {
      const pattern = `%${escapeLike(term)}%`;
      where.push("(lower(q.number) LIKE ? ESCAPE '\\' OR lower(q.subject) LIKE ? ESCAPE '\\' OR lower(q.description) LIKE ? ESCAPE '\\' OR lower(q.notes) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM crm_contacts c WHERE c.id = q.contact_id AND lower(c.name) LIKE ? ESCAPE '\\') OR EXISTS (SELECT 1 FROM crm_deals d WHERE d.id = q.deal_id AND lower(d.title) LIKE ? ESCAPE '\\'))");
      params.push(pattern, pattern, pattern, pattern, pattern, pattern);
    }
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_quotes q WHERE ${clause}`, ...params)?.n);
    const order = listOrder(
      query,
      {
        number: "q.number COLLATE NOCASE",
        subject: "q.subject COLLATE NOCASE",
        status: "q.status",
        validUntil: "COALESCE(q.valid_until, '')",
        grandTotal: "q.grand_total",
        updated: "q.updated_at",
        created: "q.created_at",
      },
      "updated",
    );
    const rows = this.all(
      `SELECT q.* FROM crm_quotes q WHERE ${clause} ORDER BY ${order}, q.created_at DESC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      (page - 1) * limit,
    );
    return { items: rows.map((row) => this.withAttributes("quote", this.decorateQuote(row))), total, page, limit, hasMore: page * limit < total };
  }

  getQuote(workspaceId: string, id: string, actor: CrmActor): CrmQuote {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "quotes.view");
    const row = isCrmId(id) ? this.quoteRowHome(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Quote not found in this workspace.");
    this.syncExpiredQuotes(workspaceId, this.now());
    return this.withAttributes("quote", this.decorateQuote(this.quoteRowHome(workspaceId, id)!));
  }

  saveQuote(workspaceId: string, id: string | null, payload: Record<string, unknown>, actor: CrmActor): CrmQuote {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, id ? "quotes.edit" : "quotes.create");
    this.ensureWorkspace(workspaceId, actor);
    if (actor.kind !== "person" && payload.ownerId !== undefined) {
      throw new CrmError(403, "Agents and workers cannot change quote owners.");
    }
    const existingRow = id ? this.quoteRowHome(workspaceId, id) : null;
    if (id && !existingRow) throw new CrmError(404, "Quote not found in this workspace.");
    const existing = existingRow ? this.decorateQuote(existingRow) : null;
    const existingItems = existing?.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: formatMinorInput(item.unitPrice),
      discountType: item.discountType,
      discountValue: item.discountType === "percent" ? String(item.discountValue) : formatMinorInput(item.discountValue),
      taxRate: String(item.taxRate),
    })) ?? [];
    const merged = {
      number: payload.number !== undefined ? payload.number : payload.quoteNumber !== undefined ? payload.quoteNumber : existing?.number ?? null,
      subject: payload.subject !== undefined ? payload.subject : payload.title !== undefined ? payload.title : existing?.subject ?? "",
      dealId: payload.dealId !== undefined ? payload.dealId : payload.leadId !== undefined ? payload.leadId : existing?.dealId ?? null,
      contactId: payload.contactId !== undefined ? payload.contactId : payload.personId !== undefined ? payload.personId : existing?.contactId ?? null,
      companyId: payload.companyId !== undefined ? payload.companyId : existing?.companyId ?? null,
      ownerId: payload.ownerId !== undefined ? payload.ownerId : existing?.ownerId ?? (actor.kind === "person" ? actor.id : null),
      billingAddress: payload.billingAddress !== undefined ? payload.billingAddress : existing?.billingAddress ?? "",
      shippingAddress: payload.shippingAddress !== undefined ? payload.shippingAddress : existing?.shippingAddress ?? "",
      description: payload.description !== undefined ? payload.description : existing?.description ?? "",
      notes: payload.notes !== undefined ? payload.notes : existing?.notes ?? "",
      validUntil: payload.validUntil !== undefined ? payload.validUntil : existing?.validUntil ?? null,
      currency: payload.currency !== undefined ? payload.currency : existing?.currency ?? CRM_DEFAULT_CURRENCY,
      items: payload.items !== undefined ? (Array.isArray(payload.items) ? payload.items.map((item) => { const rec = item && typeof item === "object" ? { ...(item as Record<string, unknown>) } : {}; if (rec.taxRate === undefined || rec.taxRate === null || rec.taxRate === "") rec.taxRate = String(this.settingsOf(workspaceId).defaultQuoteTaxRate); return rec; }) : payload.items) : existingItems,
      adjustment: payload.adjustment !== undefined ? payload.adjustment : existing ? formatSignedMinorInput(existing.adjustment) : "0",
    };
    const checked = validateQuoteInput(merged);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the quote details.", checked.errors);
    const value = checked.value;
    const attributeChanges = this.prepareAttributes(workspaceId, "quote", existingRow ? str(existingRow.id) : null, payload.attributes, actor);
    if (value.dealId && !this.dealRowHome(workspaceId, value.dealId)) {
      throw new CrmError(400, "Choose a lead in this workspace.", { dealId: "Lead not found." });
    }
    if (value.contactId && !this.contactRowVisible(workspaceId, value.contactId)) {
      throw new CrmError(400, "Choose a person in this workspace.", { contactId: "Person not found." });
    }
    if (value.companyId && !this.companyRowVisible(workspaceId, value.companyId)) {
      throw new CrmError(400, "Choose a company in this workspace.", { companyId: "Company not found." });
    }
    for (const item of value.items) {
      if (item.productId && !this.productRow(workspaceId, item.productId)) {
        throw new CrmError(400, "Choose a product in this workspace.", { items: "A line item product was not found." });
      }
    }
    let number = value.number;
    if (number) {
      const duplicate = this.get(
        "SELECT id FROM crm_quotes WHERE workspace_id = ? AND lower(number) = lower(?) AND id <> ?",
        workspaceId,
        number,
        id ?? "",
      );
      if (duplicate) throw new CrmError(409, "A quote with this number already exists.", { number: "This quote number is already in use." });
    } else if (existing?.number) {
      number = existing.number;
    } else {
      number = this.nextQuoteNumber(workspaceId);
    }
    const movedBack = existing !== null && existing.status !== "draft";
    const status: CrmQuoteStatus = "draft";
    const at = this.now();
    let quoteId: string;
    if (existing) {
      quoteId = existing.id;
      this.run(
        `UPDATE crm_quotes SET number = ?, subject = ?, title = ?, deal_id = ?, contact_id = ?, company_id = ?, owner_id = ?, status = ?, currency = ?, billing_address = ?, shipping_address = ?, description = ?, notes = ?, valid_until = ?, subtotal = ?, discount_total = ?, tax_total = ?, adjustment = ?, grand_total = ?, total = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND workspace_id = ?`,
        number,
        value.subject,
        value.subject,
        value.dealId,
        value.contactId,
        value.companyId,
        value.ownerId,
        status,
        value.currency,
        value.billingAddress,
        value.shippingAddress,
        value.description,
        value.notes,
        value.validUntil,
        value.subtotal,
        value.discount,
        value.tax,
        value.adjustment,
        value.grandTotal,
        value.grandTotal,
        actor.id,
        at,
        quoteId,
        workspaceId,
      );
      this.audit(workspaceId, movedBack ? "quote_revision" : "update", "quote", quoteId, actor, movedBack ? `Edited ${value.subject} and moved it back to draft from ${existing.status}` : `Updated ${value.subject}`);
    } else {
      quoteId = randomUUID();
      this.run(
        `INSERT INTO crm_quotes (id, workspace_id, number, subject, title, deal_id, contact_id, company_id, owner_id, status, currency, billing_address, shipping_address, description, notes, valid_until, subtotal, discount_total, tax_total, adjustment, grand_total, total, created_by, updated_by, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        quoteId,
        workspaceId,
        number,
        value.subject,
        value.subject,
        value.dealId,
        value.contactId,
        value.companyId,
        value.ownerId,
        status,
        value.currency,
        value.billingAddress,
        value.shippingAddress,
        value.description,
        value.notes,
        value.validUntil,
        value.subtotal,
        value.discount,
        value.tax,
        value.adjustment,
        value.grandTotal,
        value.grandTotal,
        actor.id,
        actor.id,
        at,
        at,
      );
      this.audit(workspaceId, "create", "quote", quoteId, actor, `Added ${value.subject}`);
    }
    this.run("DELETE FROM crm_quote_items WHERE workspace_id = ? AND quote_id = ?", workspaceId, quoteId);
    value.items.forEach((item, position) => {
      this.run(
        "INSERT INTO crm_quote_items (id, workspace_id, quote_id, product_id, description, name, quantity, unit_price, total, position, discount_type, discount_value, discount_amount, tax_rate, tax_amount, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        randomUUID(),
        workspaceId,
        quoteId,
        item.productId,
        item.name,
        item.name,
        item.quantity,
        item.unitPrice,
        item.lineTotal,
        position,
        item.discountType,
        item.discountValue,
        item.discountAmount,
        item.taxRate,
        item.taxAmount,
        item.lineTotal,
      );
    });
    this.commitAttributes(workspaceId, "quote", quoteId, attributeChanges, actor, at, Boolean(existingRow));
    if (!existing && !value.number) {
      const st = this.settingsOf(workspaceId);
      const suffix = /(\d+)$/u.exec(number);
      const nextNumber = suffix ? Number(suffix[1]) + 1 : st.quoteNextNumber + 1;
      this.run("UPDATE crm_settings SET data = ?, updated_at = ? WHERE workspace_id = ?", JSON.stringify({ ...st, quoteNextNumber: nextNumber, updatedAt: at }), at, workspaceId);
    }
    return this.withAttributes("quote", this.decorateQuote(this.quoteRowHome(workspaceId, quoteId)!));
  }

  setQuoteStatus(workspaceId: string, id: string, statusRaw: unknown, actor: CrmActor): CrmQuote {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, "quotes.edit");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.quoteRowHome(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Quote not found in this workspace.");
    const status = quoteStatusOf(statusRaw);
    if (!status) throw new CrmError(400, "Choose a valid quote status.", { status: "Choose draft, sent, accepted, rejected or expired." });
    const existing = this.decorateQuote(row);
    if (existing.status === status) return existing;
    const at = this.now();
    this.run(
      "UPDATE crm_quotes SET status = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND workspace_id = ?",
      status,
      actor.id,
      at,
      id,
      workspaceId,
    );
    this.audit(workspaceId, "status", "quote", id, actor, `${existing.status} → ${status}`);
    const quote = this.decorateQuote(this.quoteRowHome(workspaceId, id)!);
    if (status === "sent") this.emitWebhookEvent(workspaceId, "quote.sent", this.quoteWebhookRecord(workspaceId, quote));
    if (status === "accepted") this.emitWebhookEvent(workspaceId, "quote.accepted", this.quoteWebhookRecord(workspaceId, quote));
    return quote;
  }

  removeQuote(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requireAdmin(actor, "delete quotes");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.quoteRowHome(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Quote not found in this workspace.");
    const at = this.now();
    this.run(
      "UPDATE crm_quotes SET deleted_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND workspace_id = ?",
      at,
      actor.id,
      at,
      id,
      workspaceId,
    );
    this.audit(workspaceId, "archive", "quote", id, actor, `Archived ${str(row.number) || str(row.subject)}`);
    return { ok: true };
  }

  private quotePdfInput(workspaceId: string, id: string, actor: CrmActor, workspaceName?: string): { filename: string; input: Parameters<typeof buildQuotePdf>[0] } {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "quotes.view");
    this.syncExpiredQuotes(workspaceId, this.now());
    const row = isCrmId(id) ? this.quoteRowHome(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Quote not found in this workspace.");
    const quote = this.decorateQuote(row);
    const contactRow = quote.contactId
      ? this.contactRowVisible(workspaceId, quote.contactId) ?? this.contactRowHome(workspaceId, quote.contactId)
      : null;
    let contact = null;
    if (contactRow) {
      const detail = this.decorateContact(rowToContact(contactRow));
      contact = {
        name: contactDisplayName(detail),
        email: detail.email,
        phone: detail.phones[0] ?? "",
        address: [detail.address, detail.city, detail.state, detail.postcode, detail.country].filter(Boolean).join(", "),
      };
    }
    const safeNumber = (quote.number || quote.id).replace(/[^A-Za-z0-9._-]+/g, "-");
    return {
      filename: `quote-${safeNumber}.pdf`,
      input: { workspaceName: (workspaceName ?? "").trim() || workspaceId, quote, contact, generatedAt: this.now() },
    };
  }

  quotePdf(workspaceId: string, id: string, actor: CrmActor, workspaceName?: string): { filename: string; mime: string; bytes: Uint8Array } {
    const { filename, input } = this.quotePdfInput(workspaceId, id, actor, workspaceName);
    return { filename, mime: "application/pdf", bytes: buildQuotePdf(input) };
  }

  quotePdfStream(workspaceId: string, id: string, actor: CrmActor, workspaceName?: string): { filename: string; mime: string; chunks: Generator<Uint8Array> } {
    const { filename, input } = this.quotePdfInput(workspaceId, id, actor, workspaceName);
    return { filename, mime: "application/pdf", chunks: quotePdfChunks(input) };
  }

  listPipelines(workspaceId: string): CrmPipeline[] {
    this.ensureWorkspace(workspaceId);
    return this.pipelinesOf(workspaceId);
  }

    createPipeline(workspaceId: string, input: unknown, actor: CrmActor): CrmPipeline {
    requireActor(actor);
    requireAdmin(actor, "add pipelines");
    this.ensureWorkspace(workspaceId, actor);
    const rawInput = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
    const name = rawInput ? rawInput.name : input;
    const checked = validatePipelineName(name);
    if (!checked.ok) throw new CrmError(400, checked.error, { name: checked.error });
    const rottenDays = parseRottenDays(rawInput?.rottenDays, this.settingsOf(workspaceId).defaultRottenDays);
    const pipelines = this.pipelinesOf(workspaceId);
    if (pipelines.length >= CRM_MAX_PIPELINES) throw new CrmError(400, `Use at most ${CRM_MAX_PIPELINES} pipelines.`);
    if (pipelines.some((item) => item.name.toLowerCase() === checked.value.toLowerCase())) {
      throw new CrmError(409, "A pipeline with this name already exists.", { name: "Choose another name." });
    }
    const id = randomUUID();
    const at = this.now();
    const position = pipelines.reduce((max, item) => Math.max(max, item.position), -1) + 1;
    this.run(
      `INSERT INTO crm_pipelines (id, workspace_id, name, is_default, position, rotten_days, created_by, updated_by, created_at, updated_at, revision)
       VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 1)`,
      id,
      workspaceId,
      checked.value,
      position,
      rottenDays,
      actor.id,
      actor.id,
      at,
      at,
    );
    CRM_DEFAULT_STAGES.forEach((stageName, index) => {
      this.run(
        "INSERT INTO crm_stages (id, pipeline_id, workspace_id, name, position) VALUES (?, ?, ?, ?, ?)",
        randomUUID(),
        id,
        workspaceId,
        stageName,
        index,
      );
    });
    this.audit(workspaceId, "pipeline_create", "pipeline", id, actor, `Added pipeline ${checked.value}`);
    return this.requirePipeline(workspaceId, id);
  }

  updatePipeline(workspaceId: string, id: string, input: unknown, actor: CrmActor): CrmPipeline {
    requireActor(actor);
    requireAdmin(actor, "edit pipelines");
    const pipeline = this.requirePipeline(workspaceId, id);
    const rawInput = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
    const name = rawInput ? (rawInput.name !== undefined ? rawInput.name : pipeline.name) : input;
    const checked = validatePipelineName(name);
    if (!checked.ok) throw new CrmError(400, checked.error, { name: checked.error });
    const rottenDays = rawInput && rawInput.rottenDays !== undefined ? parseRottenDays(rawInput.rottenDays, pipeline.rottenDays) : pipeline.rottenDays;
    const duplicate = this.pipelinesOf(workspaceId).find(
      (item) => item.id !== pipeline.id && item.name.toLowerCase() === checked.value.toLowerCase(),
    );
    if (duplicate) throw new CrmError(409, "A pipeline with this name already exists.", { name: "Choose another name." });
    let replyStageId: string | null = pipeline.replyStageId ?? null;
    if (rawInput && rawInput.replyStageId !== undefined) {
      const candidate = rawInput.replyStageId === null || rawInput.replyStageId === "" ? null : typeof rawInput.replyStageId === "string" ? rawInput.replyStageId.trim() : "";
      if (candidate !== null && (!isCrmId(candidate) || !pipeline.stages.some((stage) => stage.id === candidate))) {
        throw new CrmError(400, "Choose a reply stage in this pipeline.", { replyStageId: "Stage not found in this pipeline." });
      }
      replyStageId = candidate;
    }
    const at = this.now();
    this.run(
      "UPDATE crm_pipelines SET name = ?, rotten_days = ?, reply_stage_id = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
      checked.value,
      rottenDays,
      replyStageId,
      actor.id,
      at,
      id,
    );
    this.audit(workspaceId, "pipeline_update", "pipeline", id, actor, `Updated pipeline ${checked.value}`);
    return this.requirePipeline(workspaceId, id);
  }

  setDefaultPipeline(workspaceId: string, id: string, actor: CrmActor): CrmPipeline {
    requireActor(actor);
    requireAdmin(actor, "change the default pipeline");
    this.requirePipeline(workspaceId, id);
    const at = this.now();
    this.run("UPDATE crm_pipelines SET is_default = 0, updated_at = ? WHERE workspace_id = ? AND deleted_at IS NULL AND is_default = 1", at, workspaceId);
    this.run(
      "UPDATE crm_pipelines SET is_default = 1, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
      actor.id,
      at,
      id,
    );
    const settings = this.settingsOf(workspaceId);
    const nextSettings = { ...settings, defaultPipelineId: id, updatedAt: at };
    this.run("UPDATE crm_settings SET data = ?, updated_at = ? WHERE workspace_id = ?", JSON.stringify(nextSettings), at, workspaceId);
    this.audit(workspaceId, "pipeline_default", "pipeline", id, actor, `Set default pipeline ${this.requirePipeline(workspaceId, id).name}`);
    return this.requirePipeline(workspaceId, id);
  }

  removePipeline(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requireAdmin(actor, "delete pipelines");
    const pipeline = this.requirePipeline(workspaceId, id);
    const pipelines = this.pipelinesOf(workspaceId);
    if (pipelines.length <= 1) throw new CrmError(409, "Keep at least one pipeline.");
    const deals = num(this.get("SELECT COUNT(*) AS n FROM crm_deals WHERE workspace_id = ? AND pipeline_id = ? AND deleted_at IS NULL", workspaceId, id)?.n);
    if (deals > 0) throw new CrmError(409, "Move or delete the deals in this pipeline first.");
    const at = this.now();
    this.run("DELETE FROM crm_stages WHERE pipeline_id = ?", id);
    this.run(
      "UPDATE crm_pipelines SET deleted_at = ?, is_default = 0, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
      at,
      actor.id,
      at,
      id,
    );
    if (pipeline.isDefault) {
      const next = pipelines.find((item) => item.id !== id);
      if (next) this.run("UPDATE crm_pipelines SET is_default = 1, updated_at = ? WHERE id = ?", at, next.id);
    }
    this.audit(workspaceId, "pipeline_delete", "pipeline", id, actor, `Deleted pipeline ${pipeline.name}`);
    return { ok: true };
  }

  addStage(workspaceId: string, pipelineId: string, name: unknown, actor: CrmActor): CrmPipeline {
    requireActor(actor);
    requireAdmin(actor, "edit stages");
    const pipeline = this.requirePipeline(workspaceId, pipelineId);
    const checked = validateStageName(name);
    if (!checked.ok) throw new CrmError(400, checked.error, { name: checked.error });
    if (pipeline.stages.length >= CRM_MAX_STAGES) throw new CrmError(400, `Use at most ${CRM_MAX_STAGES} stages.`);
    if (pipeline.stages.some((stage) => stage.name.toLowerCase() === checked.value.toLowerCase())) {
      throw new CrmError(409, "A stage with this name already exists in this pipeline.", { name: "Choose another name." });
    }
    const id = randomUUID();
    const position = pipeline.stages.reduce((max, stage) => Math.max(max, stage.position), -1) + 1;
    this.run("INSERT INTO crm_stages (id, pipeline_id, workspace_id, name, position) VALUES (?, ?, ?, ?, ?)", id, pipeline.id, workspaceId, checked.value, position);
    this.run("UPDATE crm_pipelines SET updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", actor.id, this.now(), pipeline.id);
    this.audit(workspaceId, "stage_add", "pipeline", pipeline.id, actor, `Added stage ${checked.value}`);
    return this.requirePipeline(workspaceId, pipeline.id);
  }

  renameStage(workspaceId: string, stageId: string, name: unknown, actor: CrmActor): CrmPipeline {
    requireActor(actor);
    requireAdmin(actor, "edit stages");
    const found = isCrmId(stageId)
      ? this.get(
          `SELECT s.* FROM crm_stages s JOIN crm_pipelines p ON p.id = s.pipeline_id WHERE s.id = ? AND p.workspace_id = ? AND p.deleted_at IS NULL`,
          stageId,
          workspaceId,
        )
      : undefined;
    if (!found) throw new CrmError(404, "Stage not found.");
    const pipeline = this.requirePipeline(workspaceId, str(found.pipeline_id));
    const checked = validateStageName(name);
    if (!checked.ok) throw new CrmError(400, checked.error, { name: checked.error });
    if (pipeline.stages.some((stage) => stage.id !== stageId && stage.name.toLowerCase() === checked.value.toLowerCase())) {
      throw new CrmError(409, "A stage with this name already exists in this pipeline.", { name: "Choose another name." });
    }
    this.run("UPDATE crm_stages SET name = ? WHERE id = ?", checked.value, stageId);
    this.run("UPDATE crm_pipelines SET updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", actor.id, this.now(), pipeline.id);
    this.audit(workspaceId, "stage_rename", "pipeline", pipeline.id, actor, `Renamed stage ${str(found.name)} to ${checked.value}`);
    return this.requirePipeline(workspaceId, pipeline.id);
  }

  removeStage(workspaceId: string, stageId: string, actor: CrmActor): CrmPipeline {
    requireActor(actor);
    requireAdmin(actor, "edit stages");
    const found = isCrmId(stageId)
      ? this.get(
          `SELECT s.* FROM crm_stages s JOIN crm_pipelines p ON p.id = s.pipeline_id WHERE s.id = ? AND p.workspace_id = ? AND p.deleted_at IS NULL`,
          stageId,
          workspaceId,
        )
      : undefined;
    if (!found) throw new CrmError(404, "Stage not found.");
    const pipeline = this.requirePipeline(workspaceId, str(found.pipeline_id));
    if (pipeline.stages.length <= 1) throw new CrmError(409, "Keep at least one stage in a pipeline.");
    const deals = num(this.get("SELECT COUNT(*) AS n FROM crm_deals WHERE workspace_id = ? AND stage_id = ? AND deleted_at IS NULL", workspaceId, stageId)?.n);
    if (deals > 0) throw new CrmError(409, "Move or delete the deals in this stage first.");
    this.run("DELETE FROM crm_stages WHERE id = ?", stageId);
    pipeline.stages
      .filter((stage) => stage.id !== stageId)
      .sort((a, b) => a.position - b.position)
      .forEach((stage, position) => this.run("UPDATE crm_stages SET position = ? WHERE id = ?", position, stage.id));
    this.run("UPDATE crm_pipelines SET updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", actor.id, this.now(), pipeline.id);
    this.audit(workspaceId, "stage_delete", "pipeline", pipeline.id, actor, `Deleted stage ${str(found.name)}`);
    return this.requirePipeline(workspaceId, pipeline.id);
  }

  reorderStages(workspaceId: string, pipelineId: string, stageIds: unknown, actor: CrmActor): CrmPipeline {
    requireActor(actor);
    requireAdmin(actor, "edit stages");
    const pipeline = this.requirePipeline(workspaceId, pipelineId);
    if (!Array.isArray(stageIds) || stageIds.some((id) => !isCrmId(id))) {
      throw new CrmError(400, "Send the stage order as a list of stage ids.");
    }
    const ids = stageIds as string[];
    const current = new Set(pipeline.stages.map((stage) => stage.id));
    if (ids.length !== pipeline.stages.length || new Set(ids).size !== ids.length || ids.some((id) => !current.has(id))) {
      throw new CrmError(400, "Stage order must list every stage in this pipeline once.");
    }
    ids.forEach((id, position) => this.run("UPDATE crm_stages SET position = ? WHERE id = ?", position, id));
    this.run("UPDATE crm_pipelines SET updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", actor.id, this.now(), pipeline.id);
    this.audit(workspaceId, "stage_reorder", "pipeline", pipeline.id, actor, "Reordered stages");
    return this.requirePipeline(workspaceId, pipeline.id);
  }

  addNote(workspaceId: string, input: CrmNoteInput, actor: CrmActor): CrmNote {
    requireWritable(actor);
    this.ensureWorkspace(workspaceId, actor);
    const recordType = input.recordType === "contact" || input.recordType === "company" || input.recordType === "deal" ? input.recordType : null;
    if (!recordType) throw new CrmError(400, "Choose a contact, company or deal for this note.");
    this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(recordType)}.edit`);
    const recordId = typeof input.recordId === "string" ? input.recordId : "";
    if (!isCrmId(recordId)) throw new CrmError(400, "Choose a record for this note.");
    this.requireNoteTarget(workspaceId, recordType, recordId, actor);
    const checked = validateNoteInput({ body: input.body, pinned: input.pinned === true });
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the note.", checked.errors);
    const id = randomUUID();
    const at = this.now();
    this.run(
      `INSERT INTO crm_notes (id, workspace_id, record_type, record_id, body, pinned, author_id, author_name, source, created_at, updated_at, revision)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      id,
      workspaceId,
      recordType,
      recordId,
      checked.value.body,
      checked.value.pinned ? 1 : 0,
      actor.id,
      (actor.name || actor.id).slice(0, 80),
      sourceOf(actor),
      at,
      at,
    );
    this.touchDeal(workspaceId, recordType, recordId, at);
    this.audit(workspaceId, "note_add", recordType, recordId, actor, checked.value.body.slice(0, 80));
    return rowToNote(this.noteRow(workspaceId, id)!);
  }

  private requireNoteTarget(workspaceId: string, recordType: string, recordId: string, actor: CrmActor): void {
    if (recordType === "contact" || recordType === "company") {
      const row = recordType === "contact" ? this.contactRowHome(workspaceId, recordId) : this.companyRowHome(workspaceId, recordId);
      if (!row) {
        const visible = recordType === "contact" ? this.contactRowVisible(workspaceId, recordId) : this.companyRowVisible(workspaceId, recordId);
        if (visible && actor) throw new CrmError(403, "Open this shared record in its home workspace to add notes.");
        throw new CrmError(404, "Record not found.");
      }
      return;
    }
    if (recordType === "deal") {
      if (!this.dealRowHome(workspaceId, recordId)) throw new CrmError(404, "Deal not found.");
      return;
    }
    throw new CrmError(400, "Choose a contact, company or deal for this note.");
  }

  listNotes(workspaceId: string, query: CrmListQuery = {}, actor?: CrmActor): CrmList<CrmNote> {
    this.ensureWorkspace(workspaceId);
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const where: string[] = ["workspace_id = ?", "deleted_at IS NULL"];
    const params: SqlParam[] = [workspaceId];
    if (query.recordType) {
      where.push("record_type = ?");
      params.push(query.recordType);
    }
    if (actor) {
      requireActor(actor);
      this.ensureWorkspace(workspaceId, actor);
      const permissions = this.effectivePermissions(workspaceId, actor).permissions;
      if (query.recordType) {
        const needed = `${this.permissionEntityForRecord(String(query.recordType))}.view`;
        if (!crmHasPermission(permissions, needed)) throw new CrmError(403, `You do not have permission for this action. Missing right: ${needed}.`);
      } else {
        const visibleTypes = ["contact", "company", "deal"].filter((type) => crmHasPermission(permissions, `${this.permissionEntityForRecord(type)}.view`));
        if (!visibleTypes.length) where.push("1 = 0");
        else {
          where.push(`record_type IN (${visibleTypes.map(() => "?").join(", ")})`);
          params.push(...visibleTypes);
        }
      }
    }
    if (query.recordId) {
      where.push("record_id = ?");
      params.push(query.recordId);
    }
    for (const term of searchTerms(query.q)) {
      where.push("lower(body) LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(term)}%`);
    }
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_notes WHERE ${clause}`, ...params)?.n);
    const rows = this.all(
      `SELECT * FROM crm_notes WHERE ${clause} ORDER BY pinned DESC, created_at DESC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      (page - 1) * limit,
    );
    return { items: rows.map(rowToNote), total, page, limit, hasMore: page * limit < total };
  }

  updateNote(workspaceId: string, id: string, payload: Record<string, unknown>, actor: CrmActor): CrmNote {
    requireActor(actor);
    requirePerson(actor, "edit notes");
    const row = isCrmId(id) ? this.noteRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Note not found.");
    const existing = rowToNote(row);
    this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(existing.recordType)}.edit`);
    if (!isAdmin(actor) && existing.authorId !== actor.id) throw new CrmError(403, "Only the author or an admin can edit this note.");
    const merged = {
      body: payload.body !== undefined ? payload.body : existing.body,
      pinned: payload.pinned !== undefined ? payload.pinned === true : existing.pinned,
    };
    const checked = validateNoteInput(merged);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the note.", checked.errors);
    const at = this.now();
    this.run(
      "UPDATE crm_notes SET body = ?, pinned = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
      checked.value.body,
      checked.value.pinned ? 1 : 0,
      at,
      id,
    );
    this.audit(workspaceId, "note_update", existing.recordType, existing.recordId, actor, checked.value.body.slice(0, 80));
    return rowToNote(this.noteRow(workspaceId, id)!);
  }

  removeNote(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requirePerson(actor, "delete notes");
    const row = isCrmId(id) ? this.noteRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Note not found.");
    const existing = rowToNote(row);
    this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(existing.recordType)}.edit`);
    if (!isAdmin(actor) && existing.authorId !== actor.id) throw new CrmError(403, "Only the author or an admin can delete this note.");
    const at = this.now();
    this.run("UPDATE crm_notes SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, at, id);
    this.audit(workspaceId, "note_delete", existing.recordType, existing.recordId, actor, "Deleted a note");
    return { ok: true };
  }

  mailLookup(workspaceId: string, input: { mailbox?: unknown; threadKey?: unknown; email?: unknown }, actor?: CrmActor): CrmMailLookup {
    this.ensureWorkspace(workspaceId);
    if (actor) {
      requireActor(actor);
      this.ensureWorkspace(workspaceId, actor);
      const permissions = this.effectivePermissions(workspaceId, actor).permissions;
      if (!crmHasPermission(permissions, "persons.view")) return { linked: [], matches: [] };
    }
    const mailbox = normalizeEmail(input.mailbox);
    const threadKey = typeof input.threadKey === "string" ? input.threadKey.trim() : "";
    const email = normalizeEmail(input.email);
    let linked: CrmContact[] = [];
    if (mailbox && threadKey) {
      linked = this.all(
        `SELECT c.* FROM crm_mail_links l JOIN crm_contacts c ON c.id = l.contact_id
         WHERE l.workspace_id = ? AND l.mailbox = ? AND l.thread_key = ? AND c.deleted_at IS NULL
         ORDER BY l.last_at DESC LIMIT 10`,
        workspaceId,
        mailbox,
        threadKey,
      ).map(rowToContact);
    }
    const matches = email ? this.contactsMatchingEmail(workspaceId, email, 10) : [];
    return { linked, matches };
  }

  async mailPanel(
    workspaceId: string,
    query: { account?: unknown; folder?: unknown; uid?: unknown; threadKey?: unknown; from?: unknown; to?: unknown },
    actor: CrmActor,
  ): Promise<CrmMailPanel> {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.view");
    if (!this.mail) throw new CrmError(503, "Mail is not available.");
    const effective = this.effectivePermissions(workspaceId, actor).permissions;
    const mailbox = normalizeEmail(query.account);
    const folder = typeof query.folder === "string" && query.folder.trim() ? query.folder.trim() : "INBOX";
    const uid = typeof query.uid === "number" ? Math.trunc(query.uid) : Number(query.uid);
    const threadKeyInput = typeof query.threadKey === "string" ? query.threadKey.trim() : "";
    let senderName = "";
    let senderEmail = "";
    let recipients: string[] = [];
    let subject = "";
    let threadKey = threadKeyInput;
    if (mailbox && Number.isFinite(uid) && uid > 0 && this.mail) {
      try {
        const message = await this.mail.read(mailbox, { mailbox: folder, uid });
        const rawFrom = message.from || "";
        const match = rawFrom.match(/<([^>]+)>/);
        senderEmail = normalizeEmail(match ? match[1] : rawFrom);
        senderName = rawFrom.replace(/<[^>]+>/, "").replace(/"/g, "").trim();
        recipients = [...(message.to ?? []), ...(message.cc ?? [])].map((item) => normalizeEmail(item)).filter(Boolean);
        subject = message.subject || "";
        if (!threadKey) {
          const refs = [message.messageId, message.inReplyTo, ...(message.references ?? [])].filter(Boolean) as string[];
          threadKey = crmThreadKey({ uid, messageId: message.messageId, inReplyTo: message.inReplyTo, references: message.references });
          void refs;
        }
      } catch {
        // The panel can still work from the provided thread key and query fields.
      }
    }
    return this.buildMailPanel(workspaceId, actor, effective, { mailbox, threadKey, senderName, senderEmail, recipients, subject }, query);
  }

  buildMailPanel(
    workspaceId: string,
    actor: CrmActor,
    effective: string[],
    input: { mailbox: string; threadKey: string; senderName: string; senderEmail: string; recipients: string[]; subject: string },
    query: { from?: unknown; to?: unknown },
  ): CrmMailPanel {
    const mailbox = input.mailbox;
    const threadKey = input.threadKey;
    let senderName = input.senderName;
    let senderEmail = input.senderEmail;
    let subject = input.subject;
    if (!senderEmail) {
      const rawFrom = typeof query.from === "string" ? query.from : "";
      const match = rawFrom.match(/<([^>]+)>/);
      senderEmail = normalizeEmail(match ? match[1] : rawFrom);
      senderName = rawFrom.replace(/<[^>]+>/, "").replace(/"/g, "").trim();
    }
    let recipients = input.recipients;
    if (!recipients.length && typeof query.to === "string") {
      recipients = query.to.split(",").map((item) => normalizeEmail(item)).filter((item) => isValidEmail(item));
    }
    if (!threadKey) throw new CrmError(400, "This thread has no thread key.");
    const links = mailbox ? this.threadLinksFor(workspaceId, mailbox, threadKey) : [];
    const visibleLinks: CrmMailThreadLink[] = [];
    const records: CrmMailPanelRecord[] = [];
    for (const link of links) {
      const viewKey = this.recordViewKey(link.recordType);
      if (!crmHasPermission(effective, viewKey)) {
        throw new CrmError(403, `You do not have permission to view this CRM record. Missing right: ${viewKey}.`);
      }
      visibleLinks.push(link);
      const record = this.mailPanelRecord(workspaceId, link);
      if (record) records.push(record);
    }
    const hasAnyView = crmHasPermission(effective, "persons.view") || crmHasPermission(effective, "leads.view")
      || crmHasPermission(effective, "organisations.view") || crmHasPermission(effective, "quotes.view");
    if (!visibleLinks.length && !hasAnyView) throw new CrmError(403, "You do not have permission to view CRM records. Missing right: persons.view, leads.view, organisations.view or quotes.view.");
    let candidates: CrmMailPanelCandidate[] = [];
    if (!visibleLinks.length && mailbox) {
      const suggestion = this.threadSuggestion(workspaceId, mailbox, threadKey);
      if (suggestion) {
        const senderStored = suggestion.senderEmail;
        if (!senderEmail && senderStored) senderEmail = senderStored;
        if (!senderName && suggestion.senderName) senderName = suggestion.senderName;
        if (!subject && suggestion.subject) subject = suggestion.subject;
        candidates = suggestion.candidates.filter((item) => crmHasPermission(effective, this.recordViewKey(item.recordType)));
        if (!candidates.length) {
          const addresses = [...new Set([senderEmail, ...recipients, ...this.threadAddressesFallback(workspaceId, mailbox, threadKey)].filter(Boolean))];
          candidates = this.findAutoLinkCandidates(workspaceId, addresses, actor)
            .filter((item) => crmHasPermission(effective, this.recordViewKey(item.recordType)));
        }
      } else {
        const addresses = [...new Set([senderEmail, ...recipients, ...this.threadAddressesFallback(workspaceId, mailbox, threadKey)].filter(Boolean))];
        candidates = this.findAutoLinkCandidates(workspaceId, addresses, actor)
          .filter((item) => crmHasPermission(effective, this.recordViewKey(item.recordType)));
      }
    }
    if (!visibleLinks.length && candidates.length) {
      this.saveThreadSuggestion(workspaceId, mailbox, threadKey, {
        state: candidates.length > 1 ? "chooser" : "none",
        candidates,
        subject,
        senderName,
        senderEmail,
      });
    }
    const canEdit = crmHasPermission(effective, "mail.edit");
    return {
      enabled: true,
      links: records,
      candidates: visibleLinks.length ? [] : candidates,
      canEdit,
    };
  }

  private threadAddressesFallback(workspaceId: string, mailbox: string, threadKey: string): string[] {
    const rows = this.all(
      "SELECT from_address, to_addresses, cc_addresses FROM crm_email_events WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 20",
      workspaceId, mailbox, threadKey,
    );
    const out: string[] = [];
    for (const row of rows) {
      out.push(normalizeEmail(row.from_address));
      for (const item of [...jsonArray(row.to_addresses), ...jsonArray(row.cc_addresses)]) out.push(normalizeEmail(item));
    }
    return out.filter(Boolean);
  }

  private mailPanelRecord(workspaceId: string, link: CrmMailThreadLink): CrmMailPanelRecord | null {
    if (link.recordType === "contact") {
      const row = this.contactRowVisible(workspaceId, link.recordId);
      if (!row) return null;
      const contact = rowToContact(row);
      const companyId = nullableStr(row.company_id);
      const company = companyId ? this.companyRowVisible(workspaceId, companyId) : null;
      const entries = this.timeline(workspaceId, "contact", contact.id, { id: "system", role: "owner", kind: "agent", name: "System" });
      return {
        linkId: link.id,
        recordType: "contact",
        recordId: contact.id,
        name: contactDisplayName(contact),
        subtitle: company ? str(company.name) : contact.email || "Person",
        email: contact.email || this.contactAutoLinkEmails(workspaceId, row)[0] || "",
        stage: "",
        owner: contact.ownerId ?? "",
        value: company ? str(company.name) : "",
        lastTouch: null,
        lastActivity: entries.length ? entries[0]!.at : contact.updatedAt,
      };
    }
    if (link.recordType === "deal") {
      const row = this.dealRowHome(workspaceId, link.recordId);
      if (!row) return null;
      const deal = rowToDeal(row);
      const contactId = nullableStr(row.contact_id);
      const contact = contactId ? this.contactRowVisible(workspaceId, contactId) : null;
      const companyId = nullableStr(row.company_id);
      const company = companyId ? this.companyRowVisible(workspaceId, companyId) : null;
      return {
        linkId: link.id,
        recordType: "deal",
        recordId: deal.id,
        name: deal.title,
        subtitle: contact ? contactDisplayName(rowToContact(contact)) : company ? str(company.name) : "Lead",
        email: contact ? str(contact.email) || this.contactAutoLinkEmails(workspaceId, contact)[0] || "" : "",
        stage: this.stageName(deal.stageId),
        owner: deal.ownerId ?? "",
        value: this.formatDealValue(deal.amount, deal.currency),
        lastTouch: deal.lastActivityAt ?? deal.updatedAt,
        lastActivity: deal.lastActivityAt ?? deal.updatedAt,
      };
    }
    if (link.recordType === "company") {
      const row = this.companyRowVisible(workspaceId, link.recordId);
      if (!row) return null;
      return {
        linkId: link.id, recordType: "company", recordId: str(row.id), name: str(row.name), subtitle: "Organisation",
        email: "", stage: "", owner: str(row.owner_id), value: "", lastTouch: null, lastActivity: num(row.updated_at),
      };
    }
    if (link.recordType === "quote") {
      const row = this.quoteRowHome(workspaceId, link.recordId);
      if (!row) return null;
      const updatedAt = num(row.updated_at);
      return {
        linkId: link.id, recordType: "quote", recordId: str(row.id),
        name: [str(row.number), str(row.subject)].filter(Boolean).join(" · ") || "Quote", subtitle: "Quote",
        email: "", stage: str(row.status), owner: str(row.owner_id), value: this.formatDealValue(intOrNull(row.grand_total), str(row.currency, CRM_DEFAULT_CURRENCY)),
        lastTouch: updatedAt, lastActivity: updatedAt,
      };
    }
    return null;
  }

  recordMailPageSent(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): { ok: true; recorded: boolean; event: CrmMailEvent | null } {
    requireActor(actor);
    requirePerson(actor, "record CRM mail");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.create");
    const mailbox = normalizeEmail(payload.mailbox ?? payload.account ?? payload.from);
    const threadKey = typeof payload.threadKey === "string" ? payload.threadKey.trim() : "";
    if (!mailbox || !isValidEmail(mailbox)) throw new CrmError(400, "Choose a mailbox first.");
    if (!threadKey) throw new CrmError(400, "This thread has no thread key.");
    const links = this.threadLinksFor(workspaceId, mailbox, threadKey);
    if (!links.length) return { ok: true, recorded: false, event: null };
    const addressOf = (value: unknown) => {
      const raw = typeof value === "string" ? value.trim() : "";
      const match = /<([^<>\s]+@[^<>\s]+)>/u.exec(raw);
      return normalizeEmail(match ? match[1] : raw);
    };
    const to = Array.isArray(payload.to) ? payload.to.map(addressOf).filter((item) => isValidEmail(item)) : [];
    const cc = Array.isArray(payload.cc) ? payload.cc.map(addressOf).filter((item) => isValidEmail(item)) : [];
    const pick = (recordType: CrmMailRecordType) => links.find((link) => link.recordType === recordType)?.recordId ?? null;
    const at = this.now();
    const id = randomUUID();
    const subject = typeof payload.subject === "string" ? payload.subject.slice(0, 500) : "";
    const text = typeof payload.text === "string" ? payload.text.slice(0, 20000) : "";
    const messageId = typeof payload.messageId === "string" && payload.messageId.trim() ? payload.messageId.trim() : `sent:${id}`;
    this.run(
      `INSERT INTO crm_email_events (id, workspace_id, mailbox, thread_key, message_id, direction, status, subject, text, from_address, to_addresses, cc_addresses, contact_id, company_id, deal_id, quote_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'outbound', 'sent', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, workspaceId, mailbox, threadKey, messageId, subject, text, mailbox, JSON.stringify(to), JSON.stringify(cc),
      pick("contact"), pick("company"), pick("deal"), pick("quote"), actor.id, at, at,
    );
    const recordType = pick("contact") ? "contact" : pick("deal") ? "deal" : pick("company") ? "company" : "quote";
    const recordId = pick(recordType as CrmMailRecordType) ?? "";
    if (recordId) this.audit(workspaceId, "mail_sent", recordType as CrmRecordType, recordId, actor, subject ? `Sent mail: ${subject}` : "Sent mail");
    const row = this.get("SELECT * FROM crm_email_events WHERE id = ?", id);
    return { ok: true, recorded: true, event: row ? rowToMailEvent(row) : null };
  }

  addToCrmFromMail(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmMailAddResult {
    requireActor(actor);
    requirePerson(actor, "add mail to the CRM");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.edit");
    const checked = validateMailLinkInput(payload);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the message details.", checked.errors);
    const value = checked.value;
    const target = value.target === "lead" ? "lead" : "person";
    this.requirePermission(workspaceId, actor, "persons.create");
    if (target === "lead") this.requirePermission(workspaceId, actor, "leads.create");
    const at = this.now();
    let contact: CrmContact;
    let createdContact = false;
    if (value.contactId) {
      const row = this.contactRowVisible(workspaceId, value.contactId);
      if (!row) throw new CrmError(404, "Contact not found.");
      contact = rowToContact(row);
    } else {
      const existing = this.contactsMatchingEmail(workspaceId, value.email, 1)[0] ?? null;
      if (existing) {
        contact = existing;
      } else {
        const name = value.name || (value.email.split("@")[0] ?? "").slice(0, 120) || "Unnamed contact";
        const input = validateContactInput({ name, email: value.email, status: "lead", scope: "workspace" });
        if (!input.ok) throw new CrmError(400, Object.values(input.errors)[0] ?? "Check the contact details.", input.errors);
        contact = this.saveContact(
          workspaceId,
          null,
          { ...input.value, ownerId: actor.id },
          actor,
          { source: "mail" },
        );
        createdContact = true;
      }
    }
    let deal: CrmDeal | null = null;
    let createdDeal = false;
    if (target === "lead") {
      const pipeline = this.defaultPipeline(workspaceId);
      const stage = pipeline?.stages[0];
      if (!pipeline || !stage) throw new CrmError(400, "This workspace has no pipeline to add a lead to.");
      const title = (value.subject.trim() || `Lead from ${contact.name}`).slice(0, 160);
      deal = this.saveDeal(
        workspaceId,
        null,
        { title, pipelineId: pipeline.id, stageId: stage.id, contactId: contact.id, ownerId: actor.id },
        actor,
        { source: "mail" },
      );
      createdDeal = true;
    }
    const existingLink = this.get(
      "SELECT * FROM crm_mail_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND contact_id = ?",
      workspaceId,
      value.mailbox,
      value.threadKey,
      contact.id,
    );
    let link: CrmMailLink;
    if (existingLink) {
      this.run(
        "UPDATE crm_mail_links SET folder = ?, uid = ?, subject = ?, last_at = ? WHERE id = ?",
        value.folder,
        value.uid,
        value.subject,
        value.lastAt || at,
        str(existingLink.id),
      );
      link = rowToMailLink(this.get("SELECT * FROM crm_mail_links WHERE id = ?", str(existingLink.id))!);
    } else {
      const linkId = randomUUID();
      this.run(
        `INSERT INTO crm_mail_links (id, workspace_id, contact_id, mailbox, folder, uid, thread_key, subject, last_at, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        linkId,
        workspaceId,
        contact.id,
        value.mailbox,
        value.folder,
        value.uid,
        value.threadKey,
        value.subject,
        value.lastAt || at,
        actor.id,
        at,
      );
      link = rowToMailLink(this.get("SELECT * FROM crm_mail_links WHERE id = ?", linkId)!);
    }
    this.upsertThreadLink(workspaceId, actor.id, value.mailbox, value.threadKey, "contact", contact.id, value.subject, value.folder, value.uid, value.lastAt || at);
    if (deal) {
      this.upsertThreadLink(workspaceId, actor.id, value.mailbox, value.threadKey, "deal", deal.id, value.subject, value.folder, value.uid, value.lastAt || at);
    }
    this.markThreadSuggestionLinked(workspaceId, value.mailbox, value.threadKey);
    if (!existingLink) {
      this.audit(workspaceId, "mail_link", "contact", contact.id, actor, value.subject ? `Linked mail: ${value.subject}` : "Linked mail thread");
    }
    if (deal) {
      this.audit(workspaceId, "mail_link", "deal", deal.id, actor, value.subject ? `Linked mail: ${value.subject}` : "Linked mail thread");
    }
    const dealLink = deal
      ? this.threadLinksFor(workspaceId, value.mailbox, value.threadKey).find((item) => item.recordType === "deal" && item.recordId === deal!.id) ?? null
      : null;
    return {
      contact,
      link,
      deal,
      dealLink,
      createdContact,
      createdDeal,
      undo: deal
        ? {
            contactId: contact.id,
            linkId: link.id,
            createdContact,
            dealId: deal.id,
            dealLinkId: dealLink?.id ?? null,
            createdDeal,
            mailbox: value.mailbox,
            threadKey: value.threadKey,
          }
        : { contactId: contact.id, linkId: link.id, createdContact },
    };
  }

  undoMailAdd(
    workspaceId: string,
    payload: { contactId?: unknown; linkId?: unknown; createdContact?: unknown; dealId?: unknown; dealLinkId?: unknown; createdDeal?: unknown; mailbox?: unknown; threadKey?: unknown },
    actor: CrmActor,
  ): { ok: true; removedContact: boolean; removedDeal?: boolean } {
    requireActor(actor);
    requirePerson(actor, "undo adding mail to the CRM");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.edit");
    const contactId = typeof payload.contactId === "string" ? payload.contactId : "";
    const linkId = typeof payload.linkId === "string" ? payload.linkId : "";
    const createdContact = payload.createdContact === true;
    const dealId = typeof payload.dealId === "string" ? payload.dealId : "";
    const dealLinkId = typeof payload.dealLinkId === "string" ? payload.dealLinkId : "";
    const createdDeal = payload.createdDeal === true;
    let mailbox = normalizeEmail(payload.mailbox);
    let threadKey = typeof payload.threadKey === "string" ? payload.threadKey.trim() : "";
    if (!isCrmId(contactId) || !isCrmId(linkId)) throw new CrmError(400, "Nothing to undo.");
    const linkRow = this.get(
      "SELECT * FROM crm_mail_links WHERE id = ? AND workspace_id = ? AND contact_id = ?",
      linkId,
      workspaceId,
      contactId,
    );
    if (!linkRow) throw new CrmError(404, "This mail link was already removed.");
    if (!mailbox) mailbox = normalizeEmail(linkRow.mailbox);
    if (!threadKey) threadKey = str(linkRow.thread_key);
    if (str(linkRow.created_by) !== actor.id) throw new CrmError(403, "Only the person who added this link can undo it.");
    const at = this.now();
    let removedDeal = false;
    if (dealId && isCrmId(dealId)) {
      if (createdDeal) this.requirePermission(workspaceId, actor, "leads.create");
      const dealRow = this.dealRowHome(workspaceId, dealId);
      if (dealRow) {
        const deal = rowToDeal(dealRow);
        if (createdDeal) {
          const notes = num(this.get("SELECT COUNT(*) AS n FROM crm_notes WHERE record_type = 'deal' AND record_id = ? AND deleted_at IS NULL", dealId)?.n);
          const activities = num(this.get("SELECT COUNT(*) AS n FROM crm_activities WHERE workspace_id = ? AND deleted_at IS NULL AND ((record_type = 'deal' AND record_id = ?) OR id IN (SELECT activity_id FROM crm_activity_relations WHERE record_type = 'deal' AND record_id = ?))", workspaceId, dealId, dealId)?.n);
          if (deal.createdBy !== actor.id || deal.revision !== 1 || notes > 0 || activities > 0) {
            throw new CrmError(409, "This lead has changed since it was added, so Undo is no longer available.");
          }
          this.run("UPDATE crm_deals SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, at, dealId);
          removedDeal = true;
        }
        if (dealLinkId && isCrmId(dealLinkId)) {
          this.run("UPDATE crm_mail_thread_links SET deleted_at = ? WHERE id = ? AND workspace_id = ? AND record_type = 'deal' AND record_id = ?", at, dealLinkId, workspaceId, dealId);
        } else {
          this.run("UPDATE crm_mail_thread_links SET deleted_at = ? WHERE workspace_id = ? AND record_type = 'deal' AND record_id = ? AND deleted_at IS NULL", at, workspaceId, dealId);
        }
        this.audit(workspaceId, createdDeal ? "mail_undo" : "mail_unlink", "deal", dealId, actor, createdDeal ? "Undid mail add" : "Removed mail link");
      }
    }
    const contactRow = this.contactRowHome(workspaceId, contactId);
    if (!contactRow) {
      this.run("DELETE FROM crm_mail_links WHERE id = ?", linkId);
      if (mailbox && threadKey) this.run("UPDATE crm_mail_thread_links SET deleted_at = ? WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND record_type = 'contact' AND record_id = ? AND deleted_at IS NULL", at, workspaceId, mailbox, threadKey, contactId);
      return removedDeal ? { ok: true, removedContact: false, removedDeal: true } : { ok: true, removedContact: false };
    }
    const contact = rowToContact(contactRow);
    const threadLinkCount = mailbox && threadKey
      ? num(this.get("SELECT COUNT(*) AS n FROM crm_mail_thread_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND record_type = 'contact' AND record_id = ? AND deleted_at IS NULL", workspaceId, mailbox, threadKey, contactId)?.n)
      : 0;
    if (createdContact) {
      this.requirePermission(workspaceId, actor, "persons.create");
      const otherLinks = num(this.get("SELECT COUNT(*) AS n FROM crm_mail_links WHERE contact_id = ? AND id <> ?", contactId, linkId)?.n);
      const deals = num(this.get("SELECT COUNT(*) AS n FROM crm_deals WHERE contact_id = ? AND deleted_at IS NULL", contactId)?.n);
      const notes = num(this.get("SELECT COUNT(*) AS n FROM crm_notes WHERE record_type = 'contact' AND record_id = ? AND deleted_at IS NULL", contactId)?.n);
      if (contact.createdBy !== actor.id || contact.revision !== 1 || otherLinks > 0 || deals > 0 || notes > 0 || threadLinkCount > (mailbox && threadKey ? 1 : 0)) {
        throw new CrmError(409, "This contact has changed since it was added, so Undo is no longer available.");
      }
      this.run("DELETE FROM crm_mail_links WHERE id = ?", linkId);
      if (mailbox && threadKey) {
        this.run("UPDATE crm_mail_thread_links SET deleted_at = ? WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND record_type = 'contact' AND record_id = ? AND deleted_at IS NULL", at, workspaceId, mailbox, threadKey, contactId);
      }
      this.run("UPDATE crm_contacts SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, at, contactId);
      this.audit(workspaceId, "mail_undo", "contact", contactId, actor, "Undid mail add");
      return removedDeal ? { ok: true, removedContact: true, removedDeal: true } : { ok: true, removedContact: true };
    }
    this.run("DELETE FROM crm_mail_links WHERE id = ?", linkId);
    if (mailbox && threadKey) {
      this.run("UPDATE crm_mail_thread_links SET deleted_at = ? WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND record_type = 'contact' AND record_id = ? AND deleted_at IS NULL", at, workspaceId, mailbox, threadKey, contactId);
    }
    this.audit(workspaceId, "mail_unlink", "contact", contactId, actor, "Removed mail link");
    return removedDeal ? { ok: true, removedContact: false, removedDeal: true } : { ok: true, removedContact: false };
  }

  auditEntries(workspaceId: string, recordType: CrmRecordType, recordId: string, limit = 30): CrmAuditEntry[] {
    return this.auditFor(workspaceId, recordType, recordId, Math.min(Math.max(limit, 1), 100));
  }

  // ---- A10: dashboard ----
  dashboard(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmDashboard {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    const effective = this.effectivePermissions(workspaceId, actor);
    const canLeads = crmHasPermission(effective.permissions, "leads.view");
    const canQuotes = crmHasPermission(effective.permissions, "quotes.view");
    const canActivities = crmHasPermission(effective.permissions, "activities.view");
    const canMail = crmHasPermission(effective.permissions, "mail.view");
    if (!canLeads && !canQuotes && !canActivities && !canMail) {
      throw new CrmError(403, "You do not have permission to view the dashboard.");
    }
    const now = this.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 8)}01`;
    const rawFrom = typeof payload.from === "string" ? payload.from.trim() : "";
    const rawTo = typeof payload.to === "string" ? payload.to.trim() : "";
    const from = normalizeDate(rawFrom || monthStart);
    const to = normalizeDate(rawTo || today);
    if (!from || !to) throw new CrmError(400, "Use dates in YYYY-MM-DD format.");
    if (from > to) throw new CrmError(400, "The start date must be on or before the end date.");
    const scope: CrmDashboardScope = payload.scope === "mine" ? "mine" : "workspace";
    const fromMs = Date.parse(`${from}T00:00:00Z`);
    const toMs = Date.parse(`${to}T00:00:00Z`) + 86_400_000;
    const mineDeal = scope === "mine" ? " AND d.owner_id = ?" : "";
    const dealParams = (): SqlParam[] => (scope === "mine" ? [workspaceId, fromMs, toMs, actor.id] : [workspaceId, fromMs, toMs]);
    const dayStart = Date.parse(`${today}T00:00:00Z`);
    const dayEnd = dayStart + 86_400_000;
    const monthFrom = Date.parse(`${monthStart}T00:00:00Z`);
    const nextMonthDate = new Date(monthFrom);
    nextMonthDate.setUTCMonth(nextMonthDate.getUTCMonth() + 1);
    const monthTo = nextMonthDate.getTime();
    const weekday = new Date(dayStart).getUTCDay();
    const weekStart = dayStart - ((weekday + 6) % 7) * 86_400_000;
    const weekEnd = weekStart + 7 * 86_400_000;

    let openLeads = 0;
    let leadsWonThisMonth = 0;
    let pipelineValue = 0;
    const leadsByStage: { id: string; label: string; count: number }[] = [];
    const leadsBySource: { label: string; count: number }[] = [];
    const wonLostByMonth: { month: string; won: number; lost: number }[] = [];
    if (canLeads) {
      openLeads = num(this.get(
        `SELECT COUNT(*) AS n, COALESCE(SUM(d.amount), 0) AS total FROM crm_deals d WHERE d.workspace_id = ? AND d.deleted_at IS NULL AND d.outcome = '' AND d.created_at >= ? AND d.created_at < ?${mineDeal}`,
        ...dealParams(),
      )?.n);
      pipelineValue = num(this.get(
        `SELECT COALESCE(SUM(d.amount), 0) AS total FROM crm_deals d WHERE d.workspace_id = ? AND d.deleted_at IS NULL AND d.outcome = '' AND d.created_at >= ? AND d.created_at < ?${mineDeal}`,
        ...dealParams(),
      )?.total);
      leadsWonThisMonth = num(this.get(
        `SELECT COUNT(*) AS n FROM crm_deals d WHERE d.workspace_id = ? AND d.deleted_at IS NULL AND d.outcome = 'won' AND d.closed_at >= ? AND d.closed_at < ?${scope === "mine" ? " AND d.owner_id = ?" : ""}`,
        ...(scope === "mine" ? [workspaceId, monthFrom, monthTo, actor.id] : [workspaceId, monthFrom, monthTo]),
      )?.n);
      for (const row of this.all(
        `SELECT d.stage_id AS id, COALESCE(s.name, 'No stage') AS label, COUNT(*) AS count FROM crm_deals d LEFT JOIN crm_stages s ON s.id = d.stage_id AND s.workspace_id = d.workspace_id WHERE d.workspace_id = ? AND d.deleted_at IS NULL AND d.created_at >= ? AND d.created_at < ?${mineDeal} GROUP BY d.stage_id, s.name ORDER BY count DESC, label COLLATE NOCASE ASC`,
        ...dealParams(),
      )) leadsByStage.push({ id: str(row.id), label: str(row.label), count: num(row.count) });
      for (const row of this.all(
        `SELECT COALESCE(NULLIF(TRIM(d.source), ''), 'Unknown') AS label, COUNT(*) AS count FROM crm_deals d WHERE d.workspace_id = ? AND d.deleted_at IS NULL AND d.created_at >= ? AND d.created_at < ?${mineDeal} GROUP BY label ORDER BY count DESC, label COLLATE NOCASE ASC`,
        ...dealParams(),
      )) leadsBySource.push({ label: str(row.label), count: num(row.count) });
      for (const row of this.all(
        `SELECT strftime('%Y-%m', d.closed_at / 1000, 'unixepoch') AS month, COALESCE(SUM(CASE WHEN d.outcome = 'won' THEN d.amount ELSE 0 END), 0) AS won, COALESCE(SUM(CASE WHEN d.outcome = 'lost' THEN d.amount ELSE 0 END), 0) AS lost FROM crm_deals d WHERE d.workspace_id = ? AND d.deleted_at IS NULL AND d.outcome IN ('won', 'lost') AND d.closed_at >= ? AND d.closed_at < ?${mineDeal} GROUP BY month ORDER BY month ASC`,
        ...dealParams(),
      )) {
        wonLostByMonth.push({ month: str(row.month), won: num(row.won), lost: num(row.lost) });
      }
    }
    let quotesSent = 0;
    let quotesAccepted = 0;
    if (canQuotes) {
      const qMine = scope === "mine" ? " AND q.owner_id = ?" : "";
      const qParams = (): SqlParam[] => (scope === "mine" ? [workspaceId, fromMs, toMs, actor.id] : [workspaceId, fromMs, toMs]);
      quotesSent = num(this.get(
        `SELECT COUNT(*) AS n FROM crm_quotes q WHERE q.workspace_id = ? AND q.deleted_at IS NULL AND q.status <> 'draft' AND q.created_at >= ? AND q.created_at < ?${qMine}`,
        ...qParams(),
      )?.n);
      quotesAccepted = num(this.get(
        `SELECT COUNT(*) AS n FROM crm_quotes q WHERE q.workspace_id = ? AND q.deleted_at IS NULL AND q.status = 'accepted' AND q.created_at >= ? AND q.created_at < ?${qMine}`,
        ...qParams(),
      )?.n);
    }
    let activitiesDueToday = 0;
    const activitiesByType: { kind: string; label: string; count: number }[] = [];
    if (canActivities) {
      const aMine = scope === "mine" ? " AND (a.owner_id = ? OR (a.owner_id IS NULL AND a.created_by = ?))" : "";
      activitiesDueToday = num(this.get(
        `SELECT COUNT(*) AS n FROM crm_activities a WHERE a.workspace_id = ? AND a.deleted_at IS NULL AND a.due_at >= ? AND a.due_at < ?${aMine}`,
        ...(scope === "mine" ? [workspaceId, dayStart, dayEnd, actor.id, actor.id] : [workspaceId, dayStart, dayEnd]),
      )?.n);
      for (const row of this.all(
        `SELECT a.kind AS kind, COUNT(*) AS count FROM crm_activities a WHERE a.workspace_id = ? AND a.deleted_at IS NULL AND a.created_at >= ? AND a.created_at < ?${aMine} GROUP BY a.kind ORDER BY count DESC, a.kind ASC`,
        ...(scope === "mine" ? [workspaceId, fromMs, toMs, actor.id, actor.id] : [workspaceId, fromMs, toMs]),
      )) {
        const kind = str(row.kind);
        activitiesByType.push({ kind, label: kind ? `${kind[0]!.toUpperCase()}${kind.slice(1)}` : "Other", count: num(row.count) });
      }
    }
    let mailSentThisWeek = 0;
    if (canMail) {
      const mMine = scope === "mine" ? " AND created_by = ?" : "";
      mailSentThisWeek = num(this.get(
        `SELECT COUNT(*) AS n FROM crm_email_events WHERE workspace_id = ? AND deleted_at IS NULL AND direction = 'outbound' AND status = 'sent' AND created_at >= ? AND created_at < ?${mMine}`,
        ...(scope === "mine" ? [workspaceId, weekStart, weekEnd, actor.id] : [workspaceId, weekStart, weekEnd]),
      )?.n);
    }
    return {
      workspaceId,
      from,
      to,
      scope,
      generatedAt: now,
      cards: {
        openLeads,
        leadsWonThisMonth,
        pipelineValue,
        pipelineCurrency: CRM_DEFAULT_CURRENCY,
        quotesSent,
        quotesAccepted,
        activitiesDueToday,
        mailSentThisWeek,
      },
      charts: { leadsByStage, leadsBySource, wonLostByMonth, activitiesByType },
    };
  }

  private dashboardPdfData(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): { filename: string; data: ReturnType<CrmManager["dashboard"]> } {
    const data = this.dashboard(workspaceId, payload, actor);
    return { filename: `crm-dashboard-${data.from}-to-${data.to}.pdf`, data };
  }

  dashboardPdf(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): { filename: string; mime: string; dataBase64: string } {
    const { filename, data } = this.dashboardPdfData(workspaceId, payload, actor);
    const pdf = buildDashboardPdf(data);
    return { filename, mime: "application/pdf", dataBase64: pdf.toString("base64") };
  }

  dashboardPdfStream(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): { filename: string; mime: string; chunks: Generator<Uint8Array> } {
    const { filename, data } = this.dashboardPdfData(workspaceId, payload, actor);
    return { filename, mime: "application/pdf", chunks: dashboardPdfChunks(data) };
  }

  // ---- A10: mapped CSV import ----
  private importEntity(raw: unknown): CrmImportEntity {
    const value = String(raw ?? "").trim().toLowerCase();
    if (value === "leads" || value === "deals") return "leads";
    if (value === "persons" || value === "contacts") return "persons";
    if (value === "organisations" || value === "organizations" || value === "companies") return "organisations";
    if (value === "products") return "products";
    throw new CrmError(400, "Choose leads, persons, organisations or products.");
  }

  private importAttrEntity(entity: CrmImportEntity): CrmAttributeEntity {
    return entity === "leads" ? "lead" : entity === "persons" ? "person" : entity === "organisations" ? "organisation" : "product";
  }

  private exportAttrEntity(entity: CrmExportEntity): CrmAttributeEntity {
    return entity === "leads" ? "lead" : entity === "persons" ? "person" : entity === "organisations" ? "organisation" : entity === "products" ? "product" : entity === "quotes" ? "quote" : "activity";
  }

  private importPermission(entity: CrmImportEntity | CrmExportEntity, action: "create" | "export"): string {
    return `${entity}.${action}`;
  }

  private parseMappedCsv(csv: unknown): { columns: string[]; rows: { line: number; cells: string[] }[] } {
    if (typeof csv !== "string" || !csv.trim()) throw new CrmError(400, "The CSV file is empty.");
    if (Buffer.byteLength(csv, "utf8") > CRM_MAX_IMPORT_BYTES) {
      throw new CrmError(413, `The CSV file is larger than the ${Math.round(CRM_MAX_IMPORT_BYTES / (1024 * 1024))} MB cap.`);
    }
    const table = parseCsv(csv).filter((row) => row.some((cell) => cell.trim() !== ""));
    if (!table.length) throw new CrmError(400, "The CSV file is empty.");
    const header = table[0]!;
    const columns = header.map((cell, index) => cell.trim() || `Column ${index + 1}`);
    const dataRows = table.slice(1);
    if (dataRows.length > CRM_MAX_IMPORT_ROWS) {
      throw new CrmError(413, `Use at most ${CRM_MAX_IMPORT_ROWS} rows per import. The file has ${dataRows.length} rows.`);
    }
    return { columns, rows: dataRows.map((cells, index) => ({ line: index + 2, cells })) };
  }

  private resolveImportMapping(
    workspaceId: string,
    entity: CrmImportEntity,
    columns: string[],
    rawMapping: unknown,
  ): { mapping: CrmImportMapping; attrAliases: Map<string, string> } {
    const fields = CRM_IMPORT_FIELDS[entity];
    const allowed = new Set(fields.map((field) => field.key));
    const attributes = this.attributeRows(workspaceId, this.importAttrEntity(entity)).map((row) => this.attributeFromRow(row));
    const attrAliases = new Map<string, string>();
    for (const attr of attributes) {
      allowed.add(`${CRM_IMPORT_CUSTOM_PREFIX}${attr.key}`);
      attrAliases.set(normalizeCsvHeader(attr.key), `${CRM_IMPORT_CUSTOM_PREFIX}${attr.key}`);
      attrAliases.set(normalizeCsvHeader(attr.label), `${CRM_IMPORT_CUSTOM_PREFIX}${attr.key}`);
    }
    const mapping: CrmImportMapping = {};
    if (rawMapping && typeof rawMapping === "object" && !Array.isArray(rawMapping)) {
      const entries = Object.entries(rawMapping as Record<string, unknown>);
      for (const [columnKey, targetRaw] of entries) {
        const target = typeof targetRaw === "string" ? targetRaw.trim() : "";
        if (!target) continue;
        if (!allowed.has(target)) throw new CrmError(400, `Unknown import target: ${target}.`);
        let index = /^\d+$/.test(columnKey) ? Number(columnKey) : columns.findIndex((name) => name === columnKey);
        if (index < 0 || index >= columns.length) {
          index = columns.findIndex((name) => normalizeCsvHeader(name) === normalizeCsvHeader(columnKey));
        }
        if (index < 0) throw new CrmError(400, `CSV column "${columnKey}" was not found.`);
        mapping[String(index)] = target;
      }
    } else {
      const aliases: Record<string, string[]> = {
        name: ["name", "full_name", "contact_name", "company_name", "organisation", "organization"],
        title: ["title", "job_title", "role"],
        email: ["email", "e_mail", "mail", "contact_email"],
        phone: ["phone", "mobile", "phone_number"],
        companyName: ["company", "company_name", "organisation", "organization"],
        personEmail: ["person_email", "contact_email", "email"],
        closeDate: ["close_date", "closedate", "close date"],
        leadType: ["lead_type", "type"],
        jobTitle: ["job_title", "title", "role"],
        active: ["active", "enabled"],
        price: ["price", "unit_price"],
        sku: ["sku", "code"],
      };
      const usedTargets = new Set<string>();
      columns.forEach((column, index) => {
        const normalized = normalizeCsvHeader(column);
        const fieldMatch = fields.find((field) => field.key.toLowerCase() === normalized)
          ?? fields.find((field) => normalizeCsvHeader(field.label) === normalized)
          ?? fields.find((field) => (aliases[field.key] ?? []).includes(normalized));
        let target = fieldMatch && !usedTargets.has(fieldMatch.key) ? fieldMatch.key : "";
        if (!target) {
          const custom = attrAliases.get(normalized);
          if (custom && !usedTargets.has(custom)) target = custom;
        }
        if (target) {
          mapping[String(index)] = target;
          usedTargets.add(target);
        }
      });
    }
    const mappedTargets = new Set(Object.values(mapping));
    if (entity === "leads" && !mappedTargets.has("title")) throw new CrmError(400, "Map a CSV column to Lead title.");
    if (entity === "persons" && !mappedTargets.has("name") && !mappedTargets.has("email")) {
      throw new CrmError(400, "Map a CSV column to Name or Email.");
    }
    if (entity === "organisations" && !mappedTargets.has("name")) throw new CrmError(400, "Map a CSV column to Name.");
    if (entity === "products" && !mappedTargets.has("name")) throw new CrmError(400, "Map a CSV column to Name.");
    return { mapping, attrAliases };
  }

  private evaluateMappedRow(
    workspaceId: string,
    entity: CrmImportEntity,
    cells: string[],
    mapping: CrmImportMapping,
    actor: CrmActor,
  ): { mapped: Record<string, string>; attributes: Record<string, string>; errors: string[] } {
    const mapped: Record<string, string> = {};
    const attributes: Record<string, string> = {};
    for (const [indexKey, target] of Object.entries(mapping)) {
      const value = (cells[Number(indexKey)] ?? "").trim().slice(0, 4000);
      if (target.startsWith(CRM_IMPORT_CUSTOM_PREFIX)) attributes[target.slice(CRM_IMPORT_CUSTOM_PREFIX.length)] = value;
      else mapped[target] = value;
    }
    const errors: string[] = [];
    try {
      if (entity === "persons") {
        const statusRaw = (mapped.status ?? "").trim().toLowerCase();
        const status = statusRaw === "" ? "lead" : statusRaw === "lead" || statusRaw === "customer" ? statusRaw : "";
        if (!status) errors.push("Status must be lead or customer.");
        const checked = validateContactInput({
          name: mapped.name ?? "",
          email: mapped.email ?? "",
          phones: mapped.phone ? [mapped.phone] : [],
          title: mapped.title ?? "",
          status: status || "lead",
          description: mapped.description ?? "",
          tags: mapped.tags ?? "",
        });
        if (!checked.ok) errors.push(...Object.values(checked.errors));
        if (mapped.companyName) {
          const company = this.companyByName(workspaceId, mapped.companyName);
          if (!company) errors.push(`Organisation "${mapped.companyName}" was not found.`);
        }
      } else if (entity === "organisations") {
        const checked = validateCompanyInput({
          name: mapped.name ?? "",
          domain: mapped.domain ?? "",
          website: mapped.website ?? "",
          phone: mapped.phone ?? "",
          address: mapped.address ?? "",
          description: mapped.description ?? "",
          tags: mapped.tags ?? "",
        });
        if (!checked.ok) errors.push(...Object.values(checked.errors));
      } else if (entity === "products") {
        const checked = validateProductInput({
          name: mapped.name ?? "",
          sku: mapped.sku ?? "",
          description: mapped.description ?? "",
          price: mapped.price ?? "",
          currency: mapped.currency || CRM_DEFAULT_CURRENCY,
          active: mapped.active ?? "true",
          tags: mapped.tags ?? "",
        });
        if (!checked.ok) errors.push(...Object.values(checked.errors));
      } else {
        const amount = mapped.amount ? parseMoneyInput(mapped.amount) : null;
        if (mapped.amount && amount === null) errors.push("Amount is not a valid number.");
        const currency = normalizeCurrency(mapped.currency ?? "") ?? CRM_DEFAULT_CURRENCY;
        const pipeline = mapped.pipeline
          ? this.pipelinesOf(workspaceId).find((item) => item.name.toLowerCase() === mapped.pipeline!.trim().toLowerCase())
          : this.defaultPipeline(workspaceId);
        if (!pipeline) errors.push(`Pipeline "${mapped.pipeline}" was not found.`);
        let stage = pipeline?.stages[0];
        if (pipeline && mapped.stage) {
          stage = pipeline.stages.find((item) => item.name.toLowerCase() === mapped.stage!.trim().toLowerCase());
          if (!stage) errors.push(`Stage "${mapped.stage}" was not found in pipeline "${pipeline.name}".`);
        }
        if (mapped.personEmail && !this.contactByEmail(workspaceId, mapped.personEmail, true)) {
          errors.push(`Person "${mapped.personEmail}" was not found.`);
        }
        if (mapped.companyName && !this.companyByName(workspaceId, mapped.companyName)) {
          errors.push(`Organisation "${mapped.companyName}" was not found.`);
        }
        let closeDate: string | null = null;
        if (mapped.closeDate) {
          closeDate = normalizeDate(mapped.closeDate) ?? null;
          if (!closeDate) errors.push("Close date must be YYYY-MM-DD.");
        }
        if (!stage) errors.push("The pipeline has no stages.");
        const checked = validateDealInput({
          title: mapped.title ?? "",
          amount: mapped.amount && amount !== null ? mapped.amount : null,
          currency,
          closeDate,
          pipelineId: pipeline?.id ?? "",
          stageId: stage?.id ?? "",
          description: mapped.description ?? "",
          leadType: mapped.leadType ?? "",
          source: mapped.source ?? "",
          tags: mapped.tags ?? "",
        });
        if (!checked.ok) errors.push(...Object.values(checked.errors));
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "Row validation failed.");
    }
    try {
      this.prepareAttributes(workspaceId, this.importAttrEntity(entity), null, attributes, actor);
    } catch (error) {
      if (error instanceof CrmError && error.errors) errors.push(...Object.values(error.errors));
      else errors.push(error instanceof Error ? error.message : "Custom attributes failed validation.");
    }
    return { mapped, attributes, errors: [...new Set(errors)] };
  }

  private findImportDuplicate(
    workspaceId: string,
    entity: CrmImportEntity,
    mapped: Record<string, string>,
    attributes: Record<string, string>,
    seen: Map<string, number>,
  ): { field: CrmImportDuplicateField | null; of: string | null } {
    const check = (field: CrmImportDuplicateField, value: string, existingId: string | null): { field: CrmImportDuplicateField; of: string } | null => {
      const normalized = value.trim().toLowerCase();
      if (!normalized) return null;
      const key = `${field}:${normalized}`;
      const earlier = seen.get(key);
      if (earlier !== undefined) return { field, of: `row ${earlier}` };
      seen.set(key, seen.get("__current") ?? 0);
      return existingId ? { field, of: existingId } : null;
    };
    if (entity === "persons") {
      const email = mapped.email ?? "";
      if (email) {
        const match = this.contactByEmail(workspaceId, email, true);
        const found = check("email", email, match?.id ?? null);
        if (found) return found;
      }
      const phone = mapped.phone ?? "";
      if (phone) {
        const row = this.get(
          "SELECT id FROM crm_contacts WHERE workspace_id = ? AND deleted_at IS NULL AND (phones LIKE ? OR EXISTS (SELECT 1 FROM crm_contact_methods m WHERE m.contact_id = crm_contacts.id AND m.kind = 'phone' AND replace(m.value, ' ', '') = replace(?, ' ', ''))) LIMIT 1",
          workspaceId,
          `%${phone}%`,
          phone,
        );
        const found = check("phone", phone, row ? str(row.id) : null);
        if (found) return found;
      }
      const name = mapped.name ?? "";
      if (name) {
        const row = this.get("SELECT id FROM crm_contacts WHERE workspace_id = ? AND deleted_at IS NULL AND lower(name) = ? LIMIT 1", workspaceId, name.toLowerCase());
        const found = check("name", name, row ? str(row.id) : null);
        if (found) return found;
      }
      return { field: null, of: null };
    }
    if (entity === "organisations") {
      const phone = mapped.phone ?? "";
      if (phone) {
        const row = this.get("SELECT id FROM crm_companies WHERE workspace_id = ? AND deleted_at IS NULL AND replace(phone, ' ', '') = replace(?, ' ', '') LIMIT 1", workspaceId, phone);
        const found = check("phone", phone, row ? str(row.id) : null);
        if (found) return found;
      }
      const domain = normalizeDomain(mapped.domain || mapped.website || "");
      if (domain) {
        const match = this.companyByDomain(workspaceId, domain, false);
        const found = check("name", domain, match?.id ?? null);
        if (found) return found;
      }
      const name = mapped.name ?? "";
      if (name) {
        const match = this.companyByName(workspaceId, name);
        const found = check("name", name, match?.id ?? null);
        if (found) return found;
      }
      return { field: null, of: null };
    }
    if (entity === "products") {
      const name = mapped.name ?? "";
      if (name) {
        const row = this.get("SELECT id FROM crm_products WHERE workspace_id = ? AND deleted_at IS NULL AND lower(name) = ? LIMIT 1", workspaceId, name.toLowerCase());
        const found = check("name", name, row ? str(row.id) : null);
        if (found) return found;
      }
      const sku = mapped.sku ?? "";
      if (sku) {
        const row = this.get("SELECT id FROM crm_products WHERE workspace_id = ? AND deleted_at IS NULL AND lower(sku) = ? LIMIT 1", workspaceId, sku.toLowerCase());
        const found = check("name", sku, row ? str(row.id) : null);
        if (found) return found;
      }
      return { field: null, of: null };
    }
    const personEmail = mapped.personEmail ?? "";
    if (personEmail) {
      const match = this.contactByEmail(workspaceId, personEmail, true);
      const found = check("email", personEmail, match?.id ?? null);
      if (found) return found;
    }
    const companyName = mapped.companyName ?? "";
    if (companyName) {
      const match = this.companyByName(workspaceId, companyName);
      const found = check("name", companyName, match?.id ?? null);
      if (found) return found;
    }
    const title = mapped.title ?? "";
    if (title) {
      const row = this.get("SELECT id FROM crm_deals WHERE workspace_id = ? AND deleted_at IS NULL AND lower(title) = ? LIMIT 1", workspaceId, title.toLowerCase());
      const found = check("name", title, row ? str(row.id) : null);
      if (found) return found;
    }
    void attributes;
    return { field: null, of: null };
  }

  planImport(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmImportPlan {
    requireActor(actor);
    const entity = this.importEntity(payload.entity ?? payload.type);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, this.importPermission(entity, "create"));
    const { columns, rows } = this.parseMappedCsv(payload.csv);
    const { mapping } = this.resolveImportMapping(workspaceId, entity, columns, payload.mapping);
    const choicesRaw = payload.choices && typeof payload.choices === "object" && !Array.isArray(payload.choices)
      ? payload.choices as Record<string, unknown>
      : {};
    const seen = new Map<string, number>();
    const planRows: CrmImportPlanRow[] = [];
    let wouldCreate = 0;
    let wouldSkip = 0;
    let invalid = 0;
    let duplicates = 0;
    for (const row of rows) {
      seen.set("__current", row.line);
      const evaluated = this.evaluateMappedRow(workspaceId, entity, row.cells, mapping, actor);
      const duplicate = evaluated.errors.length
        ? { field: null, of: null }
        : this.findImportDuplicate(workspaceId, entity, evaluated.mapped, evaluated.attributes, seen);
      const raw = Object.fromEntries(columns.map((column, index) => [column, (row.cells[index] ?? "").trim()]));
      const choice: CrmImportChoice = choicesRaw[String(row.line)] === "create" ? "create" : "skip";
      let action: CrmImportPlanRow["action"];
      if (evaluated.errors.length) {
        invalid += 1;
        action = "invalid";
      } else if (duplicate.field) {
        duplicates += 1;
        action = choice === "create" ? "create" : "skip";
        if (action === "create") wouldCreate += 1;
        else wouldSkip += 1;
      } else {
        wouldCreate += 1;
        action = "create";
      }
      planRows.push({
        line: row.line,
        raw,
        mapped: evaluated.mapped,
        attributes: evaluated.attributes,
        errors: evaluated.errors,
        duplicateField: duplicate.field,
        duplicateOf: duplicate.of,
        action,
      });
    }
    return {
      entity,
      columns,
      mapping,
      rows: planRows,
      sample: planRows.slice(0, 10),
      summary: { rows: planRows.length, wouldCreate, wouldSkip, invalid, duplicates },
      caps: { maxBytes: CRM_MAX_IMPORT_BYTES, maxRows: CRM_MAX_IMPORT_ROWS },
    };
  }

  private saveMappedImportRow(workspaceId: string, entity: CrmImportEntity, row: CrmImportPlanRow, actor: CrmActor): string {
    const mapped = row.mapped;
    if (entity === "persons") {
      const company = mapped.companyName ? this.companyByName(workspaceId, mapped.companyName) : null;
      const saved = this.saveContact(workspaceId, null, {
        name: mapped.name ?? "",
        email: mapped.email ?? "",
        phones: mapped.phone ? [mapped.phone] : [],
        title: mapped.title ?? "",
        status: mapped.status || "lead",
        description: mapped.description ?? "",
        tags: mapped.tags ?? "",
        companyId: company?.id ?? null,
        attributes: row.attributes,
      }, actor, { source: mapped.source?.trim() || "import" });
      return saved.id;
    }
    if (entity === "organisations") {
      const saved = this.saveCompany(workspaceId, null, {
        name: mapped.name ?? "",
        domain: mapped.domain ?? "",
        website: mapped.website ?? "",
        phone: mapped.phone ?? "",
        address: mapped.address ?? "",
        description: mapped.description ?? "",
        tags: mapped.tags ?? "",
        attributes: row.attributes,
      }, actor, { source: mapped.source?.trim() || "import" });
      return saved.id;
    }
    if (entity === "products") {
      const activeRaw = (mapped.active ?? "").trim().toLowerCase();
      const saved = this.saveProduct(workspaceId, null, {
        name: mapped.name ?? "",
        sku: mapped.sku ?? "",
        description: mapped.description ?? "",
        price: mapped.price ?? 0,
        currency: mapped.currency || CRM_DEFAULT_CURRENCY,
        active: !(activeRaw === "false" || activeRaw === "0" || activeRaw === "no"),
        tags: mapped.tags ?? "",
        attributes: row.attributes,
      }, actor);
      return saved.id;
    }
    const pipeline = mapped.pipeline
      ? this.pipelinesOf(workspaceId).find((item) => item.name.toLowerCase() === mapped.pipeline.trim().toLowerCase())
      : this.defaultPipeline(workspaceId);
    const stage = mapped.stage
      ? pipeline?.stages.find((item) => item.name.toLowerCase() === mapped.stage.trim().toLowerCase())
      : pipeline?.stages[0];
    const contact = mapped.personEmail ? this.contactByEmail(workspaceId, mapped.personEmail, true) : null;
    const company = mapped.companyName ? this.companyByName(workspaceId, mapped.companyName) : null;
    const saved = this.saveDeal(workspaceId, null, {
      title: mapped.title ?? "",
      amount: mapped.amount || null,
      currency: mapped.currency || CRM_DEFAULT_CURRENCY,
      closeDate: mapped.closeDate || null,
      contactId: contact?.id ?? null,
      companyId: company?.id ?? null,
      pipelineId: pipeline?.id,
      stageId: stage?.id,
      description: mapped.description ?? "",
      leadType: mapped.leadType ?? "",
      source: mapped.source ?? "",
      tags: mapped.tags ?? "",
      attributes: row.attributes,
    }, actor, { source: "import" });
    return saved.id;
  }

  commitImportV2(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmImportRunResult {
    const plan = this.planImport(workspaceId, payload, actor);
    const results: CrmImportRunRow[] = [];
    let imported = 0;
    let skipped = 0;
    let invalid = 0;
    for (const row of plan.rows) {
      if (row.action === "skip") {
        skipped += 1;
        results.push({ line: row.line, status: "skipped" });
        continue;
      }
      if (row.action === "invalid") {
        invalid += 1;
        results.push({ line: row.line, status: "invalid", error: row.errors.join(" ") || "Check the row." });
        continue;
      }
      try {
        const recordId = this.saveMappedImportRow(workspaceId, plan.entity, row, actor);
        imported += 1;
        results.push({ line: row.line, status: "created", recordId });
      } catch (error) {
        invalid += 1;
        results.push({ line: row.line, status: "invalid", error: error instanceof Error ? error.message : "Row failed." });
      }
    }
    return {
      entity: plan.entity,
      imported,
      skipped,
      invalid,
      results,
      summary: { rows: plan.rows.length, created: imported, skipped, invalid },
      caps: plan.caps,
    };
  }

  // ---- A10: picked-column streaming CSV export ----
  private exportEntity(raw: unknown): CrmExportEntity {
    const value = String(raw ?? "").trim().toLowerCase();
    if (CRM_EXPORT_ENTITIES.includes(value as CrmExportEntity)) return value as CrmExportEntity;
    if (value === "deals") return "leads";
    if (value === "contacts") return "persons";
    if (value === "companies") return "organisations";
    throw new CrmError(400, `Choose an export entity: ${CRM_EXPORT_ENTITIES.join(", ")}.`);
  }

  private exportColumns(workspaceId: string, entity: CrmExportEntity, columnsRaw: unknown): { key: string; label: string }[] {
    const requested = Array.isArray(columnsRaw)
      ? columnsRaw.map((item) => String(item).trim()).filter(Boolean)
      : typeof columnsRaw === "string"
        ? columnsRaw.split(",").map((item) => item.trim()).filter(Boolean)
        : [];
    const base = CRM_EXPORT_FIELDS[entity];
    const attributes = this.attributeRows(workspaceId, this.exportAttrEntity(entity)).map((row) => this.attributeFromRow(row));
    const keys = requested.length ? requested : base.map((field) => field.key);
    const columns: { key: string; label: string }[] = [];
    const seen = new Set<string>();
    for (const key of keys) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (key.startsWith(CRM_IMPORT_CUSTOM_PREFIX)) {
        const code = key.slice(CRM_IMPORT_CUSTOM_PREFIX.length);
        const attribute = attributes.find((item) => item.key === code);
        if (!attribute) throw new CrmError(400, `Unknown export column: ${key}.`);
        columns.push({ key, label: attribute.label });
      } else {
        const field = base.find((item) => item.key === key);
        if (!field) throw new CrmError(400, `Unknown export column: ${key}.`);
        columns.push({ key, label: field.label });
      }
    }
    return columns;
  }

  private *exportEntityChunks(
    workspaceId: string,
    entityRaw: unknown,
    query: CrmListQuery,
    columnsRaw: unknown,
    actor: CrmActor,
  ): Generator<string, { filename: string; count: number; columns: { key: string; label: string }[]; entity: CrmExportEntity }, void> {
    requireActor(actor);
    const entity = this.exportEntity(entityRaw);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, this.importPermission(entity, "export"));
    const columns = this.exportColumns(workspaceId, entity, columnsRaw);
    const pageSize = 200;
    let page = 1;
    let count = 0;
    let pipelines: ReturnType<CrmManager["pipelinesOf"]> | null = null;
    yield `${toCsv([columns.map((column) => column.label)])}`;
    const maxRows = 100_000;
    while (page * pageSize - pageSize < maxRows) {
      const listQuery: CrmListQuery = { ...query, page, limit: pageSize };
      let items: Record<string, unknown>[] = [];
      let hasMore = false;
      if (entity === "leads") {
        const list = this.listDeals(workspaceId, listQuery);
        items = list.items as unknown as Record<string, unknown>[];
        hasMore = list.hasMore;
        pipelines = pipelines ?? this.pipelinesOf(workspaceId);
      } else if (entity === "persons") {
        const list = this.listContacts(workspaceId, listQuery);
        items = list.items as unknown as Record<string, unknown>[];
        hasMore = list.hasMore;
      } else if (entity === "organisations") {
        const list = this.listCompanies(workspaceId, listQuery);
        items = list.items as unknown as Record<string, unknown>[];
        hasMore = list.hasMore;
      } else if (entity === "products") {
        const list = this.listProducts(workspaceId, listQuery, actor);
        items = list.items as unknown as Record<string, unknown>[];
        hasMore = list.hasMore;
      } else if (entity === "quotes") {
        const list = this.listQuotes(workspaceId, listQuery, actor);
        items = list.items.map((item) => this.withAttributes("quote", item)) as unknown as Record<string, unknown>[];
        hasMore = list.hasMore;
      } else {
        const list = this.listActivities(workspaceId, listQuery, actor);
        items = list.items.map((item) => this.withAttributes("activity", item)) as unknown as Record<string, unknown>[];
        hasMore = list.hasMore;
      }
      if (!items.length) break;
      const rows = items.map((item) => {
        const attributes = (item.attributes && typeof item.attributes === "object" ? item.attributes : {}) as Record<string, string>;
        return columns.map((column) => {
          if (column.key.startsWith(CRM_IMPORT_CUSTOM_PREFIX)) {
            return attributes[column.key.slice(CRM_IMPORT_CUSTOM_PREFIX.length)] ?? "";
          }
          return this.exportCellValue(entity, item, column.key, pipelines);
        });
      });
      count += items.length;
      yield toCsv(rows);
      if (!hasMore || items.length < pageSize || count >= maxRows) break;
      page += 1;
    }
    const stamp = new Date(this.now()).toISOString().slice(0, 10);
    return { filename: `crm-${entity}-${stamp}.csv`, count, columns, entity };
  }

  private exportCellValue(
    entity: CrmExportEntity,
    item: Record<string, unknown>,
    key: string,
    pipelines: ReturnType<CrmManager["pipelinesOf"]> | null,
  ): string {
    const iso = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? new Date(value).toISOString() : "");
    const list = (value: unknown) => (Array.isArray(value) ? value.join("; ") : "");
    const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
    if (key === "createdAt") return iso(item.createdAt);
    if (key === "updatedAt") return iso(item.updatedAt);
    if (key === "ownerId") return text(item.ownerId);
    if (entity === "leads") {
      const pipeline = pipelines?.find((entry) => entry.id === item.pipelineId);
      const stage = pipeline?.stages.find((entry) => entry.id === item.stageId);
      if (key === "stage") return stage?.name ?? "";
      if (key === "pipeline") return pipeline?.name ?? "";
      if (key === "amount") return formatMinorInput(item.amount as number | null);
      if (key === "title") return text(item.title);
      if (key === "currency") return text(item.currency);
      if (key === "outcome") return text(item.outcome);
      if (key === "source") return text(item.source);
      if (key === "closeDate") return text(item.closeDate);
    }
    if (entity === "persons") {
      if (key === "phone") return list(item.phones);
      return text(item[key]);
    }
    if (entity === "organisations") {
      if (key === "tags") return list(item.tags);
      if (key === "name" || key === "domain" || key === "website" || key === "phone" || key === "address") return text(item[key]);
    }
    if (entity === "products") {
      if (key === "price") return formatMinorInput(item.price as number | null);
      if (key === "tags") return list(item.tags);
      if (key === "active") return item.active ? "true" : "false";
      return text(item[key]);
    }
    if (entity === "quotes") {
      if (key === "total") return formatMinorInput((item.grandTotal as number | undefined) ?? (item.total as number | undefined) ?? 0);
      if (key === "number" || key === "subject" || key === "status" || key === "currency") return text(item[key]);
    }
    if (entity === "activities") {
      if (key === "kind" || key === "title") return text(item[key]);
      if (key === "dueAt") return iso(item.dueAt ?? item.startsAt);
      if (key === "completedAt") return iso(item.completedAt);
    }
    return text(item[key]);
  }

  exportEntityCsv(
    workspaceId: string,
    entity: unknown,
    query: CrmListQuery,
    columnsRaw: unknown,
    actor: CrmActor,
  ): CrmExportResult {
    const iterator = this.exportEntityChunks(workspaceId, entity, query, columnsRaw, actor);
    let csv = "";
    let meta: { filename: string; count: number; columns: { key: string; label: string }[]; entity: CrmExportEntity } | undefined;
    while (true) {
      const next = iterator.next();
      if (next.done) {
        meta = next.value;
        break;
      }
      csv += next.value;
    }
    return { entity: meta?.entity ?? "leads", filename: meta?.filename ?? "crm-export.csv", csv, count: meta?.count ?? 0, columns: meta?.columns ?? [] };
  }

  streamEntityCsv(
    workspaceId: string,
    entity: unknown,
    query: CrmListQuery,
    columnsRaw: unknown,
    actor: CrmActor,
    write: (chunk: string) => void,
  ): { filename: string; count: number; columns: { key: string; label: string }[]; entity: CrmExportEntity } {
    const iterator = this.exportEntityChunks(workspaceId, entity, query, columnsRaw, actor);
    while (true) {
      const next = iterator.next();
      if (next.done) return next.value;
      write(next.value);
    }
  }

  // ---- A10: document capture ----
  captureStatus(): CrmCaptureStatus {
    return { available: Boolean(this.documentExtractor), maxBytes: CRM_DOCUMENT_MAX_BYTES, types: CRM_DOCUMENT_TYPES };
  }

  async extractDocument(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): Promise<CrmCaptureResult> {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    const entity: CrmCaptureEntity = payload.entity === "person" ? "person" : payload.entity === "lead" ? "lead" : (() => {
      throw new CrmError(400, "Choose Lead or Person for document capture.");
    })();
    this.requirePermission(workspaceId, actor, entity === "lead" ? "leads.create" : "persons.create");
    const mime = String(payload.mime ?? "").trim().toLowerCase();
    if (!(CRM_DOCUMENT_TYPES as readonly string[]).includes(mime)) {
      throw new CrmError(400, "Upload a PDF, PNG, JPEG or WebP file.");
    }
    const data = String(payload.dataBase64 ?? "").replace(/^data:[^,]+,/, "");
    if (!data) throw new CrmError(400, "Choose a document to read.");
    const bytes = Buffer.from(data, "base64");
    if (!bytes.length) throw new CrmError(400, "Choose a document to read.");
    if (bytes.length > CRM_DOCUMENT_MAX_BYTES) {
      throw new CrmError(413, `The document is larger than the ${Math.round(CRM_DOCUMENT_MAX_BYTES / (1024 * 1024))} MB upload limit.`);
    }
    if (!this.documentExtractor) {
      throw new CrmError(503, "No AI provider is set. Type the fields by hand.");
    }
    let raw: string | null;
    try {
      raw = await this.documentExtractor({
        entity,
        fileName: String(payload.fileName ?? "document").slice(0, 200),
        mime,
        dataBase64: bytes.toString("base64"),
      });
    } catch (error) {
      throw new CrmError(502, error instanceof Error ? `The document could not be read: ${error.message}` : "The document could not be read.");
    }
    if (!raw) throw new CrmError(503, "No AI provider is set. Type the fields by hand.");
    let parsed: Record<string, unknown> = {};
    try {
      const value = JSON.parse(raw) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
    } catch {
      throw new CrmError(502, "The AI provider did not return usable fields. Type the fields by hand.");
    }
    const text = (key: string) => (typeof parsed[key] === "string" ? parsed[key].trim().slice(0, 4000) : "");
    const fields: CrmCaptureFields = {
      title: text("title"),
      description: text("description"),
      amount: text("amount"),
      currency: text("currency") || CRM_DEFAULT_CURRENCY,
      closeDate: text("closeDate"),
      leadType: text("leadType"),
      name: text("name"),
      email: text("email"),
      phone: text("phone"),
      jobTitle: text("jobTitle") || text("title"),
      companyName: text("companyName"),
    };
    return { entity, fields, saved: false };
  }

  exportCsv(
    workspaceId: string,
    type: unknown,
    query: CrmListQuery,
    actor: CrmActor,
  ): { filename: string; csv: string; count: number } {
    requireActor(actor);
    requireAdmin(actor, "export CRM data");
    this.ensureWorkspace(workspaceId);
    if (type !== "contacts" && type !== "companies" && type !== "deals") throw new CrmError(400, "type must be contacts, companies or deals.");
    const importType: CrmImportType = type;
    const rows: (string | number | null)[][] = [[...CRM_CSV_COLUMNS[importType]]];
    if (importType === "contacts") {
      const list = this.listContacts(workspaceId, { ...query, page: 1, limit: CRM_MAX_PAGE_SIZE });
      const items: CrmContact[] = [...list.items];
      for (let page = 2; list.hasMore && items.length < CRM_MAX_EXPORT_ROWS; page += 1) {
        const next = this.listContacts(workspaceId, { ...query, page, limit: CRM_MAX_PAGE_SIZE });
        if (!next.items.length) break;
        items.push(...next.items);
      }
      const companies = new Map<string, string>();
      for (const company of this.visibleCompanies(workspaceId, CRM_MAX_EXPORT_ROWS)) companies.set(company.id, company.name);
      for (const contact of items.slice(0, CRM_MAX_EXPORT_ROWS)) {
        rows.push([
          contact.name,
          contact.email,
          contact.phones[0] ?? "",
          contact.title,
          contact.companyId ? companies.get(contact.companyId) ?? "" : "",
          contact.status,
          contact.tags.join("; "),
          contact.scope,
        ]);
      }
    } else if (importType === "companies") {
      const list = this.listCompanies(workspaceId, { ...query, page: 1, limit: CRM_MAX_PAGE_SIZE });
      const items: CrmCompany[] = [...list.items];
      for (let page = 2; list.hasMore && items.length < CRM_MAX_EXPORT_ROWS; page += 1) {
        const next = this.listCompanies(workspaceId, { ...query, page, limit: CRM_MAX_PAGE_SIZE });
        if (!next.items.length) break;
        items.push(...next.items);
      }
      for (const company of items.slice(0, CRM_MAX_EXPORT_ROWS)) {
        rows.push([
          company.name,
          company.domain,
          company.website,
          company.phone,
          company.address,
          company.tags.join("; "),
          company.scope,
        ]);
      }
    } else {
      const list = this.listDeals(workspaceId, { ...query, page: 1, limit: CRM_MAX_PAGE_SIZE });
      const items: CrmDeal[] = [...list.items];
      for (let page = 2; list.hasMore && items.length < CRM_MAX_EXPORT_ROWS; page += 1) {
        const next = this.listDeals(workspaceId, { ...query, page, limit: CRM_MAX_PAGE_SIZE });
        if (!next.items.length) break;
        items.push(...next.items);
      }
      const pipelines = this.pipelinesOf(workspaceId);
      const stageNames = new Map<string, string>();
      const pipelineNames = new Map<string, string>();
      for (const pipeline of pipelines) {
        pipelineNames.set(pipeline.id, pipeline.name);
        for (const stage of pipeline.stages) stageNames.set(stage.id, stage.name);
      }
      const contactNames = new Map<string, string>();
      for (const contact of this.visibleContacts(workspaceId, CRM_MAX_EXPORT_ROWS)) contactNames.set(contact.id, contact.email || contact.name);
      const companyNames = new Map<string, string>();
      for (const company of this.visibleCompanies(workspaceId, CRM_MAX_EXPORT_ROWS)) companyNames.set(company.id, company.name);
      for (const deal of items.slice(0, CRM_MAX_EXPORT_ROWS)) {
        rows.push([
          deal.title,
          formatMinorInput(deal.amount),
          deal.currency,
          pipelineNames.get(deal.pipelineId) ?? "",
          stageNames.get(deal.stageId) ?? "",
          deal.contactId ? contactNames.get(deal.contactId) ?? "" : "",
          deal.companyId ? companyNames.get(deal.companyId) ?? "" : "",
          deal.closeDate ?? "",
        ]);
      }
    }
    const date = new Date(this.now()).toISOString().slice(0, 10);
    return { filename: `crm-${importType}-${date}.csv`, csv: toCsv(rows), count: rows.length - 1 };
  }

  private workspaceExport(workspaceId: string): CrmWorkspaceExport {
    const pipelines = this.pipelinesOf(workspaceId);
    const contacts = this.all("SELECT * FROM crm_contacts WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at", workspaceId).map(rowToContact);
    const companies = this.all("SELECT * FROM crm_companies WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at", workspaceId).map(rowToCompany);
    const deals = this.all("SELECT * FROM crm_deals WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at", workspaceId).map(rowToDeal);
    const notes = this.all("SELECT * FROM crm_notes WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at", workspaceId).map(rowToNote);
    const mailLinks = this.all("SELECT * FROM crm_mail_links WHERE workspace_id = ? ORDER BY created_at", workspaceId).map(rowToMailLink);
    return { workspaceId, pipelines, contacts, companies, deals, notes, mailLinks };
  }

  exportJson(workspaceId: string, includeAll: boolean, actor: CrmActor): CrmExport {
    requireActor(actor);
    requireAdmin(actor, "export CRM data");
    this.ensureWorkspace(workspaceId, actor);
    const workspaces: Record<string, CrmWorkspaceExport> = {};
    if (includeAll) {
      const ids = new Set<string>([workspaceId]);
      const tables = ["crm_pipelines", "crm_contacts", "crm_companies", "crm_deals", "crm_notes", "crm_mail_links"];
      for (const table of tables) {
        for (const row of this.all(`SELECT DISTINCT workspace_id FROM ${table}`)) ids.add(str(row.workspace_id));
      }
      for (const id of [...ids].sort()) {
        if (!id) continue;
        if (id !== workspaceId && !this.get("SELECT id FROM crm_pipelines WHERE workspace_id = ? AND deleted_at IS NULL LIMIT 1", id)) continue;
        workspaces[id] = this.workspaceExport(id);
      }
    } else {
      workspaces[workspaceId] = this.workspaceExport(workspaceId);
    }
    return {
      format: CRM_EXPORT_FORMAT,
      version: CRM_SCHEMA_VERSION,
      exportedAt: this.now(),
      scope: includeAll ? "organisation" : "workspace",
      workspaces,
    };
  }

  private importHeaders(type: CrmImportType, headerRow: string[]): { headers: string[]; index: Record<string, number> } {
    const headers = headerRow.map(normalizeCsvHeader);
    const aliases: Record<CrmImportType, Record<string, string[]>> = {
      contacts: {
        name: ["name", "full_name", "contact", "contact_name"],
        email: ["email", "e_mail", "mail"],
        phone: ["phone", "mobile", "phone_number"],
        title: ["title", "job_title", "role"],
        company: ["company", "company_name", "organisation", "organization"],
        status: ["status"],
        tags: ["tags"],
        scope: ["scope", "sharing"],
      },
      companies: {
        name: ["name", "company", "company_name"],
        domain: ["domain", "domain_name"],
        website: ["website", "url", "site"],
        phone: ["phone", "mobile"],
        address: ["address"],
        tags: ["tags"],
        scope: ["scope", "sharing"],
      },
      deals: {
        title: ["title", "name", "deal", "deal_title"],
        amount: ["amount", "value", "deal_value"],
        currency: ["currency"],
        pipeline: ["pipeline"],
        stage: ["stage"],
        contact_email: ["contact_email", "contact", "email"],
        company: ["company", "company_name"],
        close_date: ["close_date", "closedate", "close date"],
      },
    };
    const index: Record<string, number> = {};
    for (const [key, names] of Object.entries(aliases[type])) {
      const found = csvColumn(headers, names);
      if (found >= 0) index[key] = found;
    }
    return { headers, index };
  }

  private parseImportRows(type: CrmImportType, csv: string): { rowCount: number; rows: { line: number; values: Record<string, string>; raw: Record<string, string> }[]; headers: string[]; index: Record<string, number> } {
    if (typeof csv !== "string" || !csv.trim()) throw new CrmError(400, "The CSV file is empty.");
    if (Buffer.byteLength(csv, "utf8") > CRM_MAX_IMPORT_BYTES) throw new CrmError(413, "The CSV file is larger than 10 MB.");
    const table = parseCsv(csv).filter((row) => row.some((cell) => cell.trim() !== ""));
    if (table.length < 1) throw new CrmError(400, "The CSV file is empty.");
    const headerRow = table[0]!;
    const { headers, index } = this.importHeaders(type, headerRow);
    if (type === "contacts" && index.name === undefined && index.email === undefined) {
      throw new CrmError(400, "The contacts CSV needs a name or email column.");
    }
    if (type === "companies" && index.name === undefined) throw new CrmError(400, "The companies CSV needs a name column.");
    if (type === "deals" && index.title === undefined) throw new CrmError(400, "The deals CSV needs a title column.");
    if (table.length - 1 > CRM_MAX_IMPORT_ROWS) throw new CrmError(400, `Use at most ${CRM_MAX_IMPORT_ROWS} rows per import.`);
    const rows = table.slice(1).map((cells, offset) => {
      const values: Record<string, string> = {};
      for (const key of Object.keys(index)) values[key] = (cells[index[key]!] ?? "").trim().slice(0, 4000);
      return { line: offset + 2, values, raw: Object.fromEntries(headers.map((header, i) => [header, (cells[i] ?? "").trim()])) };
    });
    return { rowCount: rows.length, rows, headers, index };
  }

  private evaluateImportRow(
    workspaceId: string,
    type: CrmImportType,
    values: Record<string, string>,
  ): { ok: true; value: Record<string, unknown>; duplicateOf?: string } | { ok: false; errors: string[]; duplicate: boolean; duplicateOf?: string } {
    const errors: string[] = [];
    let duplicateOf: string | undefined;
    if (type === "contacts") {
      const statusRaw = (values.status ?? "").trim().toLowerCase();
      const status = statusRaw === "" ? "lead" : statusRaw === "lead" || statusRaw === "customer" ? statusRaw : "";
      if (!status) errors.push("Status must be lead or customer.");
      const scope = (values.scope ?? "").trim().toLowerCase();
      if (scope && scope !== "workspace" && scope !== "organisation") errors.push("Scope must be workspace or organisation.");
      const checked = validateContactInput({
        name: values.name ?? "",
        email: values.email ?? "",
        phones: values.phone ? [values.phone] : [],
        title: values.title ?? "",
        status: status || "lead",
        tags: values.tags ?? "",
      });
      if (!checked.ok) errors.push(...Object.values(checked.errors));
      const value = checked.ok ? checked.value : null;
      if (value) {
        if (value.email) {
          const existing = this.contactByEmail(workspaceId, value.email);
          if (existing) duplicateOf = existing.id;
        }
        if (values.company) {
          const company = this.companyByName(workspaceId, values.company);
          if (!company) errors.push(`Company "${values.company}" was not found.`);
        }
        if (scope === "organisation") value.scope = "organisation";
      }
      if (errors.length) return { ok: false, errors, duplicate: false };
      return { ok: true, value: { ...(value as Record<string, unknown>), companyName: values.company ?? "" }, ...(duplicateOf ? { duplicateOf } : {}) };
    }
    if (type === "companies") {
      const scope = (values.scope ?? "").trim().toLowerCase();
      if (scope && scope !== "workspace" && scope !== "organisation") errors.push("Scope must be workspace or organisation.");
      const checked = validateCompanyInput({
        name: values.name ?? "",
        domain: values.domain ?? "",
        website: values.website ?? "",
        phone: values.phone ?? "",
        address: values.address ?? "",
        tags: values.tags ?? "",
      });
      if (!checked.ok) errors.push(...Object.values(checked.errors));
      const value = checked.ok ? checked.value : null;
      if (value) {
        const domain = value.domain || normalizeDomain(values.website ?? "");
        if (domain) {
          const existing = this.companyByDomain(workspaceId, domain, false);
          if (existing) duplicateOf = existing.id;
        }
        if (!duplicateOf) {
          const byName = this.all(
            "SELECT * FROM crm_companies WHERE workspace_id = ? AND deleted_at IS NULL AND lower(name) = ? LIMIT 1",
            workspaceId,
            value.name.toLowerCase(),
          )[0];
          if (byName) duplicateOf = str(byName.id);
        }
        if (scope === "organisation") value.scope = "organisation";
      }
      if (errors.length) return { ok: false, errors, duplicate: false };
      return { ok: true, value: value as Record<string, unknown>, ...(duplicateOf ? { duplicateOf } : {}) };
    }
    // deals
    const amountRaw = values.amount ?? "";
    const amount = parseMoneyInput(amountRaw);
    if (amountRaw && amount === null) errors.push("Amount is not a valid number.");
    const currency = normalizeCurrency(values.currency ?? "");
    if (!currency) errors.push("Currency must be a 3-letter code.");
    const defaultPipeline = this.defaultPipeline(workspaceId);
    let pipeline = defaultPipeline;
    if (values.pipeline) {
      const found = this.pipelinesOf(workspaceId).find((item) => item.name.toLowerCase() === values.pipeline.trim().toLowerCase());
      if (!found) errors.push(`Pipeline "${values.pipeline}" was not found.`);
      else pipeline = found;
    }
    let stage = pipeline.stages[0];
    if (values.stage) {
      const found = pipeline.stages.find((item) => item.name.toLowerCase() === values.stage.trim().toLowerCase());
      if (!found) errors.push(`Stage "${values.stage}" was not found in pipeline "${pipeline.name}".`);
      else stage = found;
    }
    let contactId: string | null = null;
    if (values.contact_email) {
      const contact = this.contactByEmail(workspaceId, values.contact_email, true);
      if (!contact) errors.push(`Contact "${values.contact_email}" was not found.`);
      else contactId = contact.id;
    }
    let companyId: string | null = null;
    if (values.company) {
      const company = this.companyByName(workspaceId, values.company);
      if (!company) errors.push(`Company "${values.company}" was not found.`);
      else companyId = company.id;
    }
    let closeDate: string | null = null;
    if (values.close_date) {
      const parsed = normalizeDate(values.close_date);
      if (!parsed) errors.push("Close date must be YYYY-MM-DD.");
      else closeDate = parsed;
    }
    if (!stage) errors.push("The pipeline has no stages.");
    const checked = validateDealInput({
      title: values.title ?? "",
      amount: amountRaw && amount !== null ? amountRaw : null,
      currency: currency ?? CRM_DEFAULT_CURRENCY,
      closeDate,
      contactId,
      companyId,
      pipelineId: pipeline.id,
      stageId: stage?.id ?? "",
    });
    if (!checked.ok) errors.push(...Object.values(checked.errors));
    if (errors.length) return { ok: false, errors, duplicate: false };
    return { ok: true, value: { ...(checked.ok ? checked.value : {}), pipelineName: pipeline.name, stageName: stage?.name ?? "" } };
  }

  previewImport(workspaceId: string, type: unknown, csv: unknown, actor: CrmActor): CrmCsvPreview {
    requireActor(actor);
    requireAdmin(actor, "import CRM data");
    this.ensureWorkspace(workspaceId, actor);
    if (type !== "contacts" && type !== "companies" && type !== "deals") throw new CrmError(400, "type must be contacts, companies or deals.");
    const importType: CrmImportType = type;
    const parsed = this.parseImportRows(importType, typeof csv === "string" ? csv : "");
    const sample: CrmCsvPreviewRow[] = [];
    let valid = 0;
    let invalid = 0;
    let duplicates = 0;
    const seenKeys = new Set<string>();
    for (const row of parsed.rows) {
      const checked = this.evaluateImportRow(workspaceId, importType, row.values);
      let duplicate = false;
      let duplicateOf: string | undefined;
      if (checked.ok) {
        duplicate = !!checked.duplicateOf;
        duplicateOf = checked.duplicateOf;
        const key =
          importType === "contacts"
            ? (row.values.email ?? "").toLowerCase()
            : importType === "companies"
              ? (row.values.domain || row.values.name || "").toLowerCase()
              : "";
        if (key) {
          if (seenKeys.has(key)) {
            duplicate = true;
            duplicateOf = "earlier row in this file";
          }
          seenKeys.add(key);
        }
      }
      const errors = checked.ok ? [] : checked.errors;
      if (errors.length) invalid += 1;
      else {
        valid += 1;
        if (duplicate) duplicates += 1;
      }
      if (sample.length < 20) {
        sample.push({ line: row.line, values: row.values, errors, duplicate, ...(duplicateOf ? { duplicateOf } : {}) });
      }
    }
    return { type: importType, rows: parsed.rowCount, valid, invalid, duplicates, columns: parsed.headers, sample };
  }

  commitImport(
    workspaceId: string,
    type: unknown,
    csv: unknown,
    duplicateMode: unknown,
    actor: CrmActor,
  ): CrmImportResult {
    requireActor(actor);
    requireAdmin(actor, "import CRM data");
    this.ensureWorkspace(workspaceId, actor);
    if (type !== "contacts" && type !== "companies" && type !== "deals") throw new CrmError(400, "type must be contacts, companies or deals.");
    const importType: CrmImportType = type;
    const mode = duplicateMode === "update" ? "update" : "skip";
    const parsed = this.parseImportRows(importType, typeof csv === "string" ? csv : "");
    const result: CrmImportResult = { type: importType, imported: 0, updated: 0, skipped: 0, invalid: 0, errors: [] };
    for (const row of parsed.rows) {
      try {
        const checked = this.evaluateImportRow(workspaceId, importType, row.values);
        if (!checked.ok) {
          result.invalid += 1;
          result.errors.push({ line: row.line, error: checked.errors.join(" ") });
          continue;
        }
        const value = checked.value;
        if (checked.duplicateOf) {
          if (mode === "skip") {
            result.skipped += 1;
            continue;
          }
          if (importType === "contacts") {
            const existing = this.contactRowHome(workspaceId, checked.duplicateOf);
            if (existing) {
              const company = value.companyName ? this.companyByName(workspaceId, str(value.companyName)) : null;
              this.saveContact(workspaceId, checked.duplicateOf, {
                ...(value.name ? { name: value.name } : {}),
                ...(value.email !== undefined ? { email: value.email } : {}),
                ...(value.phones !== undefined ? { phones: value.phones } : {}),
                ...(value.title !== undefined ? { title: value.title } : {}),
                ...(company ? { companyId: company.id } : {}),
                ...(value.status !== undefined ? { status: value.status } : {}),
                ...(value.tags !== undefined ? { tags: value.tags } : {}),
                ...(value.scope !== undefined ? { scope: value.scope } : {}),
              }, actor, { source: "import" });
            }
          } else if (importType === "companies") {
            this.saveCompany(workspaceId, checked.duplicateOf, {
              ...(value.name !== undefined ? { name: value.name } : {}),
              ...(value.domain !== undefined ? { domain: value.domain } : {}),
              ...(value.website !== undefined ? { website: value.website } : {}),
              ...(value.phone !== undefined ? { phone: value.phone } : {}),
              ...(value.address !== undefined ? { address: value.address } : {}),
              ...(value.tags !== undefined ? { tags: value.tags } : {}),
              ...(value.scope !== undefined ? { scope: value.scope } : {}),
            }, actor, { source: "import" });
          }
          result.updated += 1;
          continue;
        }
        if (importType === "contacts") {
          const company = value.companyName ? this.companyByName(workspaceId, str(value.companyName)) : null;
          this.saveContact(workspaceId, null, {
            name: value.name,
            email: value.email,
            emails: value.emails,
            phones: value.phones,
            title: value.title,
            companyId: company?.id ?? null,
            ownerId: actor.id,
            status: value.status,
            tags: value.tags,
            scope: value.scope,
          }, actor, { source: "import" });
        } else if (importType === "companies") {
          this.saveCompany(workspaceId, null, {
            name: value.name,
            domain: value.domain,
            website: value.website,
            phone: value.phone,
            address: value.address,
            ownerId: actor.id,
            tags: value.tags,
            scope: value.scope,
          }, actor, { source: "import" });
        } else {
          this.saveDeal(workspaceId, null, {
            title: value.title,
            amount: typeof value.amount === "number" ? formatMinorInput(value.amount) : null,
            currency: value.currency,
            closeDate: value.closeDate,
            contactId: value.contactId,
            companyId: value.companyId,
            ownerId: actor.id,
            pipelineId: value.pipelineId,
            stageId: value.stageId,
          }, actor, { source: "import" });
        }
        result.imported += 1;
      } catch (error) {
        result.invalid += 1;
        result.errors.push({ line: row.line, error: error instanceof Error ? error.message : "Row failed." });
      }
    }
    return result;
  }

  importJson(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmJsonImportResult {
    requireActor(actor);
    requireAdmin(actor, "import CRM data");
    const data = (payload.data && typeof payload.data === "object" && !Array.isArray(payload.data) ? payload.data : payload) as Record<string, unknown>;
    if (data.format !== CRM_EXPORT_FORMAT) throw new CrmError(400, "This is not a Knowaly CRM export file.");
    const version = typeof data.version === "number" ? data.version : 0;
    if (!Number.isInteger(version) || version < 1 || version > CRM_SCHEMA_VERSION) {
      throw new CrmError(400, "This CRM export version is not supported.");
    }
    const workspacesRaw = data.workspaces;
    if (!workspacesRaw || typeof workspacesRaw !== "object" || Array.isArray(workspacesRaw)) {
      throw new CrmError(400, "This CRM export has no workspaces.");
    }
    const entries = Object.entries(workspacesRaw as Record<string, unknown>).filter(([, value]) => value && typeof value === "object" && !Array.isArray(value));
    if (!entries.length) throw new CrmError(400, "This CRM export has no workspaces.");
    const result: CrmJsonImportResult = { contacts: 0, companies: 0, deals: 0, notes: 0, pipelines: 0, skipped: 0 };
    const explicitTarget = typeof payload.targetWorkspace === "string" && payload.targetWorkspace.trim() ? crmWorkspaceId(payload.targetWorkspace) : null;
    const destinations = entries.map(([sourceId], index) => ({
      sourceId,
      targetWorkspace:
        entries.length === 1 ? explicitTarget ?? workspaceId : (data.scope === "organisation" ? sourceId : explicitTarget ?? workspaceId) || workspaceId,
      index,
    }));
    for (const destination of destinations) {
      const source = (workspacesRaw as Record<string, unknown>)[destination.sourceId] as Record<string, unknown>;
      const target = destination.targetWorkspace;
      const hasPipelines = !!this.get("SELECT id FROM crm_pipelines WHERE workspace_id = ? AND deleted_at IS NULL LIMIT 1", target);
      const exportedPipelines = Array.isArray(source.pipelines) ? source.pipelines : [];
      const pipelineMap = new Map<string, string>();
      const stageMap = new Map<string, string>();
      let importedPipelines = 0;
      let firstImported = true;
      const at = this.now();
      for (const rawPipeline of exportedPipelines) {
        if (!rawPipeline || typeof rawPipeline !== "object" || Array.isArray(rawPipeline)) continue;
        const p = rawPipeline as Record<string, unknown>;
        const nameCheck = validatePipelineName(p.name);
        if (!nameCheck.ok) {
          result.skipped += 1;
          continue;
        }
        const oldId = typeof p.id === "string" ? p.id : "";
        const newId = randomUUID();
        const isDefault = !hasPipelines && p.isDefault === true && firstImported ? 1 : 0;
        const position = typeof p.position === "number" && Number.isFinite(p.position) ? Math.trunc(p.position) : importedPipelines;
        this.run(
          `INSERT INTO crm_pipelines (id, workspace_id, name, is_default, position, created_by, updated_by, created_at, updated_at, revision)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          newId,
          target,
          nameCheck.value,
          isDefault,
          position,
          actor.id,
          actor.id,
          typeof p.createdAt === "number" ? Math.trunc(p.createdAt) : at,
          at,
        );
        if (oldId) pipelineMap.set(oldId, newId);
        importedPipelines += 1;
        firstImported = false;
        const rawStages = Array.isArray(p.stages) ? p.stages : [];
        let stagePosition = 0;
        for (const rawStage of rawStages) {
          if (!rawStage || typeof rawStage !== "object" || Array.isArray(rawStage)) continue;
          const s = rawStage as Record<string, unknown>;
          const stageName = validateStageName(s.name);
          if (!stageName.ok) continue;
          const newStageId = randomUUID();
          this.run(
            "INSERT INTO crm_stages (id, pipeline_id, workspace_id, name, position) VALUES (?, ?, ?, ?, ?)",
            newStageId,
            newId,
            target,
            stageName.value,
            stagePosition,
          );
          if (typeof s.id === "string") stageMap.set(s.id, newStageId);
          stagePosition += 1;
        }
      }
      result.pipelines += importedPipelines;
      if (!hasPipelines && importedPipelines > 0) {
        const defaultRow = this.get("SELECT id FROM crm_pipelines WHERE workspace_id = ? AND is_default = 1 AND deleted_at IS NULL LIMIT 1", target);
        if (!defaultRow) {
          const first = this.get("SELECT id FROM crm_pipelines WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY position, created_at LIMIT 1", target);
          if (first) this.run("UPDATE crm_pipelines SET is_default = 1 WHERE id = ?", str(first.id));
        }
      }
      this.ensureWorkspace(target, actor);
      const pipelineRows = this.pipelinesOf(target);
      if (!pipelineMap.size && pipelineRows[0]) {
        // Exports without pipelines: map any missing ids to the default pipeline below.
      }
      const companyMap = new Map<string, string>();
      const rawCompanies = Array.isArray(source.companies) ? source.companies : [];
      for (const raw of rawCompanies) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const c = raw as Record<string, unknown>;
        const checked = validateCompanyInput(c);
        if (!checked.ok) {
          result.skipped += 1;
          continue;
        }
        const value = checked.value;
        const existing = value.domain ? this.companyByDomain(target, value.domain, false) : null;
        if (existing) {
          if (typeof c.id === "string") companyMap.set(c.id, existing.id);
          result.skipped += 1;
          continue;
        }
        const newId = randomUUID();
        this.run(
          `INSERT INTO crm_companies (id, workspace_id, scope, name, domain, website, phone, address, owner_id, tags, source, search_text, created_by, updated_by, created_at, updated_at, revision)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?, ?, ?, ?, 1)`,
          newId,
          target,
          value.scope ?? "workspace",
          value.name,
          value.domain,
          value.website,
          value.phone,
          value.address,
          value.ownerId,
          JSON.stringify(value.tags),
          companySearchText(value),
          actor.id,
          actor.id,
          typeof c.createdAt === "number" ? Math.trunc(c.createdAt) : at,
          at,
        );
        if (typeof c.id === "string") companyMap.set(c.id, newId);
        result.companies += 1;
      }
      const contactMap = new Map<string, string>();
      const rawContacts = Array.isArray(source.contacts) ? source.contacts : [];
      for (const raw of rawContacts) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const c = raw as Record<string, unknown>;
        const checked = validateContactInput(c);
        if (!checked.ok) {
          result.skipped += 1;
          continue;
        }
        const value = checked.value;
        if (value.email) {
          const existing = this.contactByEmail(target, value.email);
          if (existing) {
            if (typeof c.id === "string") contactMap.set(c.id, existing.id);
            result.skipped += 1;
            continue;
          }
        }
        const newId = randomUUID();
        const companyId = typeof c.companyId === "string" ? companyMap.get(c.companyId) ?? null : null;
        this.run(
          `INSERT INTO crm_contacts (id, workspace_id, scope, name, email, emails, phones, title, company_id, owner_id, status, tags, source, search_text, created_by, updated_by, created_at, updated_at, revision)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?, ?, ?, ?, 1)`,
          newId,
          target,
          value.scope ?? "workspace",
          value.name,
          value.email,
          JSON.stringify(value.emails),
          JSON.stringify(value.phones),
          value.title,
          companyId,
          value.ownerId,
          value.status,
          JSON.stringify(value.tags),
          contactSearchText(value),
          actor.id,
          actor.id,
          typeof c.createdAt === "number" ? Math.trunc(c.createdAt) : at,
          at,
        );
        if (typeof c.id === "string") contactMap.set(c.id, newId);
        result.contacts += 1;
      }
      const defaultPipeline = this.defaultPipeline(target);
      const dealMap = new Map<string, string>();
      const rawDeals = Array.isArray(source.deals) ? source.deals : [];
      for (const raw of rawDeals) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const d = raw as Record<string, unknown>;
        const oldPipelineId = typeof d.pipelineId === "string" ? d.pipelineId : "";
        const newPipelineId = pipelineMap.get(oldPipelineId) ?? defaultPipeline.id;
        const pipelineObj = this.pipelineOf(target, newPipelineId);
        if (!pipelineObj) {
          result.skipped += 1;
          continue;
        }
        const oldStageId = typeof d.stageId === "string" ? d.stageId : "";
        const newStageId = stageMap.get(oldStageId) ?? pipelineObj.stages[0]?.id ?? "";
        const checked = validateDealInput({
          ...d,
          amount: typeof d.amount === "number" ? formatMinorInput(d.amount) : null,
          pipelineId: newPipelineId,
          stageId: newStageId,
          contactId: typeof d.contactId === "string" ? contactMap.get(d.contactId) ?? null : null,
          companyId: typeof d.companyId === "string" ? companyMap.get(d.companyId) ?? null : null,
        });
        if (!checked.ok) {
          result.skipped += 1;
          continue;
        }
        const value = checked.value;
        const newId = randomUUID();
        if (typeof d.id === "string") dealMap.set(d.id, newId);
        this.run(
          `INSERT INTO crm_deals (id, workspace_id, title, amount, currency, close_date, contact_id, company_id, owner_id, pipeline_id, stage_id, source, search_text, created_by, updated_by, created_at, updated_at, revision)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?, ?, ?, ?, 1)`,
          newId,
          target,
          value.title,
          value.amount,
          value.currency,
          value.closeDate,
          value.contactId,
          value.companyId,
          value.ownerId,
          value.pipelineId,
          value.stageId,
          dealSearchText({ title: value.title, currency: value.currency, source: "import" }),
          actor.id,
          actor.id,
          typeof d.createdAt === "number" ? Math.trunc(d.createdAt) : at,
          at,
        );
        result.deals += 1;
      }
      const rawNotes = Array.isArray(source.notes) ? source.notes : [];
      for (const raw of rawNotes) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const n = raw as Record<string, unknown>;
        const recordType = n.recordType === "contact" || n.recordType === "company" || n.recordType === "deal" ? n.recordType : null;
        const oldRecordId = typeof n.recordId === "string" ? n.recordId : "";
        const newRecordId = recordType === "contact" ? contactMap.get(oldRecordId) : recordType === "company" ? companyMap.get(oldRecordId) : null;
        const mappedDeal = recordType === "deal" ? dealMap.get(oldRecordId) ?? null : null;
        const targetRecordId = newRecordId ?? mappedDeal;
        const checked = validateNoteInput({ body: n.body, pinned: n.pinned === true });
        if (!recordType || !targetRecordId || !checked.ok) {
          result.skipped += 1;
          continue;
        }
        this.run(
          `INSERT INTO crm_notes (id, workspace_id, record_type, record_id, body, pinned, author_id, author_name, source, created_at, updated_at, revision)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?, 1)`,
          randomUUID(),
          target,
          recordType,
          targetRecordId,
          checked.value.body,
          checked.value.pinned ? 1 : 0,
          typeof n.authorId === "string" && n.authorId ? n.authorId : actor.id,
          typeof n.authorName === "string" && n.authorName ? n.authorName.slice(0, 80) : actor.id,
          typeof n.createdAt === "number" ? Math.trunc(n.createdAt) : at,
          at,
        );
        result.notes += 1;
      }
    }
    return result;
  }

  private activityKind(value: unknown): CrmActivityKind {
    return (CRM_ACTIVITY_KINDS as readonly string[]).includes(String(value))
      ? (value as CrmActivityKind)
      : "call";
  }

  private requireLinkTarget(workspaceId: string, typeRaw: unknown, idRaw: unknown): { recordType: CrmLinkTargetType; recordId: string; title: string } {
    const recordType = (CRM_LINK_TARGETS as readonly string[]).includes(String(typeRaw)) ? (typeRaw as CrmLinkTargetType) : null;
    if (!recordType || typeof idRaw !== "string" || !isCrmId(idRaw)) throw new CrmError(400, "Choose a valid record to link.");
    let row: Row | undefined;
    if (recordType === "contact") row = this.contactRowHome(workspaceId, idRaw) ?? undefined;
    else if (recordType === "company") row = this.companyRowHome(workspaceId, idRaw) ?? undefined;
    else if (recordType === "deal") row = this.dealRowHome(workspaceId, idRaw) ?? undefined;
    else if (recordType === "product") row = this.get("SELECT * FROM crm_products WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", idRaw, workspaceId);
    else row = this.get("SELECT * FROM crm_warehouses WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", idRaw, workspaceId);
    if (!row) {
      const visible = recordType === "contact" ? this.contactRowVisible(workspaceId, idRaw) : recordType === "company" ? this.companyRowVisible(workspaceId, idRaw) : null;
      if (visible) throw new CrmError(403, "Open this shared record in its home workspace to link it.");
      throw new CrmError(404, "Linked record not found.");
    }
    const title = recordType === "contact" ? contactDisplayName(rowToContact(row)) : str(row.title) || str(row.name);
    return { recordType, recordId: idRaw, title };
  }

  private activityParticipants(workspaceId: string, activityId: string): CrmActivityParticipant[] {
    return this.all("SELECT * FROM crm_activity_participants WHERE workspace_id = ? AND activity_id = ? ORDER BY created_at, id", workspaceId, activityId).map((row) => ({
      type: str(row.participant_type) === "contact" ? "contact" as const : "user" as const,
      id: str(row.participant_id),
      name: str(row.name),
    }));
  }

  private activityRelations(workspaceId: string, activityId: string): CrmActivityRelation[] {
    return this.all("SELECT * FROM crm_activity_relations WHERE workspace_id = ? AND activity_id = ? ORDER BY rowid", workspaceId, activityId).map((row) => {
      const recordType = str(row.record_type) as CrmLinkTargetType;
      const recordId = str(row.record_id);
      let title = "";
      try {
        title = this.requireLinkTarget(workspaceId, recordType, recordId).title;
      } catch {
        title = "";
      }
      return { recordType, recordId, title };
    });
  }

  private decorateActivity(row: Row): CrmActivity {
    const id = str(row.id);
    const workspaceId = str(row.workspace_id);
    return {
      id,
      workspaceId,
      kind: this.activityKind(row.kind),
      title: str(row.title),
      body: str(row.body),
      startsAt: intOrNull(row.starts_at) ?? intOrNull(row.due_at),
      endsAt: intOrNull(row.ends_at),
      location: str(row.location),
      reminderAt: intOrNull(row.reminder_at),
      completedAt: intOrNull(row.completed_at),
      ownerId: nullableStr(row.owner_id),
      createdBy: str(row.created_by),
      createdAt: num(row.created_at),
      updatedAt: num(row.updated_at),
      participants: this.activityParticipants(workspaceId, id),
      relations: this.activityRelations(workspaceId, id),
      files: this.all("SELECT * FROM crm_files WHERE workspace_id = ? AND record_type = 'activity' AND record_id = ? ORDER BY created_at DESC", workspaceId, id).map(rowToFile),
    };
  }

  private parseParticipants(workspaceId: string, raw: unknown): CrmActivityParticipant[] {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) throw new CrmError(400, "Send participants as a list.");
    const result: CrmActivityParticipant[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      const type = item.type === "contact" ? "contact" : item.type === "user" ? "user" : null;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!type || !isCrmId(id)) throw new CrmError(400, "Each participant needs a valid type and id.");
      const key = `${type}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let name = typeof item.name === "string" ? item.name.trim().slice(0, 80) : "";
      if (type === "contact") {
        const contact = this.contactRowVisible(workspaceId, id);
        if (!contact) throw new CrmError(404, "A participant contact was not found.");
        name = contactDisplayName(rowToContact(contact));
      } else if (!name) {
        name = id;
      }
      result.push({ type, id, name });
      if (result.length > CRM_MAX_ACTIVITY_PARTICIPANTS) throw new CrmError(400, `Use at most ${CRM_MAX_ACTIVITY_PARTICIPANTS} participants.`);
    }
    return result;
  }

  private parseActivityRelations(workspaceId: string, payload: Record<string, unknown>): CrmActivityRelation[] {
    const raw: unknown[] = [];
    if (payload.recordType !== undefined || payload.recordId !== undefined) raw.push({ recordType: payload.recordType, recordId: payload.recordId });
    if (payload.relations !== undefined) {
      if (!Array.isArray(payload.relations)) throw new CrmError(400, "Send record links as a list.");
      raw.push(...payload.relations);
    }
    const result: CrmActivityRelation[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      if ((item.recordType === undefined || item.recordType === "") && (item.recordId === undefined || item.recordId === "")) continue;
      const target = this.requireLinkTarget(workspaceId, item.recordType, item.recordId);
      const key = `${target.recordType}:${target.recordId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(target);
      if (result.length > CRM_MAX_ACTIVITY_RELATIONS) throw new CrmError(400, `Link at most ${CRM_MAX_ACTIVITY_RELATIONS} records to an activity.`);
    }
    return result;
  }

  private parseActivityPayload(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor, existing?: CrmActivity): Record<string, unknown> {
    const kind = this.activityKind(payload.kind !== undefined ? payload.kind : existing?.kind ?? "call");
    const title = typeof payload.title === "string" ? payload.title.replace(/\s+/g, " ").trim() : existing?.title ?? "";
    if (!title) throw new CrmError(400, "Add an activity title.", { title: "Add a title." });
    if (title.length > 160) throw new CrmError(400, "Activity titles must be at most 160 characters.", { title: "Too long." });
    const body = typeof payload.body === "string" ? payload.body.trim() : existing?.body ?? "";
    if (body.length > 4000) throw new CrmError(400, "Activity notes must be at most 4000 characters.", { body: "Too long." });
    const startsRaw = payload.startsAt !== undefined ? payload.startsAt : existing?.startsAt ?? null;
    const endsRaw = payload.endsAt !== undefined ? payload.endsAt : existing?.endsAt ?? null;
    const startsAt = startsRaw === null ? null : parseTime(startsRaw);
    const endsAt = endsRaw === null ? null : parseTime(endsRaw);
    if (startsAt === undefined) throw new CrmError(400, "Use a valid start date and time.");
    if (endsAt === undefined) throw new CrmError(400, "Use a valid end date and time.");
    if (startsAt !== null && endsAt !== null && endsAt < startsAt) throw new CrmError(400, "The end time must be after the start time.");
    if (startsAt === null && endsAt !== null) throw new CrmError(400, "Add a start time before the end time.");
    const location = typeof payload.location === "string" ? payload.location.trim().slice(0, 200) : existing?.location ?? "";
    const reminderRaw = payload.reminderAt !== undefined ? payload.reminderAt : existing?.reminderAt ?? null;
    const reminderAt = reminderRaw === null ? null : parseTime(reminderRaw);
    if (reminderAt === undefined) throw new CrmError(400, "Use a valid reminder date and time.");
    if (actor.kind !== "person" && payload.ownerId !== undefined) throw new CrmError(403, "Agents and workers cannot change activity owners.");
    let ownerId: string | null = existing?.ownerId ?? (actor.kind === "person" ? actor.id : null);
    if (payload.ownerId !== undefined) {
      ownerId = payload.ownerId === null || payload.ownerId === "" ? null : isCrmId(payload.ownerId) ? payload.ownerId : null;
      if (payload.ownerId !== null && payload.ownerId !== "" && !ownerId) throw new CrmError(400, "Choose a valid activity owner.");
    }
    const participants = payload.participants !== undefined ? this.parseParticipants(workspaceId, payload.participants) : existing?.participants ?? [];
    const relations = payload.relations !== undefined || payload.recordType !== undefined || payload.recordId !== undefined ? this.parseActivityRelations(workspaceId, payload) : existing?.relations ?? [];
    const completedAt = payload.completed !== undefined ? (payload.completed === true ? (existing?.completedAt ?? this.now()) : null) : existing?.completedAt ?? null;
    return { kind, title, body, startsAt, endsAt, location, reminderAt, ownerId, participants, relations, completedAt };
  }

  createActivity(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmActivity {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, "activities.create");
    this.ensureWorkspace(workspaceId, actor);
    const value = this.parseActivityPayload(workspaceId, payload, actor) as {
      kind: CrmActivityKind; title: string; body: string; startsAt: number | null; endsAt: number | null; location: string; reminderAt: number | null; ownerId: string | null; participants: CrmActivityParticipant[]; relations: CrmActivityRelation[]; completedAt: number | null;
    };
    const attributeChanges = this.prepareAttributes(workspaceId, "activity", null, payload.attributes, actor);
    const id = randomUUID();
    const at = this.now();
    const primary = value.relations[0];
    this.run(
      `INSERT INTO crm_activities (id, workspace_id, record_type, record_id, kind, title, body, due_at, starts_at, ends_at, location, reminder_at, completed_at, owner_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      workspaceId,
      primary?.recordType ?? "",
      primary?.recordId ?? "",
      value.kind,
      value.title,
      value.body,
      value.startsAt,
      value.startsAt,
      value.endsAt,
      value.location,
      value.reminderAt,
      value.completedAt,
      value.ownerId,
      actor.id,
      at,
      at,
    );
    for (const relation of value.relations) {
      this.run("INSERT INTO crm_activity_relations (id, workspace_id, activity_id, record_type, record_id) VALUES (?, ?, ?, ?, ?)", randomUUID(), workspaceId, id, relation.recordType, relation.recordId);
    }
    for (const participant of value.participants) {
      this.run("INSERT INTO crm_activity_participants (id, workspace_id, activity_id, participant_id, participant_type, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", randomUUID(), workspaceId, id, participant.id, participant.type, participant.name, at);
    }
    this.touchDealsFromActivity(workspaceId, id, at);
    this.audit(workspaceId, "activity_create", "activity", id, actor, `${value.kind}: ${value.title}`);
    this.commitAttributes(workspaceId, "activity", id, attributeChanges, actor, at, false);
    const createdActivity = this.withAttributes("activity", this.decorateActivity(this.get("SELECT * FROM crm_activities WHERE id = ?", id)!));
    this.emitWebhookEvent(workspaceId, "activity.created", this.activityWebhookRecord(workspaceId, createdActivity));
    return createdActivity;
  }

  updateActivity(workspaceId: string, id: string, payload: Record<string, unknown>, actor: CrmActor): CrmActivity {
    requireWritable(actor);
    this.requirePermission(workspaceId, actor, "activities.edit");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.get("SELECT * FROM crm_activities WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) : undefined;
    if (!row) throw new CrmError(404, "Activity not found.");
    const existing = this.decorateActivity(row);
    const value = this.parseActivityPayload(workspaceId, payload, actor, existing) as {
      kind: CrmActivityKind; title: string; body: string; startsAt: number | null; endsAt: number | null; location: string; reminderAt: number | null; ownerId: string | null; participants: CrmActivityParticipant[]; relations: CrmActivityRelation[]; completedAt: number | null;
    };
    const attributeChanges = this.prepareAttributes(workspaceId, "activity", id, payload.attributes, actor);
    const at = this.now();
    const primary = value.relations[0];
    const reminderChanged = (existing.reminderAt ?? null) !== (value.reminderAt ?? null);
    this.run(
      `UPDATE crm_activities SET record_type = ?, record_id = ?, kind = ?, title = ?, body = ?, due_at = ?, starts_at = ?, ends_at = ?, location = ?, reminder_at = ?, completed_at = ?, owner_id = ?, updated_at = ?, reminded_at = CASE WHEN ? THEN NULL ELSE reminded_at END WHERE id = ?`,
      primary?.recordType ?? "",
      primary?.recordId ?? "",
      value.kind,
      value.title,
      value.body,
      value.startsAt,
      value.startsAt,
      value.endsAt,
      value.location,
      value.reminderAt,
      value.completedAt,
      value.ownerId,
      at,
      reminderChanged ? 1 : 0,
      id,
    );
    this.run("DELETE FROM crm_activity_relations WHERE workspace_id = ? AND activity_id = ?", workspaceId, id);
    for (const relation of value.relations) {
      this.run("INSERT INTO crm_activity_relations (id, workspace_id, activity_id, record_type, record_id) VALUES (?, ?, ?, ?, ?)", randomUUID(), workspaceId, id, relation.recordType, relation.recordId);
    }
    this.run("DELETE FROM crm_activity_participants WHERE workspace_id = ? AND activity_id = ?", workspaceId, id);
    for (const participant of value.participants) {
      this.run("INSERT INTO crm_activity_participants (id, workspace_id, activity_id, participant_id, participant_type, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", randomUUID(), workspaceId, id, participant.id, participant.type, participant.name, at);
    }
    this.touchDealsFromActivity(workspaceId, id, at);
    const completedChanged = (existing.completedAt === null) !== (value.completedAt === null);
    this.audit(workspaceId, completedChanged && value.completedAt !== null ? "activity_complete" : "activity_update", "activity", id, actor, `${value.kind}: ${value.title}`);
    this.commitAttributes(workspaceId, "activity", id, attributeChanges, actor, at, true);
    return this.withAttributes("activity", this.decorateActivity(this.get("SELECT * FROM crm_activities WHERE id = ?", id)!));
  }

  private emitDueReminders(workspaceId?: string): void {
    const now = this.now();
    const rows = this.all(
      `SELECT * FROM crm_activities WHERE deleted_at IS NULL AND completed_at IS NULL AND reminder_at IS NOT NULL AND reminded_at IS NULL AND reminder_at <= ?${workspaceId ? " AND workspace_id = ?" : ""} ORDER BY reminder_at LIMIT 100`,
      ...(workspaceId ? [now, workspaceId] : [now]),
    );
    for (const row of rows) {
      const activity = this.decorateActivity(row);
      this.run("UPDATE crm_activities SET reminded_at = ? WHERE id = ?", now, activity.id);
      const recipients = new Set<string>();
      if (activity.ownerId) recipients.add(activity.ownerId);
      for (const participant of activity.participants) if (participant.type === "user") recipients.add(participant.id);
      for (const userId of recipients) {
        this.notify(activity.workspaceId, userId, {
          kind: "activity_reminder",
          recordType: "activity",
          recordId: activity.id,
          title: `Reminder: ${activity.title}`,
          body: `${activity.kind}${activity.location ? ` at ${activity.location}` : ""}`,
        });
      }
    }
  }

  listActivities(workspaceId: string, query: CrmActivityQuery = {}, actor?: CrmActor): CrmActivityList {
    requireActor(actor ?? { id: "system", role: "owner", kind: "person" });
    this.ensureWorkspace(workspaceId);
    this.emitDueReminders();
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const where: string[] = ["a.deleted_at IS NULL", "a.workspace_id = ?"];
    const params: SqlParam[] = [workspaceId];
    const kinds = `${query.kind ?? ""},${query.kinds ?? ""}`.split(",").map((item) => item.trim()).filter((item) => (CRM_ACTIVITY_KINDS as readonly string[]).includes(item));
    if (kinds.length) {
      where.push(`a.kind IN (${kinds.map(() => "?").join(",")})`);
      params.push(...kinds);
    }
    const view = query.view === "planned" || query.view === "recent" ? query.view : "all";
    const now = this.now();
    if (view === "planned") where.push("a.completed_at IS NULL");
    if (view === "recent") where.push("(a.completed_at IS NOT NULL OR (a.starts_at IS NOT NULL AND a.starts_at < ?))");
    if (view === "recent") params.push(now);
    if (query.completed === "1" || query.completed === "true") where.push("a.completed_at IS NOT NULL");
    if (query.completed === "0" || query.completed === "false") where.push("a.completed_at IS NULL");
    const fromAt = parseTime(query.from);
    if (typeof fromAt === "number") {
      where.push("a.starts_at IS NOT NULL AND a.starts_at >= ?");
      params.push(fromAt);
    }
    const toAt = parseTime(query.to);
    if (typeof toAt === "number") {
      where.push("a.starts_at IS NOT NULL AND a.starts_at <= ?");
      params.push(toAt);
    }
    if (query.recordType && query.recordId) {
      where.push("(a.record_type = ? AND a.record_id = ? OR EXISTS (SELECT 1 FROM crm_activity_relations r WHERE r.activity_id = a.id AND r.workspace_id = a.workspace_id AND r.record_type = ? AND r.record_id = ?))") ;
      params.push(String(query.recordType), String(query.recordId), String(query.recordType), String(query.recordId));
    }
    if (query.creatorId && isCrmId(query.creatorId)) {
      where.push("a.created_by = ?");
      params.push(query.creatorId);
    }
    if (query.ownerId && isCrmId(query.ownerId)) {
      where.push("a.owner_id = ?");
      params.push(query.ownerId);
    }
    for (const term of searchTerms(query.q)) {
      where.push("(lower(a.title) LIKE ? ESCAPE '\\' OR lower(a.body) LIKE ? ESCAPE '\\' OR lower(a.location) LIKE ? ESCAPE '\\')");
      params.push(`%${escapeLike(term)}%`, `%${escapeLike(term)}%`, `%${escapeLike(term)}%`);
    }
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_activities a WHERE ${clause}`, ...params)?.n);
    const order = view === "planned" ? "COALESCE(a.starts_at, a.created_at) ASC" : view === "recent" ? "COALESCE(a.completed_at, a.starts_at, a.created_at) DESC" : "COALESCE(a.starts_at, a.created_at) DESC";
    const rows = this.all(`SELECT a.* FROM crm_activities a WHERE ${clause} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, limit, (page - 1) * limit);
    return { items: rows.map((row) => this.withAttributes("activity", this.decorateActivity(row))), total, page, limit, hasMore: page * limit < total };
  }

  removeActivity(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requirePerson(actor, "delete activities");
    this.requirePermission(workspaceId, actor, "activities.delete");
    const row = isCrmId(id) ? this.get("SELECT * FROM crm_activities WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) : undefined;
    if (!row) throw new CrmError(404, "Activity not found.");
    if (!isAdmin(actor) && str(row.created_by) !== actor.id && nullableStr(row.owner_id) !== actor.id) throw new CrmError(403, "Only the creator, owner or an admin can delete this activity.");
    const at = this.now();
    this.run("UPDATE crm_activities SET deleted_at = ?, updated_at = ? WHERE id = ?", at, at, id);
    this.audit(workspaceId, "activity_delete", "activity", id, actor, str(row.title));
    return { ok: true };
  }

  listFiles(workspaceId: string, recordTypeRaw: unknown, recordIdRaw: unknown, actor?: CrmActor): CrmFile[] {
    this.ensureWorkspace(workspaceId);
    const recordType = String(recordTypeRaw ?? "");
    const recordId = String(recordIdRaw ?? "");
    const allowedTypes = ["contact", "company", "deal", "activity", "product", "warehouse"];
    if (!recordId || !isCrmId(recordId) || !allowedTypes.includes(recordType)) throw new CrmError(400, "Choose a record.");
    if (actor) {
      requireActor(actor);
      this.ensureWorkspace(workspaceId, actor);
      this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(recordType)}.view`);
    }
    return this.all("SELECT * FROM crm_files WHERE workspace_id = ? AND record_type = ? AND record_id = ? ORDER BY created_at DESC", workspaceId, recordType, recordId).map(rowToFile);
  }

  saveFile(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmFile {
    requireWritable(actor);
    this.ensureWorkspace(workspaceId, actor);
    const recordType = String(payload.recordType ?? "");
    const recordId = String(payload.recordId ?? "");
    if (!["contact", "company", "deal", "activity", "product", "warehouse"].includes(recordType) || !isCrmId(recordId)) throw new CrmError(400, "Choose a record for this file.");
    this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(recordType)}.edit`);
    if (recordType === "activity") {
      if (!this.get("SELECT id FROM crm_activities WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", recordId, workspaceId)) throw new CrmError(404, "Activity not found.");
    } else {
      this.requireLinkTarget(workspaceId, recordType, recordId);
    }
    const rawName = typeof payload.name === "string" ? payload.name.trim() : "";
    const name = rawName.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 180) ?? "";
    if (!name) throw new CrmError(400, "Add a file name.");
    const mime = typeof payload.mime === "string" ? payload.mime.trim().toLowerCase().slice(0, 120) : "";
    const allowedMimes = new Set([
      "application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain", "text/csv",
      "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ]);
    if (!allowedMimes.has(mime)) throw new CrmError(400, "Choose a PDF, image, text, CSV, Word or Excel file.");
    const data = typeof payload.dataBase64 === "string" ? payload.dataBase64.replace(/^data:[^;]+;base64,/, "") : "";
    if (!data || !/^[A-Za-z0-9+/=\r\n]+$/.test(data)) throw new CrmError(400, "Send the file as base64.");
    const buffer = Buffer.from(data, "base64");
    if (buffer.length === 0) throw new CrmError(400, "The file is empty.");
    if (buffer.length > CRM_MAX_FILE_BYTES) throw new CrmError(400, `Files must be at most ${Math.floor(CRM_MAX_FILE_BYTES / 1024 / 1024)} MB.`);
    const id = randomUUID();
    const dir = join(this.filesDir, workspaceId);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, id);
    writeFileSync(path, buffer, { mode: 0o600 });
    const at = this.now();
    this.run(
      "INSERT INTO crm_files (id, workspace_id, record_type, record_id, name, mime, size, path, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      workspaceId,
      recordType,
      recordId,
      name,
      mime,
      buffer.length,
      path,
      actor.id,
      at,
    );
    this.audit(workspaceId, "file_add", recordType, recordId, actor, name);
    return rowToFile(this.get("SELECT * FROM crm_files WHERE id = ?", id)!);
  }

  removeFile(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireWritable(actor);
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.get("SELECT * FROM crm_files WHERE id = ? AND workspace_id = ?", id, workspaceId) : undefined;
    if (!row) throw new CrmError(404, "File not found.");
    this.requirePermission(workspaceId, actor, `${this.permissionEntityForRecord(str(row.record_type))}.delete`);
    if (!isAdmin(actor) && str(row.uploaded_by) !== actor.id) throw new CrmError(403, "Only the uploader or an admin can delete this file.");
    try {
      if (str(row.path)) unlinkSync(str(row.path));
    } catch {
      // File may already be gone.
    }
    this.run("DELETE FROM crm_files WHERE id = ?", id);
    this.audit(workspaceId, "file_delete", str(row.record_type), str(row.record_id), actor, str(row.name));
    return { ok: true };
  }

  /** Global CRM search across visible contacts, companies, deals and private notes. */
  search(workspaceId: string, q: unknown, actor: CrmActor): CrmSearchResult[] {
    requireActor(actor);
    this.ensureWorkspace(workspaceId);
    const query = typeof q === "string" ? q.trim() : "";
    if (!query) return [];
    const permissions = this.effectivePermissions(workspaceId, actor).permissions;
    const can = (key: string) => crmHasPermission(permissions, key);
    const results: CrmSearchResult[] = [];
    if (can("persons.view")) for (const contact of this.listContacts(workspaceId, { q: query, limit: 8 }).items) {
      results.push({
        type: "contact",
        id: contact.id,
        recordId: contact.id,
        title: contactDisplayName(contact),
        subtitle: [contact.email, contact.title].filter(Boolean).join(" · "),
      });
    }
    if (can("organisations.view")) for (const company of this.listCompanies(workspaceId, { q: query, limit: 8 }).items) {
      results.push({
        type: "company",
        id: company.id,
        recordId: company.id,
        title: company.name,
        subtitle: [company.domain, company.phone].filter(Boolean).join(" · "),
      });
    }
    if (can("leads.view")) for (const deal of this.listDeals(workspaceId, { q: query, limit: 8 }).items) {
      results.push({
        type: "deal",
        id: deal.id,
        recordId: deal.id,
        title: deal.title,
        subtitle: [this.stageName(deal.stageId), deal.closeDate ? `close ${deal.closeDate}` : ""].filter(Boolean).join(" · "),
      });
    }
    const noteTypes = [
      ...(can("persons.view") ? ["contact"] : []),
      ...(can("organisations.view") ? ["company"] : []),
      ...(can("leads.view") ? ["deal"] : []),
    ];
    const params: SqlParam[] = [workspaceId];
    const terms = searchTerms(query);
    let sql = "SELECT * FROM crm_notes WHERE workspace_id = ? AND deleted_at IS NULL";
    if (noteTypes.length) {
      sql += ` AND record_type IN (${noteTypes.map(() => "?").join(", ")})`;
      params.push(...noteTypes);
    } else {
      sql += " AND 1 = 0";
    }
    for (const term of terms) {
      sql += " AND lower(body) LIKE ? ESCAPE '\\'";
      params.push(`%${escapeLike(term)}%`);
    }
    const notes = this.all(`${sql} ORDER BY created_at DESC LIMIT 8`, ...params).map(rowToNote);
    for (const note of notes) {
      results.push({
        type: "note",
        id: note.id,
        recordId: note.recordId,
        ...(note.recordType === "contact" || note.recordType === "company" || note.recordType === "deal"
          ? { targetType: note.recordType }
          : {}),
        title: `Note on ${note.recordType}`,
        subtitle: note.body.slice(0, 120),
      });
    }
    return results.slice(0, 32);
  }

  /** Per-user CRM grid settings, saved by the person for this workspace. */
  getPreferences(workspaceId: string, actor: CrmActor): CrmPreferences {
    requireActor(actor);
    const row = this.get(
      "SELECT prefs FROM crm_user_prefs WHERE workspace_id = ? AND user_id = ?",
      workspaceId,
      actor.id,
    );
    if (!row) return { grids: {} };
    try {
      return normalizeCrmPreferences(JSON.parse(str(row.prefs, "{}")));
    } catch {
      return { grids: {} };
    }
  }

  savePreferences(workspaceId: string, actor: CrmActor, raw: unknown): CrmPreferences {
    requireActor(actor);
    requirePerson(actor, "save personal CRM settings");
    let prefs = normalizeCrmPreferences(raw);
    // A grid-only save from the CRM page keeps the person's meeting booking settings and stable link.
    const rawObject = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
    if (!rawObject || !("booking" in rawObject)) {
      const existingRow = this.get(
        "SELECT prefs FROM crm_user_prefs WHERE workspace_id = ? AND user_id = ?",
        workspaceId,
        actor.id,
      );
      if (existingRow) {
        try {
          const existing = normalizeCrmPreferences(JSON.parse(str(existingRow.prefs, "{}")));
          if (existing.booking) prefs = { ...prefs, booking: existing.booking };
        } catch {
          // Ignore a damaged old preference row.
        }
      }
    }
    this.run(
      `INSERT INTO crm_user_prefs (workspace_id, user_id, prefs, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(workspace_id, user_id) DO UPDATE SET prefs = excluded.prefs, updated_at = excluded.updated_at`,
      workspaceId,
      actor.id,
      JSON.stringify(prefs),
      this.now(),
    );
    return prefs;
  }

  /** Finds one user's booking link by its stable token. Never lists users or leads. */
  findBookingLink(token: unknown): { workspaceId: string; userId: string; actor: CrmActor; preferences: CrmPreferences } | null {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
    const rows = this.all("SELECT workspace_id, user_id, prefs FROM crm_user_prefs WHERE prefs LIKE ? LIMIT 25", `%${token}%`);
    for (const row of rows) {
      let prefs: CrmPreferences;
      try { prefs = normalizeCrmPreferences(JSON.parse(str(row.prefs, "{}"))); } catch { continue; }
      const booking = prefs.booking;
      if (!booking || booking.token !== token) continue;
      const userId = str(row.user_id);
      if (!userId) continue;
      const role = booking.role === "owner" || booking.role === "admin" ? booking.role : "member";
      return {
        workspaceId: str(row.workspace_id),
        userId,
        actor: { id: userId, role, kind: "person", ...(booking.displayName ? { name: booking.displayName } : {}) },
        preferences: prefs,
      };
    }
    return null;
  }

  /** Workspace-only person lookup by email, for booking lead linking. */
  findContactByEmail(workspaceId: string, emailRaw: unknown): CrmContact | null {
    this.ensureWorkspace(workspaceId);
    const email = normalizeEmail(emailRaw);
    if (!email || !isValidEmail(email)) return null;
    const row = this.get(
      `SELECT c.* FROM crm_contacts c
       WHERE c.workspace_id = ? AND c.deleted_at IS NULL
         AND (lower(c.email) = ? OR lower(c.emails) LIKE ? ESCAPE '\\'
           OR EXISTS (SELECT 1 FROM crm_contact_methods m WHERE m.contact_id = c.id AND m.kind = 'email' AND lower(m.value) = ?))
       ORDER BY c.updated_at DESC LIMIT 1`,
      workspaceId, email, `%"${escapeLike(email)}"%`, email,
    );
    return row ? rowToContact(row) : null;
  }

  /** Workspace-only organisation lookup by name, for booking lead linking. */
  findCompanyByName(workspaceId: string, nameRaw: unknown): CrmCompany | null {
    this.ensureWorkspace(workspaceId);
    const name = typeof nameRaw === "string" ? nameRaw.trim() : "";
    if (!name) return null;
    const row = this.get(
      "SELECT * FROM crm_companies WHERE workspace_id = ? AND deleted_at IS NULL AND lower(name) = lower(?) ORDER BY updated_at DESC LIMIT 1",
      workspaceId, name,
    );
    return row ? rowToCompany(row) : null;
  }

  /** Most recently updated lead linked to a person in this workspace. */
  latestDealForContact(workspaceId: string, contactId: string): CrmDeal | null {
    const id = isCrmId(contactId) ? contactId : "";
    if (!id) return null;
    const row = this.get(
      "SELECT * FROM crm_deals WHERE workspace_id = ? AND contact_id = ? AND deleted_at IS NULL ORDER BY CASE WHEN outcome IS NULL OR outcome = '' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1",
      workspaceId, id,
    );
    return row ? rowToDeal(row) : null;
  }

  private notify(
    workspaceId: string,
    userId: string,
    input: { kind: string; recordType: CrmRecordType; recordId: string; title: string; body?: string },
  ): void {
    if (!userId) return;
    this.run(
      `INSERT INTO crm_notifications (id, workspace_id, user_id, kind, record_type, record_id, title, body, created_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      randomUUID(),
      workspaceId,
      userId,
      input.kind.slice(0, 40),
      input.recordType,
      input.recordId,
      input.title.slice(0, 160),
      (input.body ?? "").slice(0, 300),
      this.now(),
    );
  }

  listNotifications(workspaceId: string, actor: CrmActor): { items: CrmNotification[]; unread: number } {
    requireActor(actor);
    this.emitDueReminders();
    const rows = this.all(
      "SELECT * FROM crm_notifications WHERE workspace_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 50",
      workspaceId,
      actor.id,
    );
    const items = rows.map((row): CrmNotification => ({
      id: str(row.id),
      workspaceId: str(row.workspace_id),
      userId: str(row.user_id),
      kind: str(row.kind),
      recordType: str(row.record_type) as CrmRecordType,
      recordId: str(row.record_id),
      title: str(row.title),
      body: str(row.body),
      createdAt: num(row.created_at),
      readAt: intOrNull(row.read_at),
    }));
    const unread = num(this.get(
      "SELECT COUNT(*) AS n FROM crm_notifications WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL",
      workspaceId,
      actor.id,
    )?.n);
    return { items, unread };
  }

  markNotificationsRead(
    workspaceId: string,
    actor: CrmActor,
    ids?: unknown,
  ): { ok: true; unread: number } {
    requireActor(actor);
    const at = this.now();
    if (Array.isArray(ids) && ids.length) {
      const valid = ids.filter((id): id is string => typeof id === "string" && isCrmId(id));
      for (const id of valid) {
        this.run(
          "UPDATE crm_notifications SET read_at = ? WHERE id = ? AND workspace_id = ? AND user_id = ? AND read_at IS NULL",
          at,
          id,
          workspaceId,
          actor.id,
        );
      }
    } else {
      this.run(
        "UPDATE crm_notifications SET read_at = ? WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL",
        at,
        workspaceId,
        actor.id,
      );
    }
    const unread = num(this.get(
      "SELECT COUNT(*) AS n FROM crm_notifications WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL",
      workspaceId,
      actor.id,
    )?.n);
    return { ok: true, unread };
  }

  // ---- A7 email templates, CRM mail, events and campaigns ----

  private templateRow(workspaceId: string, id: string): Row | null {
    return this.get("SELECT * FROM crm_templates WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) ?? null;
  }

  private canUseTemplate(row: Row, actor: CrmActor): boolean {
    return isAdmin(actor) || nullableStr(row.owner_id) === actor.id || str(row.created_by) === actor.id || num(row.is_default) === 1;
  }

  private canOwnRecord(row: Row, actor: CrmActor): boolean {
    return isAdmin(actor) || nullableStr(row.owner_id) === actor.id || str(row.created_by) === actor.id;
  }

  private templateContext(
    workspaceId: string,
    actor: CrmActor,
    refs: { contactId?: string | null; dealId?: string | null; companyId?: string | null; quoteId?: string | null },
  ): Record<string, string> {
    const permissions = this.effectivePermissions(workspaceId, actor).permissions;
    const canViewContact = crmHasPermission(permissions, "persons.view");
    const canViewCompany = crmHasPermission(permissions, "organisations.view");
    const canViewDeal = crmHasPermission(permissions, "leads.view");
    let contactId = refs.contactId ?? null;
    let dealId = refs.dealId ?? null;
    let companyId = refs.companyId ?? null;
    if (refs.quoteId) this.requirePermission(workspaceId, actor, "quotes.view");
    if (refs.dealId) this.requirePermission(workspaceId, actor, "leads.view");
    if (refs.contactId) this.requirePermission(workspaceId, actor, "persons.view");
    if (refs.companyId) this.requirePermission(workspaceId, actor, "organisations.view");
    const quote = refs.quoteId ? this.quoteRowHome(workspaceId, refs.quoteId) : null;
    if (refs.quoteId && !quote) throw new CrmError(404, "Quote not found in this workspace.");
    if (quote) {
      if (canViewContact) contactId = contactId ?? nullableStr(quote.contact_id);
      if (canViewDeal) dealId = dealId ?? nullableStr(quote.deal_id);
      if (canViewCompany) companyId = companyId ?? nullableStr(quote.company_id);
    }
    if (dealId) this.requirePermission(workspaceId, actor, "leads.view");
    const deal = dealId ? this.dealRowHome(workspaceId, dealId) : null;
    if (dealId && !deal) throw new CrmError(404, "Lead not found in this workspace.");
    if (deal) {
      if (canViewContact) contactId = contactId ?? nullableStr(deal.contact_id);
      if (canViewCompany) companyId = companyId ?? nullableStr(deal.company_id);
    }
    if (contactId) this.requirePermission(workspaceId, actor, "persons.view");
    const contact = contactId ? this.contactRowVisible(workspaceId, contactId) : null;
    if (contactId && !contact) throw new CrmError(404, "Person not found in this workspace.");
    if (contact && canViewCompany) companyId = companyId ?? nullableStr(contact.company_id);
    if (companyId) this.requirePermission(workspaceId, actor, "organisations.view");
    const company = companyId ? this.companyRowVisible(workspaceId, companyId) : null;
    if (companyId && !company) throw new CrmError(404, "Organisation not found in this workspace.");
    const ownerName = actor.name?.trim() || actor.id;
    const money = (minor: number | null, currency: string) => (minor === null ? "" : `${currency} ${(minor / 100).toFixed(2)}`);
    return {
      "person.name": contact ? contactDisplayName(rowToContact(contact)) : "",
      "person.email": contact ? str(contact.email) : "",
      "person.phone": contact ? jsonArray(contact.phones)[0] ?? "" : "",
      "organisation.name": company ? str(company.name) : "",
      "organisation.domain": company ? str(company.domain) : "",
      "lead.title": deal ? str(deal.title) : "",
      "lead.amount": deal ? money(intOrNull(deal.amount), str(deal.currency, CRM_DEFAULT_CURRENCY)) : "",
      "quote.number": quote ? str(quote.number) : "",
      "quote.total": quote ? money(num(quote.grand_total) || num(quote.total), str(quote.currency, CRM_DEFAULT_CURRENCY)) : "",
      "workspace.name": workspaceId,
      "owner.name": ownerName,
    };
  }

  listTemplates(workspaceId: string, query: CrmListQuery = {}, actor?: CrmActor): { items: CrmEmailTemplate[]; total: number; page: number; limit: number; hasMore: boolean } {
    if (actor) {
      requireActor(actor);
      this.requirePermission(workspaceId, actor, "templates.view");
    }
    this.ensureWorkspace(workspaceId, actor);
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const where = ["t.deleted_at IS NULL", "t.workspace_id = ?"];
    const params: SqlParam[] = [workspaceId];
    if (actor && !isAdmin(actor)) {
      where.push("(t.is_default = 1 OR t.owner_id = ? OR t.created_by = ?)");
      params.push(actor.id, actor.id);
    }
    if (query.status === "active") where.push("t.active = 1");
    if (query.status === "inactive") where.push("t.active = 0");
    for (const term of searchTerms(query.q)) {
      const pattern = `%${escapeLike(term)}%`;
      where.push("(lower(t.name) LIKE ? ESCAPE '\\' OR lower(t.subject) LIKE ? ESCAPE '\\' OR lower(t.body) LIKE ? ESCAPE '\\' OR lower(t.category) LIKE ? ESCAPE '\\')");
      params.push(pattern, pattern, pattern, pattern);
    }
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_templates t WHERE ${clause}`, ...params)?.n);
    const order = listOrder(query, { name: "t.name COLLATE NOCASE", updated: "t.updated_at", created: "t.created_at" }, "updated");
    const rows = this.all(`SELECT t.* FROM crm_templates t WHERE ${clause} ORDER BY ${order}, t.created_at DESC LIMIT ? OFFSET ?`, ...params, limit, (page - 1) * limit);
    return { items: rows.map(rowToEmailTemplate), total, page, limit, hasMore: page * limit < total };
  }

  getTemplate(workspaceId: string, id: string, actor: CrmActor): CrmEmailTemplate {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "templates.view");
    const row = isCrmId(id) ? this.templateRow(workspaceId, id) : null;
    if (!row || !this.canUseTemplate(row, actor)) throw new CrmError(404, "Template not found in this workspace.");
    return rowToEmailTemplate(row);
  }

  saveTemplate(workspaceId: string, id: string | null, payload: Record<string, unknown>, actor: CrmActor): CrmEmailTemplate {
    requireWritable(actor);
    requirePerson(actor, "manage email templates");
    this.requirePermission(workspaceId, actor, id ? "templates.edit" : "templates.create");
    this.ensureWorkspace(workspaceId, actor);
    const existingRow = id ? (isCrmId(id) ? this.templateRow(workspaceId, id) : null) : null;
    if (id && !existingRow) throw new CrmError(404, "Template not found in this workspace.");
    if (existingRow && !this.canUseTemplate(existingRow, actor)) throw new CrmError(404, "Template not found in this workspace.");
    if (existingRow && !this.canOwnRecord(existingRow, actor)) throw new CrmError(403, "Only the owner or an admin can change this template.");
    const existing = existingRow ? rowToEmailTemplate(existingRow) : null;
    const merged = {
      name: payload.name !== undefined ? payload.name : existing?.name,
      subject: payload.subject !== undefined ? payload.subject : existing?.subject,
      body: payload.body !== undefined ? payload.body : existing?.body,
      category: payload.category !== undefined ? payload.category : existing?.category,
      active: payload.active !== undefined ? payload.active === true : existing?.active ?? true,
      isDefault: payload.isDefault !== undefined ? payload.isDefault === true : existing?.isDefault ?? false,
      ownerId: payload.ownerId !== undefined ? payload.ownerId : existing?.ownerId ?? actor.id,
      tags: payload.tags !== undefined ? payload.tags : existing?.tags,
    };
    const checked = validateEmailTemplateInput(merged);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the template.", checked.errors);
    const value = checked.value;
    if (!isAdmin(actor) && value.ownerId && value.ownerId !== actor.id) throw new CrmError(403, "Members can only own their own templates.");
    if (value.isDefault && !value.active) throw new CrmError(400, "An inactive template cannot be the default.");
    const templateId = existingRow ? str(existingRow.id) : randomUUID();
    const at = this.now();
    if (value.isDefault) this.run("UPDATE crm_templates SET is_default = 0 WHERE workspace_id = ? AND id <> ?", workspaceId, templateId);
    if (existingRow) {
      this.run(
        `UPDATE crm_templates SET name = ?, subject = ?, body = ?, category = ?, active = ?, is_default = ?, owner_id = ?, tags = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
        value.name, value.subject, value.body, value.category, value.active ? 1 : 0, value.isDefault ? 1 : 0, value.ownerId, JSON.stringify(value.tags), actor.id, at, templateId,
      );
    } else {
      this.run(
        `INSERT INTO crm_templates (id, workspace_id, name, subject, body, category, active, is_default, owner_id, tags, created_by, updated_by, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        templateId, workspaceId, value.name, value.subject, value.body, value.category, value.active ? 1 : 0, value.isDefault ? 1 : 0, value.ownerId, JSON.stringify(value.tags), actor.id, actor.id, at, at,
      );
    }
    this.audit(workspaceId, "template_save", "template", templateId, actor, value.name);
    return rowToEmailTemplate(this.templateRow(workspaceId, templateId)!);
  }

  removeTemplate(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireWritable(actor);
    requirePerson(actor, "delete email templates");
    this.requirePermission(workspaceId, actor, "templates.delete");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.templateRow(workspaceId, id) : null;
    if (!row || !this.canUseTemplate(row, actor)) throw new CrmError(404, "Template not found in this workspace.");
    if (!this.canOwnRecord(row, actor)) throw new CrmError(403, "Only the owner or an admin can delete this template.");
    const at = this.now();
    this.run("UPDATE crm_templates SET deleted_at = ?, is_default = 0, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, actor.id, at, id);
    this.audit(workspaceId, "template_delete", "template", id, actor, str(row.name));
    return { ok: true };
  }

  previewTemplate(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor) {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "templates.view");
    let subject = typeof payload.subject === "string" ? payload.subject : "";
    let body = typeof payload.body === "string" ? payload.body : "";
    if (typeof payload.templateId === "string" && payload.templateId) {
      const row = isCrmId(payload.templateId) ? this.templateRow(workspaceId, payload.templateId) : null;
      if (!row || !this.canUseTemplate(row, actor)) throw new CrmError(404, "Template not found in this workspace.");
      subject = str(row.subject);
      body = str(row.body);
    }
    if (subject.length > 500 || body.length > 20000) throw new CrmError(400, "Template is too long.");
    const contactId = typeof payload.contactId === "string" && isCrmId(payload.contactId) ? payload.contactId : null;
    const dealId = typeof payload.dealId === "string" && isCrmId(payload.dealId) ? payload.dealId : null;
    const companyId = typeof payload.companyId === "string" && isCrmId(payload.companyId) ? payload.companyId : null;
    const quoteId = typeof payload.quoteId === "string" && isCrmId(payload.quoteId) ? payload.quoteId : null;
    const context = this.templateContext(workspaceId, actor, { contactId, dealId, companyId, quoteId });
    return fillCrmTemplate(subject, body, context);
  }

  private threadLabels(workspaceId: string, mailbox: string, threadKey: string): string[] {
    const row = this.get("SELECT labels FROM crm_mail_thread_meta WHERE workspace_id = ? AND mailbox = ? AND thread_key = ?", workspaceId, mailbox, threadKey);
    return row ? jsonArray(row.labels) : [];
  }

  setMailLabels(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): string[] {
    requireWritable(actor);
    requirePerson(actor, "label CRM mail");
    this.ensureWorkspace(workspaceId, actor);
    const mailbox = normalizeEmail(payload.mailbox);
    const threadKey = typeof payload.threadKey === "string" ? payload.threadKey.trim() : "";
    const label = typeof payload.label === "string" ? payload.label.replace(/[\r\n,]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) : "";
    if (!mailbox || !isValidEmail(mailbox)) throw new CrmError(400, "Choose a mailbox first.");
    if (!threadKey || threadKey.length > 300) throw new CrmError(400, "This thread has no thread key.");
    if (!label) throw new CrmError(400, "Add a label.");
    const action = payload.action === "remove" ? "remove" : "add";
    const current = this.threadLabels(workspaceId, mailbox, threadKey);
    const next = action === "add" ? [...new Set([...current, label])] : current.filter((item) => item.toLowerCase() !== label.toLowerCase());
    const at = this.now();
    this.run(
      `INSERT INTO crm_mail_thread_meta (workspace_id, mailbox, thread_key, labels, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, mailbox, thread_key) DO UPDATE SET labels = excluded.labels, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      workspaceId, mailbox, threadKey, JSON.stringify(next), actor.id, at,
    );
    return next;
  }

  private decorateThreadLink(row: Row): CrmMailThreadLink {
    const workspaceId = str(row.workspace_id);
    const recordType = str(row.record_type) as CrmMailRecordType;
    const recordId = str(row.record_id);
    let name = "(removed record)";
    let subtitle: string = recordType;
    if (recordType === "contact") {
      const contact = this.contactRowVisible(workspaceId, recordId);
      if (contact) { name = contactDisplayName(rowToContact(contact)); subtitle = str(contact.email) || "Person"; }
    } else if (recordType === "company") {
      const company = this.companyRowVisible(workspaceId, recordId);
      if (company) { name = str(company.name); subtitle = "Organisation"; }
    } else if (recordType === "deal") {
      const deal = this.dealRowHome(workspaceId, recordId);
      if (deal) { name = str(deal.title); subtitle = "Lead"; }
    } else if (recordType === "quote") {
      const quote = this.quoteRowHome(workspaceId, recordId);
      if (quote) { name = [str(quote.number), str(quote.subject) || str(quote.title)].filter(Boolean).join(" · "); subtitle = "Quote"; }
    }
    return { ...rowToMailThreadLink(row), name, subtitle };
  }

  private threadLinksFor(workspaceId: string, mailbox: string, threadKey: string): CrmMailThreadLink[] {
    const links = this.all(
      "SELECT * FROM crm_mail_thread_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND deleted_at IS NULL ORDER BY created_at",
      workspaceId, mailbox, threadKey,
    ).map((row) => this.decorateThreadLink(row));
    const legacy = this.all(
      "SELECT * FROM crm_mail_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? ORDER BY last_at DESC",
      workspaceId, mailbox, threadKey,
    );
    for (const row of legacy) {
      const contactId = str(row.contact_id);
      if (links.some((link) => link.recordType === "contact" && link.recordId === contactId)) continue;
      const contact = this.contactRowVisible(workspaceId, contactId);
      links.push({
        id: `legacy:${str(row.id)}`, workspaceId, mailbox, threadKey, recordType: "contact", recordId: contactId,
        name: contact ? contactDisplayName(rowToContact(contact)) : "(removed record)", subtitle: contact ? str(contact.email) || "Person" : "Person",
        createdBy: str(row.created_by), createdAt: num(row.created_at),
      });
    }
    return links;
  }

  private upsertThreadLink(
    workspaceId: string,
    actorId: string,
    mailbox: string,
    threadKey: string,
    recordType: CrmMailRecordType,
    recordId: string,
    subject: string,
    folder: string,
    uid: number,
    at: number,
  ): void {
    if (!mailbox || !threadKey || !recordId) return;
    const existing = this.get(
      "SELECT * FROM crm_mail_thread_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND record_type = ? AND record_id = ? AND deleted_at IS NULL",
      workspaceId, mailbox, threadKey, recordType, recordId,
    );
    if (!existing) {
      this.run(
        "INSERT INTO crm_mail_thread_links (id, workspace_id, mailbox, thread_key, record_type, record_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        randomUUID(), workspaceId, mailbox, threadKey, recordType, recordId, actorId, at,
      );
    }
    if (recordType === "contact") {
      const legacy = this.get(
        "SELECT id FROM crm_mail_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND contact_id = ?",
        workspaceId, mailbox, threadKey, recordId,
      );
      if (legacy) {
        this.run("UPDATE crm_mail_links SET folder = ?, uid = ?, subject = ?, last_at = ? WHERE id = ?", folder, uid, subject, at, str(legacy.id));
      } else {
        this.run(
          `INSERT INTO crm_mail_links (id, workspace_id, contact_id, mailbox, folder, uid, thread_key, subject, last_at, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          randomUUID(), workspaceId, recordId, mailbox, folder, uid, threadKey, subject, at, actorId, at,
        );
      }
    }
  }

  private recordViewKey(recordType: string): string {
    return recordType === "contact" ? "persons.view" : recordType === "deal" ? "leads.view" : recordType === "company" ? "organisations.view" : "quotes.view";
  }

  private contactAutoLinkEmails(workspaceId: string, row: Row): string[] {
    const out = new Set<string>();
    const add = (value: unknown) => {
      const email = normalizeEmail(value);
      if (email && isValidEmail(email)) out.add(email);
    };
    add(row.email);
    for (const email of jsonArray(row.emails)) add(email);
    for (const method of this.all(
      "SELECT value FROM crm_contact_methods WHERE contact_id = ? AND kind = 'email' AND label IN ('work', 'home') AND (workspace_id = ? OR workspace_id = ?)",
      str(row.id), workspaceId, str(row.workspace_id),
    )) add(method.value);
    return [...out];
  }

  private contactRowsForEmails(workspaceId: string, emails: readonly string[]): Row[] {
    const rows = new Map<string, Row>();
    for (const raw of emails) {
      const email = normalizeEmail(raw);
      if (!email || !isValidEmail(email)) continue;
      const escaped = escapeLike(email);
      const matches = this.all(
        `SELECT DISTINCT c.* FROM crm_contacts c
         WHERE c.deleted_at IS NULL AND (c.workspace_id = ? OR c.scope = 'organisation')
           AND (lower(c.email) = ? OR lower(c.emails) LIKE ? ESCAPE '\\'
             OR EXISTS (SELECT 1 FROM crm_contact_methods m
               WHERE m.contact_id = c.id AND m.kind = 'email' AND m.label IN ('work', 'home') AND lower(m.value) = ?))
         ORDER BY c.updated_at DESC LIMIT 20`,
        workspaceId, email, `%"${escaped}"%`, email,
      );
      for (const row of matches) rows.set(str(row.id), row);
    }
    return [...rows.values()];
  }

  private dealRowsForContact(workspaceId: string, contactId: string): Row[] {
    return this.all(
      "SELECT * FROM crm_deals WHERE workspace_id = ? AND contact_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 50",
      workspaceId, contactId,
    );
  }

  private candidateForContact(workspaceId: string, row: Row): CrmMailPanelCandidate {
    const contact = rowToContact(row);
    const companyId = nullableStr(row.company_id);
    const company = companyId ? this.companyRowVisible(workspaceId, companyId) : null;
    return {
      recordType: "contact",
      recordId: contact.id,
      name: contactDisplayName(contact),
      subtitle: company ? str(company.name) : contact.email || "Person",
      email: contact.email || this.contactAutoLinkEmails(workspaceId, row)[0] || "",
      stage: "",
      owner: contact.ownerId ?? "",
      value: "",
    };
  }

  private candidateForDeal(workspaceId: string, row: Row): CrmMailPanelCandidate {
    const deal = rowToDeal(row);
    const contactId = nullableStr(row.contact_id);
    const contact = contactId ? this.contactRowVisible(workspaceId, contactId) : null;
    return {
      recordType: "deal",
      recordId: deal.id,
      name: deal.title,
      subtitle: contact ? contactDisplayName(rowToContact(contact)) : deal.outcome === "won" ? "Won" : deal.outcome === "lost" ? "Lost" : "Lead",
      email: contact ? str(contact.email) || this.contactAutoLinkEmails(workspaceId, contact)[0] || "" : "",
      stage: this.stageName(deal.stageId),
      owner: deal.ownerId ?? "",
      value: this.formatDealValue(deal.amount, deal.currency),
    };
  }

  private findAutoLinkCandidates(workspaceId: string, emails: readonly string[], actor?: CrmActor): CrmMailPanelCandidate[] {
    const contacts = this.contactRowsForEmails(workspaceId, emails);
    const permissions = actor ? this.effectivePermissions(workspaceId, actor).permissions : null;
    const allowed = (recordType: "contact" | "deal") => !permissions || crmHasPermission(permissions, this.recordViewKey(recordType));
    const out = new Map<string, CrmMailPanelCandidate>();
    for (const row of contacts) {
      if (allowed("contact")) out.set(`contact:${str(row.id)}`, this.candidateForContact(workspaceId, row));
      if (allowed("deal")) {
        for (const deal of this.dealRowsForContact(workspaceId, str(row.id))) {
          out.set(`deal:${str(deal.id)}`, this.candidateForDeal(workspaceId, deal));
        }
      }
    }
    return [...out.values()].slice(0, 20);
  }

  private parseSuggestionCandidates(value: unknown): CrmMailPanelCandidate[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const one = item as Record<string, unknown>;
      const recordType: "contact" | "deal" | null = one.recordType === "deal" ? "deal" : one.recordType === "contact" ? "contact" : null;
      const recordId = typeof one.recordId === "string" ? one.recordId : "";
      if (!recordType || !isCrmId(recordId)) return [];
      return [{
        recordType, recordId,
        name: str(one.name), subtitle: str(one.subtitle), email: normalizeEmail(one.email),
        stage: str(one.stage), owner: str(one.owner), value: str(one.value),
      }];
    }).slice(0, 20);
  }

  private threadSuggestion(workspaceId: string, mailbox: string, threadKey: string): { state: string; candidates: CrmMailPanelCandidate[]; senderName: string; senderEmail: string; subject: string } | null {
    const row = this.get(
      "SELECT * FROM crm_mail_thread_suggestions WHERE workspace_id = ? AND mailbox = ? AND thread_key = ?",
      workspaceId, normalizeEmail(mailbox), threadKey,
    );
    if (!row) return null;
    let parsed: unknown = [];
    try { parsed = JSON.parse(str(row.candidates, "[]")); } catch { parsed = []; }
    return {
      state: str(row.state, "none"),
      candidates: this.parseSuggestionCandidates(parsed),
      senderName: str(row.sender_name),
      senderEmail: str(row.sender_email),
      subject: str(row.subject),
    };
  }

  private saveThreadSuggestion(
    workspaceId: string,
    mailbox: string,
    threadKey: string,
    data: { state: "linked" | "chooser" | "none"; candidates: CrmMailPanelCandidate[]; subject?: string; senderName?: string; senderEmail?: string },
  ): void {
    const at = this.now();
    const existing = this.get(
      "SELECT state, created_at, candidates FROM crm_mail_thread_suggestions WHERE workspace_id = ? AND mailbox = ? AND thread_key = ?",
      workspaceId, normalizeEmail(mailbox), threadKey,
    );
    if (existing && str(existing.state) === "linked" && data.state !== "linked") return;
    this.run(
      `INSERT INTO crm_mail_thread_suggestions (workspace_id, mailbox, thread_key, subject, sender_name, sender_email, candidates, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, mailbox, thread_key) DO UPDATE SET
         subject = CASE WHEN excluded.subject <> '' THEN excluded.subject ELSE crm_mail_thread_suggestions.subject END,
         sender_name = CASE WHEN excluded.sender_name <> '' THEN excluded.sender_name ELSE crm_mail_thread_suggestions.sender_name END,
         sender_email = CASE WHEN excluded.sender_email <> '' THEN excluded.sender_email ELSE crm_mail_thread_suggestions.sender_email END,
         candidates = excluded.candidates,
         state = excluded.state,
         updated_at = excluded.updated_at`,
      workspaceId, normalizeEmail(mailbox), threadKey, data.subject ?? "", data.senderName ?? "", normalizeEmail(data.senderEmail), JSON.stringify(data.candidates), data.state,
      num(existing?.created_at, at), at,
    );
  }

  private markThreadSuggestionLinked(workspaceId: string, mailbox: string, threadKey: string): void {
    const existing = this.threadSuggestion(workspaceId, mailbox, threadKey);
    if (!existing) return;
    this.saveThreadSuggestion(workspaceId, normalizeEmail(mailbox), threadKey, { state: "linked", candidates: existing.candidates, subject: existing.subject, senderName: existing.senderName, senderEmail: existing.senderEmail });
  }

  private requireViewRecordPermission(workspaceId: string, actor: CrmActor, recordType: string): void {
    this.requirePermission(workspaceId, actor, this.recordViewKey(recordType));
  }

  private linkedRecipientEmails(workspaceId: string, links: readonly CrmMailThreadLink[]): string[] {
    const out = new Set<string>();
    for (const link of links) {
      if (link.recordType === "contact") {
        const row = this.contactRowVisible(workspaceId, link.recordId);
        if (row) for (const email of this.contactAutoLinkEmails(workspaceId, row)) out.add(email);
      } else if (link.recordType === "deal") {
        const deal = this.dealRowHome(workspaceId, link.recordId);
        const contactId = deal ? nullableStr(deal.contact_id) : null;
        const row = contactId ? this.contactRowVisible(workspaceId, contactId) : null;
        if (row) for (const email of this.contactAutoLinkEmails(workspaceId, row)) out.add(email);
      }
    }
    return [...out];
  }

  linkMailThread(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmMailThreadLink {
    requireWritable(actor);
    requirePerson(actor, "link CRM mail");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.edit");
    const checked = validateMailThreadLinkInput(payload);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the mail link.", checked.errors);
    const value = checked.value;
    const exists =
      value.recordType === "contact" ? this.contactRowVisible(workspaceId, value.recordId) :
      value.recordType === "company" ? this.companyRowVisible(workspaceId, value.recordId) :
      value.recordType === "deal" ? this.dealRowHome(workspaceId, value.recordId) :
      this.quoteRowHome(workspaceId, value.recordId);
    if (!exists) throw new CrmError(404, "CRM record not found in this workspace.");
    this.requireViewRecordPermission(workspaceId, actor, value.recordType);
    const at = this.now();
    this.upsertThreadLink(workspaceId, actor.id, value.mailbox, value.threadKey, value.recordType, value.recordId, value.subject, value.folder, value.uid, value.lastAt || at);
    this.markThreadSuggestionLinked(workspaceId, value.mailbox, value.threadKey);
    const row = this.get(
      "SELECT * FROM crm_mail_thread_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND record_type = ? AND record_id = ? AND deleted_at IS NULL",
      workspaceId, value.mailbox, value.threadKey, value.recordType, value.recordId,
    );
    if (!row) throw new CrmError(500, "The mail link could not be saved.");
    this.audit(workspaceId, "mail_link", value.recordType, value.recordId, actor, value.subject ? `Linked mail: ${value.subject}` : "Linked mail thread");
    return this.decorateThreadLink(row);
  }

  unlinkMailThread(workspaceId: string, linkId: string, actor: CrmActor): { ok: true } {
    requireWritable(actor);
    requirePerson(actor, "unlink CRM mail");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.edit");
    if (linkId.startsWith("legacy:")) {
      const legacyId = linkId.slice("legacy:".length);
      const legacy = isCrmId(legacyId) ? this.get("SELECT * FROM crm_mail_links WHERE id = ? AND workspace_id = ?", legacyId, workspaceId) : undefined;
      if (!legacy) throw new CrmError(404, "Mail link not found in this workspace.");
      if (!isAdmin(actor) && str(legacy.created_by) !== actor.id) throw new CrmError(403, "Only the person who linked this thread or an admin can remove the link.");
      const at = this.now();
      this.run("DELETE FROM crm_mail_links WHERE id = ?", legacyId);
      this.run(
        "UPDATE crm_mail_thread_links SET deleted_at = ? WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND record_type = 'contact' AND record_id = ? AND deleted_at IS NULL",
        at, workspaceId, str(legacy.mailbox), str(legacy.thread_key), str(legacy.contact_id),
      );
      this.audit(workspaceId, "mail_unlink", "contact", str(legacy.contact_id), actor, "Removed mail link");
      return { ok: true };
    }
    const row = isCrmId(linkId) ? this.get("SELECT * FROM crm_mail_thread_links WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", linkId, workspaceId) : undefined;
    if (!row) throw new CrmError(404, "Mail link not found in this workspace.");
    if (!isAdmin(actor) && str(row.created_by) !== actor.id) throw new CrmError(403, "Only the person who linked this thread or an admin can remove the link.");
    this.requireViewRecordPermission(workspaceId, actor, str(row.record_type));
    const at = this.now();
    this.run("UPDATE crm_mail_thread_links SET deleted_at = ? WHERE id = ?", at, linkId);
    if (str(row.record_type) === "contact") {
      this.run(
        "DELETE FROM crm_mail_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND contact_id = ?",
        workspaceId, str(row.mailbox), str(row.thread_key), str(row.record_id),
      );
    }
    this.audit(workspaceId, "mail_unlink", str(row.record_type) as CrmRecordType, str(row.record_id), actor, "Removed mail link");
    return { ok: true };
  }

  private senderEmail(from: string): string {
    const match = /<([^<>\s]+@[^<>\s]+)>/u.exec(from);
    return normalizeEmail(match ? match[1] : from);
  }

  private normalizeMessageId(value: string | undefined): string {
    return (value ?? "").trim().replace(/^<|>$/gu, "").toLowerCase();
  }

  mailAccountStatus(workspaceId: string, actor: CrmActor): CrmMailAccountStatus {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.view");
    const syncIntervalMinutes = this.settingsOf(workspaceId).mailSyncIntervalMinutes;
    if (!this.mail) return { connected: false, accounts: [], error: "Mail is not available on this engine.", syncIntervalMinutes };
    try {
      const status = this.mail.status();
      if (status.state === "unavailable") return { connected: false, accounts: [], error: status.reason ?? "Mail is not available.", syncIntervalMinutes };
      return { connected: status.accounts.length > 0, accounts: [...status.accounts], syncIntervalMinutes, ...(status.reason ? { error: status.reason } : {}) };
    } catch (error) {
      return { connected: false, accounts: [], error: error instanceof Error ? error.message : "Mail could not be read.", syncIntervalMinutes };
    }
  }

  private folderForView(folders: readonly { path: string; role?: string; selectable: boolean }[], view: CrmMailViewName): string | null {
    const usable = folders.filter((folder) => folder.selectable !== false);
    if (view === "inbox") return usable.find((folder) => folder.role === "inbox" || folder.path.toUpperCase() === "INBOX")?.path ?? usable[0]?.path ?? null;
    if (view === "outbox") return null;
    const role = view;
    const pattern = view === "drafts" ? /drafts/iu : view === "sent" ? /(^|[./])sent$/iu : /trash/iu;
    return usable.find((folder) => folder.role === role)?.path ?? usable.find((folder) => pattern.test(folder.path))?.path ?? null;
  }

  private linksFromEvent(workspaceId: string, event: CrmMailEvent): CrmMailThreadLink[] {
    const links = event.threadKey ? this.threadLinksFor(workspaceId, event.mailbox, event.threadKey) : [];
    const entries: Array<[CrmMailRecordType, string | null]> = [
      ["contact", event.contactId], ["company", event.companyId], ["deal", event.dealId], ["quote", event.quoteId],
    ];
    for (const [recordType, recordId] of entries) {
      if (!recordId || links.some((link) => link.recordType === recordType && link.recordId === recordId)) continue;
      links.push(this.decorateThreadLink({
        id: `event:${event.id}:${recordType}`, workspace_id: workspaceId, mailbox: event.mailbox, thread_key: event.threadKey,
        record_type: recordType, record_id: recordId, created_by: event.createdBy, created_at: event.createdAt,
      }));
    }
    return links;
  }

  private markEventFailed(eventId: string, error: string, at: number): void {
    const row = this.get("SELECT * FROM crm_email_events WHERE id = ?", eventId);
    if (!row) return;
    this.run("UPDATE crm_email_events SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", error, at, eventId);
    const recipientId = nullableStr(row.campaign_recipient_id);
    if (recipientId) {
      this.run("UPDATE crm_campaign_recipients SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'sent')", error, at, recipientId);
    }
  }

  private stopCampaignsForEmail(workspaceId: string, email: string, at: number, skipRecipientId = ""): void {
    const normalized = normalizeEmail(email);
    if (!normalized) return;
    const rows = this.all(
      "SELECT id, event_id, status FROM crm_campaign_recipients WHERE workspace_id = ? AND lower(email) = lower(?) AND status IN ('queued', 'sent') AND id <> ?",
      workspaceId, normalized, skipRecipientId,
    );
    for (const row of rows) {
      if (str(row.status) === "queued") {
        this.run("UPDATE crm_campaign_recipients SET status = 'stopped', error = 'Stopped after a reply.', updated_at = ? WHERE id = ? AND status = 'queued'", at, str(row.id));
        if (str(row.event_id)) this.run("UPDATE crm_email_events SET deleted_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'", at, at, str(row.event_id));
      } else {
        this.run("UPDATE crm_campaign_recipients SET status = 'replied', updated_at = ? WHERE id = ? AND status = 'sent'", at, str(row.id));
      }
    }
  }

  private applyReplyToRecords(
    workspaceId: string,
    actor: CrmActor,
    links: readonly CrmMailThreadLink[],
    context: { contactId?: string | null; dealId?: string | null; email?: string; subject?: string },
  ): void {
    const at = this.now();
    const contactIds = new Set<string>();
    const dealIds = new Set<string>();
    const otherLinks: CrmMailThreadLink[] = [];
    if (context.contactId) contactIds.add(context.contactId);
    if (context.dealId) dealIds.add(context.dealId);
    for (const link of links) {
      if (link.recordType === "contact") contactIds.add(link.recordId);
      if (link.recordType === "deal") dealIds.add(link.recordId);
      if (link.recordType === "company" || link.recordType === "quote") otherLinks.push(link);
    }
    const summary = context.subject ? `Reply received: ${context.subject}` : "Reply received";
    for (const link of otherLinks) {
      this.audit(workspaceId, "mail_reply", link.recordType as CrmRecordType, link.recordId, actor, summary);
    }
    for (const contactId of contactIds) {
      const row = this.contactRowHome(workspaceId, contactId);
      if (!row) continue;
      this.run("UPDATE crm_contacts SET reply_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, at, contactId);
      this.audit(workspaceId, "mail_reply", "contact", contactId, actor, summary);
    }
    for (const dealId of dealIds) {
      const row = this.dealRowHome(workspaceId, dealId);
      if (!row) continue;
      const deal = rowToDeal(row);
      const pipeline = deal.pipelineId ? this.pipelinesOf(workspaceId).find((item) => item.id === deal.pipelineId) : null;
      const replyStageId = pipeline?.replyStageId ?? "";
      const replyStage = replyStageId && pipeline?.stages.some((stage) => stage.id === replyStageId) ? replyStageId : "";
      const move = Boolean(replyStage) && !deal.outcome && deal.stageId !== replyStage;
      if (move) {
        const oldStage = this.stageName(deal.stageId) || "Previous";
        const newStage = this.stageName(replyStage) || "Reply received";
        this.run(
          "UPDATE crm_deals SET reply_at = ?, last_activity_at = ?, stage_id = ?, stage_entered_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
          at, at, replyStage, at, actor.id, at, dealId,
        );
        this.recordDealHistory(workspaceId, dealId, "stage", oldStage, newStage, actor);
        this.audit(workspaceId, "mail_reply", "deal", dealId, actor, `${summary} · ${oldStage} → ${newStage}`);
      } else {
        this.run(
          "UPDATE crm_deals SET reply_at = ?, last_activity_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
          at, at, actor.id, at, dealId,
        );
        this.audit(workspaceId, "mail_reply", "deal", dealId, actor, summary);
      }
    }
  }

  private async autoLinkThreads(
    workspaceId: string,
    actor: CrmActor,
    account: string,
    folderPath: string,
    messages: readonly { uid: number; from: string; to: string[]; subject: string; date: string | null; unread: boolean; messageId?: string; inReplyTo?: string; references?: string[] }[],
  ): Promise<void> {
    const groups = new Map<string, typeof messages[number][]>();
    for (const summary of messages) {
      const key = crmThreadKey(summary as { uid?: number; messageId?: string; inReplyTo?: string; references?: readonly string[] });
      if (!key) continue;
      const list = groups.get(key) ?? [];
      list.push(summary);
      groups.set(key, list);
    }
    const at = this.now();
    for (const [key, group] of groups) {
      const prior = this.threadSuggestion(workspaceId, account, key);
      if (prior && prior.state !== "none") continue;
      if (this.threadLinksFor(workspaceId, account, key).length) continue;
      const latest = [...group].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.uid - a.uid)[0]!;
      const addresses = new Set<string>();
      for (const summary of group) {
        const from = this.senderEmail(summary.from);
        if (from && from !== account.toLowerCase()) addresses.add(from);
        for (const item of summary.to ?? []) {
          const email = normalizeEmail(item);
          if (email && email !== account.toLowerCase()) addresses.add(email);
        }
      }
      const candidates = this.findAutoLinkCandidates(workspaceId, [...addresses], actor);
      const rawFrom = latest.from || "";
      const fromMatch = rawFrom.match(/<([^>]+)>/);
      const senderEmail = normalizeEmail(fromMatch ? fromMatch[1] : rawFrom);
      const senderName = rawFrom.replace(/<[^>]+>/, "").replace(/"/g, "").trim();
      if (candidates.length === 1) {
        const only = candidates[0]!;
        const recordExists = only.recordType === "contact"
          ? this.contactRowVisible(workspaceId, only.recordId)
          : this.dealRowHome(workspaceId, only.recordId);
        if (recordExists) {
          this.upsertThreadLink(workspaceId, actor.id, account, key, only.recordType, only.recordId, latest.subject, folderPath, latest.uid, at);
          this.audit(workspaceId, "mail_auto_link", only.recordType, only.recordId, actor, latest.subject ? `Auto-linked mail: ${latest.subject}` : "Auto-linked mail thread");
          this.saveThreadSuggestion(workspaceId, account, key, { state: "linked", candidates, subject: latest.subject, senderName, senderEmail });
          continue;
        }
      }
      this.saveThreadSuggestion(workspaceId, account, key, {
        state: candidates.length > 1 ? "chooser" : "none",
        candidates,
        subject: latest.subject,
        senderName,
        senderEmail,
      });
    }
  }

  private async reconcileInbound(
    workspaceId: string,
    account: string,
    folderPath: string,
    messages: readonly { uid: number; from: string; to: string[]; subject: string; date: string | null; unread: boolean; messageId?: string; inReplyTo?: string; references?: string[] }[],
    actor: CrmActor,
  ): Promise<{ replies: number; failures: number }> {
    let replies = 0;
    let failures = 0;
    const at = this.now();
    const events = this.all(
      "SELECT * FROM crm_email_events WHERE workspace_id = ? AND mailbox = ? AND direction = 'outbound' AND status = 'sent' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 300",
      workspaceId, account,
    ).map(rowToMailEvent);
    for (const summary of messages) {
      const sender = this.senderEmail(summary.from);
      if (!sender || sender === account.toLowerCase()) continue;
      const local = sender.split("@")[0] ?? "";
      const bounce = /^(mailer-daemon|postmaster)$/iu.test(local) || /delivery status notification|mail delivery failed|undeliverable|returned mail/iu.test(summary.subject);
      if (bounce) {
        let text = `${summary.subject}\n${summary.from}`;
        try {
          if (this.mail) {
            const read = await this.mail.read(account, { mailbox: folderPath, uid: summary.uid });
            text += `\n${read.text}`;
          }
        } catch {}
        let matched = false;
        for (const event of events) {
          if (event.toAddresses.some((address) => text.toLowerCase().includes(address.toLowerCase()))) {
            this.markEventFailed(event.id, "The mail server reported a bounce.", at);
            event.status = "failed";
            failures += 1;
            matched = true;
          }
        }
        if (matched) continue;
      }
      const key = crmThreadKey(summary as { uid?: number; messageId?: string; inReplyTo?: string; references?: readonly string[] });
      const refs = [summary.inReplyTo ?? "", ...(summary.references ?? []), summary.messageId ?? ""].map((item) => this.normalizeMessageId(item)).filter(Boolean);
      let matchedEvent = false;
      for (const event of events) {
        if (event.status !== "sent") continue;
        const messageKey = this.normalizeMessageId(event.messageId);
        const matches = event.threadKey === key || (messageKey !== "" && (refs.includes(messageKey) || this.normalizeMessageId(summary.inReplyTo) === messageKey));
        if (!matches) continue;
        if (event.toAddresses.length && !event.toAddresses.some((address) => normalizeEmail(address) === sender)) continue;
        this.run("UPDATE crm_email_events SET status = 'reply_received', updated_at = ? WHERE id = ? AND status = 'sent'", at, event.id);
        event.status = "reply_received";
        this.emitWebhookEvent(workspaceId, "mail.reply_received", this.mailWebhookRecord({ ...event, status: "reply_received", updatedAt: at }));
        replies += 1;
        matchedEvent = true;
        if (event.campaignRecipientId) {
          this.run("UPDATE crm_campaign_recipients SET status = 'replied', updated_at = ? WHERE id = ? AND status IN ('queued', 'sent')", at, event.campaignRecipientId);
        }
        const links = this.linksFromEvent(workspaceId, event);
        const emails = new Set<string>([sender, ...event.toAddresses.map((item) => normalizeEmail(item)), ...this.linkedRecipientEmails(workspaceId, links)].filter(Boolean));
        for (const email of emails) this.stopCampaignsForEmail(workspaceId, email, at, event.campaignRecipientId ?? "");
        this.applyReplyToRecords(workspaceId, actor, links, { contactId: event.contactId, dealId: event.dealId, email: sender, subject: event.subject || summary.subject });
        this.emitCrmTrigger(workspaceId, "crm.mail.reply_received", `mail.reply_received:${event.id}`, this.replyTriggerPayload(workspaceId, event, {
          replyAt: at,
          links,
          mailbox: account,
          threadKey: event.threadKey || key,
          messageId: summary.messageId?.trim() || event.messageId,
          senderEmail: sender,
          subject: summary.subject || event.subject,
        }));
      }
      if (matchedEvent) continue;
      const links = this.threadLinksFor(workspaceId, account, key);
      if (!links.length) continue;
      const linkedEmails = this.linkedRecipientEmails(workspaceId, links);
      if (linkedEmails.length && !linkedEmails.includes(sender)) continue;
      const messageId = summary.messageId?.trim() || `inbound:${folderPath}:${summary.uid}`;
      const messageKey = this.normalizeMessageId(messageId);
      const existingInbound = this.get(
        "SELECT id FROM crm_email_events WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND direction = 'inbound' AND lower(message_id) = ? AND deleted_at IS NULL LIMIT 1",
        workspaceId, account, key, messageKey,
      );
      if (existingInbound) continue;
      const pick = (recordType: CrmMailRecordType) => links.find((link) => link.recordType === recordType)?.recordId ?? null;
      const eventId = randomUUID();
      this.run(
        `INSERT INTO crm_email_events (id, workspace_id, mailbox, thread_key, message_id, direction, status, subject, text, from_address, to_addresses, cc_addresses, contact_id, company_id, deal_id, quote_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'inbound', 'reply_received', ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        eventId, workspaceId, account, key, messageId, summary.subject || "", sender, JSON.stringify((summary.to ?? []).map((item) => normalizeEmail(item)).filter(Boolean)), "[]",
        pick("contact"), pick("company"), pick("deal"), pick("quote"), actor.id, at, at,
      );
      const row = this.get("SELECT * FROM crm_email_events WHERE id = ?", eventId);
      const inboundEvent = row ? rowToMailEvent(row) : null;
      if (inboundEvent) this.emitWebhookEvent(workspaceId, "mail.reply_received", this.mailWebhookRecord(inboundEvent));
      replies += 1;
      const emails = new Set<string>([sender, ...linkedEmails].map((item) => normalizeEmail(item)).filter(Boolean));
      for (const email of emails) this.stopCampaignsForEmail(workspaceId, email, at);
      this.applyReplyToRecords(workspaceId, actor, links, { contactId: pick("contact"), dealId: pick("deal"), email: sender, subject: summary.subject });
      if (inboundEvent) {
        this.emitCrmTrigger(workspaceId, "crm.mail.reply_received", `mail.reply_received:${inboundEvent.id}`, this.replyTriggerPayload(workspaceId, inboundEvent, {
          replyAt: at,
          links,
          mailbox: account,
          threadKey: key,
          messageId,
          senderEmail: sender,
          subject: summary.subject,
        }));
      }
    }
    return { replies, failures };
  }

  private async syncMailAccounts(workspaceId: string, actor: CrmActor): Promise<{ accounts: number; replies: number; failures: number; notice?: string }> {
    if (!this.mail) return { accounts: 0, replies: 0, failures: 0 };
    let status: ReturnType<CrmMailTransport["status"]>;
    try { status = this.mail.status(); } catch { return { accounts: 0, replies: 0, failures: 0 }; }
    let accounts = 0, replies = 0, failures = 0, notice = "";
    for (const account of status.accounts) {
      try {
        const folderList = await this.mail.folders(account, {});
        const inbox = this.folderForView(folderList.folders, "inbox");
        if (!inbox) continue;
        const page = await this.mail.messages(account, { mailbox: inbox, limit: 50 }, {});
        accounts += 1;
        await this.autoLinkThreads(workspaceId, actor, account, inbox, page.messages);
        const result = await this.reconcileInbound(workspaceId, account, inbox, page.messages, actor);
        replies += result.replies;
        failures += result.failures;
      } catch (error) {
        notice = error instanceof Error ? error.message : "Mail could not be synced.";
      }
    }
    return { accounts, replies, failures, ...(notice ? { notice } : {}) };
  }

  async syncMail(workspaceId: string, actor: CrmActor): Promise<{ ok: true; accounts: number; replies: number; failures: number; notice?: string }> {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.edit");
    await this.processDueCampaigns(workspaceId);
    return { ok: true, ...(await this.syncMailAccounts(workspaceId, actor)) };
  }

  async listMail(
    workspaceId: string,
    query: { view?: string; all?: string | boolean; mailbox?: string; q?: string; label?: string; limit?: number },
    actor: CrmActor,
  ): Promise<CrmMailView> {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.view");
    await this.processDueCampaigns(workspaceId);
    const view: CrmMailViewName = (["inbox", "drafts", "outbox", "sent", "trash"] as const).includes(query.view as CrmMailViewName) ? (query.view as CrmMailViewName) : "inbox";
    const all = query.all === true || query.all === "1" || query.all === "true";
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(query.limit) || 50)));
    const search = (query.q ?? "").trim().toLowerCase();
    const labelFilter = (query.label ?? "").trim().toLowerCase();
    const status = this.mailAccountStatus(workspaceId, actor);
    if (view === "outbox") {
      const where = ["e.workspace_id = ?", "e.deleted_at IS NULL", "e.direction = 'outbound'", "e.status = 'queued'"];
      const params: SqlParam[] = [workspaceId];
      if (!isAdmin(actor)) { where.push("e.created_by = ?"); params.push(actor.id); }
      if (!all) where.push("(e.contact_id IS NOT NULL OR e.company_id IS NOT NULL OR e.deal_id IS NOT NULL OR e.quote_id IS NOT NULL OR EXISTS (SELECT 1 FROM crm_mail_thread_links l WHERE l.workspace_id = e.workspace_id AND l.mailbox = e.mailbox AND l.thread_key = e.thread_key AND l.deleted_at IS NULL) OR EXISTS (SELECT 1 FROM crm_mail_links m WHERE m.workspace_id = e.workspace_id AND m.mailbox = e.mailbox AND m.thread_key = e.thread_key))");
      const rows = this.all(`SELECT e.* FROM crm_email_events e WHERE ${where.join(" AND ")} ORDER BY e.created_at DESC LIMIT 300`, ...params);
      const items: CrmMailItem[] = [];
      for (const row of rows) {
        const event = rowToMailEvent(row);
        if (search && !`${event.subject} ${event.toAddresses.join(" ")} ${event.fromAddress}`.toLowerCase().includes(search)) continue;
        const labels = event.threadKey ? this.threadLabels(workspaceId, event.mailbox, event.threadKey) : [];
        if (labelFilter && !labels.some((label) => label.toLowerCase() === labelFilter)) continue;
        items.push({
          account: event.mailbox, folder: "Outbox", uid: 0, threadKey: event.threadKey, subject: event.subject,
          from: event.fromAddress, to: event.toAddresses, date: new Date(event.createdAt).toISOString(), unread: false,
          labels, links: this.linksFromEvent(workspaceId, event), eventId: event.id, eventStatus: event.status,
        });
      }
      return { view, all, accounts: status.accounts, connected: status.connected, ...(status.error ? { notice: status.error } : {}), items: items.slice(0, limit), total: items.length };
    }
    if (!status.connected || !this.mail) {
      return { view, all, accounts: status.accounts, connected: false, ...(status.error ? { notice: status.error } : {}), items: [], total: 0 };
    }
    const accounts = query.mailbox ? status.accounts.filter((account) => account.toLowerCase() === normalizeEmail(query.mailbox)) : status.accounts;
    const items: CrmMailItem[] = [];
    let notice = status.error ?? "";
    for (const account of accounts) {
      let folderPath: string | null = null;
      try {
        const folderList = await this.mail.folders(account, {});
        folderPath = this.folderForView(folderList.folders, view);
        if (!folderPath) continue;
        const page = await this.mail.messages(account, { mailbox: folderPath, limit: Math.max(limit, 50) }, {});
        if (view === "inbox") {
          const result = await this.reconcileInbound(workspaceId, account, folderPath, page.messages, actor);
          if (result.failures) notice = "A delivery failure was recorded in the mail events.";
        }
        for (const summary of page.messages) {
          const threadKey = crmThreadKey(summary as { uid?: number; messageId?: string; inReplyTo?: string; references?: readonly string[] });
          const links = this.threadLinksFor(workspaceId, account, threadKey);
          const eventRow = this.get(
            "SELECT * FROM crm_email_events WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND deleted_at IS NULL AND direction = 'outbound' ORDER BY created_at DESC LIMIT 1",
            workspaceId, account, threadKey,
          );
          if (!all && links.length === 0 && !eventRow) continue;
          if (eventRow) {
            const event = rowToMailEvent(eventRow);
            for (const link of this.linksFromEvent(workspaceId, event)) {
              if (!links.some((one) => one.recordType === link.recordType && one.recordId === link.recordId)) links.push(link);
            }
          }
          if (search && !`${summary.subject} ${summary.from} ${summary.to.join(" ")}`.toLowerCase().includes(search)) continue;
          const labels = this.threadLabels(workspaceId, account, threadKey);
          if (labelFilter && !labels.some((label) => label.toLowerCase() === labelFilter)) continue;
          items.push({
            account, folder: folderPath, uid: summary.uid, threadKey, subject: summary.subject, from: summary.from, to: summary.to,
            date: summary.date, unread: summary.unread, labels, links,
            ...(eventRow ? { eventId: str(eventRow.id), eventStatus: str(eventRow.status) as CrmMailEventStatus } : {}),
          });
        }
      } catch (error) {
        notice = error instanceof Error ? error.message : "Mail could not be read.";
      }
    }
    items.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.uid - a.uid);
    return { view, all, accounts: status.accounts, connected: true, ...(notice ? { notice } : {}), items: items.slice(0, limit), total: items.length };
  }

  async getMailThread(
    workspaceId: string,
    query: { account?: string; folder?: string; uid?: number; threadKey?: string },
    actor: CrmActor,
  ): Promise<CrmMailThreadDetail> {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "mail.view");
    if (!this.mail) throw new CrmError(503, "Mail is not available on this engine.");
    const account = normalizeEmail(query.account);
    if (!isValidEmail(account)) throw new CrmError(400, "Choose a connected mailbox.");
    const folder = typeof query.folder === "string" && query.folder.trim() ? query.folder.trim().slice(0, 200) : "INBOX";
    const uid = typeof query.uid === "number" ? Math.trunc(query.uid) : 0;
    if (uid <= 0) throw new CrmError(400, "Choose a message to read.");
    let full: Awaited<ReturnType<CrmMailTransport["read"]>>;
    try {
      full = await this.mail.read(account, { mailbox: folder, uid }, {});
    } catch (error) {
      throw new CrmError(502, error instanceof Error ? error.message : "The message could not be read.");
    }
    const computed = crmThreadKey(full as { uid?: number; messageId?: string; inReplyTo?: string; references?: readonly string[] });
    const threadKey = typeof query.threadKey === "string" && query.threadKey.trim() ? query.threadKey.trim().slice(0, 300) : (computed.startsWith("uid:") ? computed : computed);
    const links = this.threadLinksFor(workspaceId, account, threadKey);
    const effectiveThread = this.effectivePermissions(workspaceId, actor).permissions;
    for (const link of links) {
      const viewKey = this.recordViewKey(link.recordType);
      if (!crmHasPermission(effectiveThread, viewKey)) throw new CrmError(403, `You do not have permission to view this CRM record. Missing right: ${viewKey}.`);
    }
    const labels = this.threadLabels(workspaceId, account, threadKey);
    const eventRows = this.all(
      "SELECT * FROM crm_email_events WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100",
      workspaceId, account, threadKey,
    );
    const events = eventRows.map(rowToMailEvent);
    for (const event of events) {
      for (const link of this.linksFromEvent(workspaceId, event)) {
        if (!links.some((one) => one.recordType === link.recordType && one.recordId === link.recordId)) links.push(link);
      }
    }
    const messages: CrmMailItem[] = [];
    try {
      const page = await this.mail.messages(account, { mailbox: folder, limit: 50 }, {});
      for (const summary of page.messages) {
        const key = crmThreadKey(summary as { uid?: number; messageId?: string; inReplyTo?: string; references?: readonly string[] });
        if (key !== threadKey && summary.uid !== uid) continue;
        messages.push({
          account, folder, uid: summary.uid, threadKey: key, subject: summary.subject, from: summary.from, to: summary.to,
          date: summary.date, unread: summary.unread, labels, links,
        });
      }
      if (!messages.some((item) => item.uid === uid)) {
        messages.push({ account, folder, uid, threadKey, subject: full.subject, from: full.from, to: full.to, date: full.date, unread: full.unread, labels, links });
      }
    } catch {
      messages.push({ account, folder, uid, threadKey, subject: full.subject, from: full.from, to: full.to, date: full.date, unread: full.unread, labels, links });
    }
    messages.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.uid - a.uid);
    const message: CrmMailMessage = {
      account, folder, uid: full.uid, threadKey, from: full.from, to: full.to ?? [], cc: full.cc ?? [], replyTo: full.replyTo ?? [],
      subject: full.subject, date: full.date, unread: full.unread, text: full.text ?? "", html: "",
      attachments: (full.attachments ?? []).map((item, index): CrmMailAttachment => ({ index: typeof item.index === "number" ? item.index : index, filename: item.filename, contentType: item.contentType, size: item.size })),
    };
    return { message, messages, events, links, labels };
  }

  async composeMail(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): Promise<CrmMailEvent> {
    requireWritable(actor);
    requirePerson(actor, "send CRM mail");
    this.requirePermission(workspaceId, actor, "mail.create");
    this.ensureWorkspace(workspaceId, actor);
    const checked = validateMailComposeInput(payload);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the message.", checked.errors);
    const value = checked.value;
    if (!this.mail) throw new CrmError(503, "Mail is not available on this engine.");
    let mailStatus: ReturnType<CrmMailTransport["status"]>;
    try { mailStatus = this.mail.status(); } catch (error) { throw new CrmError(503, error instanceof Error ? error.message : "Mail is not available."); }
    if (mailStatus.state === "unavailable") throw new CrmError(503, mailStatus.reason ?? "Mail is not available.");
    if (!mailStatus.accounts.some((account) => account.toLowerCase() === value.account)) throw new CrmError(400, "Choose a connected mailbox.");
    let contactId = value.contactId;
    let dealId = value.dealId;
    let companyId = value.companyId;
    const quoteId = value.quoteId;
    if (contactId && !this.contactRowVisible(workspaceId, contactId)) throw new CrmError(404, "Person not found in this workspace.");
    if (companyId && !this.companyRowVisible(workspaceId, companyId)) throw new CrmError(404, "Organisation not found in this workspace.");
    if (dealId && !this.dealRowHome(workspaceId, dealId)) throw new CrmError(404, "Lead not found in this workspace.");
    if (quoteId && !this.quoteRowHome(workspaceId, quoteId)) throw new CrmError(404, "Quote not found in this workspace.");
    const quote = quoteId ? this.quoteRowHome(workspaceId, quoteId) : null;
    if (quote) {
      contactId = contactId ?? nullableStr(quote.contact_id);
      dealId = dealId ?? nullableStr(quote.deal_id);
      companyId = companyId ?? nullableStr(quote.company_id);
    }
    const deal = dealId ? this.dealRowHome(workspaceId, dealId) : null;
    if (deal) {
      contactId = contactId ?? nullableStr(deal.contact_id);
      companyId = companyId ?? nullableStr(deal.company_id);
    }
    const contact = contactId ? this.contactRowVisible(workspaceId, contactId) : null;
    if (contact) companyId = companyId ?? nullableStr(contact.company_id);
    let subject = value.subject;
    let text = value.text;
    let html = value.html;
    if (value.templateId) {
      const template = isCrmId(value.templateId) ? this.templateRow(workspaceId, value.templateId) : null;
      if (!template || !this.canUseTemplate(template, actor)) throw new CrmError(404, "Template not found in this workspace.");
      if (num(template.active, 1) !== 1) throw new CrmError(400, "This template is not active.");
      const rendered = fillCrmTemplate(str(template.subject), str(template.body), this.templateContext(workspaceId, actor, { contactId, dealId, companyId, quoteId }));
      subject = rendered.subject;
      text = rendered.body;
      html = rendered.html;
    }
    let to = value.to;
    let replyThread = "";
    if (!to.length && value.replyToUid !== null) {
      try {
        const original = await this.mail.read(value.account, { mailbox: value.folder, uid: value.replyToUid }, {});
        const sender = this.senderEmail(original.from);
        if (sender && isValidEmail(sender)) to = [sender];
        const key = crmThreadKey(original as { uid?: number; messageId?: string; inReplyTo?: string; references?: readonly string[] });
        if (!key.startsWith("uid:")) replyThread = key;
      } catch (error) {
        throw new CrmError(400, error instanceof Error ? error.message : "The message being answered could not be read.");
      }
    }
    if (!to.length && contact) {
      const email = normalizeEmail(contact.email);
      if (isValidEmail(email)) to = [email];
    }
    if (!to.length) throw new CrmError(400, "Add at least one recipient.");
    if (!subject) throw new CrmError(400, "Add a subject.");
    if (!text.trim()) throw new CrmError(400, "Add a message.");
    let draft: Awaited<ReturnType<CrmMailTransport["saveDraft"]>>;
    try {
      draft = await this.mail.saveDraft(value.account, {
        ...(to.length ? { to } : {}), ...(value.cc.length ? { cc: value.cc } : {}), ...(value.bcc.length ? { bcc: value.bcc } : {}),
        subject, text, ...(html.trim() ? { html } : {}),
      });
    } catch (error) {
      throw new CrmError(502, error instanceof Error ? error.message : "The message could not be saved to Outbox.");
    }
    const id = randomUUID();
    const at = this.now();
    const threadKey = value.threadKey || replyThread || `draft:${id}`;
    this.run(
      `INSERT INTO crm_email_events (id, workspace_id, mailbox, thread_key, message_id, direction, status, subject, text, from_address, to_addresses, cc_addresses, bcc_addresses, contact_id, company_id, deal_id, quote_id, template_id, error, reply_to_uid, reply_all, draft_mailbox, draft_uid, folder, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', 'outbound', 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, workspaceId, value.account, threadKey, subject, text, value.account, JSON.stringify(to), JSON.stringify(value.cc), JSON.stringify(value.bcc),
      contactId, companyId, dealId, quoteId, value.templateId, value.replyToUid, value.replyAll ? 1 : 0, draft.mailbox, draft.uid ?? null, value.folder, actor.id, at, at,
    );
    this.audit(workspaceId, "mail_queue", "mail", id, actor, subject || "Queued CRM mail");
    return rowToMailEvent(this.get("SELECT * FROM crm_email_events WHERE id = ?", id)!);
  }

  async approveMailSend(workspaceId: string, eventId: string, actor: CrmActor): Promise<CrmMailEvent> {
    requireWritable(actor);
    requirePerson(actor, "approve CRM mail");
    this.requirePermission(workspaceId, actor, "mail.edit");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(eventId) ? this.get("SELECT * FROM crm_email_events WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", eventId, workspaceId) : undefined;
    if (!row) throw new CrmError(404, "Queued mail not found in this workspace.");
    if (!this.canOwnRecord(row, actor)) throw new CrmError(403, "Only the sender or an admin can approve this mail.");
    if (str(row.status) !== "queued") throw new CrmError(400, "This message has already been processed.");
    if (!this.mail) throw new CrmError(503, "Mail is not available on this engine.");
    const event = rowToMailEvent(row);
    const at = this.now();
    let status: ReturnType<CrmMailTransport["status"]>;
    try { status = this.mail.status(); } catch { status = { state: "unavailable", accounts: [] }; }
    if (!status.accounts.some((account) => account.toLowerCase() === event.mailbox.toLowerCase())) {
      this.markEventFailed(event.id, "The mailbox is not connected.", at);
      this.audit(workspaceId, "mail_failed", "mail", event.id, actor, event.subject);
      return rowToMailEvent(this.get("SELECT * FROM crm_email_events WHERE id = ?", event.id)!);
    }
    const to = jsonArray(row.to_addresses);
    const cc = jsonArray(row.cc_addresses);
    const bcc = jsonArray(row.bcc_addresses);
    const replyToUid = intOrNull(row.reply_to_uid);
    const draftMailbox = str(row.draft_mailbox);
    const draftUid = intOrNull(row.draft_uid);
    let sent: Awaited<ReturnType<CrmMailTransport["send"]>>;
    try {
      sent = await this.mail.send(event.mailbox, {
        ...(to.length ? { to } : {}), ...(cc.length ? { cc } : {}), ...(bcc.length ? { bcc } : {}),
        subject: event.subject, text: event.text,
        ...(replyToUid !== null ? { replyToUid, replyAll: num(row.reply_all) === 1 } : {}),
        ...(draftMailbox && draftUid !== null ? { draftMailbox, draftUid } : {}),
      });
    } catch (error) {
      this.markEventFailed(event.id, error instanceof Error ? error.message : "The message could not be sent.", at);
      this.audit(workspaceId, "mail_failed", "mail", event.id, actor, event.subject);
      return rowToMailEvent(this.get("SELECT * FROM crm_email_events WHERE id = ?", event.id)!);
    }
    const intended = [...to, ...cc, ...bcc].map((address) => address.toLowerCase());
    const accepted = sent.accepted.map((address) => address.trim().toLowerCase());
    const rejected = sent.rejected.map((address) => address.trim().toLowerCase());
    const rejectedForUs = rejected.filter((address) => intended.includes(address));
    const failed = rejectedForUs.length > 0 || (intended.length > 0 && !intended.some((address) => accepted.includes(address)));
    if (failed) {
      const message = rejectedForUs.length ? `Rejected by the mail server: ${rejectedForUs.join(", ")}` : "The mail server did not accept this message.";
      this.run("UPDATE crm_email_events SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", message, at, event.id);
      this.audit(workspaceId, "mail_failed", "mail", event.id, actor, event.subject);
      return rowToMailEvent(this.get("SELECT * FROM crm_email_events WHERE id = ?", event.id)!);
    }
    const messageId = sent.messageId || "";
    const threadKey = messageId ? crmThreadKey({ messageId }) : event.threadKey;
    this.run(
      "UPDATE crm_email_events SET status = 'sent', message_id = ?, thread_key = ?, error = '', updated_at = ? WHERE id = ?",
      messageId, threadKey, at, event.id,
    );
    const links: Array<[CrmMailRecordType, string | null]> = [
      ["contact", event.contactId], ["company", event.companyId], ["deal", event.dealId], ["quote", event.quoteId],
    ];
    for (const [recordType, recordId] of links) {
      if (recordId) this.upsertThreadLink(workspaceId, actor.id, event.mailbox, threadKey, recordType, recordId, event.subject, "Sent", 0, at);
    }
    this.audit(workspaceId, "mail_sent", "mail", event.id, actor, event.subject);
    const sentEvent = rowToMailEvent(this.get("SELECT * FROM crm_email_events WHERE id = ?", event.id)!);
    this.emitWebhookEvent(workspaceId, "mail.sent", this.mailWebhookRecord(sentEvent));
    return sentEvent;
  }

  private campaignRow(workspaceId: string, id: string): Row | null {
    return this.get(
      `SELECT c.*, COALESCE((SELECT t.name FROM crm_templates t WHERE t.id = c.template_id), '') AS template_name
       FROM crm_campaigns c WHERE c.id = ? AND c.workspace_id = ? AND c.deleted_at IS NULL`,
      id, workspaceId,
    ) ?? null;
  }

  private campaignCounts(campaignId: string): Pick<CrmCampaign, "recipientsTotal" | "recipientsQueued" | "recipientsSent" | "recipientsFailed" | "recipientsReplied" | "recipientsStopped"> {
    const rows = this.all("SELECT status, COUNT(*) AS n FROM crm_campaign_recipients WHERE campaign_id = ? GROUP BY status", campaignId);
    const count = (status: CrmCampaignRecipientStatus) => rows.filter((row) => str(row.status) === status).reduce((sum, row) => sum + num(row.n), 0);
    const queued = count("queued"), sent = count("sent"), failed = count("failed"), replied = count("replied"), stopped = count("stopped");
    return { recipientsTotal: queued + sent + failed + replied + stopped, recipientsQueued: queued, recipientsSent: sent, recipientsFailed: failed, recipientsReplied: replied, recipientsStopped: stopped };
  }

  private campaignRecipients(campaignId: string): CrmCampaignRecipient[] {
    return this.all("SELECT * FROM crm_campaign_recipients WHERE campaign_id = ? ORDER BY position, created_at, id", campaignId).map(rowToCampaignRecipient);
  }

  private campaignDetail(workspaceId: string, id: string): CrmCampaignDetail {
    const row = this.campaignRow(workspaceId, id)!;
    return { campaign: rowToCampaign(row, this.campaignCounts(id)), recipients: this.campaignRecipients(id) };
  }

  private buildCampaignRecipients(
    workspaceId: string,
    template: Row,
    recipients: ReadonlyArray<{ recipientType: "contact" | "deal"; recipientId: string }>,
    actor: CrmActor,
  ) {
    const out: Array<{ recipientType: "contact" | "deal"; recipientId: string; contactId: string | null; name: string; email: string; subject: string; body: string; html: string }> = [];
    const seen = new Set<string>();
    for (const item of recipients) {
      let recipientId = item.recipientId;
      let recipientType: "contact" | "deal" = item.recipientType;
      let contactRow: Row | null = null;
      let dealRow: Row | null = null;
      let email = "";
      let name = "";
      if (recipientType === "contact") {
        contactRow = this.contactRowVisible(workspaceId, recipientId);
        if (!contactRow) throw new CrmError(404, "Person not found in this workspace.");
        email = normalizeEmail(contactRow.email);
        name = contactDisplayName(rowToContact(contactRow));
      } else {
        dealRow = this.dealRowHome(workspaceId, recipientId);
        if (!dealRow) throw new CrmError(404, "Lead not found in this workspace.");
        const contactId = nullableStr(dealRow.contact_id);
        contactRow = contactId ? this.contactRowVisible(workspaceId, contactId) : null;
        email = contactRow ? normalizeEmail(contactRow.email) : "";
        name = contactRow ? contactDisplayName(rowToContact(contactRow)) : str(dealRow.title);
      }
      if (!isValidEmail(email)) throw new CrmError(400, `${name || "This recipient"} has no email address.`);
      const key = email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const context = this.templateContext(workspaceId, actor, {
        contactId: contactRow ? str(contactRow.id) : null,
        dealId: dealRow ? str(dealRow.id) : null,
        companyId: nullableStr(contactRow?.company_id ?? dealRow?.company_id ?? null),
      });
      const rendered = fillCrmTemplate(str(template.subject), str(template.body), context);
      out.push({
        recipientType, recipientId, contactId: contactRow ? str(contactRow.id) : null, name,
        email, subject: rendered.subject, body: rendered.body, html: rendered.html,
      });
    }
    return out;
  }

  async saveCampaign(workspaceId: string, id: string | null, payload: Record<string, unknown>, actor: CrmActor): Promise<CrmCampaignDetail> {
    requireWritable(actor);
    requirePerson(actor, "manage campaigns");
    this.requirePermission(workspaceId, actor, id ? "campaigns.edit" : "campaigns.create");
    this.ensureWorkspace(workspaceId, actor);
    const existingRow = id ? (isCrmId(id) ? this.campaignRow(workspaceId, id) : null) : null;
    if (id && !existingRow) throw new CrmError(404, "Campaign not found in this workspace.");
    if (existingRow && !this.canOwnRecord(existingRow, actor)) throw new CrmError(403, "Only the owner or an admin can change this campaign.");
    if (existingRow && str(existingRow.status) !== "draft") throw new CrmError(400, "Only draft campaigns can be edited.");
    const existingRecipients = existingRow ? this.campaignRecipients(str(existingRow.id)).map((item) => ({ type: item.recipientType, id: item.recipientId })) : [];
    const merged = {
      name: payload.name !== undefined ? payload.name : existingRow?.name,
      templateId: payload.templateId !== undefined ? payload.templateId : existingRow?.template_id ?? this.settingsOf(workspaceId).defaultTemplateId,
      mailbox: payload.mailbox !== undefined ? payload.mailbox : existingRow?.mailbox,
      recipients: payload.recipients !== undefined ? payload.recipients : existingRecipients,
      sendAt: payload.sendAt !== undefined ? payload.sendAt : existingRow?.send_at,
      dailyCap: payload.dailyCap !== undefined ? payload.dailyCap : existingRow?.daily_cap ?? this.settingsOf(workspaceId).campaignDailyCap,
    };
    const checked = validateCampaignInput(merged);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the campaign.", checked.errors);
    const value = checked.value;
    if (!value.recipients.length) throw new CrmError(400, "Choose at least one person or lead.");
    const template = this.templateRow(workspaceId, value.templateId);
    if (!template || !this.canUseTemplate(template, actor)) throw new CrmError(404, "Template not found in this workspace.");
    if (num(template.active, 1) !== 1) throw new CrmError(400, "This template is not active.");
    if (value.mailbox && this.mail) {
      try {
        const status = this.mail.status();
        if (status.accounts.length && !status.accounts.some((account) => account.toLowerCase() === value.mailbox)) throw new CrmError(400, "Choose a connected mailbox.");
      } catch (error) {
        if (error instanceof CrmError) throw error;
      }
    }
    const rows = this.buildCampaignRecipients(workspaceId, template, value.recipients, actor);
    if (!rows.length) throw new CrmError(400, "Choose at least one recipient with an email address.");
    const campaignId = existingRow ? str(existingRow.id) : randomUUID();
    const at = this.now();
    if (existingRow) {
      this.run(
        `UPDATE crm_campaigns SET name = ?, template_id = ?, mailbox = ?, send_at = ?, daily_cap = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
        value.name, value.templateId, value.mailbox, value.sendAt, value.dailyCap, actor.id, at, campaignId,
      );
    } else {
      this.run(
        `INSERT INTO crm_campaigns (id, workspace_id, name, template_id, mailbox, send_at, daily_cap, status, owner_id, approved_at, approved_by, created_by, updated_by, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, NULL, '', ?, ?, ?, ?, 1)`,
        campaignId, workspaceId, value.name, value.templateId, value.mailbox, value.sendAt, value.dailyCap, actor.id, actor.id, actor.id, at, at,
      );
    }
    this.run("DELETE FROM crm_campaign_recipients WHERE campaign_id = ?", campaignId);
    rows.forEach((item, index) => {
      this.run(
        `INSERT INTO crm_campaign_recipients (id, workspace_id, campaign_id, recipient_type, recipient_id, contact_id, name, email, subject, body, html, status, error, event_id, sent_at, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', '', NULL, NULL, ?, ?, ?)`,
        randomUUID(), workspaceId, campaignId, item.recipientType, item.recipientId, item.contactId, item.name, item.email, item.subject, item.body, item.html, index, at, at,
      );
    });
    this.audit(workspaceId, "campaign_save", "campaign", campaignId, actor, value.name);
    return this.campaignDetail(workspaceId, campaignId);
  }

  async listCampaigns(workspaceId: string, query: CrmListQuery = {}, actor?: CrmActor): Promise<{ items: CrmCampaign[]; total: number; page: number; limit: number; hasMore: boolean }> {
    if (actor) requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    await this.processDueCampaigns(workspaceId);
    const page = normalizePage(query.page);
    const limit = normalizeLimit(query.limit);
    const where = ["c.deleted_at IS NULL", "c.workspace_id = ?"];
    const params: SqlParam[] = [workspaceId];
    if (actor && !isAdmin(actor)) { where.push("(c.owner_id = ? OR c.created_by = ?)"); params.push(actor.id, actor.id); }
    if (query.status && (["draft", "approved", "paused", "stopped", "completed"] as const).includes(query.status as CrmCampaignStatus)) { where.push("c.status = ?"); params.push(query.status); }
    for (const term of searchTerms(query.q)) { where.push("lower(c.name) LIKE ? ESCAPE '\\'"); params.push(`%${escapeLike(term)}%`); }
    const clause = where.join(" AND ");
    const total = num(this.get(`SELECT COUNT(*) AS n FROM crm_campaigns c WHERE ${clause}`, ...params)?.n);
    const rows = this.all(
      `SELECT c.*, COALESCE((SELECT t.name FROM crm_templates t WHERE t.id = c.template_id), '') AS template_name
       FROM crm_campaigns c WHERE ${clause} ORDER BY c.updated_at DESC, c.created_at DESC LIMIT ? OFFSET ?`,
      ...params, limit, (page - 1) * limit,
    );
    return { items: rows.map((row) => rowToCampaign(row, this.campaignCounts(str(row.id)))), total, page, limit, hasMore: page * limit < total };
  }

  async getCampaign(workspaceId: string, id: string, actor: CrmActor): Promise<CrmCampaignDetail> {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    await this.processDueCampaigns(workspaceId);
    const row = isCrmId(id) ? this.campaignRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Campaign not found in this workspace.");
    if (!this.canOwnRecord(row, actor) && !isAdmin(actor)) throw new CrmError(404, "Campaign not found in this workspace.");
    return { campaign: rowToCampaign(row, this.campaignCounts(id)), recipients: this.campaignRecipients(id) };
  }

  async removeCampaign(workspaceId: string, id: string, actor: CrmActor): Promise<{ ok: true }> {
    requireWritable(actor);
    requirePerson(actor, "delete campaigns");
    this.requirePermission(workspaceId, actor, "campaigns.delete");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.campaignRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Campaign not found in this workspace.");
    if (!this.canOwnRecord(row, actor)) throw new CrmError(403, "Only the owner or an admin can delete this campaign.");
    const at = this.now();
    const queued = this.all("SELECT id, event_id FROM crm_campaign_recipients WHERE campaign_id = ? AND status = 'queued'", id);
    for (const item of queued) {
      this.run("UPDATE crm_campaign_recipients SET status = 'stopped', error = 'Campaign deleted.', updated_at = ? WHERE id = ?", at, str(item.id));
      if (str(item.event_id)) this.run("UPDATE crm_email_events SET deleted_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'", at, at, str(item.event_id));
    }
    this.run("UPDATE crm_campaigns SET deleted_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, actor.id, at, id);
    this.audit(workspaceId, "campaign_delete", "campaign", id, actor, str(row.name));
    return { ok: true };
  }

  async approveCampaign(workspaceId: string, id: string, actor: CrmActor): Promise<CrmCampaignDetail> {
    requireWritable(actor);
    requirePerson(actor, "approve campaigns");
    this.requirePermission(workspaceId, actor, "campaigns.send");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.campaignRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Campaign not found in this workspace.");
    if (!this.canOwnRecord(row, actor)) throw new CrmError(403, "Only the owner or an admin can approve this campaign.");
    if (str(row.status) !== "draft") throw new CrmError(400, "Only draft campaigns can be approved.");
    const template = this.templateRow(workspaceId, str(row.template_id));
    if (!template || num(template.active, 1) !== 1) throw new CrmError(400, "This campaign's template is not active.");
    const recipients = this.campaignRecipients(id);
    if (!recipients.length) throw new CrmError(400, "Choose at least one recipient before approving this campaign.");
    const at = this.now();
    this.run("UPDATE crm_campaigns SET status = 'approved', approved_at = ?, approved_by = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", at, actor.name || actor.id, actor.id, at, id);
    for (const recipient of recipients) {
      if (recipient.eventId) continue;
      const eventId = randomUUID();
      const dealId = recipient.recipientType === "deal" ? recipient.recipientId : null;
      const contactId = recipient.contactId ?? (recipient.recipientType === "contact" ? recipient.recipientId : null);
      this.run(
        `INSERT INTO crm_email_events (id, workspace_id, mailbox, thread_key, message_id, direction, status, subject, text, from_address, to_addresses, contact_id, company_id, deal_id, quote_id, template_id, campaign_id, campaign_recipient_id, error, created_by, created_at, updated_at)
         VALUES (?, ?, ?, '', '', 'outbound', 'queued', ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, '', ?, ?, ?)`,
        eventId, workspaceId, str(row.mailbox), recipient.subject, recipient.body, str(row.mailbox), JSON.stringify([recipient.email]),
        contactId, dealId, str(row.template_id), id, recipient.id, str(row.created_by), at, at,
      );
      this.run("UPDATE crm_campaign_recipients SET event_id = ?, updated_at = ? WHERE id = ?", eventId, at, recipient.id);
    }
    await this.processDueCampaigns(workspaceId);
    return this.campaignDetail(workspaceId, id);
  }

  async setCampaignStatus(workspaceId: string, id: string, actionRaw: unknown, actor: CrmActor): Promise<CrmCampaignDetail> {
    requireWritable(actor);
    requirePerson(actor, "change campaigns");
    this.ensureWorkspace(workspaceId, actor);
    const row = isCrmId(id) ? this.campaignRow(workspaceId, id) : null;
    if (!row) throw new CrmError(404, "Campaign not found in this workspace.");
    if (!this.canOwnRecord(row, actor)) throw new CrmError(403, "Only the owner or an admin can change this campaign.");
    const action = actionRaw === "pause" || actionRaw === "resume" || actionRaw === "stop" ? actionRaw : null;
    if (!action) throw new CrmError(400, "Choose pause, resume or stop.");
    const current = str(row.status);
    const at = this.now();
    if (action === "pause") {
      if (current !== "approved") throw new CrmError(400, "Only an approved campaign can be paused.");
      this.run("UPDATE crm_campaigns SET status = 'paused', updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", actor.id, at, id);
    } else if (action === "resume") {
      if (current !== "paused") throw new CrmError(400, "Only a paused campaign can be resumed.");
      this.run("UPDATE crm_campaigns SET status = 'approved', updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", actor.id, at, id);
      await this.processDueCampaigns(workspaceId);
    } else {
      if (current === "stopped" || current === "completed") throw new CrmError(400, "This campaign has already finished.");
      this.run("UPDATE crm_campaigns SET status = 'stopped', updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", actor.id, at, id);
      const queued = this.all("SELECT id, event_id FROM crm_campaign_recipients WHERE campaign_id = ? AND status = 'queued'", id);
      for (const item of queued) {
        this.run("UPDATE crm_campaign_recipients SET status = 'stopped', error = 'Stopped by the user.', updated_at = ? WHERE id = ?", at, str(item.id));
        if (str(item.event_id)) this.run("UPDATE crm_email_events SET deleted_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'", at, at, str(item.event_id));
      }
    }
    this.audit(workspaceId, `campaign_${action}`, "campaign", id, actor, str(row.name));
    return this.campaignDetail(workspaceId, id);
  }

  private async processDueCampaigns(workspaceId: string): Promise<void> {
    if (!this.mail) return;
    const at = this.now();
    const rows = this.all(
      "SELECT * FROM crm_campaigns WHERE workspace_id = ? AND deleted_at IS NULL AND status = 'approved' AND (send_at IS NULL OR send_at <= ?) ORDER BY send_at, created_at LIMIT 20",
      workspaceId, at,
    );
    for (const row of rows) await this.dispatchCampaign(row, at);
  }

  private async dispatchCampaign(row: Row, at: number): Promise<void> {
    if (!this.mail) return;
    const campaignId = str(row.id);
    const queued = this.campaignRecipients(campaignId).filter((item) => item.status === "queued");
    if (!queued.length) {
      this.run("UPDATE crm_campaigns SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'approved'", at, campaignId);
      return;
    }
    let accounts: string[] = [];
    try { accounts = this.mail.status().accounts; } catch { accounts = []; }
    const mailbox = str(row.mailbox) || accounts[0] || "";
    if (!mailbox || !accounts.some((account) => account.toLowerCase() === mailbox.toLowerCase())) {
      for (const recipient of queued) {
        const error = "No mailbox is connected.";
        this.run("UPDATE crm_campaign_recipients SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status = 'queued'", error, at, recipient.id);
        if (recipient.eventId) this.run("UPDATE crm_email_events SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status = 'queued'", error, at, recipient.eventId);
      }
      this.run("UPDATE crm_campaigns SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'approved'", at, campaignId);
      return;
    }
    const date = new Date(at);
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    const sentToday = num(this.get(
      "SELECT COUNT(*) AS n FROM crm_campaign_recipients WHERE campaign_id = ? AND status = 'sent' AND sent_at >= ? AND sent_at < ?",
      campaignId, start, start + 86_400_000,
    )?.n);
    let remaining = Math.max(0, num(row.daily_cap, 100) - sentToday);
    for (const recipient of queued) {
      if (remaining <= 0) break;
      let eventId = recipient.eventId;
      if (!eventId) {
        eventId = randomUUID();
        const dealId = recipient.recipientType === "deal" ? recipient.recipientId : null;
        const contactId = recipient.contactId ?? (recipient.recipientType === "contact" ? recipient.recipientId : null);
        this.run(
          `INSERT INTO crm_email_events (id, workspace_id, mailbox, thread_key, message_id, direction, status, subject, text, from_address, to_addresses, contact_id, company_id, deal_id, quote_id, template_id, campaign_id, campaign_recipient_id, error, created_by, created_at, updated_at)
           VALUES (?, ?, ?, '', '', 'outbound', 'queued', ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, '', ?, ?, ?)`,
          eventId, str(row.workspace_id), mailbox, recipient.subject, recipient.body, mailbox, JSON.stringify([recipient.email]),
          contactId, dealId, str(row.template_id), campaignId, recipient.id, str(row.created_by), at, at,
        );
        this.run("UPDATE crm_campaign_recipients SET event_id = ?, updated_at = ? WHERE id = ?", eventId, at, recipient.id);
      }
      try {
        const sent = await this.mail.send(mailbox, {
          to: [recipient.email], subject: recipient.subject, text: recipient.body, ...(recipient.html ? { html: recipient.html } : {}),
        });
        const accepted = sent.accepted.map((address) => address.trim().toLowerCase());
        const rejected = sent.rejected.map((address) => address.trim().toLowerCase());
        if (rejected.includes(recipient.email.toLowerCase()) || (accepted.length > 0 && !accepted.includes(recipient.email.toLowerCase()))) {
          const error = rejected.length ? `Rejected by the mail server: ${rejected.join(", ")}` : "The mail server did not accept this message.";
          this.run("UPDATE crm_email_events SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", error, at, eventId);
          this.run("UPDATE crm_campaign_recipients SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", error, at, recipient.id);
          continue;
        }
        const messageId = sent.messageId || "";
        const threadKey = messageId ? crmThreadKey({ messageId }) : `draft:${eventId}`;
        this.run("UPDATE crm_email_events SET status = 'sent', message_id = ?, thread_key = ?, error = '', updated_at = ? WHERE id = ?", messageId, threadKey, at, eventId);
        this.run("UPDATE crm_campaign_recipients SET status = 'sent', sent_at = ?, error = '', updated_at = ? WHERE id = ?", at, at, recipient.id);
        const contactId = recipient.contactId ?? (recipient.recipientType === "contact" ? recipient.recipientId : null);
        if (contactId) this.upsertThreadLink(str(row.workspace_id), str(row.created_by), mailbox, threadKey, "contact", contactId, recipient.subject, "Sent", 0, at);
        if (recipient.recipientType === "deal") this.upsertThreadLink(str(row.workspace_id), str(row.created_by), mailbox, threadKey, "deal", recipient.recipientId, recipient.subject, "Sent", 0, at);
        const sentRow = this.get("SELECT * FROM crm_email_events WHERE id = ?", eventId);
        if (sentRow) this.emitWebhookEvent(str(row.workspace_id), "mail.sent", this.mailWebhookRecord(rowToMailEvent(sentRow)));
        remaining -= 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : "The message could not be sent.";
        this.run("UPDATE crm_email_events SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", message, at, eventId);
        this.run("UPDATE crm_campaign_recipients SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", message, at, recipient.id);
      }
    }
    const left = num(this.get("SELECT COUNT(*) AS n FROM crm_campaign_recipients WHERE campaign_id = ? AND status = 'queued'", campaignId)?.n);
    this.run("UPDATE crm_campaigns SET status = ?, updated_at = ? WHERE id = ? AND status = 'approved'", left === 0 ? "completed" : "approved", at, campaignId);
  }

  // ---- A8: permissions, custom attributes, roles, groups and settings ----

  private attributeFromRow(row: Row): CrmAttribute {
    const rawType = str(row.type, "text");
    const type = (["text", "longtext", "email", "phone", "number", "price", "date", "datetime", "time", "boolean", "select", "multiselect", "checklist", "lookup", "file"] as readonly string[]).includes(rawType) ? (rawType as CrmAttributeType) : "text";
    const rawEntity = str(row.entity, "lead");
    const entity = (CRM_ATTRIBUTE_ENTITIES as readonly string[]).includes(rawEntity) ? (rawEntity as CrmAttributeEntity) : "lead";
    const rawLookup = nullableStr(row.lookup_entity);
    const lookupEntity = rawLookup && (CRM_ATTRIBUTE_ENTITIES as readonly string[]).includes(rawLookup) ? (rawLookup as CrmAttributeEntity) : null;
    return {
      id: str(row.id), workspaceId: str(row.workspace_id), entity,
      label: str(row.name), key: str(row.code), type,
      options: jsonArray(row.options), lookupEntity,
      required: num(row.required) === 1, defaultValue: str(row.default_value),
      position: num(row.position), showInTable: num(row.show_in_table) === 1,
      createdBy: str(row.created_by), updatedBy: str(row.updated_by),
      createdAt: num(row.created_at), updatedAt: num(row.updated_at),
      deletedAt: intOrNull(row.deleted_at),
    };
  }

  private attributeRow(workspaceId: string, id: string): Row | null {
    return this.get("SELECT * FROM crm_attributes WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) ?? null;
  }

  private attributeRows(workspaceId: string, entity?: string): Row[] {
    if (entity) return this.all("SELECT * FROM crm_attributes WHERE workspace_id = ? AND deleted_at IS NULL AND entity = ? ORDER BY position, created_at, id", workspaceId, entity);
    return this.all("SELECT * FROM crm_attributes WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY entity, position, created_at, id", workspaceId);
  }

  listAttributes(workspaceId: string, query: { entity?: string } = {}, actor?: CrmActor): { items: CrmAttribute[]; total: number } {
    if (actor) {
      requireActor(actor);
      this.ensureWorkspace(workspaceId, actor);
      this.requireAnyPermission(workspaceId, actor, ["settings.view", ...CRM_ATTRIBUTE_ENTITIES.map((entity) => `${this.permissionEntityForAttribute(entity)}.view`)]);
    } else this.ensureWorkspace(workspaceId);
    const entity = (CRM_ATTRIBUTE_ENTITIES as readonly string[]).includes(String(query.entity)) ? query.entity : undefined;
    const items = this.attributeRows(workspaceId, entity).map((row) => this.attributeFromRow(row));
    return { items, total: items.length };
  }

  saveAttribute(workspaceId: string, id: string | null, payload: Record<string, unknown>, actor: CrmActor): CrmAttribute {
    requireActor(actor);
    requirePerson(actor, "manage custom attributes");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const checked = validateCrmAttributeInput(payload);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the attribute.", checked.errors);
    const value = checked.value;
    const existingRow = id ? (isCrmId(id) ? this.attributeRow(workspaceId, id) : null) : null;
    if (id && !existingRow) throw new CrmError(404, "Attribute not found in this workspace.");
    const duplicate = this.get(
      "SELECT id FROM crm_attributes WHERE workspace_id = ? AND entity = ? AND lower(code) = lower(?) AND deleted_at IS NULL AND id <> ?",
      workspaceId, value.entity, value.key, id ?? "",
    );
    if (duplicate) throw new CrmError(409, "An attribute with this key already exists for this record type.", { key: "This key is already in use." });
    const at = this.now();
    const attributeId = existingRow ? str(existingRow.id) : randomUUID();
    const options = JSON.stringify(value.options);
    if (existingRow) {
      this.run(
        "UPDATE crm_attributes SET entity = ?, name = ?, code = ?, type = ?, options = ?, lookup_entity = ?, required = ?, default_value = ?, position = ?, show_in_table = ?, updated_by = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
        value.entity, value.label, value.key, value.type, options, value.lookupEntity, value.required ? 1 : 0, value.defaultValue, value.position, value.showInTable ? 1 : 0, actor.id, at, attributeId, workspaceId,
      );
    } else {
      this.run(
        `INSERT INTO crm_attributes (id, workspace_id, group_id, entity, name, code, type, options, lookup_entity, required, default_value, position, show_in_table, created_by, updated_by, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        attributeId, workspaceId, value.entity, value.label, value.key, value.type, options, value.lookupEntity, value.required ? 1 : 0, value.defaultValue, value.position, value.showInTable ? 1 : 0, actor.id, actor.id, at, at,
      );
    }
    this.audit(workspaceId, "attribute_save", "settings", attributeId, actor, value.label);
    return this.attributeFromRow(this.attributeRow(workspaceId, attributeId)!);
  }

  removeAttribute(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requirePerson(actor, "delete custom attributes");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const row = isCrmId(id) ? this.get("SELECT * FROM crm_attributes WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) : undefined;
    if (!row) throw new CrmError(404, "Attribute not found in this workspace.");
    const at = this.now();
    this.run("UPDATE crm_attributes SET deleted_at = ?, updated_by = ?, updated_at = ? WHERE id = ?", at, actor.id, at, id);
    this.audit(workspaceId, "attribute_delete", "settings", id, actor, str(row.name));
    return { ok: true };
  }

  private attributeValueRows(workspaceId: string, recordType: string, recordId: string): Map<string, { id: string; value: string }> {
    const rows = this.all(
      "SELECT id, attribute_id, value FROM crm_attribute_values WHERE workspace_id = ? AND record_type = ? AND record_id = ?",
      workspaceId, recordType, recordId,
    );
    return new Map(rows.map((row) => [str(row.attribute_id), { id: str(row.id), value: str(row.value) }]));
  }

  private withAttributes<T extends { id: string }>(entity: CrmAttributeEntity, record: T): T & { attributes: Record<string, string> } {
    const recordType = crmAttributeRecordType(entity);
    const workspaceId = str((record as unknown as { workspaceId?: unknown }).workspaceId, "");
    const rows = this.all(
      `SELECT a.code AS code, v.value AS value FROM crm_attribute_values v
       JOIN crm_attributes a ON a.id = v.attribute_id AND a.workspace_id = v.workspace_id
       WHERE v.workspace_id = ? AND v.record_type = ? AND v.record_id = ? AND a.deleted_at IS NULL`,
      workspaceId, recordType, record.id,
    );
    const attributes: Record<string, string> = {};
    for (const row of rows) attributes[str(row.code)] = str(row.value);
    return { ...record, attributes };
  }

  private prepareAttributes(
    workspaceId: string,
    entity: CrmAttributeEntity,
    recordId: string | null,
    rawInput: unknown,
    _actor: CrmActor,
  ): Array<{ attribute: CrmAttribute; oldValue: string; newValue: string }> {
    if (rawInput !== undefined && (rawInput === null || typeof rawInput !== "object" || Array.isArray(rawInput))) {
      throw new CrmError(400, "Send custom attribute values as an object.", { attributes: "Custom attribute values must be an object." });
    }
    if (recordId && rawInput === undefined) return [];
    const raw = (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput) ? rawInput : {}) as Record<string, unknown>;
    const definitions = this.attributeRows(workspaceId, entity).map((row) => this.attributeFromRow(row));
    const existingValues = recordId ? this.attributeValueRows(workspaceId, crmAttributeRecordType(entity), recordId) : new Map<string, { id: string; value: string }>();
    const keys = new Set(definitions.map((item) => item.key));
    for (const key of Object.keys(raw)) {
      if (!keys.has(key)) throw new CrmError(400, `Unknown custom attribute: ${key}.`, { [`attributes.${key}`]: "Unknown custom attribute." });
    }
    const errors: Record<string, string> = {};
    const changes: Array<{ attribute: CrmAttribute; oldValue: string; newValue: string }> = [];
    for (const attribute of definitions) {
      const has = Object.prototype.hasOwnProperty.call(raw, attribute.key);
      const oldValue = existingValues.get(attribute.id)?.value ?? "";
      if (!has && recordId) continue;
      const candidate = has ? raw[attribute.key] : attribute.defaultValue;
      const checked = validateCrmAttributeValue(attribute.type, candidate, attribute.options);
      if (!checked.ok) {
        errors[`attributes.${attribute.key}`] = `${attribute.label}: ${checked.error}`;
        continue;
      }
      const newValue = checked.value;
      if (attribute.required && crmAttributeValueIsEmpty(newValue)) {
        errors[`attributes.${attribute.key}`] = `${attribute.label} is required.`;
        continue;
      }
      if (attribute.type === "lookup" && newValue && attribute.lookupEntity) {
        if (!this.lookupRecordVisible(workspaceId, attribute.lookupEntity, newValue)) {
          errors[`attributes.${attribute.key}`] = `${attribute.label}: choose a linked record in this workspace.`;
          continue;
        }
      }
      if (newValue !== oldValue || !recordId) changes.push({ attribute, oldValue, newValue });
    }
    if (Object.keys(errors).length) {
      throw new CrmError(400, Object.values(errors)[0] ?? "Check the custom attribute values.", errors);
    }
    return changes;
  }

  private lookupRecordVisible(workspaceId: string, entity: CrmAttributeEntity, recordId: string): boolean {
    if (!isCrmId(recordId)) return false;
    if (entity === "lead") return Boolean(this.dealRowHome(workspaceId, recordId));
    if (entity === "person") return Boolean(this.contactRowVisible(workspaceId, recordId));
    if (entity === "organisation") return Boolean(this.companyRowVisible(workspaceId, recordId));
    if (entity === "product") return Boolean(this.productRow(workspaceId, recordId));
    if (entity === "quote") return Boolean(this.quoteRowHome(workspaceId, recordId));
    if (entity === "activity") return Boolean(this.get("SELECT id FROM crm_activities WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", recordId, workspaceId));
    return false;
  }

  private commitAttributes(
    workspaceId: string,
    entity: CrmAttributeEntity,
    recordId: string,
    changes: Array<{ attribute: CrmAttribute; oldValue: string; newValue: string }>,
    actor: CrmActor,
    at: number,
    isUpdate: boolean,
  ): void {
    const recordType = crmAttributeRecordType(entity);
    const existingValues = this.attributeValueRows(workspaceId, recordType, recordId);
    for (const change of changes) {
      const existing = existingValues.get(change.attribute.id);
      if (!change.newValue) {
        if (existing) this.run("DELETE FROM crm_attribute_values WHERE id = ?", existing.id);
      } else if (existing) {
        this.run("UPDATE crm_attribute_values SET value = ?, updated_at = ? WHERE id = ?", change.newValue, at, existing.id);
      } else {
        this.run(
          "INSERT INTO crm_attribute_values (id, workspace_id, attribute_id, record_type, record_id, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          randomUUID(), workspaceId, change.attribute.id, recordType, recordId, change.newValue, at, at,
        );
      }
      if (isUpdate && change.oldValue !== change.newValue) {
        this.run(
          `INSERT INTO crm_attribute_history (id, workspace_id, attribute_id, attribute_key, attribute_label, record_type, record_id, from_value, to_value, changed_by, changed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          randomUUID(), workspaceId, change.attribute.id, change.attribute.key, change.attribute.label, recordType, recordId, change.oldValue, change.newValue, actor.id, at,
        );
      }
    }
  }

  private rowToRole(row: Row): CrmRole {
    const memberIds = this.all("SELECT user_id FROM crm_user_roles WHERE workspace_id = ? AND role_id = ? ORDER BY user_id", str(row.workspace_id), str(row.id)).map((item) => str(item.user_id));
    return {
      id: str(row.id), workspaceId: str(row.workspace_id), name: str(row.name), description: str(row.description),
      permissions: normalizeCrmPermissionKeys(jsonArray(row.permissions)), memberIds,
      createdAt: num(row.created_at), updatedAt: num(row.updated_at, num(row.created_at)),
    };
  }

  private rowToGroup(row: Row): CrmGroup {
    const memberIds = this.all("SELECT member_id FROM crm_group_members WHERE workspace_id = ? AND group_id = ? ORDER BY member_id", str(row.workspace_id), str(row.id)).map((item) => str(item.member_id));
    return {
      id: str(row.id), workspaceId: str(row.workspace_id), name: str(row.name), description: str(row.description),
      permissions: normalizeCrmPermissionKeys(jsonArray(row.permissions)), memberIds,
      createdAt: num(row.created_at), updatedAt: num(row.updated_at, num(row.created_at)),
    };
  }

  private memberIdsFrom(raw: unknown): string[] {
    const source = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\n,;]/) : [];
    const out: string[] = [];
    for (const item of source) {
      if (typeof item !== "string") continue;
      const id = item.trim().slice(0, 200);
      if (id && !out.includes(id)) out.push(id);
    }
    return out.slice(0, 500);
  }

  private validateRoleOrGroupInput(payload: Record<string, unknown>): { name: string; description: string; permissions: string[]; memberIds: string[] } {
    const errors: Record<string, string> = {};
    const name = typeof payload.name === "string" ? payload.name.replace(/\s+/g, " ").trim() : "";
    if (!name) errors.name = "Add a name.";
    if (name.length > 80) errors.name = "Name must be at most 80 characters.";
    const description = typeof payload.description === "string" ? payload.description.trim().slice(0, 300) : "";
    const permissions = normalizeCrmPermissionKeys(payload.permissions ?? []);
    const memberIds = this.memberIdsFrom(payload.memberIds ?? []);
    if (Object.keys(errors).length) throw new CrmError(400, Object.values(errors)[0] ?? "Check the details.", errors);
    return { name, description, permissions, memberIds };
  }

  listRoles(workspaceId: string, actor: CrmActor): { items: CrmRole[]; total: number } {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.view");
    const items = this.all("SELECT * FROM crm_roles WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE", workspaceId).map((row) => this.rowToRole(row));
    return { items, total: items.length };
  }

  saveRole(workspaceId: string, id: string | null, payload: Record<string, unknown>, actor: CrmActor): CrmRole {
    requireActor(actor);
    requirePerson(actor, "manage CRM roles");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const value = this.validateRoleOrGroupInput(payload);
    const existing = id ? (isCrmId(id) ? this.get("SELECT * FROM crm_roles WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) : undefined) : undefined;
    if (id && !existing) throw new CrmError(404, "Role not found in this workspace.");
    const duplicate = this.get("SELECT id FROM crm_roles WHERE workspace_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id <> ?", workspaceId, value.name, id ?? "");
    if (duplicate) throw new CrmError(409, "A role with this name already exists.", { name: "This role name is already in use." });
    const at = this.now();
    const roleId = existing ? str(existing.id) : randomUUID();
    if (existing) {
      this.run("UPDATE crm_roles SET name = ?, description = ?, permissions = ?, updated_at = ? WHERE id = ? AND workspace_id = ?", value.name, value.description, JSON.stringify(value.permissions), at, roleId, workspaceId);
    } else {
      this.run("INSERT INTO crm_roles (id, workspace_id, name, description, permissions, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)", roleId, workspaceId, value.name, value.description, JSON.stringify(value.permissions), at, at);
    }
    this.run("DELETE FROM crm_user_roles WHERE workspace_id = ? AND role_id = ?", workspaceId, roleId);
    for (const userId of value.memberIds) this.run("INSERT INTO crm_user_roles (workspace_id, user_id, role_id, assigned_at) VALUES (?, ?, ?, ?)", workspaceId, userId, roleId, at);
    this.audit(workspaceId, existing ? "role_update" : "role_create", "settings", roleId, actor, value.name);
    return this.rowToRole(this.get("SELECT * FROM crm_roles WHERE id = ?", roleId)!);
  }

  removeRole(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requirePerson(actor, "delete CRM roles");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const row = isCrmId(id) ? this.get("SELECT * FROM crm_roles WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) : undefined;
    if (!row) throw new CrmError(404, "Role not found in this workspace.");
    this.run("UPDATE crm_roles SET deleted_at = ?, updated_at = ? WHERE id = ?", this.now(), this.now(), id);
    this.run("DELETE FROM crm_user_roles WHERE workspace_id = ? AND role_id = ?", workspaceId, id);
    this.audit(workspaceId, "role_delete", "settings", id, actor, str(row.name));
    return { ok: true };
  }

  listGroups(workspaceId: string, actor: CrmActor): { items: CrmGroup[]; total: number } {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.view");
    const items = this.all("SELECT * FROM crm_groups WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE", workspaceId).map((row) => this.rowToGroup(row));
    return { items, total: items.length };
  }

  saveGroup(workspaceId: string, id: string | null, payload: Record<string, unknown>, actor: CrmActor): CrmGroup {
    requireActor(actor);
    requirePerson(actor, "manage CRM groups");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const value = this.validateRoleOrGroupInput(payload);
    const existing = id ? (isCrmId(id) ? this.get("SELECT * FROM crm_groups WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) : undefined) : undefined;
    if (id && !existing) throw new CrmError(404, "Group not found in this workspace.");
    const duplicate = this.get("SELECT id FROM crm_groups WHERE workspace_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id <> ?", workspaceId, value.name, id ?? "");
    if (duplicate) throw new CrmError(409, "A group with this name already exists.", { name: "This group name is already in use." });
    const at = this.now();
    const groupId = existing ? str(existing.id) : randomUUID();
    if (existing) {
      this.run("UPDATE crm_groups SET name = ?, description = ?, permissions = ?, updated_at = ? WHERE id = ? AND workspace_id = ?", value.name, value.description, JSON.stringify(value.permissions), at, groupId, workspaceId);
    } else {
      this.run("INSERT INTO crm_groups (id, workspace_id, name, description, permissions, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)", groupId, workspaceId, value.name, value.description, JSON.stringify(value.permissions), at, at);
    }
    this.run("DELETE FROM crm_group_members WHERE workspace_id = ? AND group_id = ?", workspaceId, groupId);
    for (const memberId of value.memberIds) this.run("INSERT INTO crm_group_members (group_id, workspace_id, member_id) VALUES (?, ?, ?)", groupId, workspaceId, memberId);
    this.audit(workspaceId, existing ? "group_update" : "group_create", "settings", groupId, actor, value.name);
    return this.rowToGroup(this.get("SELECT * FROM crm_groups WHERE id = ?", groupId)!);
  }

  removeGroup(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requirePerson(actor, "delete CRM groups");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const row = isCrmId(id) ? this.get("SELECT * FROM crm_groups WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) : undefined;
    if (!row) throw new CrmError(404, "Group not found in this workspace.");
    this.run("UPDATE crm_groups SET deleted_at = ?, updated_at = ? WHERE id = ?", this.now(), this.now(), id);
    this.run("DELETE FROM crm_group_members WHERE workspace_id = ? AND group_id = ?", workspaceId, id);
    this.audit(workspaceId, "group_delete", "settings", id, actor, str(row.name));
    return { ok: true };
  }

  effectivePermissions(workspaceId: string, actor: CrmActor): CrmEffectivePermissions {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    const baseRole = effectiveRole(actor);
    if (actor.kind === "person" && (actor.role === "owner" || actor.role === "admin")) {
      const permissions = fullCrmPermissionKeys();
      return { userId: actor.id, baseRole: actor.role, full: true, source: actor.role === "owner" ? "owner" : "admin", role: null, groups: [], permissions };
    }
    const roleRow = this.get(
      `SELECT r.* FROM crm_user_roles ur JOIN crm_roles r ON r.id = ur.role_id
       WHERE ur.workspace_id = ? AND ur.user_id = ? AND r.workspace_id = ? AND r.deleted_at IS NULL
       ORDER BY ur.assigned_at DESC LIMIT 1`,
      workspaceId, actor.id, workspaceId,
    );
    const groupRows = this.all(
      `SELECT g.* FROM crm_group_members m JOIN crm_groups g ON g.id = m.group_id
       WHERE m.workspace_id = ? AND m.member_id = ? AND g.workspace_id = ? AND g.deleted_at IS NULL ORDER BY g.name`,
      workspaceId, actor.id, workspaceId,
    );
    const role = roleRow ? { id: str(roleRow.id), name: str(roleRow.name), permissions: normalizeCrmPermissionKeys(jsonArray(roleRow.permissions)) } : null;
    const groups = groupRows.map((row) => ({ id: str(row.id), name: str(row.name), permissions: normalizeCrmPermissionKeys(jsonArray(row.permissions)) }));
    const base = role ? role.permissions : legacyMemberPermissionKeys();
    const permissions: string[] = [...base];
    for (const group of groups) for (const key of group.permissions) if (!permissions.includes(key)) permissions.push(key);
    return { userId: actor.id, baseRole, full: false, source: role || groups.length ? "role-group" : "legacy", role, groups, permissions };
  }

  listEffectivePermissions(workspaceId: string, actor: CrmActor, userId?: string): { items: CrmEffectivePermissions[]; total: number } {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.view");
    const ids = new Set<string>();
    if (userId && userId.trim()) ids.add(userId.trim());
    else {
      for (const row of this.all("SELECT DISTINCT user_id FROM crm_user_roles WHERE workspace_id = ?", workspaceId)) ids.add(str(row.user_id));
      for (const row of this.all("SELECT DISTINCT member_id FROM crm_group_members WHERE workspace_id = ?", workspaceId)) ids.add(str(row.member_id));
      ids.add(actor.id);
    }
    const items = [...ids].filter(Boolean).map((id) => this.effectivePermissions(workspaceId, id === actor.id ? actor : { id, role: "member", kind: "person", name: id }));
    return { items, total: items.length };
  }

  requirePermission(workspaceId: string, actor: CrmActor, key: string): void {
    const effective = this.effectivePermissions(workspaceId, actor);
    if (!crmHasPermission(effective.permissions, key)) {
      throw new CrmError(403, `You do not have permission for this action. Missing right: ${key}.`);
    }
  }

  requireAnyPermission(workspaceId: string, actor: CrmActor, keys: readonly string[]): void {
    const effective = this.effectivePermissions(workspaceId, actor);
    if (!keys.some((key) => crmHasPermission(effective.permissions, key))) {
      throw new CrmError(403, `You do not have permission for this action. Missing one of: ${keys.join(", ")}.`);
    }
  }

  private permissionEntityForAttribute(entity: CrmAttributeEntity): string {
    return entity === "lead" ? "leads" : entity === "person" ? "persons" : entity === "organisation" ? "organisations" : entity === "product" ? "products" : entity === "quote" ? "quotes" : "activities";
  }

  private permissionEntityForRecord(recordType: string): string {
    return recordType === "deal" ? "leads" : recordType === "contact" ? "persons" : recordType === "company" ? "organisations" : recordType === "product" ? "products" : recordType === "quote" ? "quotes" : recordType === "activity" ? "activities" : "leads";
  }

  checkRoutePermission(workspaceId: string, method: string, path: string, actor: CrmActor, params?: URLSearchParams): void {
    requireActor(actor);
    if (path === "/api/crm/tool") return;
    this.ensureWorkspace(workspaceId, actor);
    const isGet = method === "GET";
    const write = !isGet;
    const need = (key: string) => this.requirePermission(workspaceId, actor, key);
    if (path === "/api/crm/proactivity") {
      this.requireAnyPermission(workspaceId, actor, ["leads.view", "activities.view", "quotes.view"]);
      return;
    }
    if (path.startsWith("/api/crm/attributes")) {
      if (isGet) this.requireAnyPermission(workspaceId, actor, ["settings.view", ...CRM_ATTRIBUTE_ENTITIES.map((entity) => `${this.permissionEntityForAttribute(entity)}.view`)]);
      else need("settings.change");
      return;
    }
    if (path.startsWith("/api/crm/roles") || path.startsWith("/api/crm/groups") || path.startsWith("/api/crm/permissions")) {
      if (isGet) need("settings.view"); else need("settings.change");
      return;
    }
    if (path.startsWith("/api/crm/settings")) {
      if (isGet) need("settings.view"); else need("settings.change");
      return;
    }
    if (path.startsWith("/api/crm/webhooks") || path.startsWith("/api/crm/webforms")) {
      if (isGet) need("settings.view"); else need("settings.change");
      return;
    }
    if (path.startsWith("/api/crm/pipelines") || path.startsWith("/api/crm/stages")) {
      need(isGet ? "settings.view" : "settings.edit");
      return;
    }
    if (path === "/api/crm/search" || path === "/api/crm/duplicates" || path === "/api/crm/timeline") {
      if (path === "/api/crm/duplicates") {
        const type = params?.get("type") ?? "contact";
        need(`${this.permissionEntityForRecord(type)}.view`);
        return;
      }
      const recordType = params?.get("recordType") ?? "";
      if (path === "/api/crm/timeline" && recordType) need(`${this.permissionEntityForRecord(recordType)}.view`);
      else this.requireAnyPermission(workspaceId, actor, ["leads.view", "persons.view", "organisations.view"]);
      return;
    }
    if (path === "/api/crm" || path === "/api/crm/") {
      if (isGet) this.requireAnyPermission(workspaceId, actor, ["leads.view", "persons.view", "organisations.view", "activities.view", "products.view", "warehouses.view", "quotes.view", "mail.view", "templates.view", "campaigns.view", "settings.view"]);
      else need("settings.change");
      return;
    }
    if (path.startsWith("/api/crm/board")) {
      need("leads.view");
      return;
    }
    if (path.startsWith("/api/crm/dashboard")) {
      this.requireAnyPermission(workspaceId, actor, ["leads.view", "quotes.view", "activities.view", "mail.view"]);
      return;
    }
    if (path.startsWith("/api/crm/capture")) {
      // extractDocument checks the create right for the target entity after reading the body.
      if (isGet) this.requireAnyPermission(workspaceId, actor, ["leads.create", "persons.create"]);
      return;
    }
    if (path.startsWith("/api/crm/export")) {
      const rawEntity = params?.get("entity") ?? params?.get("type") ?? "";
      const entity = rawEntity === "contacts" || rawEntity === "deals" || rawEntity === "companies"
        ? this.exportEntity(rawEntity)
        : rawEntity ? this.exportEntity(rawEntity) : "leads";
      need(`${entity}.export`);
      return;
    }
    if (path.startsWith("/api/crm/import")) {
      // A10 mapped import plan/run checks the create right for the chosen entity inside the manager.
      if (path === "/api/crm/import/plan" || path === "/api/crm/import/run") return;
      need("leads.create");
      return;
    }
    if (path.startsWith("/api/crm/contacts")) {
      if (isGet) need("persons.view"); else if (path === "/api/crm/contacts") need("persons.create"); else need(method === "DELETE" ? "persons.delete" : "persons.edit");
      return;
    }
    if (path.startsWith("/api/crm/companies")) {
      if (isGet) need("organisations.view"); else if (path === "/api/crm/companies") need("organisations.create"); else need(method === "DELETE" ? "organisations.delete" : "organisations.edit");
      return;
    }
    if (path.startsWith("/api/crm/deals")) {
      if (isGet) need("leads.view"); else if (path === "/api/crm/deals") need("leads.create"); else need(method === "DELETE" ? "leads.delete" : "leads.edit");
      return;
    }
    if (path.startsWith("/api/crm/activities")) {
      if (isGet) need("activities.view"); else if (path === "/api/crm/activities") need("activities.create"); else need(method === "DELETE" ? "activities.delete" : "activities.edit");
      return;
    }
    if (path.startsWith("/api/crm/files")) {
      if (isGet) {
        const recordType = params?.get("recordType") ?? "";
        if (recordType) need(`${this.permissionEntityForRecord(recordType)}.view`);
        else this.requireAnyPermission(workspaceId, actor, ["leads.view", "persons.view", "organisations.view", "activities.view", "products.view", "warehouses.view"]);
      } else if (path === "/api/crm/files" && method === "POST") {
        this.requireAnyPermission(workspaceId, actor, ["leads.edit", "persons.edit", "organisations.edit", "activities.edit", "products.edit", "warehouses.edit"]);
      } else {
        this.requireAnyPermission(workspaceId, actor, ["leads.delete", "persons.delete", "organisations.delete", "activities.delete", "products.delete", "warehouses.delete"]);
      }
      return;
    }
    if (path.startsWith("/api/crm/products")) {
      if (isGet) need("products.view"); else if (path === "/api/crm/products") need("products.create"); else need(method === "DELETE" ? "products.delete" : "products.edit");
      return;
    }
    if (path.startsWith("/api/crm/warehouses")) {
      if (isGet) need("warehouses.view"); else if (path === "/api/crm/warehouses") need("warehouses.create"); else need(method === "DELETE" ? "warehouses.delete" : "warehouses.edit");
      return;
    }
    if (path.startsWith("/api/crm/quotes")) {
      if (isGet) need("quotes.view"); else if (path === "/api/crm/quotes") need("quotes.create"); else need(method === "DELETE" ? "quotes.delete" : "quotes.edit");
      return;
    }
    if (path.startsWith("/api/crm/notes")) {
      const recordType = params?.get("recordType") ?? "";
      if (recordType) need(`${this.permissionEntityForRecord(recordType)}.${isGet ? "view" : "edit"}`);
      else if (isGet) this.requireAnyPermission(workspaceId, actor, ["leads.view", "persons.view", "organisations.view"]);
      else this.requireAnyPermission(workspaceId, actor, ["leads.edit", "persons.edit", "organisations.edit"]);
      return;
    }
    if (path.startsWith("/api/crm/relations")) {
      if (isGet) {
        const recordType = params?.get("recordType") ?? "";
        if (recordType) need(`${this.permissionEntityForRecord(recordType)}.view`);
        else this.requireAnyPermission(workspaceId, actor, ["persons.view", "organisations.view"]);
      } else this.requireAnyPermission(workspaceId, actor, ["persons.edit", "organisations.edit"]);
      return;
    }
    if (path.startsWith("/api/crm/mail")) {
      if (path.endsWith("/compose") || path === "/api/crm/mail/sent") need("mail.create");
      else if (path.endsWith("/approve") || path.includes("/links") || path.endsWith("/labels") || path.endsWith("/sync") || path === "/api/crm/mail/add" || path === "/api/crm/mail/undo") need("mail.edit");
      else need("mail.view");
      return;
    }
    if (path.startsWith("/api/crm/templates")) {
      if (path === "/api/crm/templates/preview") need("templates.view");
      else if (isGet) need("templates.view"); else if (path === "/api/crm/templates") need("templates.create"); else need(method === "DELETE" ? "templates.delete" : "templates.edit");
      return;
    }
    if (path.startsWith("/api/crm/campaigns")) {
      if (path.endsWith("/approve")) need("campaigns.send");
      else if (isGet) need("campaigns.view");
      else if (path === "/api/crm/campaigns") need("campaigns.create");
      else need(method === "DELETE" ? "campaigns.delete" : "campaigns.edit");
      return;
    }
    if (path.startsWith("/api/crm/preferences") || path.startsWith("/api/crm/notifications")) {
      if (write) need("settings.view");
      return;
    }
    need("settings.view");
  }

  private settingsOf(workspaceId: string): CrmSettings {
    this.ensureWorkspace(workspaceId);
    const row = this.get("SELECT * FROM crm_settings WHERE workspace_id = ?", workspaceId);
    let data: Record<string, unknown> = {};
    if (row) {
      try { const parsed = JSON.parse(str(row.data, "{}")); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed; } catch { data = {}; }
    }
    const pipelines = this.pipelinesOf(workspaceId);
    const defaultPipeline = pipelines.find((item) => item.isDefault) ?? pipelines[0];
    const templateRow = this.get("SELECT id FROM crm_templates WHERE workspace_id = ? AND deleted_at IS NULL AND is_default = 1 LIMIT 1", workspaceId);
    return {
      workspaceId,
      defaultPipelineId: typeof data.defaultPipelineId === "string" ? data.defaultPipelineId : defaultPipeline?.id ?? "",
      defaultRottenDays: Math.max(1, Math.trunc(num(data.defaultRottenDays, defaultPipeline?.rottenDays ?? 14))),
      defaultQuoteTaxRate: Math.max(0, Math.min(100, num(data.defaultQuoteTaxRate, 0))),
      quotePrefix: typeof data.quotePrefix === "string" && data.quotePrefix ? data.quotePrefix : "Q-",
      quoteNextNumber: Math.max(1, Math.trunc(num(data.quoteNextNumber, 1))),
      defaultTemplateId: typeof data.defaultTemplateId === "string" && data.defaultTemplateId ? data.defaultTemplateId : str(templateRow?.id),
      campaignDailyCap: Math.max(1, Math.min(1000, Math.trunc(num(data.campaignDailyCap, 100)))),
      mailSyncIntervalMinutes: Math.max(0, Math.min(1440, Math.trunc(num(data.mailSyncIntervalMinutes, 15)))),
      updatedAt: row ? num(row.updated_at, 0) : 0,
    };
  }

  getSettings(workspaceId: string, actor: CrmActor): CrmSettings {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.view");
    return this.settingsOf(workspaceId);
  }

  saveSettings(workspaceId: string, payload: Record<string, unknown>, actor: CrmActor): CrmSettings {
    requireActor(actor);
    requirePerson(actor, "change CRM settings");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const current = this.settingsOf(workspaceId);
    const errors: Record<string, string> = {};
    let defaultPipelineId = current.defaultPipelineId;
    if (payload.defaultPipelineId !== undefined) {
      const candidate = typeof payload.defaultPipelineId === "string" ? payload.defaultPipelineId.trim() : "";
      if (!candidate || !isCrmId(candidate) || !this.pipelineOf(workspaceId, candidate)) errors.defaultPipelineId = "Choose a pipeline in this workspace.";
      else defaultPipelineId = candidate;
    }
    const intField = (key: keyof CrmSettings, min: number, max: number, label: string): number => {
      if (payload[key] === undefined) return num(current[key], min);
      const n = Number(payload[key]);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
        errors[String(key)] = `${label} must be a whole number from ${min} to ${max}.`;
        return num(current[key], min);
      }
      return n;
    };
    const rottenDays = intField("defaultRottenDays", 1, 365, "Default rotten days");
    const quoteNextNumber = intField("quoteNextNumber", 1, 999999999, "Next quote number");
    const campaignDailyCap = intField("campaignDailyCap", 1, 1000, "Campaign daily cap");
    const syncInterval = intField("mailSyncIntervalMinutes", 0, 1440, "Mail sync interval");
    let quoteTaxRate = current.defaultQuoteTaxRate;
    if (payload.defaultQuoteTaxRate !== undefined) {
      const n = Number(payload.defaultQuoteTaxRate);
      if (!Number.isFinite(n) || n < 0 || n > 100) errors.defaultQuoteTaxRate = "Default quote tax rate must be 0 to 100.";
      else quoteTaxRate = Math.round(n * 1000) / 1000;
    }
    let quotePrefix = current.quotePrefix;
    if (payload.quotePrefix !== undefined) {
      const prefix = typeof payload.quotePrefix === "string" ? payload.quotePrefix.trim() : "";
      if (!prefix || prefix.length > 20 || !/^[A-Za-z0-9_-]+$/u.test(prefix)) errors.quotePrefix = "Use 1 to 20 letters, numbers, dashes or underscores.";
      else quotePrefix = prefix;
    }
    let defaultTemplateId = current.defaultTemplateId;
    if (payload.defaultTemplateId !== undefined) {
      const candidate = typeof payload.defaultTemplateId === "string" ? payload.defaultTemplateId.trim() : "";
      if (candidate && (!isCrmId(candidate) || !this.templateRow(workspaceId, candidate))) errors.defaultTemplateId = "Choose a template in this workspace.";
      else defaultTemplateId = candidate;
    }
    if (Object.keys(errors).length) throw new CrmError(400, Object.values(errors)[0] ?? "Check the CRM settings.", errors);
    const at = this.now();
    const next: CrmSettings = {
      workspaceId, defaultPipelineId, defaultRottenDays: rottenDays, defaultQuoteTaxRate: quoteTaxRate,
      quotePrefix, quoteNextNumber, defaultTemplateId, campaignDailyCap, mailSyncIntervalMinutes: syncInterval, updatedAt: at,
    };
    this.run(
      `INSERT INTO crm_settings (workspace_id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      workspaceId, JSON.stringify(next), at,
    );
    if (defaultPipelineId) {
      this.run("UPDATE crm_pipelines SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END, rotten_days = CASE WHEN id = ? THEN ? ELSE rotten_days END, updated_at = ? WHERE workspace_id = ? AND deleted_at IS NULL", defaultPipelineId, defaultPipelineId, rottenDays, at, workspaceId);
    }
    this.run("UPDATE crm_templates SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE workspace_id = ? AND deleted_at IS NULL", defaultTemplateId, workspaceId);
    this.audit(workspaceId, "settings_save", "settings", workspaceId, actor, "Updated CRM settings");
    return next;
  }

  private auditTool(workspaceId: string, tool: string, recordType: string, recordId: string, actor: CrmActor, summary: string): void {
    const who = actor.name || actor.id;
    this.audit(workspaceId, `tool:${tool}`, recordType, recordId, actor, `${tool} by ${who}: ${summary}`.slice(0, 300));
  }

  private toolParticipants(raw: unknown): unknown {
    if (raw === undefined) return undefined;
    const list = Array.isArray(raw) ? raw : [raw];
    return list.map((entry) => {
      if (typeof entry !== "string") return entry;
      const value = entry.trim().slice(0, 80);
      if (!value) return entry;
      const contact = isCrmId(value) ? this.get("SELECT id FROM crm_contacts WHERE id = ? AND deleted_at IS NULL", value) : undefined;
      if (contact) return { type: "contact", id: value };
      return { type: "user", id: isCrmId(value) ? value : randomUUID(), name: value };
    });
  }

  private toolRelations(workspaceId: string, args: Record<string, unknown>): Array<{ recordType: string; recordId: string }> {
    const out: Array<{ recordType: string; recordId: string }> = [];
    const seen = new Set<string>();
    const add = (type: string, id: unknown) => {
      const value = typeof id === "string" ? id.trim() : "";
      if (!value || !isCrmId(value)) return;
      const recordType = type === "lead" || type === "deal" ? "deal" : type === "person" || type === "contact" ? "contact" : type === "organisation" || type === "company" ? "company" : "";
      if (!recordType) return;
      const key = `${recordType}:${value}`;
      if (seen.has(key)) return;
      const exists = recordType === "deal" ? this.dealRowHome(workspaceId, value) : recordType === "contact" ? this.contactRowVisible(workspaceId, value) : this.companyRowVisible(workspaceId, value);
      if (!exists) return;
      seen.add(key);
      out.push({ recordType, recordId: value });
    };
    add(typeof args.recordType === "string" ? args.recordType : "", args.recordId);
    add("deal", args.leadId ?? args.dealId);
    add("contact", args.contactId ?? args.personId);
    add("company", args.companyId ?? args.organisationId);
    if (Array.isArray(args.relations)) {
      for (const item of args.relations) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const row = item as Record<string, unknown>;
          add(typeof row.recordType === "string" ? row.recordType : "", row.recordId);
        }
      }
    }
    return out;
  }

  private findContactDuplicate(workspaceId: string, emailRaw: unknown, phonesRaw: unknown, excludeId = ""): Row | undefined {
    const email = normalizeEmail(emailRaw);
    if (email) {
      const found = this.get(
        "SELECT * FROM crm_contacts WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') AND id <> ? AND (lower(email) = ? OR lower(emails) LIKE ? ESCAPE '\\') LIMIT 1",
        workspaceId, excludeId, email, `%\"${escapeLike(email)}\"%`,
      );
      if (found) return found;
    }
    const phones = typeof phonesRaw === "string" ? [phonesRaw] : Array.isArray(phonesRaw) ? phonesRaw.filter((x): x is string => typeof x === "string") : [];
    for (const phone of phones) {
      const needle = phone.trim().toLowerCase();
      if (!needle) continue;
      const found = this.get(
        "SELECT * FROM crm_contacts WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') AND id <> ? AND lower(phones) LIKE ? ESCAPE '\\' LIMIT 1",
        workspaceId, excludeId, `%${escapeLike(needle)}%`,
      );
      if (found) return found;
    }
    return undefined;
  }

  private toolSearch(workspaceId: string, args: Record<string, unknown>, actor: CrmActor): Record<string, unknown> {
    this.ensureWorkspace(workspaceId, actor);
    const perms = this.effectivePermissions(workspaceId, actor).permissions;
    const has = (key: string) => crmHasPermission(perms, key);
    const rawQuery = args.query ?? args.q ?? args.text ?? args.search ?? "";
    const q = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 200) : "";
    const typeRaw = typeof (args.type ?? args.entity) === "string" ? String(args.type ?? args.entity).trim().toLowerCase() : "";
    const normalizedType = typeRaw === "deal" || typeRaw === "leads" || typeRaw === "lead" ? "lead"
      : typeRaw === "contact" || typeRaw === "contacts" || typeRaw === "person" || typeRaw === "persons" ? "person"
        : typeRaw === "company" || typeRaw === "companies" || typeRaw === "organisation" || typeRaw === "organisations" || typeRaw === "organization" || typeRaw === "organizations" ? "organisation"
          : typeRaw === "product" || typeRaw === "products" ? "product"
            : typeRaw === "quote" || typeRaw === "quotes" ? "quote" : "";
    if (typeRaw && !normalizedType) throw new CrmError(400, "crm_search type must be lead, person, organisation, product or quote.");
    const viewKey: Record<string, string> = { lead: "leads.view", person: "persons.view", organisation: "organisations.view", product: "products.view", quote: "quotes.view" };
    if (normalizedType && !has(viewKey[normalizedType]!)) this.requirePermission(workspaceId, actor, viewKey[normalizedType]!);
    const types = normalizedType ? [normalizedType] : (["lead", "person", "organisation", "product", "quote"] as const).filter((t) => has(viewKey[t]!));
    if (!types.length) this.requireAnyPermission(workspaceId, actor, ["leads.view", "persons.view", "organisations.view", "products.view", "quotes.view"]);
    const limit = Math.min(10, Math.max(1, Number.isFinite(Number(args.limit)) ? Math.trunc(Number(args.limit)) : 5));
    const page = Math.max(1, Number.isFinite(Number(args.page)) ? Math.trunc(Number(args.page)) : 1);
    const owner = typeof (args.ownerId ?? args.owner) === "string" ? String(args.ownerId ?? args.owner).trim() : "";
    const tags = typeof args.tags === "string" ? args.tags : Array.isArray(args.tags) ? args.tags.map(String).join(",") : "";
    const source = typeof args.source === "string" ? args.source.trim().toLowerCase() : "";
    const stageFilter = typeof (args.stageId ?? args.stage) === "string" ? String(args.stageId ?? args.stage).trim().toLowerCase() : "";
    const fromRaw = args.createdFrom ?? args.dateFrom ?? args.from;
    const toRaw = args.createdTo ?? args.dateTo ?? args.to;
    const fromAt = typeof fromRaw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? Date.parse(`${fromRaw}T00:00:00Z`) : NaN;
    const toAt = typeof toRaw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? Date.parse(`${toRaw}T23:59:59.999Z`) : NaN;
    const rottenOnly = args.rottenOnly === true || args.rottenOnly === "true" || args.rotten === true || args.rotten === "true" || args.rotten === "1";
    const tagList = tags.split(/[,;]/).map((tag) => tag.trim().toLowerCase()).filter(Boolean);
    const matchesCommon = (item: { ownerId: string | null; tags?: string[]; source?: string; createdAt: number }) => {
      if (owner && (item.ownerId ?? "") !== owner) return false;
      if (source && (item.source ?? "").toLowerCase() !== source) return false;
      if (tagList.length && !tagList.every((tag) => (item.tags ?? []).some((value) => value.toLowerCase() === tag))) return false;
      if (Number.isFinite(fromAt) && item.createdAt < fromAt) return false;
      if (Number.isFinite(toAt) && item.createdAt > toAt) return false;
      return true;
    };
    const pipelines = this.pipelinesOf(workspaceId);
    const stageNames = new Map<string, string>();
    for (const pipeline of pipelines) for (const stage of pipeline.stages) stageNames.set(stage.id, stage.name);
    const all: Array<Record<string, unknown>> = [];
    if (types.includes("lead") && has("leads.view")) {
      const dealQuery: CrmListQuery = {
        q: q.slice(0, 200), limit: 100, page: 1,
        ...(owner && isCrmId(owner) ? { ownerId: owner } : {}),
        ...(tags ? { tags } : {}),
        ...(source ? { source } : {}),
        ...(typeof fromRaw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? { createdFrom: fromRaw } : {}),
        ...(typeof toRaw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? { createdTo: toRaw } : {}),
        ...(rottenOnly ? { rotten: "1" } : {}),
        ...(stageFilter && isCrmId(stageFilter) ? { stageId: stageFilter } : {}),
      };
      for (const d of this.listDeals(workspaceId, dealQuery).items) {
        if (stageFilter && !isCrmId(stageFilter) && (stageNames.get(d.stageId) ?? "").toLowerCase() !== stageFilter) continue;
        all.push({ type: "lead", id: d.id, name: d.title, stage: stageNames.get(d.stageId) ?? "", stageId: d.stageId, pipelineId: d.pipelineId, owner: d.ownerId ?? "", amount: d.amount, currency: d.currency, tags: d.tags, source: d.source, updatedAt: d.updatedAt });
      }
    }
    if (types.includes("person") && has("persons.view")) {
      const list = this.listContacts(workspaceId, { q: q.slice(0, 200), limit: 100, page: 1 });
      for (const c of list.items) {
        if (!matchesCommon({ ownerId: c.ownerId, tags: c.tags, source: c.source, createdAt: c.createdAt })) continue;
        if (stageFilter && (c.status ?? "").toLowerCase() !== stageFilter) continue;
        all.push({ type: "person", id: c.id, name: contactDisplayName(c), stage: c.status, owner: c.ownerId ?? "", email: c.email, title: c.title, companyId: c.companyId, tags: c.tags, updatedAt: c.updatedAt });
      }
    }
    if (types.includes("organisation") && has("organisations.view")) {
      const list = this.listCompanies(workspaceId, { q: q.slice(0, 200), limit: 100, page: 1 });
      for (const c of list.items) {
        if (!matchesCommon({ ownerId: c.ownerId, tags: c.tags, source: c.source, createdAt: c.createdAt })) continue;
        all.push({ type: "organisation", id: c.id, name: c.name, stage: "", owner: c.ownerId ?? "", domain: c.domain, tags: c.tags, updatedAt: c.updatedAt });
      }
    }
    if (types.includes("product") && has("products.view")) {
      const list = this.listProducts(workspaceId, { q: q.slice(0, 200), limit: 100, page: 1 }, actor);
      for (const p of list.items) {
        if (!matchesCommon({ ownerId: p.ownerId, tags: p.tags, createdAt: p.createdAt })) continue;
        all.push({ type: "product", id: p.id, name: p.name, stage: p.active ? "active" : "inactive", owner: p.ownerId ?? "", sku: p.sku, price: p.price, currency: p.currency, updatedAt: p.updatedAt });
      }
    }
    if (types.includes("quote") && has("quotes.view")) {
      const list = this.listQuotes(workspaceId, { q: q.slice(0, 200), limit: 100, page: 1 }, actor);
      for (const item of list.items) {
        if (!matchesCommon({ ownerId: item.ownerId, tags: [], createdAt: item.createdAt })) continue;
        all.push({ type: "quote", id: item.id, name: item.subject || item.number, stage: item.status, owner: item.ownerId ?? "", number: item.number, total: item.grandTotal, currency: item.currency, updatedAt: item.updatedAt });
      }
    }
    all.sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0));
    const total = all.length;
    const start = (page - 1) * limit;
    const results = all.slice(start, start + limit);
    const compact = (rows: Array<Record<string, unknown>>, type: string) => rows.filter((row) => row.type === type).slice(0, 5);
    return {
      ok: true, query: q, page, limit, total, hasMore: page * limit < total, results,
      contacts: compact(all, "person"), companies: compact(all, "organisation"), deals: compact(all, "lead"),
      products: compact(all, "product"), quotes: compact(all, "quote"),
    };
  }

  private countTouches(workspaceId: string, dealId: string): number {
    const row = this.get(
      `SELECT COUNT(*) AS n FROM (
         SELECT a.id AS id FROM crm_activities a
         WHERE a.workspace_id = ? AND a.deleted_at IS NULL
           AND ((a.record_type = 'deal' AND a.record_id = ?) OR EXISTS (SELECT 1 FROM crm_activity_relations r WHERE r.activity_id = a.id AND r.workspace_id = a.workspace_id AND r.record_type = 'deal' AND r.record_id = ?))
         UNION ALL
         SELECT e.id AS id FROM crm_email_events e
         WHERE e.workspace_id = ? AND e.deleted_at IS NULL AND e.deal_id = ? AND e.status = 'sent'
         UNION ALL
         SELECT n.id AS id FROM crm_notes n
         WHERE n.workspace_id = ? AND n.deleted_at IS NULL AND n.record_type = 'deal' AND n.record_id = ?
       )`,
      workspaceId, dealId, dealId, workspaceId, dealId, workspaceId, dealId,
    );
    return num(row?.n);
  }

  tool(workspaceId: string, envelope: CrmToolEnvelope, actor: CrmActor): Record<string, unknown> {
    requireActor(actor);
    const called = typeof envelope.tool === "string" ? envelope.tool.trim() : "";
    const rawArgs = (envelope.args && typeof envelope.args === "object" && !Array.isArray(envelope.args) ? envelope.args : envelope) as Record<string, unknown>;
    this.ensureWorkspace(workspaceId, actor);
    const textArg = (value: unknown, max: number): string => (typeof value === "string" ? value.trim().slice(0, max) : "");
    let tool = called;
    let args: Record<string, unknown> = { ...rawArgs };
    if (called === "crm_lookup") {
      tool = "crm_search";
    } else if (called === "crm_save_contact") {
      const id = textArg(args.id, 128);
      tool = id ? "crm_update" : "crm_create";
      args = { ...args, ...(id ? { id } : {}), type: "person" };
    } else if (called === "crm_save_company") {
      const id = textArg(args.id, 128);
      tool = id ? "crm_update" : "crm_create";
      args = { ...args, ...(id ? { id } : {}), type: "organisation" };
    } else if (called === "crm_save_deal") {
      const id = textArg(args.id, 128);
      tool = id ? "crm_update" : "crm_create";
      args = { ...args, ...(id ? { id } : {}), type: "lead" };
    } else if (called === "crm_move_deal_stage") {
      tool = "crm_move_stage";
    } else if (called === "crm_add_note") {
      tool = "crm_log_activity";
      args = { ...args, kind: "note" };
    }
    if (tool === "crm_search") return this.toolSearch(workspaceId, args, actor);
    if (tool === "crm_list_pipelines") {
      this.requirePermission(workspaceId, actor, "leads.view");
      return { ok: true, pipelines: this.pipelinesOf(workspaceId) };
    }
    const normalizeEntity = (raw: unknown): "lead" | "person" | "organisation" | "product" | "" => {
      const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
      if (value === "lead" || value === "deal" || value === "leads" || value === "deals") return "lead";
      if (value === "person" || value === "contact" || value === "persons" || value === "contacts") return "person";
      if (value === "organisation" || value === "organization" || value === "company" || value === "organisations" || value === "companies") return "organisation";
      if (value === "product" || value === "products") return "product";
      return "";
    };
    const entityKey = (type: "lead" | "person" | "organisation" | "product") => type === "lead" ? "deal" : type === "person" ? "contact" : type === "organisation" ? "company" : "product";
    const allowedPayload = (type: "lead" | "person" | "organisation" | "product", input: Record<string, unknown>): Record<string, unknown> => {
      const keys = type === "person"
        ? ["name", "email", "emails", "phones", "phone", "methods", "title", "companyId", "status", "tags", "description", "address", "city", "state", "country", "postcode", "attributes"]
        : type === "organisation"
          ? ["name", "domain", "website", "phone", "address", "city", "state", "country", "postcode", "description", "tags", "attributes"]
          : type === "lead"
            ? ["title", "name", "amount", "currency", "closeDate", "contactId", "companyId", "pipelineId", "stageId", "description", "leadType", "type", "source", "tags", "products", "wonLostReason", "reason", "attributes"]
            : ["name", "sku", "description", "price", "currency", "active", "tags", "stock", "attributes"];
      const payload: Record<string, unknown> = {};
      for (const key of keys) {
        if (input[key] === undefined) continue;
        if (key === "phone" && type === "person") {
          const value = textArg(input.phone, 60);
          if (value && input.phones === undefined) payload.phones = [value];
          continue;
        }
        if (key === "name" && type === "lead") {
          if (input.title === undefined) payload.title = input.name;
          continue;
        }
        if (key === "type" && type === "lead") {
          payload.leadType = input.type;
          continue;
        }
        payload[key] = input[key];
      }
      return payload;
    };
    const createResult = (type: "lead" | "person" | "organisation" | "product", record: Record<string, unknown>, duplicate: boolean) => {
      const key = entityKey(type);
      return { ok: true, type, duplicate, ...(duplicate ? { existing: true } : {}), id: String(record.id ?? ""), record, [key]: record, ...(type === "lead" ? { lead: record } : {}) };
    };
    if (tool === "crm_create") {
      const type = normalizeEntity(args.type);
      if (!type) throw new CrmError(400, "crm_create needs type: lead, person, organisation or product.");
      const createAnyway = args.createAnyway === true || args.allowDuplicate === true || args.force === true;
      if (type === "lead") {
        const title = textArg(args.title ?? args.name, 160);
        const email = textArg(args.email, 320);
        const phone = textArg(args.phone, 60);
        const phones = Array.isArray(args.phones) ? args.phones.map((value) => textArg(value, 60)).filter(Boolean) : (phone ? [phone] : []);
        if (!title) throw new CrmError(400, "A lead needs a name (title).", { title: "Add a name." });
        let contactId = textArg(args.contactId, 128);
        if (contactId && !this.contactRowVisible(workspaceId, contactId)) throw new CrmError(404, "Contact not found in this workspace.");
        if (!contactId && !email && !phones.length) throw new CrmError(400, "A lead needs a name plus an email or a phone.", { email: "Add an email or a phone." });
        if (!contactId && (email || phones.length)) {
          const duplicateContact = this.findContactDuplicate(workspaceId, email, phones);
          if (duplicateContact) contactId = str(duplicateContact.id);
        }
        const companyId = textArg(args.companyId, 128);
        const duplicateDeal = createAnyway ? undefined : this.get(
          "SELECT * FROM crm_deals WHERE workspace_id = ? AND deleted_at IS NULL AND lower(title) = lower(?) AND contact_id IS ? AND company_id IS ?",
          workspaceId, title, contactId || null, companyId || null,
        );
        if (duplicateDeal) return createResult(type, this.withAttributes("lead", this.decorateDeal(rowToDeal(duplicateDeal))) as unknown as Record<string, unknown>, true);
        if (!contactId && (email || phones.length)) {
          const contactName = textArg(args.contactName ?? args.personName, 120) || title;
          const createdContact = this.saveContact(workspaceId, null, { name: contactName, ...(email ? { email } : {}), phones, ...(companyId ? { companyId } : {}) }, actor);
          contactId = createdContact.id;
          this.auditTool(workspaceId, tool, "contact", contactId, actor, `Created contact for lead: ${title}`);
        }
        this.requirePermission(workspaceId, actor, "leads.create");
        const payload = allowedPayload(type, { ...args, contactId, companyId: companyId || undefined });
        const deal = this.saveDeal(workspaceId, null, payload, actor);
        this.auditTool(workspaceId, tool, "deal", deal.id, actor, `Created lead: ${deal.title}`);
        return createResult(type, deal as unknown as Record<string, unknown>, false);
      }
      if (type === "person") {
        const payload = allowedPayload(type, args);
        const name = textArg(payload.name, 120);
        const email = textArg(payload.email, 320);
        const phones = Array.isArray(payload.phones) ? payload.phones.filter((value): value is string => typeof value === "string" && Boolean(value.trim())) : [];
        if (!name) throw new CrmError(400, "A person needs a name.", { name: "Add a name." });
        if (!createAnyway) {
          const duplicate = this.findContactDuplicate(workspaceId, email, phones);
          if (duplicate) return createResult(type, this.withAttributes("person", this.decorateContact(rowToContact(duplicate))) as unknown as Record<string, unknown>, true);
        }
        this.requirePermission(workspaceId, actor, "persons.create");
        const contact = this.saveContact(workspaceId, null, payload, actor, { allowDuplicate: createAnyway });
        this.auditTool(workspaceId, tool, "contact", contact.id, actor, `Created person: ${contactDisplayName(contact)}`);
        return createResult(type, contact as unknown as Record<string, unknown>, false);
      }
      if (type === "organisation") {
        const payload = allowedPayload(type, args);
        const name = textArg(payload.name, 120);
        if (!name) throw new CrmError(400, "An organisation needs a name.", { name: "Add a name." });
        if (!createAnyway) {
          const domain = textArg(payload.domain, 253).toLowerCase();
          const duplicate = this.get(
            "SELECT * FROM crm_companies WHERE deleted_at IS NULL AND (workspace_id = ? OR scope = 'organisation') AND (lower(name) = lower(?) OR (? <> '' AND lower(domain) = ?)) LIMIT 1",
            workspaceId, name, domain, domain,
          );
          if (duplicate) return createResult(type, this.withAttributes("organisation", rowToCompany(duplicate)) as unknown as Record<string, unknown>, true);
        }
        this.requirePermission(workspaceId, actor, "organisations.create");
        const company = this.saveCompany(workspaceId, null, payload, actor, { allowDuplicate: createAnyway });
        this.auditTool(workspaceId, tool, "company", company.id, actor, `Created organisation: ${company.name}`);
        return createResult(type, company as unknown as Record<string, unknown>, false);
      }
      const payload = allowedPayload(type, args);
      const name = textArg(payload.name, 120);
      if (!name) throw new CrmError(400, "A product needs a name.", { name: "Add a name." });
      if (!createAnyway) {
        const sku = textArg(payload.sku, 60);
        const duplicate = this.get(
          "SELECT * FROM crm_products WHERE workspace_id = ? AND deleted_at IS NULL AND (lower(name) = lower(?) OR (? <> '' AND lower(sku) = lower(?))) LIMIT 1",
          workspaceId, name, sku, sku,
        );
        if (duplicate) {
          const product = this.withAttributes("product", this.decorateProduct(duplicate));
          return createResult(type, product as unknown as Record<string, unknown>, true);
        }
      }
      this.requirePermission(workspaceId, actor, "products.create");
      const product = this.saveProduct(workspaceId, null, payload, actor);
      this.auditTool(workspaceId, tool, "product", product.id, actor, `Created product: ${product.name}`);
      return createResult(type, product as unknown as Record<string, unknown>, false);
    }
    if (tool === "crm_update") {
      const type = normalizeEntity(args.type);
      if (!type) throw new CrmError(400, "crm_update needs type: lead, person, organisation or product.");
      const id = textArg(args.id ?? args.leadId ?? args.dealId ?? args.contactId ?? args.personId ?? args.companyId ?? args.organisationId ?? args.productId, 128);
      if (!id) throw new CrmError(400, "crm_update needs the record id.", { id: "Add the record id." });
      this.requirePermission(workspaceId, actor, type === "lead" ? "leads.edit" : type === "person" ? "persons.edit" : type === "organisation" ? "organisations.edit" : "products.edit");
      const payload = allowedPayload(type, args);
      let record: Record<string, unknown>;
      if (type === "lead") {
        const deal = this.saveDeal(workspaceId, id, payload, actor);
        record = deal as unknown as Record<string, unknown>;
        this.auditTool(workspaceId, tool, "deal", id, actor, `Updated lead: ${deal.title}`);
      } else if (type === "person") {
        const contact = this.saveContact(workspaceId, id, payload, actor);
        record = contact as unknown as Record<string, unknown>;
        this.auditTool(workspaceId, tool, "contact", id, actor, `Updated person: ${contactDisplayName(contact)}`);
      } else if (type === "organisation") {
        const company = this.saveCompany(workspaceId, id, payload, actor);
        record = company as unknown as Record<string, unknown>;
        this.auditTool(workspaceId, tool, "company", id, actor, `Updated organisation: ${company.name}`);
      } else {
        const product = this.saveProduct(workspaceId, id, payload, actor);
        record = product as unknown as Record<string, unknown>;
        this.auditTool(workspaceId, tool, "product", id, actor, `Updated product: ${product.name}`);
      }
      return createResult(type, record, false);
    }
    if (tool === "crm_move_stage") {
      const leadId = textArg(args.leadId ?? args.dealId ?? args.id, 128);
      const stageId = textArg(args.stageId, 128);
      if (!leadId || !stageId) throw new CrmError(400, "crm_move_stage needs leadId and stageId.", { stageId: "Add a real stage id." });
      this.requirePermission(workspaceId, actor, "leads.edit");
      const row = isCrmId(leadId) ? this.dealRowHome(workspaceId, leadId) : null;
      if (!row) throw new CrmError(404, "Lead not found in this workspace.");
      const existing = this.decorateDeal(rowToDeal(row));
      if (existing.outcome && !isAdmin(actor)) throw new CrmError(403, "A closed lead can only be moved by an owner or admin.");
      const deal = this.moveDealStage(workspaceId, leadId, { stageId, ...(textArg(args.pipelineId, 128) ? { pipelineId: textArg(args.pipelineId, 128) } : {}), ...(typeof args.wonLostReason === "string" ? { wonLostReason: args.wonLostReason } : {}) }, actor);
      const stage = this.stageName(deal.stageId);
      this.auditTool(workspaceId, tool, "deal", deal.id, actor, `Moved to ${stage}`);
      return { ok: true, id: deal.id, deal, lead: deal, stage };
    }
    if (tool === "crm_log_activity") {
      const kindRaw = textArg(args.kind, 20).toLowerCase();
      if (!(CRM_ACTIVITY_KINDS as readonly string[]).includes(kindRaw)) throw new CrmError(400, "crm_log_activity needs kind: call, meeting, lunch, note or file.");
      const body = typeof (args.body ?? args.text ?? args.note) === "string" ? String(args.body ?? args.text ?? args.note).trim().slice(0, 4000) : "";
      const title = textArg(args.title ?? args.subject, 160) || (kindRaw === "note" ? "Note" : "");
      if (!title) throw new CrmError(400, "crm_log_activity needs kind and title.", { title: "Add a title." });
      const relations = this.toolRelations(workspaceId, args);
      if (args.recordType !== undefined && args.recordId !== undefined && !relations.length) throw new CrmError(404, "Record not found in this workspace.");
      const doneRaw = args.completed ?? args.done;
      const completed = doneRaw === undefined ? undefined : doneRaw === true || doneRaw === "true" || doneRaw === 1 || doneRaw === "1";
      const activity = this.createActivity(workspaceId, {
        kind: kindRaw,
        title,
        body,
        ...(args.startsAt !== undefined || args.time !== undefined || args.at !== undefined || args.startAt !== undefined ? { startsAt: args.startsAt ?? args.time ?? args.at ?? args.startAt } : {}),
        ...(args.endsAt !== undefined || args.endAt !== undefined ? { endsAt: args.endsAt ?? args.endAt } : {}),
        ...(args.location !== undefined || args.place !== undefined ? { location: args.location ?? args.place } : {}),
        ...(args.reminderAt !== undefined || args.reminder !== undefined ? { reminderAt: args.reminderAt ?? args.reminder } : {}),
        ...(completed !== undefined ? { completed } : {}),
        ...(args.participants !== undefined || args.attendees !== undefined || args.people !== undefined ? { participants: this.toolParticipants(args.participants ?? args.attendees ?? args.people) } : {}),
        relations,
      }, actor);
      this.auditTool(workspaceId, tool, "activity", activity.id, actor, `${kindRaw}: ${title}`);
      for (const relation of relations) this.auditTool(workspaceId, tool, relation.recordType, relation.recordId, actor, `${kindRaw}: ${title}`);
      const result: Record<string, unknown> = { ok: true, activity, id: activity.id };
      if (kindRaw === "note") {
        result.note = {
          id: activity.id, recordType: relations[0]?.recordType ?? "", recordId: relations[0]?.recordId ?? "",
          body: activity.body, pinned: args.pinned === true, authorId: activity.createdBy, authorName: actor.name ?? "",
          createdAt: activity.createdAt, updatedAt: activity.updatedAt,
        };
      }
      return result;
    }
    if (tool === "crm_book_meeting") {
      const title = textArg(args.title ?? args.subject, 160);
      if (!title) throw new CrmError(400, "crm_book_meeting needs a title.", { title: "Add a title." });
      const startsRaw = args.startsAt ?? args.time ?? args.at ?? args.startAt;
      const startsAt = parseTime(startsRaw);
      if (startsRaw === undefined || startsAt === null || startsAt === undefined) throw new CrmError(400, "crm_book_meeting needs a valid startsAt time.", { startsAt: "Add the meeting time." });
      const lengthRaw = args.lengthMinutes ?? args.durationMinutes ?? args.length ?? 30;
      const length = Number(lengthRaw);
      if (!Number.isFinite(length) || length <= 0 || length > 1440) throw new CrmError(400, "Meeting length must be 1 to 1440 minutes.", { lengthMinutes: "Use minutes from 1 to 1440." });
      const endsRaw = args.endsAt ?? args.endAt;
      const endsAt = endsRaw === undefined ? startsAt + Math.round(length) * 60_000 : parseTime(endsRaw);
      if (endsAt === null || endsAt === undefined) throw new CrmError(400, "Use a valid meeting end time.");
      const place = textArg(args.location ?? args.place ?? args.link ?? args.meetingLink, 300);
      if (!place) throw new CrmError(400, "crm_book_meeting needs a place or link.", { location: "Add a place or meeting link." });
      const relations = this.toolRelations(workspaceId, args);
      if (args.recordType !== undefined && args.recordId !== undefined && !relations.length) throw new CrmError(404, "Record not found in this workspace.");
      const activity = this.createActivity(workspaceId, {
        kind: "meeting", title, body: typeof (args.body ?? args.notes) === "string" ? String(args.body ?? args.notes).trim().slice(0, 4000) : "",
        startsAt, endsAt, location: place,
        ...(args.reminderAt !== undefined || args.reminder !== undefined ? { reminderAt: args.reminderAt ?? args.reminder } : {}),
        ...(args.participants !== undefined || args.attendees !== undefined || args.people !== undefined ? { participants: this.toolParticipants(args.participants ?? args.attendees ?? args.people) } : {}),
        relations, completed: false,
      }, actor);
      this.auditTool(workspaceId, tool, "activity", activity.id, actor, `Booked meeting: ${title}`);
      for (const relation of relations) this.auditTool(workspaceId, tool, relation.recordType, relation.recordId, actor, `Booked meeting: ${title}`);
      return { ok: true, id: activity.id, activity, meeting: activity };
    }
    if (tool === "crm_log_mail") {
      this.requireAnyPermission(workspaceId, actor, ["activities.create", "leads.edit", "persons.edit"]);
      const leadId = textArg(args.leadId ?? args.dealId, 128);
      const contactIdArg = textArg(args.contactId ?? args.personId ?? (args.recordType === "contact" || args.recordType === "person" ? args.recordId : ""), 128);
      const dealRow = leadId ? (isCrmId(leadId) ? this.dealRowHome(workspaceId, leadId) : null) : undefined;
      if (leadId && !dealRow) throw new CrmError(404, "Lead not found in this workspace.");
      const deal = dealRow ? rowToDeal(dealRow) : null;
      const contactRow = contactIdArg ? this.contactRowVisible(workspaceId, contactIdArg) : deal?.contactId ? this.contactRowVisible(workspaceId, deal.contactId) : null;
      if (contactIdArg && !contactRow) throw new CrmError(404, "Contact not found in this workspace.");
      if (!deal && !contactRow) throw new CrmError(400, "crm_log_mail needs a contactId or leadId.", { contactId: "Add a contact or lead." });
      const subject = textArg(args.subject, 300);
      if (!subject) throw new CrmError(400, "crm_log_mail needs a subject.", { subject: "Add a subject." });
      const text = typeof (args.body ?? args.text) === "string" ? String(args.body ?? args.text).trim().slice(0, 4000) : "";
      const threadKey = textArg(args.threadKey ?? args.threadLink ?? args.thread_link ?? args.thread, 300) || `crm-mail:${randomUUID()}`;
      const mailbox = textArg(args.mailbox, 200) || "crm";
      const contact = contactRow ? rowToContact(contactRow) : null;
      const to = textArg(args.to, 320) || contact?.email || "";
      const at = this.now();
      const eventId = randomUUID();
      this.run(
        `INSERT INTO crm_email_events (id, workspace_id, mailbox, thread_key, message_id, direction, status, subject, text, from_address, to_addresses, cc_addresses, bcc_addresses, contact_id, company_id, deal_id, quote_id, template_id, campaign_id, campaign_recipient_id, error, folder, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', 'outbound', 'sent', ?, ?, ?, ?, '[]', '[]', ?, ?, ?, NULL, NULL, NULL, NULL, '', 'Sent', ?, ?, ?)`,
        eventId, workspaceId, mailbox, threadKey, subject, text, textArg(args.from, 320), JSON.stringify(to ? [to] : []),
        contact?.id ?? null, deal?.companyId ?? contact?.companyId ?? null, deal?.id ?? null, actor.id, at, at,
      );
      if (contact) {
        const existingLink = this.get("SELECT id FROM crm_mail_links WHERE workspace_id = ? AND mailbox = ? AND thread_key = ? AND contact_id = ?", workspaceId, mailbox, threadKey, contact.id);
        if (existingLink) {
          this.run("UPDATE crm_mail_links SET folder = 'Sent', subject = ?, last_at = ? WHERE id = ?", subject, at, str(existingLink.id));
        } else {
          this.run(
            "INSERT INTO crm_mail_links (id, workspace_id, contact_id, mailbox, folder, uid, thread_key, subject, last_at, created_by, created_at) VALUES (?, ?, ?, ?, 'Sent', 0, ?, ?, ?, ?, ?)",
            randomUUID(), workspaceId, contact.id, mailbox, threadKey, subject, at, actor.id, at,
          );
        }
      }
      const recordType = deal?.id ? "deal" : "contact";
      const recordId = deal?.id ?? contact!.id;
      this.auditTool(workspaceId, tool, recordType, recordId, actor, `Logged mail: ${subject}`);
      if (deal?.id && contact?.id) this.auditTool(workspaceId, tool, "contact", contact.id, actor, `Logged mail: ${subject}`);
      return {
        ok: true, id: eventId, threadKey, threadLink: `crm://mail/thread/${encodeURIComponent(threadKey)}`,
        contactId: contact?.id ?? null, leadId: deal?.id ?? null, dealId: deal?.id ?? null, recordType, recordId,
        mail: { id: eventId, subject, text, to, threadKey, contactId: contact?.id ?? null, dealId: deal?.id ?? null, at, direction: "outbound", status: "sent" },
      };
    }
    if (tool === "crm_mark_reply") {
      const rawType = typeof args.recordType === "string" ? args.recordType.trim().toLowerCase() : "";
      const leadId = textArg(args.leadId ?? args.dealId ?? (rawType === "lead" || rawType === "deal" ? args.recordId : args.id), 128);
      const contactId = textArg(args.contactId ?? args.personId ?? (rawType === "person" || rawType === "contact" ? args.recordId : rawType ? "" : leadId ? "" : args.id), 128);
      const replyRaw = args.repliedAt ?? args.replyAt ?? args.at ?? args.time;
      const repliedAt = replyRaw === undefined ? this.now() : parseTime(replyRaw);
      if (repliedAt === null || repliedAt === undefined) throw new CrmError(400, "Use a valid reply time.", { repliedAt: "Use a valid date and time." });
      if (leadId) {
        this.requirePermission(workspaceId, actor, "leads.edit");
        const row = isCrmId(leadId) ? this.dealRowHome(workspaceId, leadId) : null;
        if (!row) throw new CrmError(404, "Lead not found in this workspace.");
        const existing = this.decorateDeal(rowToDeal(row));
        this.run("UPDATE crm_deals SET reply_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", repliedAt, actor.id, this.now(), leadId);
        this.auditTool(workspaceId, tool, "deal", leadId, actor, `Replied at ${new Date(repliedAt).toISOString()}`);
        let movedStage: Record<string, unknown> | null = null;
        const pipeline = this.requirePipeline(workspaceId, existing.pipelineId);
        if (pipeline.replyStageId && pipeline.stages.some((stage) => stage.id === pipeline.replyStageId) && !existing.outcome) {
          const moved = this.moveDealStage(workspaceId, leadId, { stageId: pipeline.replyStageId }, actor);
          const stage = this.stageName(moved.stageId);
          this.auditTool(workspaceId, tool, "deal", leadId, actor, `Moved to reply stage ${stage}`);
          movedStage = { id: moved.stageId, name: stage };
        }
        return { ok: true, recordType: "lead", recordId: leadId, id: leadId, repliedAt, at: repliedAt, time: new Date(repliedAt).toISOString(), movedStage };
      }
      if (!contactId) throw new CrmError(400, "crm_mark_reply needs a leadId or contactId.", { recordId: "Add a lead or person id." });
      this.requirePermission(workspaceId, actor, "persons.edit");
      const row = isCrmId(contactId) ? this.contactRowHome(workspaceId, contactId) : null;
      if (!row) throw new CrmError(404, "Person not found in this workspace.");
      this.run("UPDATE crm_contacts SET reply_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?", repliedAt, this.now(), contactId);
      this.auditTool(workspaceId, tool, "contact", contactId, actor, `Replied at ${new Date(repliedAt).toISOString()}`);
      return { ok: true, recordType: "person", recordId: contactId, id: contactId, repliedAt, at: repliedAt, time: new Date(repliedAt).toISOString(), movedStage: null };
    }
    if (tool === "crm_mark_lost") {
      const leadId = textArg(args.leadId ?? args.dealId ?? args.id, 128);
      if (!leadId) throw new CrmError(400, "crm_mark_lost needs leadId.", { leadId: "Add the lead id." });
      const reason = textArg(args.reason ?? args.wonLostReason, 500);
      if (!reason) throw new CrmError(400, "crm_mark_lost needs a reason.", { reason: "Add the lost reason." });
      this.requirePermission(workspaceId, actor, "leads.edit");
      const row = isCrmId(leadId) ? this.dealRowHome(workspaceId, leadId) : null;
      if (!row) throw new CrmError(404, "Lead not found in this workspace.");
      const touches = this.countTouches(workspaceId, leadId);
      if (/third[\s_-]*touch|three[\s_-]*touches|3rd[\s_-]*touch|3[\s_-]*touches|after_third_touch/i.test(reason) && touches < 3) {
        throw new CrmError(400, "This lead needs three touches before it can be closed as lost after the third touch.", { reason: `Only ${touches} touch(es) logged; 3 are required.` });
      }
      const dealRow = rowToDeal(row);
      const pipeline = this.requirePipeline(workspaceId, dealRow.pipelineId);
      const lostStage = pipeline.stages.find((stage) => stageIsLost(stage.name)) ?? pipeline.stages.find((stage) => /lost/i.test(stage.name));
      if (!lostStage) throw new CrmError(400, "This pipeline has no lost stage.");
      const deal = this.moveDealStage(workspaceId, leadId, { stageId: lostStage.id, wonLostReason: reason }, actor);
      this.auditTool(workspaceId, tool, "deal", leadId, actor, `Marked lost: ${reason}`);
      return { ok: true, id: leadId, deal, lead: deal, reason: deal.wonLostReason, stage: lostStage.name, touches };
    }
    throw new CrmError(400, `Unknown CRM tool: ${called || "(missing)"}.`);
  }

  // ---- A9: webhooks and webforms ----

  private webhookEndpointFromRow(row: Row): CrmWebhookEndpoint {
    const events = jsonArray(row.events).filter((item): item is CrmWebhookEvent => (CRM_WEBHOOK_EVENTS as readonly string[]).includes(item));
    return {
      id: str(row.id),
      workspaceId: str(row.workspace_id),
      name: str(row.name),
      url: str(row.url),
      active: num(row.active, 1) === 1,
      events,
      createdAt: num(row.created_at),
      updatedAt: num(row.updated_at),
    };
  }

  private webhookEndpointRow(workspaceId: string, id: string): Row | null {
    if (!isCrmId(id)) return null;
    return this.get("SELECT * FROM crm_webhooks WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) ?? null;
  }

  private webhookDeliveryFromRow(row: Row): CrmWebhookDelivery {
    const rawStatus = str(row.status, "pending");
    const status: CrmWebhookDeliveryStatus = rawStatus === "success" || rawStatus === "failed" || rawStatus === "retrying" ? rawStatus : "pending";
    return {
      id: str(row.id),
      workspaceId: str(row.workspace_id),
      endpointId: str(row.endpoint_id),
      event: str(row.event),
      url: str(row.url),
      status,
      responseCode: intOrNull(row.response_code),
      attempts: num(row.attempts),
      triesLeft: Math.max(0, num(row.tries_left)),
      lastError: str(row.last_error),
      createdAt: num(row.created_at),
      updatedAt: num(row.updated_at),
      nextAttemptAt: intOrNull(row.next_attempt_at),
      deliveredAt: intOrNull(row.delivered_at),
    };
  }

  private newWebhookSecret(): string {
    return `whsec_${randomBytes(24).toString("hex")}`;
  }

  listWebhooks(workspaceId: string, actor: CrmActor): { items: CrmWebhookEndpoint[]; total: number } {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.view");
    const items = this.all("SELECT * FROM crm_webhooks WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at, id", workspaceId)
      .map((row) => this.webhookEndpointFromRow(row));
    return { items, total: items.length };
  }

  saveWebhook(
    workspaceId: string,
    id: string | null,
    payload: Record<string, unknown>,
    actor: CrmActor,
  ): { endpoint: CrmWebhookEndpoint; secret?: string } {
    requireActor(actor);
    requirePerson(actor, "manage webhooks");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const checked = validateCrmWebhookInput(payload);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the webhook endpoint.", checked.errors);
    const value = checked.value;
    const existing = id ? this.webhookEndpointRow(workspaceId, id) : null;
    if (id && !existing) throw new CrmError(404, "Webhook endpoint not found in this workspace.");
    const at = this.now();
    if (existing) {
      this.run(
        "UPDATE crm_webhooks SET name = ?, url = ?, active = ?, events = ?, updated_by = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
        value.name, value.url, value.active ? 1 : 0, JSON.stringify(value.events), actor.id, at, id, workspaceId,
      );
      this.audit(workspaceId, "webhook_update", "settings", id!, actor, value.name);
      return { endpoint: this.webhookEndpointFromRow(this.webhookEndpointRow(workspaceId, id!)!) };
    }
    const count = num(this.get("SELECT COUNT(*) AS n FROM crm_webhooks WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId)?.n);
    if (count >= CRM_MAX_WEBHOOK_ENDPOINTS) throw new CrmError(400, `A workspace can have at most ${CRM_MAX_WEBHOOK_ENDPOINTS} webhook endpoints.`, { name: "Endpoint limit reached." });
    const endpointId = randomUUID();
    const secret = this.newWebhookSecret();
    this.run(
      `INSERT INTO crm_webhooks (id, workspace_id, name, url, events, active, secret, created_by, updated_by, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      endpointId, workspaceId, value.name, value.url, JSON.stringify(value.events), value.active ? 1 : 0, secret, actor.id, actor.id, at, at,
    );
    this.audit(workspaceId, "webhook_create", "settings", endpointId, actor, value.name);
    return { endpoint: this.webhookEndpointFromRow(this.webhookEndpointRow(workspaceId, endpointId)!), secret };
  }

  removeWebhook(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requirePerson(actor, "delete webhooks");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const row = this.webhookEndpointRow(workspaceId, id);
    if (!row) throw new CrmError(404, "Webhook endpoint not found in this workspace.");
    const at = this.now();
    this.run("UPDATE crm_webhooks SET deleted_at = ?, updated_by = ?, updated_at = ? WHERE id = ? AND workspace_id = ?", at, actor.id, at, id, workspaceId);
    this.audit(workspaceId, "webhook_delete", "settings", id, actor, str(row.name));
    return { ok: true };
  }

  rotateWebhookSecret(workspaceId: string, id: string, actor: CrmActor): { endpoint: CrmWebhookEndpoint; secret: string } {
    requireActor(actor);
    requirePerson(actor, "rotate webhook secrets");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const row = this.webhookEndpointRow(workspaceId, id);
    if (!row) throw new CrmError(404, "Webhook endpoint not found in this workspace.");
    const secret = this.newWebhookSecret();
    const at = this.now();
    this.run("UPDATE crm_webhooks SET secret = ?, updated_by = ?, updated_at = ? WHERE id = ? AND workspace_id = ?", secret, actor.id, at, id, workspaceId);
    this.audit(workspaceId, "webhook_rotate", "settings", id, actor, str(row.name));
    return { endpoint: this.webhookEndpointFromRow(this.webhookEndpointRow(workspaceId, id)!), secret };
  }

  listWebhookDeliveries(workspaceId: string, endpointId: string, actor: CrmActor): { items: CrmWebhookDelivery[]; total: number } {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.view");
    const endpoint = this.webhookEndpointRow(workspaceId, endpointId);
    if (!endpoint) throw new CrmError(404, "Webhook endpoint not found in this workspace.");
    const items = this.all(
      "SELECT * FROM crm_webhook_deliveries WHERE workspace_id = ? AND endpoint_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
      workspaceId, endpointId, CRM_WEBHOOK_DELIVERY_LIMIT,
    ).map((row) => this.webhookDeliveryFromRow(row));
    const total = num(this.get("SELECT COUNT(*) AS n FROM crm_webhook_deliveries WHERE workspace_id = ? AND endpoint_id = ?", workspaceId, endpointId)?.n);
    return { items, total };
  }

  private scheduleWebhookDelivery(deliveryId: string, delayMs: number): void {
    this.webhookSchedule(() => {
      void this.attemptWebhookDelivery(deliveryId);
    }, Math.max(0, delayMs));
  }

  private createWebhookDelivery(
    workspaceId: string,
    endpoint: { id: string; url: string },
    event: string,
    payloadJson: string,
    at: number,
  ): CrmWebhookDelivery {
    const id = randomUUID();
    this.run(
      `INSERT INTO crm_webhook_deliveries (id, workspace_id, endpoint_id, event, payload, url, status, response_code, attempts, tries_left, last_error, created_at, updated_at, next_attempt_at, delivered_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, 0, ?, '', ?, ?, ?, NULL)`,
      id, workspaceId, endpoint.id, event, payloadJson, endpoint.url, CRM_WEBHOOK_MAX_ATTEMPTS, at, at, at,
    );
    this.scheduleWebhookDelivery(id, 0);
    return this.webhookDeliveryFromRow(this.get("SELECT * FROM crm_webhook_deliveries WHERE id = ?", id)!);
  }

  testWebhook(workspaceId: string, endpointId: string, actor: CrmActor): CrmWebhookDelivery {
    requireActor(actor);
    requirePerson(actor, "send webhook tests");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const row = this.webhookEndpointRow(workspaceId, endpointId);
    if (!row) throw new CrmError(404, "Webhook endpoint not found in this workspace.");
    const endpoint = this.webhookEndpointFromRow(row);
    const at = this.now();
    const payload: CrmWebhookPayload = {
      id: randomUUID(),
      type: CRM_WEBHOOK_TEST_EVENT,
      time: at,
      workspaceId,
      record: { id: endpoint.id, type: "webhook", name: endpoint.name, linkCount: 0 },
    };
    const delivery = this.createWebhookDelivery(workspaceId, { id: endpoint.id, url: endpoint.url }, CRM_WEBHOOK_TEST_EVENT, JSON.stringify(payload), at);
    this.audit(workspaceId, "webhook_test", "settings", endpoint.id, actor, endpoint.name);
    return delivery;
  }

  resendWebhookDelivery(workspaceId: string, endpointId: string, deliveryId: string, actor: CrmActor): CrmWebhookDelivery {
    requireActor(actor);
    requirePerson(actor, "resend webhook deliveries");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const endpoint = this.webhookEndpointRow(workspaceId, endpointId);
    if (!endpoint) throw new CrmError(404, "Webhook endpoint not found in this workspace.");
    const previous = isCrmId(deliveryId)
      ? this.get("SELECT * FROM crm_webhook_deliveries WHERE id = ? AND workspace_id = ? AND endpoint_id = ?", deliveryId, workspaceId, endpointId)
      : undefined;
    if (!previous) throw new CrmError(404, "Webhook delivery not found for this endpoint.");
    const at = this.now();
    const delivery = this.createWebhookDelivery(workspaceId, { id: str(endpoint.id), url: str(endpoint.url) }, str(previous.event), str(previous.payload), at);
    this.audit(workspaceId, "webhook_resend", "settings", endpointId, actor, str(previous.event));
    return delivery;
  }

  private async attemptWebhookDelivery(deliveryId: string): Promise<void> {
    if (this.closed) return;
    const row = this.get("SELECT * FROM crm_webhook_deliveries WHERE id = ?", deliveryId);
    if (!row) return;
    const status = str(row.status);
    if (status !== "pending" && status !== "retrying") return;
    const endpointRow = this.get("SELECT * FROM crm_webhooks WHERE id = ? AND workspace_id = ?", str(row.endpoint_id), str(row.workspace_id));
    const secret = endpointRow ? str(endpointRow.secret) : "";
    const body = str(row.payload);
    const signature = createHmac("sha256", secret).update(body, "utf8").digest("hex");
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "user-agent": "Knowaly-Webhooks/1.0",
      "x-knowaly-event": str(row.event),
      "x-knowaly-delivery": str(row.id),
      "x-knowaly-signature": signature,
    };
    let result: { status: number; error?: string };
    try {
      if (!endpointRow || (endpointRow.deleted_at !== null && endpointRow.deleted_at !== undefined)) {
        result = { status: 0, error: "The webhook endpoint was removed." };
      } else {
        result = await this.webhookSender({ url: str(row.url), body, headers, timeoutMs: CRM_WEBHOOK_TIMEOUT_MS });
      }
    } catch (error) {
      result = { status: 0, error: error instanceof Error ? error.message : "The webhook request failed." };
    }
    if (this.closed) return;
    const latest = this.get("SELECT * FROM crm_webhook_deliveries WHERE id = ?", deliveryId);
    if (!latest || (str(latest.status) !== "pending" && str(latest.status) !== "retrying")) return;
    const at = this.now();
    const attempts = num(latest.attempts) + 1;
    const responseCode = result.status >= 100 && result.status <= 599 ? result.status : null;
    const success = !result.error && result.status >= 200 && result.status < 300;
    if (success) {
      this.run(
        "UPDATE crm_webhook_deliveries SET status = 'success', response_code = ?, attempts = ?, tries_left = 0, last_error = '', updated_at = ?, next_attempt_at = NULL, delivered_at = ? WHERE id = ?",
        responseCode, attempts, at, at, deliveryId,
      );
      return;
    }
    const triesLeft = Math.max(0, CRM_WEBHOOK_MAX_ATTEMPTS - attempts);
    const lastError = (result.error || `HTTP ${result.status}`).slice(0, 300);
    if (triesLeft === 0) {
      this.run(
        "UPDATE crm_webhook_deliveries SET status = 'failed', response_code = ?, attempts = ?, tries_left = 0, last_error = ?, updated_at = ?, next_attempt_at = NULL WHERE id = ?",
        responseCode, attempts, lastError, at, deliveryId,
      );
      return;
    }
    const delay = CRM_WEBHOOK_RETRY_DELAYS_MS[Math.min(attempts - 1, CRM_WEBHOOK_RETRY_DELAYS_MS.length - 1)] ?? 5000;
    const nextAttemptAt = at + delay;
    this.run(
      "UPDATE crm_webhook_deliveries SET status = 'retrying', response_code = ?, attempts = ?, tries_left = ?, last_error = ?, updated_at = ?, next_attempt_at = ? WHERE id = ?",
      responseCode, attempts, triesLeft, lastError, at, nextAttemptAt, deliveryId,
    );
    this.scheduleWebhookDelivery(deliveryId, delay);
  }

  private webhookRelationCount(workspaceId: string, recordId: string): number {
    return num(this.get(
      "SELECT COUNT(*) AS n FROM crm_relations WHERE workspace_id = ? AND (record_id = ? OR related_id = ?)",
      workspaceId, recordId, recordId,
    )?.n);
  }

  dealWebhookRecord(workspaceId: string, deal: CrmDeal): CrmWebhookRecord {
    return {
      id: deal.id,
      type: "lead",
      title: deal.title,
      amount: deal.amount,
      currency: deal.currency,
      closeDate: deal.closeDate,
      contactId: deal.contactId,
      companyId: deal.companyId,
      ownerId: deal.ownerId,
      pipelineId: deal.pipelineId,
      stageId: deal.stageId,
      source: deal.source,
      description: deal.description,
      leadType: deal.leadType,
      outcome: deal.outcome,
      wonLostReason: deal.wonLostReason,
      closedAt: deal.closedAt,
      tags: deal.tags,
      rotten: deal.rotten,
      rottenDays: deal.rottenDays,
      createdAt: deal.createdAt,
      updatedAt: deal.updatedAt,
      linkCount: this.webhookRelationCount(workspaceId, deal.id) + (deal.contactId ? 1 : 0) + (deal.companyId ? 1 : 0),
    };
  }

  personWebhookRecord(workspaceId: string, person: CrmContact): CrmWebhookRecord {
    const mailLinks = num(this.get("SELECT COUNT(*) AS n FROM crm_mail_links WHERE workspace_id = ? AND contact_id = ?", workspaceId, person.id)?.n);
    return {
      id: person.id,
      type: "person",
      name: person.name,
      email: person.email,
      title: person.title,
      companyId: person.companyId,
      ownerId: person.ownerId,
      status: person.status,
      tags: person.tags,
      source: person.source,
      createdAt: person.createdAt,
      updatedAt: person.updatedAt,
      linkCount: this.webhookRelationCount(workspaceId, person.id) + mailLinks,
    };
  }

  activityWebhookRecord(workspaceId: string, activity: CrmActivity): CrmWebhookRecord {
    const links = num(this.get("SELECT COUNT(*) AS n FROM crm_activity_relations WHERE workspace_id = ? AND activity_id = ?", workspaceId, activity.id)?.n);
    const participants = num(this.get("SELECT COUNT(*) AS n FROM crm_activity_participants WHERE workspace_id = ? AND activity_id = ?", workspaceId, activity.id)?.n);
    return {
      id: activity.id,
      type: "activity",
      kind: activity.kind,
      title: activity.title,
      body: activity.body,
      startsAt: activity.startsAt,
      endsAt: activity.endsAt,
      location: activity.location,
      ownerId: activity.ownerId,
      completedAt: activity.completedAt,
      createdAt: activity.createdAt,
      updatedAt: activity.updatedAt,
      linkCount: links + participants,
    };
  }

  quoteWebhookRecord(workspaceId: string, quote: CrmQuote): CrmWebhookRecord {
    return {
      id: quote.id,
      type: "quote",
      number: quote.number,
      subject: quote.subject,
      status: quote.status,
      currency: quote.currency,
      grandTotal: quote.grandTotal,
      dealId: quote.dealId,
      contactId: quote.contactId,
      companyId: quote.companyId,
      ownerId: quote.ownerId,
      validUntil: quote.validUntil,
      createdAt: quote.createdAt,
      updatedAt: quote.updatedAt,
      linkCount: this.webhookRelationCount(workspaceId, quote.id) + (quote.dealId ? 1 : 0) + (quote.contactId ? 1 : 0) + (quote.companyId ? 1 : 0),
    };
  }

  mailWebhookRecord(event: CrmMailEvent): CrmWebhookRecord {
    const links = [event.contactId, event.dealId, event.companyId, event.quoteId, event.campaignId].filter(Boolean).length;
    return {
      id: event.id,
      type: "mail",
      subject: event.subject,
      mailbox: event.mailbox,
      status: event.status,
      toAddresses: event.toAddresses,
      threadKey: event.threadKey,
      messageId: event.messageId,
      contactId: event.contactId,
      dealId: event.dealId,
      companyId: event.companyId,
      quoteId: event.quoteId,
      campaignId: event.campaignId,
      createdAt: event.createdAt,
      updatedAt: event.updatedAt,
      linkCount: links,
    };
  }

  private emitDealOutcomeTrigger(workspaceId: string, deal: CrmDeal): void {
    const extra = {
      amount: deal.amount,
      currency: deal.currency,
      closedAt: deal.closedAt,
    };
    if (deal.outcome === "won") {
      this.emitCrmTrigger(workspaceId, "crm.lead.won", `lead.won:${deal.id}:${deal.revision}`, this.dealTriggerPayload(deal, { wonReason: deal.wonLostReason, ...extra }));
    } else if (deal.outcome === "lost") {
      this.emitCrmTrigger(workspaceId, "crm.lead.lost", `lead.lost:${deal.id}:${deal.revision}`, this.dealTriggerPayload(deal, { lostReason: deal.wonLostReason, ...extra }));
    }
  }

  private emitCrmTrigger(workspaceId: string, type: WorkflowTriggerName, id: string, payload: Record<string, unknown>): void {
    try {
      this.onTrigger?.({ id, type, workspaceId, payload, occurredAt: this.now() });
    } catch {
      // Trigger delivery must never fail or slow a CRM write.
    }
  }

  private dealTriggerPayload(deal: CrmDeal, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      leadId: deal.id,
      title: deal.title,
      pipelineId: deal.pipelineId,
      stageId: deal.stageId,
      ownerId: deal.ownerId,
      contactId: deal.contactId,
      companyId: deal.companyId,
      ...extra,
    };
  }

  private stageMovedPayload(deal: CrmDeal, from: { pipelineId: string; stageId: string; stageName: string }, toStageName: string): Record<string, unknown> {
    return this.dealTriggerPayload(deal, {
      fromPipelineId: from.pipelineId,
      fromStageId: from.stageId,
      fromStageName: from.stageName,
      toStageId: deal.stageId,
      toStageName,
    });
  }

  private replyTriggerPayload(
    workspaceId: string,
    event: CrmMailEvent,
    context: { replyAt: number; links?: readonly CrmMailThreadLink[]; mailbox?: string; threadKey?: string; messageId?: string; senderEmail?: string; subject?: string },
  ): Record<string, unknown> {
    const links = context.links ?? this.linksFromEvent(workspaceId, event);
    const pick = (recordType: CrmMailRecordType) => links.find((link) => link.recordType === recordType)?.recordId ?? null;
    return {
      eventId: event.id,
      leadId: event.dealId ?? pick("deal"),
      contactId: event.contactId ?? pick("contact"),
      companyId: event.companyId ?? pick("company"),
      quoteId: event.quoteId ?? pick("quote"),
      campaignId: event.campaignId ?? "",
      mailbox: context.mailbox ?? event.mailbox,
      threadKey: context.threadKey ?? event.threadKey,
      messageId: context.messageId ?? event.messageId,
      subject: context.subject ?? event.subject,
      senderEmail: context.senderEmail ?? "",
      replyAt: context.replyAt,
    };
  }

  /**
   * Time-based CRM trigger events for the Flows scheduler tick. Each event id is
   * stable for the same lead mail timestamp, activity due time or rotten window,
   * and the Flows receipt store stops a second run for the same Flow.
   */
  sweepWorkflowTriggers(): WorkflowTriggerEvent[] {
    const now = this.now();
    const events: WorkflowTriggerEvent[] = [];

    const noReplyRows = this.all(
      `SELECT d.*, d.reply_at AS reply_at,
        (SELECT MAX(e.created_at) FROM crm_email_events e
          WHERE e.workspace_id = d.workspace_id AND e.deleted_at IS NULL AND e.direction = 'outbound' AND e.status = 'sent'
            AND (e.deal_id = d.id OR EXISTS (SELECT 1 FROM crm_mail_thread_links l WHERE l.workspace_id = e.workspace_id AND l.mailbox = e.mailbox AND l.thread_key = e.thread_key AND l.record_type = 'deal' AND l.record_id = d.id AND l.deleted_at IS NULL))
        ) AS last_outbound_at,
        (SELECT MAX(e.created_at) FROM crm_email_events e
          WHERE e.workspace_id = d.workspace_id AND e.deleted_at IS NULL AND e.direction = 'inbound'
            AND (e.deal_id = d.id OR EXISTS (SELECT 1 FROM crm_mail_thread_links l WHERE l.workspace_id = e.workspace_id AND l.mailbox = e.mailbox AND l.thread_key = e.thread_key AND l.record_type = 'deal' AND l.record_id = d.id AND l.deleted_at IS NULL))
        ) AS last_inbound_at
        FROM crm_deals d WHERE d.deleted_at IS NULL AND COALESCE(d.outcome, '') = '' LIMIT 500`,
    );
    for (const row of noReplyRows) {
      const outboundAt = intOrNull(row.last_outbound_at);
      if (!outboundAt) continue;
      const replyAt = Math.max(intOrNull(row.reply_at) ?? 0, intOrNull(row.last_inbound_at) ?? 0);
      if (replyAt >= outboundAt) continue;
      const days = Math.floor((now - outboundAt) / CRM_TRIGGER_DAY_MS);
      if (days < 1) continue;
      const deal = rowToDeal(row);
      events.push({
        id: `lead.no_reply_after:${deal.id}:${outboundAt}`,
        type: "crm.lead.no_reply_after",
        workspaceId: deal.workspaceId,
        occurredAt: outboundAt,
        payload: this.dealTriggerPayload(deal, {
          lastOutboundAt: outboundAt,
          lastReplyAt: replyAt > 0 ? replyAt : null,
          daysWithoutReply: days,
        }),
      });
    }

    const rottenRows = this.all(
      `SELECT d.*, p.rotten_days AS effective_rotten_days,
        COALESCE(d.last_activity_at, d.stage_entered_at, d.updated_at, d.created_at) AS last_touch_at
        FROM crm_deals d JOIN crm_pipelines p ON p.id = d.pipeline_id AND p.deleted_at IS NULL
        WHERE d.deleted_at IS NULL AND COALESCE(d.outcome, '') = '' AND p.rotten_days > 0
          AND (? - COALESCE(d.last_activity_at, d.stage_entered_at, d.updated_at, d.created_at)) > p.rotten_days * 86400000
        ORDER BY d.updated_at LIMIT 200`,
      now,
    );
    for (const row of rottenRows) {
      const deal = rowToDeal(row);
      const rottenDays = num(row.effective_rotten_days);
      const lastTouch = num(row.last_touch_at, deal.updatedAt);
      events.push({
        id: `lead.rotten:${deal.id}:${rottenDays}:${lastTouch}`,
        type: "crm.lead.rotten",
        workspaceId: deal.workspaceId,
        occurredAt: now,
        payload: this.dealTriggerPayload(deal, {
          rottenDays,
          lastActivityAt: lastTouch,
          daysSinceActivity: Math.floor((now - lastTouch) / CRM_TRIGGER_DAY_MS),
        }),
      });
    }

    const dueActivities = this.all(
      `SELECT * FROM crm_activities WHERE deleted_at IS NULL AND completed_at IS NULL AND starts_at IS NOT NULL AND starts_at <= ? ORDER BY starts_at LIMIT 200`,
      now,
    );
    const relationsByActivity = new Map<string, Row[]>();
    if (dueActivities.length) {
      const ids = dueActivities.map((row) => str(row.id));
      const relationRows = this.all(
        `SELECT * FROM crm_activity_relations WHERE activity_id IN (${ids.map(() => "?").join(",")}) ORDER BY rowid`,
        ...ids,
      );
      for (const row of relationRows) {
        const activityId = str(row.activity_id);
        const list = relationsByActivity.get(activityId) ?? [];
        list.push(row);
        relationsByActivity.set(activityId, list);
      }
    }
    for (const row of dueActivities) {
      const id = str(row.id);
      const workspaceId = str(row.workspace_id);
      const dueAt = num(row.starts_at);
      const relations = relationsByActivity.get(id) ?? [];
      const primaryType = str(row.record_type);
      const primaryId = str(row.record_id);
      const linked = (type: string) => relations.find((item) => str(item.record_type) === type)?.record_id;
      const relatedId = (type: string) => (primaryType === type && primaryId ? primaryId : nullableStr(linked(type)) ?? null);
      events.push({
        id: `activity.due:${id}:${dueAt}`,
        type: "crm.activity.due",
        workspaceId,
        occurredAt: dueAt,
        payload: {
          activityId: id,
          kind: str(row.kind),
          title: str(row.title),
          dueAt,
          ownerId: nullableStr(row.owner_id),
          recordType: primaryType,
          recordId: primaryId,
          leadId: relatedId("deal"),
          contactId: relatedId("contact"),
        },
      });
    }
    return events;
  }

  /** Every workspace that holds CRM rows, plus the default workspace when asked. */
  proactivityWorkspaceIds(): string[] {
    const ids = new Set<string>();
    for (const table of ["crm_deals", "crm_activities", "crm_quotes"]) {
      for (const row of this.all(`SELECT DISTINCT workspace_id FROM ${table} WHERE deleted_at IS NULL`)) {
        const id = str(row.workspace_id);
        if (id) ids.add(id);
      }
    }
    if (ids.size === 0) ids.add(CRM_DEFAULT_WORKSPACE);
    return [...ids];
  }

  /**
   * CRM news built strictly from CRM rows. Each candidate is a real lead,
   * activity, deal outcome or quote owned by a user; nothing is generated or
   * guessed. Dedupe keys are one per lead and signal so the proactivity ledger
   * can send each once per day.
   */
  proactivityCandidates(
    now = this.now(),
    timeZone?: string,
    workspaceIds?: readonly string[],
  ): ProactivityCrmNudge[] {
    const workspaces = workspaceIds?.length ? [...new Set(workspaceIds)] : this.proactivityWorkspaceIds();
    const today = localDayKey(now, timeZone);
    const found = new Map<string, ProactivityCrmNudge>();
    const add = (
      workspaceId: string,
      userId: string,
      signal: ProactivityCrmSignal,
      recordType: ProactivityCrmNudge["recordType"],
      recordId: string,
      leadId: string | null,
      text: string,
      action: ProactivityCrmNudge["action"],
      occurredAt: number,
    ): void => {
      if (!workspaceId || !userId || !recordId || !text.trim()) return;
      const candidate: ProactivityCrmNudge = {
        workspaceId,
        userId,
        signal,
        leadId,
        recordType,
        recordId,
        text: text.trim(),
        action,
        occurredAt,
        key: "",
      };
      candidate.key = crmProactivityKey(candidate);
      if (!found.has(candidate.key)) found.set(candidate.key, candidate);
    };
    const openLead = (dealId: string) => crmProactivityAction("Open lead", "deals", { recordType: "deal", recordId: dealId });
    const openQuotes = () => crmProactivityAction("Open quotes", "quotes");
    const openActivities = () => crmProactivityAction("Open activities", "activities");
    for (const workspaceId of workspaces) {
      const pipelines = new Map(this.pipelinesOf(workspaceId).map((pipeline) => [pipeline.id, pipeline]));
      const dealRows = this.all(
        "SELECT * FROM crm_deals WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1000",
        workspaceId,
      );
      const deals = dealRows.map((row) => rowToDeal(row));
      const dealById = new Map(deals.map((deal) => [deal.id, deal]));
      const replyByDeal = new Map(dealRows.map((row) => [str(row.id), intOrNull(row.reply_at)]));
      const mailRows = this.all(
        `SELECT d.id AS deal_id,
          (SELECT MAX(e.created_at) FROM crm_email_events e
            WHERE e.workspace_id = d.workspace_id AND e.deleted_at IS NULL AND e.direction = 'outbound' AND e.status = 'sent'
              AND (e.deal_id = d.id OR EXISTS (SELECT 1 FROM crm_mail_thread_links l WHERE l.workspace_id = e.workspace_id AND l.mailbox = e.mailbox AND l.thread_key = e.thread_key AND l.record_type = 'deal' AND l.record_id = d.id AND l.deleted_at IS NULL))) AS last_outbound_at,
          (SELECT MAX(e.created_at) FROM crm_email_events e
            WHERE e.workspace_id = d.workspace_id AND e.deleted_at IS NULL AND e.direction = 'inbound'
              AND (e.deal_id = d.id OR EXISTS (SELECT 1 FROM crm_mail_thread_links l WHERE l.workspace_id = e.workspace_id AND l.mailbox = e.mailbox AND l.thread_key = e.thread_key AND l.record_type = 'deal' AND l.record_id = d.id AND l.deleted_at IS NULL))) AS last_inbound_at
          FROM crm_deals d WHERE d.workspace_id = ? AND d.deleted_at IS NULL LIMIT 1000`,
        workspaceId,
      );
      const mailByDeal = new Map(mailRows.map((row) => [str(row.deal_id), row]));
      for (const deal of deals) {
        const owner = deal.ownerId?.trim() ?? "";
        if (!owner) continue;
        const title = deal.title || "Untitled lead";
        const mail = mailByDeal.get(deal.id);
        const lastOutbound = intOrNull(mail?.last_outbound_at);
        const lastInbound = intOrNull(mail?.last_inbound_at);
        const replyAt = replyByDeal.get(deal.id) ?? null;
        const repliedAt = Math.max(replyAt ?? 0, lastInbound ?? 0);
        if (!deal.outcome && lastOutbound) {
          if (repliedAt < lastOutbound) {
            const days = Math.floor((now - lastOutbound) / CRM_TRIGGER_DAY_MS);
            const pipeline = pipelines.get(deal.pipelineId);
            const threshold = pipeline && pipeline.rottenDays > 0 ? pipeline.rottenDays : CRM_PROACTIVITY_DEFAULT_NO_REPLY_DAYS;
            if (days >= threshold) {
              add(workspaceId, owner, "leadNoReply", "deal", deal.id, deal.id,
                `No reply on ${title} for ${days} days.`, openLead(deal.id), lastOutbound);
            }
          }
        }
        if (replyAt && replyAt <= now && replyAt >= now - CRM_TRIGGER_DAY_MS) {
          add(workspaceId, owner, "replyArrived", "deal", deal.id, deal.id,
            `New reply on ${title}.`, openLead(deal.id), replyAt);
        }
        if ((deal.outcome === "won" || deal.outcome === "lost") && deal.closedAt && deal.closedAt <= now && deal.closedAt >= now - CRM_TRIGGER_DAY_MS) {
          add(workspaceId, owner, "dealClosed", "deal", deal.id, deal.id,
            deal.outcome === "won" ? `Deal won: ${title}.` : `Deal lost: ${title}.`, openLead(deal.id), deal.closedAt);
        }
        if (!deal.outcome) {
          const pipeline = pipelines.get(deal.pipelineId);
          const rottenDays = pipeline?.rottenDays ?? 0;
          if (rottenDays > 0) {
            const lastTouch = deal.lastActivityAt || deal.stageEnteredAt || deal.updatedAt || deal.createdAt;
            if (now - lastTouch > rottenDays * CRM_TRIGGER_DAY_MS) {
              const days = Math.floor((now - lastTouch) / CRM_TRIGGER_DAY_MS);
              add(workspaceId, owner, "dealRotten", "deal", deal.id, deal.id,
                `Deal ${title} is rotten (${days} days without activity).`, openLead(deal.id), lastTouch);
            }
          }
        }
      }
      const activityRows = this.all(
        `SELECT a.*,
          CASE WHEN a.record_type = 'deal' AND a.record_id <> '' THEN a.record_id
            ELSE (SELECT r.record_id FROM crm_activity_relations r
              JOIN crm_deals d ON d.id = r.record_id AND d.workspace_id = r.workspace_id AND d.deleted_at IS NULL
              WHERE r.activity_id = a.id AND r.workspace_id = a.workspace_id AND r.record_type = 'deal' LIMIT 1)
          END AS lead_id
          FROM crm_activities a
          WHERE a.workspace_id = ? AND a.deleted_at IS NULL AND a.completed_at IS NULL AND a.starts_at IS NOT NULL
          ORDER BY a.starts_at ASC LIMIT 1000`,
        workspaceId,
      );
      for (const row of activityRows) {
        const owner = nullableStr(row.owner_id);
        if (!owner) continue;
        const activityId = str(row.id);
        const startsAt = num(row.starts_at);
        const activityTitle = str(row.title) || "Activity";
        const leadId = nullableStr(row.lead_id);
        const lead = leadId ? dealById.get(leadId) : undefined;
        const action = lead ? openLead(lead.id) : openActivities();
        if (leadId && localDayKey(startsAt, timeZone) === today) {
          add(workspaceId, owner, "followUpDue", "activity", activityId, leadId,
            `Follow up on ${lead?.title || "your lead"} today: ${activityTitle}.`, action, startsAt);
        }
        if (startsAt <= now) {
          const overdue = localDayKey(startsAt, timeZone) < today;
          add(workspaceId, owner, "activityDue", "activity", activityId, leadId,
            overdue ? `Activity overdue: ${activityTitle}.` : `Activity due: ${activityTitle}.`, action, startsAt);
        }
      }
      const quoteRows = this.all(
        `SELECT q.*, COALESCE(q.owner_id, d.owner_id) AS effective_owner_id
          FROM crm_quotes q LEFT JOIN crm_deals d ON d.id = q.deal_id AND d.workspace_id = q.workspace_id AND d.deleted_at IS NULL
          WHERE q.workspace_id = ? AND q.deleted_at IS NULL AND q.status IN ('draft', 'sent')
          ORDER BY q.updated_at DESC LIMIT 1000`,
        workspaceId,
      );
      for (const row of quoteRows) {
        const owner = nullableStr(row.effective_owner_id)?.trim() ?? "";
        if (!owner) continue;
        const quoteId = str(row.id);
        const number = str(row.number) || "Quote";
        const subject = str(row.lead_title) || str(row.subject);
        const status = str(row.status);
        add(workspaceId, owner, "quoteWaiting", "quote", quoteId, nullableStr(row.deal_id),
          status === "draft"
            ? `${number}${subject ? ` for ${subject}` : ""} is still a draft.`
            : `${number}${subject ? ` for ${subject}` : ""} was sent and is waiting.`,
          openQuotes(), num(row.updated_at, now));
      }
    }
    return [...found.values()].sort((a, b) => b.occurredAt - a.occurredAt);
  }

  /** Checks the A8 view right for a user (owners always see their own lead). */
  canUserSeeCrmRecord(workspaceId: string, userId: string, permissionKey: string, ownedBy?: string | null): boolean {
    if (!workspaceId || !userId) return false;
    if (userId === "owner" || (ownedBy && ownedBy === userId)) return true;
    try {
      const permissions = this.effectivePermissions(workspaceId, { id: userId, role: "member", kind: "person" }).permissions;
      return crmHasPermission(permissions, permissionKey);
    } catch {
      return false;
    }
  }

  /** Candidates a signed-in CRM actor may hear about: their own records or records they can view. */
  proactivityCandidatesForActor(
    workspaceId: string,
    actor: CrmActor,
    now = this.now(),
    timeZone?: string,
  ): ProactivityCrmNudge[] {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    const permissions = this.effectivePermissions(workspaceId, actor).permissions;
    const permissionFor = (recordType: ProactivityCrmNudge["recordType"]): string =>
      recordType === "activity" ? "activities.view" : recordType === "quote" ? "quotes.view" : "leads.view";
    return this.proactivityCandidates(now, timeZone, [workspaceId])
      .filter((candidate) => candidate.userId === actor.id || crmHasPermission(permissions, permissionFor(candidate.recordType)));
  }

  /** Raw CRM rows for module 6 learning; no derived numbers, no invented data. */
  learningSnapshot(workspaceId: string): CrmLearningSnapshot {
    const deals = this.all(
      `SELECT d.*, COALESCE(p.name, '') AS pipeline_name,
        COALESCE(p.rotten_days, 14) AS pipeline_rotten_days,
        COALESCE(s.name, '') AS stage_name,
        COALESCE((SELECT h.from_value FROM crm_deal_history h
          WHERE h.workspace_id = d.workspace_id AND h.deal_id = d.id
            AND h.kind = 'stage' AND h.to_value = s.name
          ORDER BY h.at DESC, h.rowid DESC LIMIT 1), s.name, '') AS closed_from_stage
       FROM crm_deals d
       LEFT JOIN crm_pipelines p ON p.id = d.pipeline_id AND p.workspace_id = d.workspace_id AND p.deleted_at IS NULL
       LEFT JOIN crm_stages s ON s.id = d.stage_id AND s.workspace_id = d.workspace_id
       WHERE d.workspace_id = ? AND d.deleted_at IS NULL
       ORDER BY d.created_at ASC, d.id ASC LIMIT 5000`,
      workspaceId,
    ).map((row) => ({
      id: str(row.id),
      pipelineId: str(row.pipeline_id),
      pipelineName: str(row.pipeline_name),
      stageId: str(row.stage_id),
      stageName: str(row.stage_name),
      closedFromStage: str(row.closed_from_stage),
      source: str(row.source),
      leadType: str(row.lead_type),
      outcome: str(row.outcome),
      wonLostReason: str(row.won_lost_reason),
      amount: intOrNull(row.amount),
      currency: str(row.currency, CRM_DEFAULT_CURRENCY),
      closedAt: intOrNull(row.closed_at),
      createdAt: num(row.created_at),
      updatedAt: num(row.updated_at),
      lastActivityAt: num(row.last_activity_at, num(row.updated_at)),
      stageEnteredAt: num(row.stage_entered_at, num(row.updated_at)),
      rottenDays: num(row.pipeline_rotten_days, 14),
    }));
    const mails = this.all(
      `SELECT e.id, e.direction, e.status, COALESCE(e.template_id, '') AS template_id,
        COALESCE(t.name, '') AS template_name, e.deal_id, e.contact_id,
        e.mailbox, e.thread_key, e.created_at
       FROM crm_email_events e
       LEFT JOIN crm_templates t ON t.id = e.template_id AND t.workspace_id = e.workspace_id AND t.deleted_at IS NULL
       WHERE e.workspace_id = ? AND e.deleted_at IS NULL
         AND (e.direction = 'inbound' OR (e.direction = 'outbound' AND e.status IN ('sent', 'reply_received')))
       ORDER BY e.created_at ASC, e.rowid ASC LIMIT 10000`,
      workspaceId,
    ).map((row) => ({
      id: str(row.id),
      direction: str(row.direction) === "inbound" ? ("inbound" as const) : ("outbound" as const),
      status: str(row.status),
      templateId: str(row.template_id),
      templateName: str(row.template_name),
      dealId: nullableStr(row.deal_id),
      contactId: nullableStr(row.contact_id),
      mailbox: str(row.mailbox),
      threadKey: str(row.thread_key),
      createdAt: num(row.created_at),
    }));
    return { workspaceId, deals, mails };
  }

  private emitWebhookEvent(workspaceId: string, event: CrmWebhookEvent, record: CrmWebhookRecord): void {
    try {
      const endpoints = this.all(
        "SELECT * FROM crm_webhooks WHERE workspace_id = ? AND active = 1 AND deleted_at IS NULL ORDER BY created_at, id LIMIT ?",
        workspaceId, CRM_MAX_WEBHOOK_ENDPOINTS,
      ).filter((row) => jsonArray(row.events).includes(event));
      if (endpoints.length === 0) return;
      const at = this.now();
      const payload: CrmWebhookPayload = {
        id: randomUUID(),
        type: event,
        time: at,
        workspaceId,
        record,
      };
      const payloadJson = JSON.stringify(payload);
      if (Buffer.byteLength(payloadJson, "utf8") > CRM_MAX_WEBHOOK_PAYLOAD_BYTES) return;
      for (const row of endpoints) {
        this.createWebhookDelivery(workspaceId, { id: str(row.id), url: str(row.url) }, event, payloadJson, at);
      }
    } catch {
      // Webhook bookkeeping must never fail or slow a record save.
    }
  }

  private webformFromRow(row: Row): CrmWebform {
    let fields: CrmWebformField[] = [];
    try {
      const raw = JSON.parse(str(row.fields, "[]"));
      if (Array.isArray(raw)) fields = raw as CrmWebformField[];
    } catch {
      fields = [];
    }
    const token = str(row.token) || str(row.slug);
    return {
      id: str(row.id),
      workspaceId: str(row.workspace_id),
      name: str(row.name),
      active: num(row.active, 1) === 1,
      token,
      fields,
      targetPipelineId: str(row.target_pipeline_id),
      targetStageId: str(row.target_stage_id),
      ownerId: str(row.owner_id),
      source: str(row.source),
      tags: jsonArray(row.tags),
      thankYouMessage: str(row.thank_you_message) || "Thank you. We will be in touch soon.",
      redirectUrl: str(row.redirect_url),
      createdAt: num(row.created_at),
      updatedAt: num(row.updated_at),
    };
  }

  private webformRow(workspaceId: string, id: string): Row | null {
    if (!isCrmId(id)) return null;
    return this.get("SELECT * FROM crm_webforms WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, workspaceId) ?? null;
  }

  private validateWebformDetails(workspaceId: string, value: CrmWebformInput): CrmWebformInput & { targetStageId: string } {
    let targetPipelineId = value.targetPipelineId;
    let targetStageId = value.targetStageId;
    if (targetPipelineId) {
      const pipeline = this.requirePipeline(workspaceId, targetPipelineId);
      if (targetStageId) this.requireStageInPipeline(pipeline, targetStageId);
      else targetStageId = pipeline.stages[0]?.id ?? "";
    } else if (targetStageId) {
      let found: { pipelineId: string } | null = null;
      for (const pipeline of this.pipelinesOf(workspaceId)) {
        if (pipeline.stages.some((stage) => stage.id === targetStageId)) { found = { pipelineId: pipeline.id }; break; }
      }
      if (!found) throw new CrmError(400, "Choose a pipeline for this stage.", { targetStageId: "Stage not found in this workspace." });
      targetPipelineId = found.pipelineId;
    }
    const attributesByEntity = {
      lead: this.attributeRows(workspaceId, "lead"),
      person: this.attributeRows(workspaceId, "person"),
    };
    for (const field of value.fields) {
      if (field.mapping.target !== "custom") continue;
      const row = attributesByEntity[field.mapping.entity].find((item) => str(item.code) === field.mapping.key);
      if (!row) throw new CrmError(400, `Unknown custom attribute: ${field.mapping.key}.`, { fields: `Unknown custom attribute: ${field.mapping.key}.` });
    }
    return { ...value, targetPipelineId, targetStageId };
  }

  listWebforms(workspaceId: string, actor: CrmActor): { items: CrmWebform[]; total: number } {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.view");
    const items = this.all("SELECT * FROM crm_webforms WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at, id", workspaceId)
      .map((row) => this.webformFromRow(row));
    return { items, total: items.length };
  }

  saveWebform(workspaceId: string, id: string | null, payload: Record<string, unknown>, actor: CrmActor): CrmWebform {
    requireActor(actor);
    requirePerson(actor, "manage webforms");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const checked = validateCrmWebformInput(payload);
    if (!checked.ok) throw new CrmError(400, Object.values(checked.errors)[0] ?? "Check the webform.", checked.errors);
    const value = this.validateWebformDetails(workspaceId, checked.value);
    const existing = id ? this.webformRow(workspaceId, id) : null;
    if (id && !existing) throw new CrmError(404, "Webform not found in this workspace.");
    const at = this.now();
    if (existing) {
      this.run(
        `UPDATE crm_webforms SET name = ?, active = ?, fields = ?, target_pipeline_id = ?, target_stage_id = ?, owner_id = ?, source = ?, tags = ?, thank_you_message = ?, redirect_url = ?, updated_by = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`,
        value.name, value.active ? 1 : 0, JSON.stringify(value.fields), value.targetPipelineId, value.targetStageId, value.ownerId, value.source, JSON.stringify(value.tags), value.thankYouMessage, value.redirectUrl, actor.id, at, id, workspaceId,
      );
      this.audit(workspaceId, "webform_update", "settings", id!, actor, value.name);
      return this.webformFromRow(this.webformRow(workspaceId, id!)!);
    }
    const count = num(this.get("SELECT COUNT(*) AS n FROM crm_webforms WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId)?.n);
    if (count >= CRM_MAX_WEBFORMS) throw new CrmError(400, `A workspace can have at most ${CRM_MAX_WEBFORMS} webforms.`, { name: "Form limit reached." });
    const formId = randomUUID();
    const token = `wf_${randomBytes(18).toString("base64url")}`;
    this.run(
      `INSERT INTO crm_webforms (id, workspace_id, name, slug, token, fields, active, target_pipeline_id, target_stage_id, owner_id, source, tags, thank_you_message, redirect_url, created_by, updated_by, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      formId, workspaceId, value.name, token, token, JSON.stringify(value.fields), value.active ? 1 : 0, value.targetPipelineId, value.targetStageId, value.ownerId, value.source, JSON.stringify(value.tags), value.thankYouMessage, value.redirectUrl, actor.id, actor.id, at, at,
    );
    this.audit(workspaceId, "webform_create", "settings", formId, actor, value.name);
    return this.webformFromRow(this.webformRow(workspaceId, formId)!);
  }

  removeWebform(workspaceId: string, id: string, actor: CrmActor): { ok: true } {
    requireActor(actor);
    requirePerson(actor, "delete webforms");
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.change");
    const row = this.webformRow(workspaceId, id);
    if (!row) throw new CrmError(404, "Webform not found in this workspace.");
    const at = this.now();
    this.run("UPDATE crm_webforms SET deleted_at = ?, active = 0, updated_by = ?, updated_at = ? WHERE id = ? AND workspace_id = ?", at, actor.id, at, id, workspaceId);
    this.audit(workspaceId, "webform_delete", "settings", id, actor, str(row.name));
    return { ok: true };
  }

  private webformSubmissionFromRow(row: Row): CrmWebformSubmission {
    let values: Record<string, string> = {};
    try {
      const parsed = JSON.parse(str(row.values_json, "{}"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        values = Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [key, String(value ?? "")]));
      }
    } catch {
      values = {};
    }
    return {
      id: str(row.id),
      workspaceId: str(row.workspace_id),
      formId: str(row.form_id),
      at: num(row.at),
      values,
      status: str(row.status) === "created" ? "created" : "rejected",
      reason: str(row.reason),
      leadId: nullableStr(row.lead_id),
      personId: nullableStr(row.person_id),
    };
  }

  listWebformSubmissions(workspaceId: string, formId: string, actor: CrmActor): { items: CrmWebformSubmission[]; total: number } {
    requireActor(actor);
    this.ensureWorkspace(workspaceId, actor);
    this.requirePermission(workspaceId, actor, "settings.view");
    const form = this.webformRow(workspaceId, formId);
    if (!form) throw new CrmError(404, "Webform not found in this workspace.");
    const items = this.all(
      "SELECT * FROM crm_webform_submissions WHERE workspace_id = ? AND form_id = ? ORDER BY at DESC, rowid DESC LIMIT ?",
      workspaceId, formId, CRM_WEBFORM_SUBMISSION_LIMIT,
    ).map((row) => this.webformSubmissionFromRow(row));
    const total = num(this.get("SELECT COUNT(*) AS n FROM crm_webform_submissions WHERE workspace_id = ? AND form_id = ?", workspaceId, formId)?.n);
    return { items, total };
  }

  private recordWebformSubmission(
    row: Row,
    formId: string,
    values: Record<string, string>,
    status: "created" | "rejected",
    reason: string,
    leadId: string | null,
    personId: string | null,
    address: string,
  ): void {
    const at = this.now();
    this.run(
      `INSERT INTO crm_webform_submissions (id, workspace_id, form_id, at, values_json, status, reason, lead_id, person_id, address)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(), str(row.workspace_id), formId, at, JSON.stringify(values), status, reason.slice(0, 300), leadId, personId, address.slice(0, 100),
    );
  }

  private webformByToken(token: string): Row | null {
    const value = token.trim();
    if (!/^[A-Za-z0-9_-]{8,100}$/u.test(value)) return null;
    return this.get("SELECT * FROM crm_webforms WHERE (token = ? OR slug = ?) AND deleted_at IS NULL LIMIT 1", value, value) ?? null;
  }

  getPublicWebform(token: string): CrmWebform {
    const row = this.webformByToken(token);
    if (!row) throw new CrmError(404, "Form not found.");
    if (num(row.active, 1) !== 1) throw new CrmError(404, "This form is not active.");
    return this.webformFromRow(row);
  }

  private webformReceivedValues(form: CrmWebform, payload: Record<string, unknown>): Record<string, string> {
    const values: Record<string, string> = {};
    for (const field of form.fields) {
      const raw = payload[field.key];
      if (raw === undefined || raw === null) continue;
      const text = Array.isArray(raw) ? raw.map((item) => String(item)).join(",") : typeof raw === "object" ? JSON.stringify(raw) : String(raw);
      values[field.key] = text.slice(0, 2000);
    }
    return values;
  }

  private webformRateAllowed(key: string, limit: number, at: number): boolean {
    const cutoff = at - this.webformRate.windowMs;
    const list = (this.webformAttempts.get(key) ?? []).filter((time) => time > cutoff);
    if (list.length >= limit) { this.webformAttempts.set(key, list); return false; }
    list.push(at);
    this.webformAttempts.set(key, list);
    return true;
  }

  private missingRequiredAttributes(workspaceId: string, entity: "lead" | "person", attributes: Record<string, string>, recordId: string | null): string | null {
    for (const row of this.attributeRows(workspaceId, entity)) {
      if (num(row.required) !== 1) continue;
      const key = str(row.code);
      if (attributes[key] && attributes[key] !== "") continue;
      if (str(row.default_value) !== "") continue;
      if (recordId) {
        const existing = this.get(
          "SELECT v.value FROM crm_attribute_values v JOIN crm_attributes a ON a.id = v.attribute_id WHERE v.workspace_id = ? AND v.record_type = ? AND v.record_id = ? AND a.code = ?",
          workspaceId, crmAttributeRecordType(entity), recordId, key,
        );
        if (existing && str(existing.value) !== "") continue;
      }
      return `Required attribute missing: ${str(row.name)}`;
    }
    return null;
  }

  submitWebform(token: string, payload: Record<string, unknown>, meta: { address?: string } = {}): CrmWebformSubmitResult {
    const row = this.webformByToken(token);
    if (!row) throw new CrmError(404, "Form not found.");
    const workspaceId = str(row.workspace_id);
    const form = this.webformFromRow(row);
    const at = this.now();
    const address = (meta.address || "unknown").trim().slice(0, 100) || "unknown";
    const values = this.webformReceivedValues(form, payload);
    const reject = (status: number, reason: string, message: string): never => {
      this.recordWebformSubmission(row, form.id, values, "rejected", reason, null, null, address);
      throw new CrmError(status, message);
    };
    if (!form.active) return reject(404, "inactive", "This form is not active.");
    if (!this.webformRateAllowed(`token:${form.id}`, this.webformRate.tokenLimit, at)) {
      return reject(429, "rate_limited", "Too many submissions. Try again later.");
    }
    if (!this.webformRateAllowed(`address:${address}`, this.webformRate.addressLimit, at)) {
      return reject(429, "rate_limited", "Too many submissions. Try again later.");
    }
    const honeypot = payload[CRM_WEBFORM_HONEYPOT_FIELD];
    if (honeypot !== undefined && honeypot !== null && String(honeypot).trim() !== "") {
      return reject(400, "honeypot", "The form could not be submitted.");
    }
    const startedRaw = payload._startedAt ?? payload._started_at ?? payload.startedAt;
    const startedAt = typeof startedRaw === "number" ? startedRaw : Number(startedRaw);
    if (!Number.isFinite(startedAt) || startedAt <= 0 || at - startedAt < this.webformRate.minFillMs) {
      return reject(400, "too_fast", "The form was submitted too quickly. Try again.");
    }
    if (at - startedAt > 24 * 60 * 60 * 1000) {
      return reject(400, "expired_submission", "The form expired. Reload the page and try again.");
    }
    const attributesByEntity = {
      lead: this.attributeRows(workspaceId, "lead").map((item) => this.attributeFromRow(item)),
      person: this.attributeRows(workspaceId, "person").map((item) => this.attributeFromRow(item)),
    };
    const normalized: Record<string, string> = {};
    const fields = [...form.fields].sort((a, b) => a.position - b.position || a.label.localeCompare(b.label));
    for (const field of fields) {
      const rawValue = payload[field.key];
      const candidate: unknown = rawValue === undefined || rawValue === null
        ? ""
        : Array.isArray(rawValue) ? rawValue.map((item) => String(item)).join(",") : rawValue;
      let checked: ReturnType<typeof validateCrmAttributeValue>;
      if (field.mapping.target === "custom") {
        const definition = attributesByEntity[field.mapping.entity].find((item) => item.key === field.mapping.key);
        if (!definition) return reject(400, `Unknown custom attribute: ${field.mapping.key}`, "The form is not configured correctly.");
        checked = validateCrmAttributeValue(definition.type, candidate, definition.options);
        if (!checked.ok) return reject(400, `Invalid ${field.label}: ${checked.error}`, checked.error);
      } else {
        checked = validateCrmAttributeValue(field.type, candidate, field.options);
        if (!checked.ok) return reject(400, `Invalid ${field.label}: ${checked.error}`, checked.error);
      }
      if (field.required && (checked.value === "" || checked.value === undefined || checked.value === null)) {
        return reject(400, `Required field missing: ${field.label}`, `${field.label} is required.`);
      }
      normalized[field.key] = String(checked.value ?? "");
    }
    const leadFields: Record<string, string> = {};
    const personFields: Record<string, string> = {};
    const leadAttributes: Record<string, string> = {};
    const personAttributes: Record<string, string> = {};
    for (const field of fields) {
      const value = normalized[field.key] ?? "";
      if (field.mapping.target === "custom") {
        if (value !== "") {
          if (field.mapping.entity === "lead") leadAttributes[field.mapping.key] = value;
          else personAttributes[field.mapping.key] = value;
        }
      } else if (field.mapping.target === "lead") {
        if (value !== "") leadFields[field.mapping.key] = value;
      } else if (value !== "") {
        personFields[field.mapping.key] = value;
      }
    }
    const splitTags = (text: string | undefined) => (text ? text.split(/[,\n;]/u).map((item) => item.replace(/\s+/g, " ").trim()).filter(Boolean) : []);
    const personEmail = normalizeEmail(personFields.email || "");
    const personName = (personFields.name || personEmail.split("@")[0] || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const leadTitle = (leadFields.title || personName || `${form.name} lead`).replace(/\s+/g, " ").trim().slice(0, 200);
    const missingLeadAttr = this.missingRequiredAttributes(workspaceId, "lead", leadAttributes, null);
    if (missingLeadAttr) return reject(400, missingLeadAttr, missingLeadAttr);
    if (personEmail) {
      const missingPersonAttr = this.missingRequiredAttributes(workspaceId, "person", personAttributes, null);
      if (missingPersonAttr) return reject(400, missingPersonAttr, missingPersonAttr);
    }
    let pipelineId = form.targetPipelineId;
    let stageId = form.targetStageId;
    if (pipelineId) {
      const pipeline = this.pipelineOf(workspaceId, pipelineId);
      if (!pipeline) { pipelineId = ""; stageId = ""; }
      else if (!stageId || !pipeline.stages.some((stage) => stage.id === stageId)) stageId = pipeline.stages[0]?.id ?? "";
    }
    if (!pipelineId || !stageId) {
      const fallback = this.defaultPipeline(workspaceId);
      pipelineId = fallback.id;
      stageId = fallback.stages[0]?.id ?? "";
    }
    const internalActor: CrmActor = { id: `webform:${form.id}`, role: "owner", kind: "person", name: "Webform" };
    let personId: string | null = null;
    let leadId: string | null = null;
    try {
      if (personEmail) {
        const existing = this.get(
          "SELECT id FROM crm_contacts WHERE workspace_id = ? AND lower(email) = lower(?) AND deleted_at IS NULL LIMIT 1",
          workspaceId, personEmail,
        );
        if (existing) personId = str(existing.id);
        else {
          const phones = personFields.phone ? [personFields.phone] : [];
          const savedPerson = this.saveContact(workspaceId, null, {
            name: personName || personEmail,
            email: personEmail,
            phones,
            title: personFields.title || "",
            description: personFields.description || "",
            tags: splitTags(personFields.tags),
            ...(form.ownerId ? { ownerId: form.ownerId } : {}),
            attributes: personAttributes,
          }, internalActor, { source: "webform" });
          personId = savedPerson.id;
        }
      }
      const tags = [...new Set([...form.tags, ...splitTags(leadFields.tags)])].slice(0, 20);
      const savedLead = this.saveDeal(workspaceId, null, {
        title: leadTitle,
        description: leadFields.description || "",
        leadType: leadFields.leadType || "",
        ...(leadFields.amount ? { amount: leadFields.amount } : {}),
        ...(leadFields.currency ? { currency: leadFields.currency } : {}),
        ...(leadFields.closeDate ? { closeDate: leadFields.closeDate } : {}),
        ...(personId ? { contactId: personId } : {}),
        ...(form.ownerId ? { ownerId: form.ownerId } : {}),
        pipelineId,
        stageId,
        source: form.source || "webform",
        tags,
        attributes: leadAttributes,
      }, internalActor);
      leadId = savedLead.id;
    } catch (error) {
      const message = error instanceof CrmError ? error.message : error instanceof Error ? error.message : "The submission could not be saved.";
      return reject(400, message, message);
    }
    this.recordWebformSubmission(row, form.id, values, "created", "", leadId, personId, address);
    return { ok: true, message: form.thankYouMessage, redirectUrl: form.redirectUrl || null, leadId, personId };
  }

  publicWebformHtml(token: string): string {
    const form = this.getPublicWebform(token);
    const esc = (text: string) => text.replace(/[&<>"']/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] ?? char));
    const fields = [...form.fields].sort((a, b) => a.position - b.position || a.label.localeCompare(b.label));
    const inputs = fields.map((field) => {
      const name = esc(field.key);
      const label = esc(field.label) + (field.required ? " *" : "");
      let input = "";
      if (field.type === "longtext") input = `<textarea name="${name}" rows="3"${field.required ? " required" : ""}></textarea>`;
      else if (field.type === "boolean") input = `<input type="checkbox" name="${name}" value="true">`;
      else if (field.type === "select" || field.type === "lookup") {
        const options = field.type === "select" ? field.options : [];
        input = `<select name="${name}"${field.required ? " required" : ""}><option value="">Choose</option>${options.map((option) => `<option value="${esc(option)}">${esc(option)}</option>`).join("")}</select>`;
      } else if (field.type === "multiselect" || field.type === "checklist") {
        input = field.options.map((option) => `<label><input type="checkbox" name="${name}" value="${esc(option)}"> ${esc(option)}</label>`).join("");
      } else {
        const type = field.type === "email" ? "email" : field.type === "phone" ? "tel" : field.type === "number" || field.type === "price" ? "number" : field.type === "date" ? "date" : field.type === "datetime" ? "datetime-local" : field.type === "time" ? "time" : "text";
        input = `<input type="${type}" name="${name}"${field.required ? " required" : ""}>`;
      }
      return `<label style="display:block;margin:0 0 12px">${label}<br>${input}</label>`;
    }).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(form.name)}</title></head><body style="font-family:system-ui,sans-serif;max-width:560px;margin:32px auto;padding:0 16px"><h1>${esc(form.name)}</h1><form method="post" action="/api/crm/public/forms/${esc(form.token)}/submit">${inputs}<label style="position:absolute;left:-10000px" aria-hidden="true">Website <input type="text" name="${CRM_WEBFORM_HONEYPOT_FIELD}" tabindex="-1" autocomplete="off"></label><input type="hidden" name="_startedAt" value=""><button type="submit">Submit</button></form><script>document.querySelector('input[name="_startedAt"]').value=String(Date.now());</script></body></html>`;
  }
}
