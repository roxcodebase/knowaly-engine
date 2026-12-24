// Learning manager: one local-first store per engine organisation folder (learning.json).
// Workspace keys are ready to hold Supabase workspace ids later; the engine keeps no memory content table.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

import { writeFileAtomic } from "./atomic.ts";
import { DATA_DIR } from "./config.ts";
import {
  LEARNING_CONTEXT_MAX_BYTES,
  LEARNING_CONTEXT_MAX_ITEMS,
  LEARNING_CRM_SIGNALS,
  LEARNING_DEFAULT_WORKSPACE,
  LEARNING_MAX_ACTIVE,
  LEARNING_MAX_PROPOSED,
  LEARNING_SEARCH_MAX_ITEMS,
  LEARNING_USAGE_MAX,
  activeLearningMemories,
  buildLearningExport,
  coerceLearningStore,
  coerceLearningWorkspace,
  crmLearningSignals,
  containsLikelySecret,
  defaultLearningMasterEnabled,
  ensureLearningWorkspace,
  isLearningMasterEnabled,
  isLearningBrowseEnabled,
  isLearningWorkspaceId,
  learningFactKey,
  learningStats,
  legacyFactProposal,
  normalizeLearningSource,
  proposedLearningMemories,
  recordLearningUsage,
  sanitizeLearningText,
  scrubLearningUsage,
  searchLearningMemories,
  selectLearningMemories,
  validateLearningCrmSignals,
  validateLearningInput,
  validateLearningPatch,
  validateLearningSource,
  viewLearningWorkspace,
  type LearningActor,
  type LearningContextSelection,
  type LearningCrmSignals,
  type LearningExport,
  type LearningInput,
  type LearningMemory,
  type LearningPatch,
  type LearningSearchResult,
  type LearningSource,
  type LearningStore,
  type LearningUse,
  type LearningWorkspace,
} from "../shared/learning.ts";

export class LearningError extends Error {
  readonly status: number;
  readonly errors?: Record<string, string>;

  constructor(
    status: number,
    message: string,
    errors?: Record<string, string>,
  ) {
    super(message);
    this.name = "LearningError";
    this.status = status;
    this.errors = errors;
  }
}

export interface LegacyLearnedFact {
  id: string;
  text: string;
  botName?: string;
  at?: number;
}

export interface LearningManagerOptions {
  /** Defaults to learning.json in the engine's data folder. */
  file?: string;
  now?: () => number;
  /** Old profile-learned.json facts offered as pending proposals once. */
  oldFacts?: () => readonly LegacyLearnedFact[];
}

export interface LearningView {
  workspaceId: string;
  enabled: boolean;
  browseEnabled: boolean;
  crmSignals: LearningCrmSignals;
  memories: LearningMemory[];
  active: LearningMemory[];
  proposed: LearningMemory[];
  usage: LearningUse[];
  stats: ReturnType<typeof learningStats>;
  limits: {
    active: number;
    proposed: number;
    titleChars: number;
    textChars: number;
    contextItems: number;
    contextBytes: number;
    searchItems: number;
    usage: number;
  };
}

function cloneMemory(memory: LearningMemory): LearningMemory {
  return { ...memory, source: { ...memory.source } };
}

function cloneUse(use: LearningUse): LearningUse {
  return { ...use, memoryIds: [...use.memoryIds] };
}

function isAdmin(actor: LearningActor): boolean {
  return actor?.role === "owner" || actor?.role === "admin";
}

function requireActor(actor: LearningActor): LearningActor {
  if (
    !actor ||
    typeof actor.id !== "string" ||
    !actor.id.trim() ||
    !["owner", "admin", "member"].includes(actor.role)
  ) {
    throw new LearningError(403, "A person is required.");
  }
  return { id: actor.id.trim().slice(0, 128), role: actor.role };
}

function requireWorkspace(workspaceId: string): string {
  if (!isLearningWorkspaceId(workspaceId))
    throw new LearningError(400, "Workspace id is not valid.");
  return workspaceId;
}

