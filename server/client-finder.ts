// Agency client finder blueprint pack: installs editable CRM stages, mail
// templates and Flow graphs into one workspace, then runs the outreach steps
// through the existing CRM, Module 3 mail and proactivity systems.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeFileAtomic } from "./atomic.ts";
import { CrmError, crmWorkspaceId, type CrmManager } from "./crm.ts";
import type {
  CrmActor,
  CrmCompany,
  CrmContact,
  CrmDeal,
  CrmEmailTemplate,
  CrmPipeline,
} from "../shared/crm.ts";
import {
  CLIENT_FINDER_CLOSE_OUT_REASON,
  CLIENT_FINDER_DRY_RUN_DEFAULT,
  CLIENT_FINDER_FOLLOW_UP_AFTER_DAYS,
  CLIENT_FINDER_PACK_ID,
  CLIENT_FINDER_PACK_NAME,
  CLIENT_FINDER_PIPELINE_NAME,
  CLIENT_FINDER_STAGES,
  CLIENT_FINDER_TEMPLATES,
  CLIENT_FINDER_TOUCH_LIMIT,
  clientFinderBlueprintCatalog,
  clientFinderFlowBlueprints,
  defaultClientFinderDailySummary,
  formatClientFinderSummary,
  normalizeClientFinderLead,
  validateClientFinderSummaryPatch,
  type ClientFinderDailySummarySettings,
  type ClientFinderFlowKey,
  type ClientFinderLeadSource,
  type ClientFinderStageKey,
  type ClientFinderTemplateKey,
} from "../shared/client-finder.ts";
import { localDayKey, type ProactivityAction } from "../shared/proactivity.ts";
import type { ProactivityManager } from "./proactivity.ts";
import type { WorkflowManager } from "./workflows/runner.ts";
import type { Workflow } from "../shared/workflows.ts";

const DAY_MS = 86_400_000;
const SYSTEM_ACTOR: CrmActor = {
  id: "owner",
  role: "owner",
  kind: "person",
  name: "Owner",
};

export class ClientFinderError extends Error {
  readonly status: number;
  readonly errors?: Record<string, string>;
  constructor(
    status: number,
    message: string,
    errors?: Record<string, string>,
  ) {
    super(message);
    this.name = "ClientFinderError";
    this.status = status;
    this.errors = errors;
  }
}

export interface ClientFinderTouch {
  key: Exclude<ClientFinderTemplateKey, "closeOut" | "meetingConfirmation">;
  templateId: string;
  eventId: string;
  subject: string;
  sentAt: number;
}

export interface ClientFinderLeadState {
  dealId: string;
  foundAt: number;
  sourceUrl: string;
  method: ClientFinderLeadSource;
  touches: ClientFinderTouch[];
  repliedAt?: number;
  bookedAt?: number;
  closedOutAt?: number;
  confirmationSentFor?: number;
}

export interface ClientFinderState {
  version: 1;
  workspaceId: string;
  installedAt: number;
  installedBy: string;
  dryRun: boolean;
  followUpAfterDays: number;
  touchLimit: number;
  pipelineId: string;
  stageIds: Record<ClientFinderStageKey, string>;
  templateIds: Record<ClientFinderTemplateKey, string>;
  flowIds: Record<ClientFinderFlowKey, string>;
  dailySummary: ClientFinderDailySummarySettings & {
    lastDeliveredDay?: string;
  };
  leads: Record<string, ClientFinderLeadState>;
  preview: ClientFinderPreview | null;
}

export interface ClientFinderPreviewItem {
  dealId: string;
  title: string;
  companyName: string;
  contactName: string;
  email: string;
  fitNote: string;
  sourceUrl: string;
  method: ClientFinderLeadSource;
  stageId: string;
  stageName: string;
  touches: number;
  action: "send_audit" | "send_followUp1" | "send_followUp2" | "close_out";
  templateKey: ClientFinderTemplateKey | null;
  templateName: string;
  subject: string;
  text: string;
  due: boolean;
  dueAt: number | null;
  ready: boolean;
  issue: string;
}

export interface ClientFinderPreview {
  generatedAt: number;
  dryRun: boolean;
  leads: ClientFinderPreviewItem[];
  mails: ClientFinderPreviewItem[];
}

export interface ClientFinderRunResult {
  dryRun: boolean;
  sent: number;
  closedOut: number;
  results: Array<Record<string, unknown>>;
  preview?: ClientFinderPreview;
}

export interface ClientFinderInstallResult {
  state: ClientFinderState;
  alreadyInstalled: boolean;
  pipeline: CrmPipeline;
  templates: CrmEmailTemplate[];
  flows: Workflow[];
}

export interface ClientFinderDailySummaryResult {
  day: string;
  found: number;
  emailed: number;
  replied: number;
  booked: number;
  closedOut: number;
  text: string;
  generatedAt: number;
}

export interface ClientFinderManagerOptions {
  file: string;
  crm(): CrmManager | null;
  workflows(): WorkflowManager | null;
  crmEnabled(): boolean;
  proactivity?(): ProactivityManager | null;
  now?: () => number;
  timeZone?: () => string | undefined;
}

