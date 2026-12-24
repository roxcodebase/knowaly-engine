// Per-workspace CRM proactivity settings and one-tap CRM chat actions. Settings
// default on per workspace and reuse the module 5 quiet-hours and daily-cap rules.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "./atomic.ts";
import { DATA_DIR } from "./config.ts";
import {
  coerceProactivityCrmSettings,
  defaultProactivityCrmSettings,
  validateProactivityCrmSettings,
  type ProactivityCrmAction,
  type ProactivityCrmNudge,
  type ProactivityCrmSettings,
} from "../shared/proactivity.ts";

interface StoredWorkspaceSettings {
  settings: ProactivityCrmSettings;
}

interface StoredCrmProactivity {
  version: 1;
  workspaces: Record<string, StoredWorkspaceSettings>;
}

export class CrmProactivityError extends Error {
  readonly status: number;
  readonly errors?: Record<string, string>;

  constructor(
    status: number,
    message: string,
    errors?: Record<string, string>,
  ) {
    super(message);
    this.name = "CrmProactivityError";
    this.status = status;
    this.errors = errors;
  }
}

function loadStore(file: string): StoredCrmProactivity {
  try {
    const parsed = JSON.parse(
      readFileSync(file, "utf8"),
    ) as Partial<StoredCrmProactivity>;
    const workspaces: Record<string, StoredWorkspaceSettings> = {};
    if (
      parsed &&
      typeof parsed === "object" &&
      parsed.workspaces &&
      typeof parsed.workspaces === "object" &&
      !Array.isArray(parsed.workspaces)
    ) {
      for (const [workspaceId, raw] of Object.entries(parsed.workspaces)) {
        if (!workspaceId || !raw || typeof raw !== "object") continue;
        const settings = coerceProactivityCrmSettings(
          (raw as { settings?: unknown }).settings ?? raw,
        );
        workspaces[workspaceId] = { settings };
      }
    }
    return { version: 1, workspaces };
  } catch {
    return { version: 1, workspaces: {} };
  }
}

export class CrmProactivityStore {
  private readonly file: string;
  private readonly now: () => number;
  private data: StoredCrmProactivity;

  constructor(options: { file?: string; now?: () => number } = {}) {
    this.file = options.file ?? join(DATA_DIR, "crm-proactivity.json");
    this.now = options.now ?? Date.now;
    this.data = loadStore(this.file);
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileAtomic(this.file, `${JSON.stringify(this.data, null, 2)}\n`, {
      mode: 0o600,
    });
  }

  get(workspaceId: string): ProactivityCrmSettings {
    const stored = this.data.workspaces[workspaceId]?.settings;
    return stored
      ? coerceProactivityCrmSettings(stored)
      : defaultProactivityCrmSettings();
  }

  update(workspaceId: string, input: unknown): ProactivityCrmSettings {
    if (!workspaceId || !/^[A-Za-z0-9_.:-]{1,80}$/.test(workspaceId)) {
      throw new CrmProactivityError(400, "Workspace id is not valid.");
    }
    const checked = validateProactivityCrmSettings(
      input,
      this.get(workspaceId),
    );
    if (!checked.ok) {
      throw new CrmProactivityError(
        400,
        Object.values(checked.errors)[0] ??
          "Check the CRM proactivity settings.",
        checked.errors,
      );
    }
    const settings = { ...checked.settings, updatedAt: this.now() };
    this.data = {
      ...this.data,
      workspaces: { ...this.data.workspaces, [workspaceId]: { settings } },
    };
    this.save();
    return settings;
  }

  state(
    workspaceIds: readonly string[] = [],
  ): Record<string, ProactivityCrmSettings> {
    const ids = new Set([
      ...Object.keys(this.data.workspaces),
      ...workspaceIds,
    ]);
    const out: Record<string, ProactivityCrmSettings> = {};
    for (const id of ids) out[id] = this.get(id);
    return out;
  }
}

/** Builds a one-tap buzz:// plugin link for the existing CRM page routes. */
export function crmProactivityAction(
  label: string,
  tab: "deals" | "activities" | "quotes" | "pipelines",
  record?: { recordType: "deal"; recordId: string },
): ProactivityCrmAction {
  const params: Record<string, string> = { tab };
  if (record) {
    params.recordType = record.recordType;
    params.recordId = record.recordId;
  }
  const query = new URLSearchParams({ id: "buzz.crm", "route.tab": tab });
  if (record) {
    query.set("route.recordType", record.recordType);
    query.set("route.recordId", record.recordId);
  }
  return {
    label,
    pluginId: "buzz.crm",
    pageId: "crm",
    params,
    href: `buzz://plugin?${query.toString()}`,
  };
}

export function crmProactivityKey(
  candidate: Pick<
    ProactivityCrmNudge,
    "workspaceId" | "userId" | "leadId" | "recordId" | "signal"
  >,
): string {
  return `${candidate.workspaceId}:${candidate.userId}:${candidate.leadId ?? candidate.recordId}:${candidate.signal}`;
}