function loadStore(file: string): LearningStore {
  try {
    return coerceLearningStore(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return coerceLearningStore(null);
  }
}

export class LearningManager {
  private readonly file: string;
  private readonly now: () => number;
  private readonly oldFacts?: () => readonly LegacyLearnedFact[];
  private store: LearningStore;

  constructor(options: LearningManagerOptions = {}) {
    this.file = options.file ?? join(DATA_DIR, "learning.json");
    this.now = options.now ?? Date.now;
    this.oldFacts = options.oldFacts;
    this.store = loadStore(this.file);
    if (this.oldFacts) this.importOldLearnedFacts(this.oldFacts());
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file, `${JSON.stringify(this.store, null, 2)}\n`, {
      mode: 0o600,
    });
  }

  /** Re-reads the file; useful after a restore or in tests. */
  reload(): void {
    this.store = loadStore(this.file);
  }

  rawStore(): LearningStore {
    return this.store;
  }

  workspace(workspaceId: string): LearningWorkspace {
    return ensureLearningWorkspace(this.store, requireWorkspace(workspaceId));
  }

  view(workspaceId: string): LearningWorkspace {
    return viewLearningWorkspace(this.store, requireWorkspace(workspaceId));
  }

  state(workspaceId: string): LearningView {
    const id = requireWorkspace(workspaceId);
    const workspace = this.view(id);
    const active = activeLearningMemories(workspace);
    const proposed = proposedLearningMemories(workspace);
    return {
      workspaceId: id,
      enabled: isLearningMasterEnabled(workspace),
      browseEnabled: isLearningBrowseEnabled(workspace),
      crmSignals: crmLearningSignals(workspace),
      memories: workspace.memories.map(cloneMemory),
      active: active.map(cloneMemory),
      proposed: proposed.map(cloneMemory),
      usage: workspace.usage.map(cloneUse),
      stats: learningStats(workspace),
      limits: {
        active: LEARNING_MAX_ACTIVE,
        proposed: LEARNING_MAX_PROPOSED,
        titleChars: 80,
        textChars: 500,
        contextItems: LEARNING_CONTEXT_MAX_ITEMS,
        contextBytes: LEARNING_CONTEXT_MAX_BYTES,
        searchItems: LEARNING_SEARCH_MAX_ITEMS,
        usage: LEARNING_USAGE_MAX,
      },
    };
  }

  setEnabled(
    workspaceId: string,
    enabled: boolean,
    actor: LearningActor,
  ): LearningView {
    const id = requireWorkspace(workspaceId);
    const who = requireActor(actor);
    if (!isAdmin(who))
      throw new LearningError(
        403,
        "Only an owner or admin can change the learning switch.",
      );
    if (typeof enabled !== "boolean")
      throw new LearningError(400, "enabled must be true or false.", {
        enabled: "Enabled must be true or false.",
      });
    const workspace = this.workspace(id);
    workspace.enabled = enabled;
    this.save();
    return this.state(id);
  }

  setBrowseEnabled(
    workspaceId: string,
    browseEnabled: boolean,
    actor: LearningActor,
  ): LearningView {
    const id = requireWorkspace(workspaceId);
    const who = requireActor(actor);
    if (!isAdmin(who))
      throw new LearningError(
        403,
        "Only an owner or admin can change the browse learning switch.",
      );
    if (typeof browseEnabled !== "boolean")
      throw new LearningError(400, "enabled must be true or false.", {
        enabled: "Enabled must be true or false.",
      });
    const workspace = this.workspace(id);
    workspace.browseEnabled = browseEnabled;
    this.save();
    return this.state(id);
  }

  setCrmSignals(
    workspaceId: string,
    raw: unknown,
    actor: LearningActor,
  ): LearningView {
    const id = requireWorkspace(workspaceId);
    const who = requireActor(actor);
    if (!isAdmin(who))
      throw new LearningError(
        403,
        "Only an owner or admin can change CRM learning signals.",
      );
    const workspace = this.workspace(id);
    const source =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : raw;
    const input =
      source && typeof source === "object" && !Array.isArray(source)
        ? "signals" in source
          ? (source as Record<string, unknown>).signals
          : Object.fromEntries(
              LEARNING_CRM_SIGNALS.filter((key) => key in source).map((key) => [
                key,
                (source as Record<string, unknown>)[key],
              ]),
            )
        : source;
    const checked = validateLearningCrmSignals(
      input,
      crmLearningSignals(workspace),
    );
    if (!checked.ok) {
      throw new LearningError(
        400,
        "Check the CRM learning signals.",
        checked.errors,
      );
    }
    workspace.crmSignals = checked.signals;
    this.save();
    return this.state(id);
  }

  create(
    workspaceId: string,
    raw: LearningInput,
    actor: LearningActor,
    sourceOverride?: LearningSource,
  ): LearningMemory {
    const id = requireWorkspace(workspaceId);
    const who = requireActor(actor);
    const input = raw && typeof raw === "object" ? raw : ({} as LearningInput);
    const targetId =
      typeof input.correctsId === "string" && input.correctsId.trim()
        ? input.correctsId.trim()
        : undefined;
    const workspace = this.workspace(id);
    const target = targetId
      ? workspace.memories.find((memory) => memory.id === targetId)
      : undefined;
    if (targetId && !target)
      throw new LearningError(404, "The memory to correct was not found.", {
        correctsId: "No such memory.",
      });
    if (target && (target.status !== "active" || target.workspaceId !== id)) {
      throw new LearningError(409, "Only an active memory can be corrected.", {
        correctsId: "Only active memories can be corrected.",
      });
    }
    if (target?.scope === "organisation" && !isAdmin(who)) {
      throw new LearningError(
        403,
        "Only an owner or admin can correct an organisation-wide memory.",
      );
    }
    const rawWithDefaults: Record<string, unknown> = {
      ...(input as unknown as Record<string, unknown>),
    };
    if (targetId) rawWithDefaults.kind = "correction";
    if (rawWithDefaults.scope === "organisation" && !isAdmin(who)) {
      throw new LearningError(
        403,
        "Only an owner or admin can share a memory with the whole organisation.",
      );
    }
    if (target && rawWithDefaults.scope === undefined)
      rawWithDefaults.scope = target.scope;
    if (
      target &&
      rawWithDefaults.scope === "workspace" &&
      target.scope === "organisation"
    )
      rawWithDefaults.scope = "organisation";
    const sourceRaw = sourceOverride ?? input.source;
    if (sourceRaw) {
      const baseSource: Partial<LearningSource> = { ...sourceRaw };
      if (
        targetId &&
        (baseSource.type === undefined || baseSource.type === "person")
      )
        baseSource.type = "correction";
      rawWithDefaults.source = baseSource;
    }
    const checked = validateLearningInput(rawWithDefaults, {
      allowOrganisationScope: isAdmin(who),
      requireSource: true,
    });
    if (!checked.ok)
      throw new LearningError(400, "Check the memory details.", checked.errors);
    const active = activeLearningMemories(workspace);
    const activeAfter = active.length - (target ? 1 : 0) + 1;
    if (activeAfter > LEARNING_MAX_ACTIVE) {
      throw new LearningError(
        409,
        `A workspace can have at most ${LEARNING_MAX_ACTIVE} active memories.`,
        { active: "Active memory limit reached." },
      );
    }
    const at = this.now();
    const source = validateLearningSource(checked.value.source);
    if (!source.ok)
      throw new LearningError(400, "Check the memory source.", {
        source: source.error,
      });
    const created: LearningMemory = {
      id: randomUUID(),
      workspaceId: id,
      scope: checked.value.scope,
      kind: checked.value.kind,
      title: checked.value.title,
      text: checked.value.text,
      status: "active",
      enabled: true,
      source: source.value,
      createdAt: at,
      updatedAt: at,
      createdBy: who.id,
      ...(targetId ? { correctsId: targetId } : {}),
    };
    if (target) {
      target.status = "superseded";
      target.enabled = false;
      target.supersededById = created.id;
      target.updatedAt = at;
      target.updatedBy = who.id;
    }
    workspace.memories.push(created);
    this.save();
    return cloneMemory(created);
  }

  propose(
    workspaceId: string,
    raw: LearningInput,
    actor: LearningActor,
    sourceOverride?: LearningSource,
  ): LearningMemory {
    const id = requireWorkspace(workspaceId);
    const who = requireActor(actor);
    const input = raw && typeof raw === "object" ? raw : ({} as LearningInput);
    const workspace = this.workspace(id);
    if (input.scope === "organisation" && !isAdmin(who)) {
      throw new LearningError(
        403,
        "Only an owner or admin can share a memory with the whole organisation.",
      );
    }
    const sourceRaw = sourceOverride ?? input.source;
    const source: Partial<LearningSource> = {
      ...(sourceRaw ?? {}),
      type: sourceRaw?.type ?? "agent",
    };
    const checked = validateLearningInput(
      {
        ...(input as unknown as Record<string, unknown>),
        source,
        scope: input.scope ?? "workspace",
      },
      { allowOrganisationScope: isAdmin(who), requireSource: true },
    );
    if (!checked.ok)
      throw new LearningError(
        400,
        "Check the proposal details.",
        checked.errors,
      );
    if (checked.value.scope !== "workspace" && !isAdmin(who)) {
      throw new LearningError(
        403,
        "Only an owner or admin can share a memory with the whole organisation.",
      );
    }
    const key = learningFactKey(checked.value.text);
    if (workspace.ignoredProposals.includes(key)) {
      throw new LearningError(409, "This proposal was dismissed before.", {
        dismissed: "Proposal was dismissed.",
      });
    }
    const duplicate = workspace.memories.find(
      (memory) =>
        (memory.status === "active" || memory.status === "proposed") &&
        learningFactKey(memory.text) === key,
    );
    if (duplicate) {
      if (duplicate.status === "proposed") return cloneMemory(duplicate);
      throw new LearningError(409, "That memory is already active.", {
        duplicate: "That memory is already active.",
      });
    }
    const pending = proposedLearningMemories(workspace);
    if (pending.length >= LEARNING_MAX_PROPOSED) {
      throw new LearningError(
        409,
        `A workspace can have at most ${LEARNING_MAX_PROPOSED} pending proposals.`,
        { proposed: "Pending proposal limit reached." },
      );
    }
    const at = this.now();
    const sourceCheck = validateLearningSource(checked.value.source);
    if (!sourceCheck.ok)
      throw new LearningError(400, "Check the proposal source.", {
        source: sourceCheck.error,
      });
    const memory: LearningMemory = {
      id: randomUUID(),
      workspaceId: id,
      scope: checked.value.scope,
      kind: checked.value.kind,
      title: checked.value.title,
      text: checked.value.text,
      status: "proposed",
      enabled: false,
      source: sourceCheck.value,
      createdAt: at,
      updatedAt: at,
      createdBy: who.id,
    };
    workspace.memories.push(memory);
    this.save();
    return cloneMemory(memory);
  }

  approve(
    workspaceId: string,
    memoryId: string,
    actor: LearningActor,
  ): LearningMemory {
    const id = requireWorkspace(workspaceId);
    const who = requireActor(actor);
    if (!isAdmin(who))
      throw new LearningError(
        403,
        "Only an owner or admin can approve a proposal.",
      );
    const workspace = this.workspace(id);
    const memory = workspace.memories.find((item) => item.id === memoryId);
    if (!memory) throw new LearningError(404, "No such memory.");
    if (memory.status !== "proposed")
      throw new LearningError(409, "Only a pending proposal can be approved.");
    if (memory.scope === "organisation" && !isAdmin(who)) {
      throw new LearningError(
        403,
        "Only an owner or admin can share a memory with the whole organisation.",
      );
    }
    if (activeLearningMemories(workspace).length >= LEARNING_MAX_ACTIVE) {
      throw new LearningError(
        409,
        `A workspace can have at most ${LEARNING_MAX_ACTIVE} active memories.`,
        { active: "Active memory limit reached." },
      );
    }
    const at = this.now();
    memory.status = "active";
    memory.enabled = true;
    memory.updatedAt = at;
    memory.updatedBy = who.id;
    memory.approvedAt = at;
    memory.approvedBy = who.id;
    this.save();
    return cloneMemory(memory);
  }

  dismiss(workspaceId: string, memoryId: string, actor: LearningActor): void {
    const id = requireWorkspace(workspaceId);
    const who = requireActor(actor);
    if (!isAdmin(who))
      throw new LearningError(
        403,
        "Only an owner or admin can dismiss a proposal.",
      );
    const workspace = this.workspace(id);
    const index = workspace.memories.findIndex((item) => item.id === memoryId);
    if (index < 0) throw new LearningError(404, "No such memory.");
    const memory = workspace.memories[index]!;
    if (memory.status !== "proposed")
      throw new LearningError(409, "Only a pending proposal can be dismissed.");
    workspace.memories.splice(index, 1);
    workspace.ignoredProposals.push(learningFactKey(memory.text));
    if (workspace.ignoredProposals.length > 500)
      workspace.ignoredProposals.splice(
        0,
        workspace.ignoredProposals.length - 500,
      );
    if (memory.source.type === "legacy" && memory.source.legacyId) {
      if (!this.store.importedLegacyIds.includes(memory.source.legacyId))
        this.store.importedLegacyIds.push(memory.source.legacyId);
    }
    scrubLearningUsage(workspace, memoryId);
    this.save();
  }

  update(
    workspaceId: string,
    memoryId: string,
    raw: LearningPatch,
    actor: LearningActor,
  ): LearningMemory {
    const id = requireWorkspace(workspaceId);
    const who = requireActor(actor);
    const workspace = this.workspace(id);
    const memory = workspace.memories.find((item) => item.id === memoryId);
    if (!memory) throw new LearningError(404, "No such memory.");
    const admin = isAdmin(who);
    if (!admin && memory.createdBy !== who.id) {
      throw new LearningError(
        403,
        "Members can edit only the memories they added.",
      );
    }
    if (!admin && memory.status !== "active") {
      throw new LearningError(
        403,
        "Only an owner or admin can change a pending proposal.",
      );
    }
    const payload = raw && typeof raw === "object" ? raw : {};
    if (payload.status === "proposed" && memory.status !== "proposed") {
      throw new LearningError(
        400,
        "An active memory cannot become a proposal.",
        { status: "Status cannot be changed back to proposed." },
      );
    }
    if (payload.scope === "organisation" && !admin) {
      throw new LearningError(
        403,
        "Only an owner or admin can share a memory with the whole organisation.",
      );
    }
    if (memory.status === "proposed" && payload.enabled === true) {
      throw new LearningError(400, "Approve a proposal before enabling it.", {
        enabled: "Approve the proposal first.",
      });
    }
    if (memory.status === "superseded" && payload.status !== undefined) {
      throw new LearningError(
        400,
        "A superseded memory cannot change status.",
        { status: "Superseded memories are read-only." },
      );
    }
    const checked = validateLearningPatch(payload, memory, {
      allowOrganisationScope: admin,
    });
    if (!checked.ok)
      throw new LearningError(400, "Check the memory details.", checked.errors);
    if (
      typeof payload.expectedUpdatedAt === "number" &&
      payload.expectedUpdatedAt !== memory.updatedAt
    ) {
      throw new LearningError(
        409,
        "This memory changed since you loaded it. Reload and try again.",
        { expectedUpdatedAt: "Memory changed." },
      );
    }
    if (memory.status === "proposed" && checked.value.status === "active") {
      if (!admin)
        throw new LearningError(
          403,
          "Only an owner or admin can approve a proposal.",
        );
      if (activeLearningMemories(workspace).length >= LEARNING_MAX_ACTIVE) {
        throw new LearningError(
          409,
          `A workspace can have at most ${LEARNING_MAX_ACTIVE} active memories.`,
          { active: "Active memory limit reached." },
        );
      }
    }
    const at = this.now();
    const beforeScope = memory.scope;
    memory.kind = checked.value.kind;
    memory.title = checked.value.title;
    memory.text = checked.value.text;
    memory.scope = checked.value.scope;
    if (checked.value.enabled !== undefined)
      memory.enabled =
        memory.status === "proposed" ? false : checked.value.enabled;
    if (checked.value.pinned !== undefined) {
      if (checked.value.pinned) memory.pinned = true;
      else delete memory.pinned;
    }
    if (memory.status === "proposed" && checked.value.status === "active") {
      memory.status = "active";
      memory.enabled = checked.value.enabled ?? true;
      memory.approvedAt = at;
      memory.approvedBy = who.id;
    }
    if (
      beforeScope !== memory.scope &&
      memory.scope === "organisation" &&
      !admin
    ) {
      throw new LearningError(
        403,
        "Only an owner or admin can share a memory with the whole organisation.",
      );
    }
    memory.updatedAt = at;
    memory.updatedBy = who.id;
    this.save();
    return cloneMemory(memory);
  }

  remove(workspaceId: string, memoryId: string, actor: LearningActor): void {
    const id = requireWorkspace(workspaceId);
    const who = requireActor(actor);
    const workspace = this.workspace(id);
    const index = workspace.memories.findIndex((item) => item.id === memoryId);
    if (index < 0) throw new LearningError(404, "No such memory.");
    const memory = workspace.memories[index]!;
    if (!isAdmin(who) && memory.createdBy !== who.id) {
      throw new LearningError(
        403,
        "Members can delete only the memories they added.",
      );
    }
    workspace.memories.splice(index, 1);
    scrubLearningUsage(workspace, memoryId);
    if (memory.source.type === "legacy" && memory.source.legacyId) {
      if (!this.store.importedLegacyIds.includes(memory.source.legacyId))
        this.store.importedLegacyIds.push(memory.source.legacyId);
    }
    this.save();
  }

  search(
    workspaceId: string,
    query: string,
    limit?: number,
  ): LearningSearchResult {
    return searchLearningMemories(
      this.store,
      requireWorkspace(workspaceId),
      query,
      limit,
    );
  }

  context(workspaceId: string, query?: string): LearningContextSelection {
    return selectLearningMemories(this.store, requireWorkspace(workspaceId), {
      query,
    });
  }

  /** Records what a turn used; call after the prompt is selected, never as part of model calls. */
  recordUsage(
    workspaceId: string,
    use: {
      turnId: string;
      messageId?: string;
      memoryIds: readonly string[];
      tokens?: number;
      at?: number;
    },
  ): LearningUse | null {
    const id = requireWorkspace(workspaceId);
    const entry = recordLearningUsage(this.store, id, {
      turnId: use.turnId,
      messageId: use.messageId,
      memoryIds: use.memoryIds,
      tokens: use.tokens,
      at: use.at ?? this.now(),
    });
    if (entry) this.save();
    return entry ? cloneUse(entry) : null;
  }

  contextForTurn(
    workspaceId: string,
    opts: { turnId?: string; messageId?: string; query?: string } = {},
  ): LearningContextSelection {
    const id = requireWorkspace(workspaceId);
    const selection = selectLearningMemories(this.store, id, {
      query: opts.query,
    });
    if (selection.memoryIds.length && opts.turnId?.trim()) {
      this.recordUsage(id, {
        turnId: opts.turnId,
        messageId: opts.messageId,
        memoryIds: selection.memoryIds,
        tokens: selection.tokens,
        at: this.now(),
      });
    }
    return selection;
  }

  promptPart(
    workspaceId: string,
    query?: string,
  ): { id: "learning"; label: string; text: string } {
    return {
      id: "learning",
      label: "Learning notes",
      text: this.context(workspaceId, query).text,
    };
  }

  exportData(
    workspaceId = LEARNING_DEFAULT_WORKSPACE,
    opts: { all?: boolean } = {},
  ): LearningExport {
    const id = requireWorkspace(workspaceId);
    return buildLearningExport(this.store, {
      workspaceId: id,
      all: opts.all === true,
      exportedAt: this.now(),
    });
  }

  usage(workspaceId: string, limit = LEARNING_USAGE_MAX): LearningUse[] {
    const workspace = this.view(workspaceId);
    const count = Math.min(Math.max(1, limit), LEARNING_USAGE_MAX);
    return workspace.usage.slice(-count).map(cloneUse);
  }

  /**
   * Offers old profile-learned.json facts as pending proposals once. Old facts stay in their legacy file,
   * but the About me prompt excludes their lines so nothing is used until a person approves it.
   */
  importOldLearnedFacts(facts: readonly LegacyLearnedFact[]): number {
    if (!facts?.length) return 0;
    const workspace = this.workspace(LEARNING_DEFAULT_WORKSPACE);
    const imported = new Set(this.store.importedLegacyIds);
    const knownLegacy = new Set<string>();
    for (const section of Object.values(this.store.workspaces)) {
      for (const memory of section.memories) {
        if (memory.source.legacyId) knownLegacy.add(memory.source.legacyId);
      }
    }
    let added = 0;
    let changed = false;
    for (const fact of facts) {
      const legacyId = typeof fact?.id === "string" ? fact.id.trim() : "";
      if (!legacyId || imported.has(legacyId) || knownLegacy.has(legacyId))
        continue;
      imported.add(legacyId);
      changed = true;
      if (!this.store.importedLegacyIds.includes(legacyId))
        this.store.importedLegacyIds.push(legacyId);
      const text = sanitizeLearningText(
        typeof fact.text === "string" ? fact.text : "",
      );
      if (!text || containsLikelySecret(text)) continue;
      if (proposedLearningMemories(workspace).length >= LEARNING_MAX_PROPOSED)
        continue;
      const proposal = legacyFactProposal({ ...fact, text }, this.now());
      const check = validateLearningInput(proposal, {
        allowOrganisationScope: true,
        requireSource: true,
      });
      if (!check.ok) continue;
      const key = learningFactKey(check.value.text);
      if (workspace.ignoredProposals.includes(key)) continue;
      const duplicate = workspace.memories.find(
        (memory) =>
          (memory.status === "active" || memory.status === "proposed") &&
          learningFactKey(memory.text) === key,
      );
      if (duplicate) continue;
      const source = validateLearningSource(proposal.source);
      if (!source.ok) continue;
      const at = this.now();
      workspace.memories.push({
        id: randomUUID(),
        workspaceId: LEARNING_DEFAULT_WORKSPACE,
        scope: "workspace",
        kind: "fact",
        title: check.value.title,
        text: check.value.text,
        status: "proposed",
        enabled: false,
        source: source.value,
        createdAt:
          typeof fact.at === "number" && Number.isFinite(fact.at) && fact.at > 0
            ? Math.trunc(fact.at)
            : at,
        updatedAt: at,
        createdBy: "legacy",
      });
      knownLegacy.add(legacyId);
      added += 1;
    }
    if (this.store.importedLegacyIds.length > 1000) {
      this.store.importedLegacyIds.splice(
        0,
        this.store.importedLegacyIds.length - 1000,
      );
    }
    if (changed) this.save();
    return added;
  }
}

export {
  defaultLearningMasterEnabled,
  normalizeLearningSource,
  coerceLearningWorkspace,
  isLearningMasterEnabled,
  isLearningBrowseEnabled,
};