interface PackDetail {
  deal: CrmDeal;
  contact: CrmContact | null;
  company: CrmCompany | null;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function isAdminActor(actor: CrmActor): boolean {
  return (
    actor.kind === "person" &&
    (actor.role === "owner" || actor.role === "admin")
  );
}

function defaultState(
  workspaceId: string,
  actor: CrmActor,
  now: number,
  pipelineId: string,
  stageIds: Record<ClientFinderStageKey, string>,
  templateIds: Record<ClientFinderTemplateKey, string>,
  flowIds: Record<ClientFinderFlowKey, string>,
): ClientFinderState {
  return {
    version: 1,
    workspaceId,
    installedAt: now,
    installedBy: actor.id,
    dryRun: CLIENT_FINDER_DRY_RUN_DEFAULT,
    followUpAfterDays: CLIENT_FINDER_FOLLOW_UP_AFTER_DAYS,
    touchLimit: CLIENT_FINDER_TOUCH_LIMIT,
    pipelineId,
    stageIds,
    templateIds,
    flowIds,
    dailySummary: defaultClientFinderDailySummary(),
    leads: {},
    preview: null,
  };
}

function loadStateFile(file: string): Record<string, ClientFinderState> {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as {
      workspaces?: unknown;
    };
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !parsed.workspaces ||
      typeof parsed.workspaces !== "object" ||
      Array.isArray(parsed.workspaces)
    )
      return {};
    const workspaces: Record<string, ClientFinderState> = {};
    for (const [workspaceId, value] of Object.entries(
      parsed.workspaces as Record<string, unknown>,
    )) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const raw = value as Partial<ClientFinderState>;
      if (
        raw.version !== 1 ||
        typeof raw.pipelineId !== "string" ||
        !raw.stageIds ||
        !raw.templateIds ||
        !raw.flowIds
      )
        continue;
      workspaces[workspaceId] = {
        ...raw,
        workspaceId,
        dryRun: raw.dryRun !== false,
        followUpAfterDays:
          typeof raw.followUpAfterDays === "number" &&
          raw.followUpAfterDays >= 1
            ? raw.followUpAfterDays
            : CLIENT_FINDER_FOLLOW_UP_AFTER_DAYS,
        touchLimit: CLIENT_FINDER_TOUCH_LIMIT,
        dailySummary: {
          ...defaultClientFinderDailySummary(),
          ...(raw.dailySummary ?? {}),
        },
        leads: raw.leads && typeof raw.leads === "object" ? raw.leads : {},
        preview: raw.preview ?? null,
      } as ClientFinderState;
    }
    return workspaces;
  } catch {
    return {};
  }
}

function localClock(now: number, timeZone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      ...(timeZone ? { timeZone } : {}),
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(now));
  } catch {
    return new Date(now).toISOString().slice(11, 16);
  }
}

function sameLocalDay(
  at: number | undefined,
  now: number,
  timeZone: string | undefined,
): boolean {
  if (!at) return false;
  return localDayKey(at, timeZone) === localDayKey(now, timeZone);
}

function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

export class ClientFinderManager {
  private readonly options: ClientFinderManagerOptions;
  private readonly now: () => number;
  private workspaces: Record<string, ClientFinderState>;

  constructor(options: ClientFinderManagerOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.workspaces = loadStateFile(options.file);
  }

  private save(): void {
    mkdirSync(dirname(this.options.file), { recursive: true });
    writeFileAtomic(
      this.options.file,
      JSON.stringify({ version: 1, workspaces: this.workspaces }),
      { mode: 0o600 },
    );
  }

  private requireGate(): CrmManager {
    if (!this.options.crmEnabled()) {
      throw new ClientFinderError(
        403,
        "The paid CRM add-on is off. Turn it on to use the Agency client finder pack.",
      );
    }
    const crm = this.options.crm();
    if (!crm)
      throw new ClientFinderError(
        503,
        "The CRM is not available on this engine.",
      );
    return crm;
  }

  private requireState(workspaceId: string): ClientFinderState {
    const state = this.workspaces[workspaceId];
    if (!state)
      throw new ClientFinderError(
        409,
        "Install the Agency client finder pack in this workspace first.",
      );
    return state;
  }

  catalog() {
    return [clientFinderBlueprintCatalog()];
  }

  getState(workspaceId: string): ClientFinderState | null {
    const key = crmWorkspaceId(workspaceId);
    const state = this.workspaces[key];
    return state ? clone(state) : null;
  }

  listInstalledWorkspaces(): string[] {
    return Object.keys(this.workspaces);
  }

  private packDetails(
    crm: CrmManager,
    workspaceId: string,
    state: ClientFinderState,
  ): PackDetail[] {
    const pipeline = crm
      .listPipelines(workspaceId)
      .find((item) => item.id === state.pipelineId);
    if (!pipeline)
      throw new ClientFinderError(
        409,
        "The Agency clients pipeline was removed. Reinstall the pack or restore the pipeline.",
      );
    const out: PackDetail[] = [];
    let page = 1;
    for (let guard = 0; guard < 100; guard += 1) {
      const list = crm.listDeals(workspaceId, {
        pipelineId: state.pipelineId,
        page,
        limit: 100,
      });
      for (const deal of list.items) {
        const detail = crm.getDeal(workspaceId, deal.id);
        out.push({
          deal: detail.deal,
          contact: detail.contact,
          company: detail.company,
        });
      }
      if (!list.hasMore) break;
      page += 1;
    }
    return out;
  }

  private ensureLeadState(
    state: ClientFinderState,
    detail: PackDetail,
  ): ClientFinderLeadState {
    let entry = state.leads[detail.deal.id];
    if (!entry) {
      entry = {
        dealId: detail.deal.id,
        foundAt: detail.deal.createdAt,
        sourceUrl: "",
        method: "manual",
        touches: [],
      };
      state.leads[detail.deal.id] = entry;
    }
    entry.touches = Array.isArray(entry.touches) ? entry.touches : [];
    return entry;
  }

  private syncLeadStates(
    state: ClientFinderState,
    details: readonly PackDetail[],
  ): boolean {
    let changed = false;
    for (const detail of details) {
      const entry = this.ensureLeadState(state, detail);
      const deal = detail.deal;
      if (deal.stageId === state.stageIds.replied && !entry.repliedAt) {
        entry.repliedAt = deal.stageEnteredAt;
        changed = true;
      }
      if (deal.stageId === state.stageIds.meetingBooked && !entry.bookedAt) {
        entry.bookedAt = deal.stageEnteredAt;
        changed = true;
      }
      if (
        deal.outcome === "lost" &&
        deal.wonLostReason === CLIENT_FINDER_CLOSE_OUT_REASON &&
        !entry.closedOutAt
      ) {
        entry.closedOutAt = deal.closedAt ?? deal.stageEnteredAt;
        changed = true;
      }
    }
    return changed;
  }

  private stageName(pipeline: CrmPipeline, stageId: string): string {
    return pipeline.stages.find((stage) => stage.id === stageId)?.name ?? "";
  }

  private terminalStage(state: ClientFinderState, deal: CrmDeal): boolean {
    return (
      Boolean(deal.outcome) ||
      deal.stageId === state.stageIds.replied ||
      deal.stageId === state.stageIds.meetingBooked ||
      deal.stageId === state.stageIds.won ||
      deal.stageId === state.stageIds.lost
    );
  }

  // ---------------------------------------------------------------- install

  install(
    workspaceIdInput: string,
    actor: CrmActor,
  ): ClientFinderInstallResult {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    if (!isAdminActor(actor))
      throw new ClientFinderError(
        403,
        "Only the owner or an admin can install the Agency client finder pack.",
      );
    const crm = this.requireGate();
    const existing = this.workspaces[workspaceId];
    if (existing) {
      const pipeline = crm
        .listPipelines(workspaceId)
        .find((item) => item.id === existing.pipelineId);
      if (!pipeline)
        throw new ClientFinderError(
          409,
          "The pack is installed but its pipeline is missing.",
        );
      const templates = Object.values(existing.templateIds).map((id) =>
        crm.getTemplate(workspaceId, id, actor),
      );
      const manager = this.options.workflows();
      if (!manager)
        throw new ClientFinderError(503, "Flows are not available yet.");
      const flows = Object.values(existing.flowIds)
        .map((id) => manager.get(id))
        .filter((flow): flow is Workflow => Boolean(flow));
      return {
        state: clone(existing),
        alreadyInstalled: true,
        pipeline,
        templates,
        flows,
      };
    }
    const manager = this.options.workflows();
    if (!manager)
      throw new ClientFinderError(503, "Flows are not available yet.");
    const at = this.now();
    const created = crm.createPipeline(
      workspaceId,
      { name: CLIENT_FINDER_PIPELINE_NAME, rottenDays: 14 },
      actor,
    );
    const pipelineId = created.id;
    const latest = () => {
      const found = crm
        .listPipelines(workspaceId)
        .find((item) => item.id === pipelineId);
      if (!found)
        throw new ClientFinderError(
          500,
          "The Agency clients pipeline could not be read back.",
        );
      return found;
    };
    let pipeline = latest();
    const stageByName = (name: string) =>
      pipeline.stages.find((stage) => stage.name === name);
    const researched = stageByName("Qualified");
    const audited = stageByName("Proposal");
    if (
      !stageByName("New") ||
      !stageByName("Contacted") ||
      !researched ||
      !audited ||
      !stageByName("Won") ||
      !stageByName("Lost")
    ) {
      throw new ClientFinderError(
        500,
        "The new pipeline did not have the default stages.",
      );
    }
    crm.renameStage(workspaceId, researched.id, "Researched", actor);
    crm.renameStage(workspaceId, audited.id, "Audited", actor);
    crm.addStage(workspaceId, pipelineId, "Replied", actor);
    crm.addStage(workspaceId, pipelineId, "Meeting booked", actor);
    pipeline = latest();
    const byName = new Map(pipeline.stages.map((stage) => [stage.name, stage]));
    const ordered = CLIENT_FINDER_STAGES.map((stage) => {
      const found = byName.get(stage.name);
      if (!found)
        throw new ClientFinderError(
          500,
          `The ${stage.name} stage could not be created.`,
        );
      return found;
    });
    pipeline = crm.reorderStages(
      workspaceId,
      pipelineId,
      ordered.map((stage) => stage.id),
      actor,
    );
    const stageIds = {} as Record<ClientFinderStageKey, string>;
    for (const stage of CLIENT_FINDER_STAGES) {
      const found = pipeline.stages.find((item) => item.name === stage.name);
      if (!found)
        throw new ClientFinderError(500, `The ${stage.name} stage is missing.`);
      stageIds[stage.key] = found.id;
    }
    pipeline = crm.updatePipeline(
      workspaceId,
      pipelineId,
      { replyStageId: stageIds.replied },
      actor,
    );
    const templates: CrmEmailTemplate[] = [];
    const templateIds = {} as Record<ClientFinderTemplateKey, string>;
    for (const blueprint of CLIENT_FINDER_TEMPLATES) {
      const template = crm.saveTemplate(
        workspaceId,
        null,
        {
          name: blueprint.name,
          subject: blueprint.subject,
          body: blueprint.body,
          category: blueprint.category,
          active: true,
          isDefault: false,
          ownerId: actor.id,
          tags: blueprint.tags,
        },
        actor,
      );
      templates.push(template);
      templateIds[blueprint.key] = template.id;
    }
    const flows: Workflow[] = [];
    const flowIds = {} as Record<ClientFinderFlowKey, string>;
    for (const blueprint of clientFinderFlowBlueprints(
      pipelineId,
      CLIENT_FINDER_FOLLOW_UP_AFTER_DAYS,
    )) {
      const existingFlow = manager
        .list()
        .find(
          (flow) =>
            flow.workspaceId === workspaceId && flow.name === blueprint.name,
        );
      if (existingFlow) {
        flowIds[blueprint.key] = existingFlow.id;
        flows.push(existingFlow);
        continue;
      }
      const edges: Array<{ id: string; source: string; target: string }> = [];
      const list: Array<Record<string, unknown>> = [
        {
          id: "start",
          type: "start",
          name: "Start",
          position: { x: 60, y: 100 },
          config: blueprint.trigger ? { trigger: blueprint.trigger } : {},
        },
      ];
      blueprint.prompts.forEach((prompt, index) => {
        list.push({
          id: prompt.id,
          type: "ask_bestie",
          name: prompt.name,
          position: { x: 300 + index * 260, y: 100 },
          config: { prompt: prompt.prompt },
        });
      });
      const lastPrompt = blueprint.prompts[blueprint.prompts.length - 1];
      list.push({
        id: "output",
        type: "output",
        name: "Output",
        position: { x: 300 + blueprint.prompts.length * 260, y: 100 },
        config: {
          value: [{ from: lastPrompt?.id ?? "start", path: "text" }, "Done."],
        },
      });
      const chain = [
        "start",
        ...blueprint.prompts.map((prompt) => prompt.id),
        "output",
      ];
      for (let index = 0; index < chain.length - 1; index += 1) {
        const source = chain[index];
        const target = chain[index + 1];
        if (!source || !target) continue;
        edges.push({
          id: `e-${source}-${target}`.slice(0, 90),
          source,
          target,
        });
      }
      const flow = manager.create({
        workspaceId,
        name: blueprint.name,
        description: blueprint.description,
        nodes: list,
        edges,
      });
      flows.push(flow);
      flowIds[blueprint.key] = flow.id;
    }
    const state = defaultState(
      workspaceId,
      actor,
      at,
      pipelineId,
      stageIds,
      templateIds,
      flowIds,
    );
    this.workspaces[workspaceId] = state;
    this.save();
    return {
      state: clone(state),
      alreadyInstalled: false,
      pipeline,
      templates,
      flows,
    };
  }

  // ---------------------------------------------------------------- settings

  updateSettings(
    workspaceIdInput: string,
    actor: CrmActor,
    patch: Record<string, unknown>,
  ): ClientFinderState {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    if (!isAdminActor(actor))
      throw new ClientFinderError(
        403,
        "Only the owner or an admin can change the Agency client finder pack.",
      );
    this.requireGate();
    const state = this.requireState(workspaceId);
    if (patch.dryRun !== undefined) {
      if (typeof patch.dryRun !== "boolean") {
        throw new ClientFinderError(400, "dryRun must be true or false.", {
          dryRun: "Use true or false.",
        });
      }
      state.dryRun = patch.dryRun;
    }
    if (patch.followUpAfterDays !== undefined) {
      if (
        typeof patch.followUpAfterDays !== "number" ||
        !Number.isInteger(patch.followUpAfterDays) ||
        patch.followUpAfterDays < 1 ||
        patch.followUpAfterDays > 30
      ) {
        throw new ClientFinderError(
          400,
          "followUpAfterDays must be a whole number from 1 to 30.",
          { followUpAfterDays: "Use 1 to 30 days." },
        );
      }
      state.followUpAfterDays = patch.followUpAfterDays;
    }
    if (patch.dailySummary !== undefined) {
      const checked = validateClientFinderSummaryPatch(patch.dailySummary);
      if (!checked.ok)
        throw new ClientFinderError(400, checked.error, checked.errors);
      state.dailySummary = { ...state.dailySummary, ...checked.value };
    }
    state.dailySummary = {
      ...defaultClientFinderDailySummary(),
      ...state.dailySummary,
    };
    this.save();
    return clone(state);
  }

  // ---------------------------------------------------------------- leads

  addLead(workspaceIdInput: string, actor: CrmActor, rawLead: unknown) {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    const crm = this.requireGate();
    const state = this.requireState(workspaceId);
    const checked = normalizeClientFinderLead(rawLead);
    if (!checked.ok)
      throw new ClientFinderError(
        400,
        checked.error,
        Object.fromEntries(
          checked.errors.map((entry) => [entry.field, entry.message]),
        ),
      );
    const lead = checked.value;
    const pipeline = crm
      .listPipelines(workspaceId)
      .find((item) => item.id === state.pipelineId);
    if (!pipeline)
      throw new ClientFinderError(
        409,
        "The Agency clients pipeline was removed.",
      );
    const stageId = state.stageIds.audited;
    if (!pipeline.stages.some((stage) => stage.id === stageId))
      throw new ClientFinderError(
        409,
        "The Audited stage was removed from the Agency clients pipeline.",
      );
    const domain = lead.website
      ? (lead.website
          .replace(/^https?:\/\//i, "")
          .replace(/^www\./i, "")
          .split(/[/?#]/)[0] ?? "")
      : "";
    let company: CrmCompany;
    try {
      company = crm.saveCompany(
        workspaceId,
        null,
        {
          name: lead.companyName,
          ...(lead.website ? { website: lead.website } : {}),
          ...(domain ? { domain } : {}),
          description: lead.fitNote,
          tags: ["agency-client-finder"],
        },
        actor,
        { source: lead.source },
      );
    } catch (error) {
      if (!(error instanceof CrmError) || error.status !== 409) throw error;
      const existing = crm.listCompanies(workspaceId, {
        q: lead.companyName,
        limit: 100,
        page: 1,
      }).items[0];
      if (!existing) throw error;
      company = existing;
    }
    const contact = crm.saveContact(
      workspaceId,
      null,
      {
        name: lead.contactName,
        email: lead.email,
        ...(lead.title ? { title: lead.title } : {}),
        companyId: company.id,
        status: "lead",
        description: lead.fitNote,
        tags: ["agency-client-finder"],
      },
      actor,
      { source: lead.source },
    );
    const deal = crm.saveDeal(
      workspaceId,
      null,
      {
        title: `${lead.companyName} website audit`,
        pipelineId: state.pipelineId,
        stageId,
        contactId: contact.id,
        companyId: company.id,
        description: lead.fitNote,
        leadType: "lead",
        source: lead.source,
        tags: ["agency-client-finder", lead.source],
      },
      actor,
      { source: lead.source },
    );
    const entry: ClientFinderLeadState = {
      dealId: deal.id,
      foundAt: deal.createdAt,
      sourceUrl: lead.sourceUrl,
      method: lead.source,
      touches: [],
    };
    state.leads[deal.id] = entry;
    this.save();
    return { lead: deal, contact, company, state: clone(state) };
  }

  // ---------------------------------------------------------------- preview and outreach

  previewOutreach(
    workspaceIdInput: string,
    actor: CrmActor,
    options: { now?: number; leadIds?: readonly string[] } = {},
  ): ClientFinderPreview {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    const crm = this.requireGate();
    const state = this.requireState(workspaceId);
    crm.requirePermission(workspaceId, actor, "leads.view");
    const now = options.now ?? this.now();
    const pipeline = crm
      .listPipelines(workspaceId)
      .find((item) => item.id === state.pipelineId);
    if (!pipeline)
      throw new ClientFinderError(
        409,
        "The Agency clients pipeline was removed.",
      );
    const details = this.packDetails(crm, workspaceId, state);
    this.syncLeadStates(state, details);
    const wanted = options.leadIds?.length ? new Set(options.leadIds) : null;
    const items: ClientFinderPreviewItem[] = [];
    for (const detail of details) {
      const deal = detail.deal;
      if (wanted && !wanted.has(deal.id)) continue;
      if (this.terminalStage(state, deal)) continue;
      const entry = this.ensureLeadState(state, detail);
      const touches = entry.touches.length;
      const contactName = detail.contact?.name ?? "";
      const email = detail.contact?.email ?? "";
      const contact = detail.contact;
      const fitNote = deal.description.trim();
      const ready =
        Boolean(contact) && validEmail(email) && fitNote.length >= 8;
      const issue =
        !contact || !validEmail(email)
          ? "Needs a real public contact email."
          : fitNote.length < 8
            ? "Needs a short fit note."
            : "";
      let templateKey: ClientFinderTemplateKey | null = null;
      let action: ClientFinderPreviewItem["action"] = "close_out";
      if (touches === 0) {
        templateKey = "audit";
        action = "send_audit";
      } else if (touches === 1) {
        templateKey = "followUp1";
        action = "send_followUp1";
      } else if (touches === 2) {
        templateKey = "followUp2";
        action = "send_followUp2";
      }
      const template = templateKey
        ? (CLIENT_FINDER_TEMPLATES.find((item) => item.key === templateKey) ??
          null)
        : null;
      let subject = "";
      let text = "";
      if (templateKey && ready) {
        const rendered = crm.previewTemplate(
          workspaceId,
          {
            templateId: state.templateIds[templateKey],
            dealId: deal.id,
            ...(deal.contactId ? { contactId: deal.contactId } : {}),
            ...(deal.companyId ? { companyId: deal.companyId } : {}),
          },
          actor,
        );
        subject = rendered.subject;
        text = rendered.body;
      }
      const lastTouch = entry.touches[entry.touches.length - 1];
      const dueAt =
        touches === 0 || !lastTouch
          ? null
          : lastTouch.sentAt + state.followUpAfterDays * DAY_MS;
      const due = touches === 0 ? true : dueAt !== null ? now >= dueAt : true;
      items.push({
        dealId: deal.id,
        title: deal.title,
        companyName: detail.company?.name ?? "",
        contactName,
        email,
        fitNote,
        sourceUrl: entry.sourceUrl,
        method: entry.method,
        stageId: deal.stageId,
        stageName: this.stageName(pipeline, deal.stageId),
        touches,
        action,
        templateKey,
        templateName: template?.name ?? "",
        subject,
        text,
        due,
        dueAt,
        ready,
        issue,
      });
    }
    const preview: ClientFinderPreview = {
      generatedAt: now,
      dryRun: state.dryRun,
      leads: items,
      mails: items.filter((item) => item.templateKey !== null && item.ready),
    };
    state.preview = preview;
    this.save();
    return preview;
  }

  private closeOutLead(
    crm: CrmManager,
    workspaceId: string,
    actor: CrmActor,
    state: ClientFinderState,
    detail: PackDetail,
    entry: ClientFinderLeadState,
    now: number,
  ): CrmDeal {
    const deal = detail.deal;
    let moved = deal;
    if (
      deal.stageId !== state.stageIds.lost ||
      deal.outcome !== "lost" ||
      deal.wonLostReason !== CLIENT_FINDER_CLOSE_OUT_REASON
    ) {
      moved = crm.moveDealStage(
        workspaceId,
        deal.id,
        {
          stageId: state.stageIds.lost,
          wonLostReason: CLIENT_FINDER_CLOSE_OUT_REASON,
        },
        actor,
      );
    }
    entry.closedOutAt ??= now;
    state.preview = null;
    this.save();
    return moved;
  }

  async runOutreach(
    workspaceIdInput: string,
    actor: CrmActor,
    options: { now?: number; leadIds?: readonly string[] } = {},
  ): Promise<ClientFinderRunResult> {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    const crm = this.requireGate();
    const state = this.requireState(workspaceId);
    const now = options.now ?? this.now();
    if (state.dryRun) {
      const preview = this.previewOutreach(workspaceId, actor, {
        now,
        ...(options.leadIds ? { leadIds: options.leadIds } : {}),
      });
      return { dryRun: true, sent: 0, closedOut: 0, results: [], preview };
    }
    crm.requirePermission(workspaceId, actor, "leads.view");
    const mailStatus = crm.mailAccountStatus(workspaceId, actor);
    const account = mailStatus.accounts[0];
    if (!mailStatus.connected || !account) {
      throw new ClientFinderError(
        503,
        "Connect a mailbox in CRM mail before sending outreach.",
      );
    }
    const pipeline = crm
      .listPipelines(workspaceId)
      .find((item) => item.id === state.pipelineId);
    if (!pipeline)
      throw new ClientFinderError(
        409,
        "The Agency clients pipeline was removed.",
      );
    const details = this.packDetails(crm, workspaceId, state);
    this.syncLeadStates(state, details);
    const wanted = options.leadIds?.length ? new Set(options.leadIds) : null;
    const results: Array<Record<string, unknown>> = [];
    let sentCount = 0;
    let closedCount = 0;
    for (const detail of details) {
      const deal = detail.deal;
      if (wanted && !wanted.has(deal.id)) continue;
      const entry = this.ensureLeadState(state, detail);
      if (deal.stageId === state.stageIds.replied || entry.repliedAt) {
        results.push({
          dealId: deal.id,
          status: "skipped",
          reason: "reply_stops_follow_ups",
        });
        continue;
      }
      if (deal.stageId === state.stageIds.meetingBooked) {
        results.push({
          dealId: deal.id,
          status: "skipped",
          reason: "meeting_booked",
        });
        continue;
      }
      if (
        deal.stageId === state.stageIds.won ||
        deal.stageId === state.stageIds.lost ||
        deal.outcome
      ) {
        results.push({ dealId: deal.id, status: "skipped", reason: "closed" });
        continue;
      }
      const fitNote = deal.description.trim();
      const contact = detail.contact;
      if (!contact || !validEmail(contact.email) || fitNote.length < 8) {
        results.push({
          dealId: deal.id,
          status: "skipped",
          reason: "needs real contact email and fit note",
        });
        continue;
      }
      const touches = entry.touches.length;
      if (touches >= CLIENT_FINDER_TOUCH_LIMIT) {
        const closed = this.closeOutLead(
          crm,
          workspaceId,
          actor,
          state,
          detail,
          entry,
          now,
        );
        closedCount += 1;
        results.push({
          dealId: deal.id,
          status: "closed_out",
          reason: CLIENT_FINDER_CLOSE_OUT_REASON,
          touches,
          deal: closed,
        });
        continue;
      }
      const templateKey =
        touches === 0 ? "audit" : touches === 1 ? "followUp1" : "followUp2";
      const lastTouch = entry.touches[entry.touches.length - 1];
      if (lastTouch) {
        const dueAt = lastTouch.sentAt + state.followUpAfterDays * DAY_MS;
        if (now < dueAt) {
          results.push({
            dealId: deal.id,
            status: "skipped",
            reason: "follow_up_not_due",
            dueAt,
            touches,
          });
          continue;
        }
      }
      let sent: Awaited<ReturnType<CrmManager["approveMailSend"]>>;
      try {
        const event = await crm.composeMail(
          workspaceId,
          {
            account,
            templateId: state.templateIds[templateKey],
            dealId: deal.id,
            ...(deal.contactId ? { contactId: deal.contactId } : {}),
            ...(deal.companyId ? { companyId: deal.companyId } : {}),
          },
          actor,
        );
        sent = await crm.approveMailSend(workspaceId, event.id, actor);
      } catch (error) {
        results.push({
          dealId: deal.id,
          status: "failed",
          reason:
            error instanceof Error
              ? error.message
              : "The mail could not be sent.",
          touches,
        });
        continue;
      }
      if (sent.status !== "sent") {
        results.push({
          dealId: deal.id,
          status: "failed",
          reason: sent.error || "The mail server did not accept the message.",
          touches,
        });
        continue;
      }
      sentCount += 1;
      entry.touches.push({
        key: templateKey,
        templateId: state.templateIds[templateKey],
        eventId: sent.id,
        subject: sent.subject,
        sentAt: now,
      });
      const nextTouches = entry.touches.length;
      let movedDeal = deal;
      if (touches === 0) {
        movedDeal = crm.moveDealStage(
          workspaceId,
          deal.id,
          { stageId: state.stageIds.contacted },
          actor,
        );
      }
      if (nextTouches >= CLIENT_FINDER_TOUCH_LIMIT) {
        movedDeal = this.closeOutLead(
          crm,
          workspaceId,
          actor,
          state,
          { ...detail, deal: movedDeal },
          entry,
          now,
        );
        closedCount += 1;
        results.push({
          dealId: deal.id,
          status: "closed_out",
          action: "close_out",
          templateKey,
          subject: sent.subject,
          touches: nextTouches,
          reason: CLIENT_FINDER_CLOSE_OUT_REASON,
          deal: movedDeal,
        });
      } else {
        results.push({
          dealId: deal.id,
          status: "sent",
          action: templateKey,
          templateKey,
          subject: sent.subject,
          touches: nextTouches,
          deal: movedDeal,
        });
      }
      state.preview = null;
      this.save();
    }
    this.save();
    return { dryRun: false, sent: sentCount, closedOut: closedCount, results };
  }

  // ---------------------------------------------------------------- reply, booking and confirmation

  markReplied(
    workspaceIdInput: string,
    actor: CrmActor,
    dealId: string,
    options: { now?: number } = {},
  ): CrmDeal {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    const crm = this.requireGate();
    const state = this.requireState(workspaceId);
    const now = options.now ?? this.now();
    const detail = crm.getDeal(workspaceId, dealId);
    if (detail.deal.pipelineId !== state.pipelineId)
      throw new ClientFinderError(
        404,
        "Lead not found in the Agency clients pipeline.",
      );
    crm.requirePermission(workspaceId, actor, "leads.edit");
    let moved = detail.deal;
    if (moved.stageId !== state.stageIds.replied) {
      moved = crm.moveDealStage(
        workspaceId,
        dealId,
        { stageId: state.stageIds.replied },
        actor,
      );
    }
    const entry = this.ensureLeadState(state, detail);
    entry.repliedAt ??= now;
    state.preview = null;
    this.save();
    return moved;
  }

  private async sendMeetingConfirmation(
    workspaceId: string,
    actor: CrmActor,
    dealId: string,
    crm: CrmManager,
    state: ClientFinderState,
    detail: PackDetail,
  ): Promise<Record<string, unknown>> {
    const deal = detail.deal;
    if (deal.stageId !== state.stageIds.meetingBooked) {
      throw new ClientFinderError(
        409,
        "Move the lead to Meeting booked before sending the confirmation.",
      );
    }
    const entry = this.ensureLeadState(state, detail);
    if (entry.confirmationSentFor === deal.stageEnteredAt) {
      return { sent: false, reason: "already_sent", dealId };
    }
    if (!detail.contact || !validEmail(detail.contact.email)) {
      return { sent: false, reason: "needs real contact email", dealId };
    }
    const rendered = crm.previewTemplate(
      workspaceId,
      {
        templateId: state.templateIds.meetingConfirmation,
        dealId,
        ...(deal.contactId ? { contactId: deal.contactId } : {}),
        ...(deal.companyId ? { companyId: deal.companyId } : {}),
      },
      actor,
    );
    const to = detail.contact.email;
    if (state.dryRun) {
      return {
        dryRun: true,
        sent: false,
        dealId,
        to,
        subject: rendered.subject,
        text: rendered.body,
        templateKey: "meetingConfirmation",
      };
    }
    const status = crm.mailAccountStatus(workspaceId, actor);
    const account = status.accounts[0];
    if (!status.connected || !account)
      return { sent: false, reason: "mail is not connected", dealId };
    const event = await crm.composeMail(
      workspaceId,
      {
        account,
        templateId: state.templateIds.meetingConfirmation,
        dealId,
        ...(deal.contactId ? { contactId: deal.contactId } : {}),
        ...(deal.companyId ? { companyId: deal.companyId } : {}),
      },
      actor,
    );
    const sent = await crm.approveMailSend(workspaceId, event.id, actor);
    if (sent.status !== "sent")
      return {
        sent: false,
        reason: sent.error || "The mail server did not accept the message.",
        dealId,
      };
    entry.confirmationSentFor = deal.stageEnteredAt;
    this.save();
    return {
      dryRun: false,
      sent: true,
      dealId,
      to,
      subject: sent.subject,
      text: sent.text,
      templateKey: "meetingConfirmation",
    };
  }

  async markBooked(
    workspaceIdInput: string,
    actor: CrmActor,
    dealId: string,
    options: { now?: number } = {},
  ): Promise<{ deal: CrmDeal; confirmation: Record<string, unknown> }> {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    const crm = this.requireGate();
    const state = this.requireState(workspaceId);
    const now = options.now ?? this.now();
    const detail = crm.getDeal(workspaceId, dealId);
    if (detail.deal.pipelineId !== state.pipelineId)
      throw new ClientFinderError(
        404,
        "Lead not found in the Agency clients pipeline.",
      );
    crm.requirePermission(workspaceId, actor, "leads.edit");
    let moved = detail.deal;
    if (moved.stageId !== state.stageIds.meetingBooked) {
      moved = crm.moveDealStage(
        workspaceId,
        dealId,
        { stageId: state.stageIds.meetingBooked },
        actor,
      );
    }
    const entry = this.ensureLeadState(state, detail);
    entry.bookedAt ??= now;
    state.preview = null;
    this.save();
    const nextDetail: PackDetail = { ...detail, deal: moved };
    const confirmation = await this.sendMeetingConfirmation(
      workspaceId,
      actor,
      dealId,
      crm,
      state,
      nextDetail,
    );
    return { deal: moved, confirmation };
  }

  async confirmPendingBookings(
    workspaceIdInput: string,
    actor: CrmActor,
  ): Promise<Array<Record<string, unknown>>> {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    const crm = this.requireGate();
    const state = this.requireState(workspaceId);
    const details = this.packDetails(crm, workspaceId, state);
    this.syncLeadStates(state, details);
    const out: Array<Record<string, unknown>> = [];
    for (const detail of details) {
      if (detail.deal.stageId !== state.stageIds.meetingBooked) continue;
      const entry = this.ensureLeadState(state, detail);
      if (entry.confirmationSentFor === detail.deal.stageEnteredAt) continue;
      try {
        out.push(
          await this.sendMeetingConfirmation(
            workspaceId,
            actor,
            detail.deal.id,
            crm,
            state,
            detail,
          ),
        );
      } catch (error) {
        out.push({
          dealId: detail.deal.id,
          sent: false,
          reason:
            error instanceof Error
              ? error.message
              : "The confirmation could not be sent.",
        });
      }
    }
    this.save();
    return out;
  }

  // ---------------------------------------------------------------- daily summary

  async dailySummary(
    workspaceIdInput: string,
    actor: CrmActor,
    options: { now?: number; timeZone?: string } = {},
  ): Promise<ClientFinderDailySummaryResult> {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    const crm = this.requireGate();
    const state = this.requireState(workspaceId);
    crm.requirePermission(workspaceId, actor, "leads.view");
    const now = options.now ?? this.now();
    const timeZone = options.timeZone ?? this.options.timeZone?.();
    const day = localDayKey(now, timeZone);
    const details = this.packDetails(crm, workspaceId, state);
    const changed = this.syncLeadStates(state, details);
    let found = 0;
    let emailed = 0;
    let replied = 0;
    let booked = 0;
    let closedOut = 0;
    for (const detail of details) {
      const entry = this.ensureLeadState(state, detail);
      if (sameLocalDay(detail.deal.createdAt, now, timeZone)) found += 1;
      if (
        entry.touches.some((touch) => sameLocalDay(touch.sentAt, now, timeZone))
      )
        emailed += 1;
      if (sameLocalDay(entry.repliedAt, now, timeZone)) replied += 1;
      if (sameLocalDay(entry.bookedAt, now, timeZone)) booked += 1;
      if (sameLocalDay(entry.closedOutAt, now, timeZone)) closedOut += 1;
    }
    if (changed) this.save();
    const counts = { day, found, emailed, replied, booked, closedOut };
    return {
      ...counts,
      text: formatClientFinderSummary(counts, state.dailySummary.template),
      generatedAt: now,
    };
  }

  async deliverDailySummary(
    workspaceIdInput: string,
    actor: CrmActor,
    options: { now?: number; timeZone?: string } = {},
  ): Promise<
    ClientFinderDailySummaryResult & {
      delivered: boolean;
      reason?: string;
      botId?: string;
      threadId?: string;
      action?: ProactivityAction;
    }
  > {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    this.requireGate();
    const state = this.requireState(workspaceId);
    if (!state.dailySummary.enabled) {
      const summary = await this.dailySummary(workspaceId, actor, options);
      return { ...summary, delivered: false, reason: "disabled" };
    }
    const summary = await this.dailySummary(workspaceId, actor, options);
    const now = options.now ?? this.now();
    const proactivity = this.options.proactivity?.();
    if (!proactivity)
      return {
        ...summary,
        delivered: false,
        reason: "proactivity-unavailable",
      };
    const userId = actor.kind === "person" ? actor.id : "owner";
    const key = `client-finder-summary:${workspaceId}:${summary.day}`;
    const delivered = proactivity.deliverWorkspaceSummary(
      workspaceId,
      userId,
      key,
      summary.text,
      now,
    );
    if (delivered.delivered) {
      state.dailySummary.lastDeliveredDay = summary.day;
      this.save();
    }
    return {
      ...summary,
      delivered: delivered.delivered,
      ...(delivered.reason ? { reason: delivered.reason } : {}),
      ...(delivered.botId ? { botId: delivered.botId } : {}),
      ...(delivered.threadId ? { threadId: delivered.threadId } : {}),
      ...(delivered.action ? { action: delivered.action } : {}),
    };
  }

  async maybeDeliverDailySummary(
    workspaceId: string,
    actor: CrmActor = SYSTEM_ACTOR,
    options: { now?: number; timeZone?: string } = {},
  ): Promise<
    | (ClientFinderDailySummaryResult & { delivered: boolean; reason?: string })
    | null
  > {
    const state = this.workspaces[workspaceId];
    if (!state?.dailySummary.enabled) return null;
    const now = options.now ?? this.now();
    const timeZone = options.timeZone ?? this.options.timeZone?.();
    const day = localDayKey(now, timeZone);
    if (state.dailySummary.lastDeliveredDay === day) return null;
    if (localClock(now, timeZone) < state.dailySummary.time) return null;
    return this.deliverDailySummary(workspaceId, actor, {
      ...options,
      now,
      ...(timeZone ? { timeZone } : {}),
    });
  }

  // ---------------------------------------------------------------- scheduled sweep

  async sweep(now = this.now()): Promise<Array<Record<string, unknown>>> {
    if (!this.options.crmEnabled()) return [];
    const out: Array<Record<string, unknown>> = [];
    for (const workspaceId of Object.keys(this.workspaces)) {
      const state = this.workspaces[workspaceId];
      if (!state) continue;
      try {
        if (!state.dryRun) {
          const run = await this.runOutreach(workspaceId, SYSTEM_ACTOR, {
            now,
          });
          out.push({ workspaceId, run });
          const confirmations = await this.confirmPendingBookings(
            workspaceId,
            SYSTEM_ACTOR,
          );
          if (confirmations.length) out.push({ workspaceId, confirmations });
        }
        const summary = await this.maybeDeliverDailySummary(
          workspaceId,
          SYSTEM_ACTOR,
          { now },
        );
        if (summary) out.push({ workspaceId, dailySummary: summary });
      } catch (error) {
        out.push({
          workspaceId,
          error:
            error instanceof Error
              ? error.message
              : "The Agency client finder sweep failed.",
        });
      }
    }
    return out;
  }
}

export { CLIENT_FINDER_PACK_ID, CLIENT_FINDER_PACK_NAME };
