// Durable Flows store: workflows.json and one file per run, each written through OwnedFile with mode 0600.
// Runs are pruned to the newest 100 terminal runs or 30 days; active runs are never pruned.
import { mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

import { OwnedFile } from "../atomic.ts";
import { cleanDescription, cleanGraph, cleanName, cleanViewport } from "../../shared/workflows.ts";
import type { Workflow, WorkflowRun } from "../../shared/workflows.ts";

const DAY_MS = 86_400_000;
const RUN_KEEP_COUNT = 100;
const RUN_KEEP_MS = 30 * DAY_MS;
const FILE_MODE = 0o600;

export type LoadedRunFile = {
  file: string;
  text: string;
};

export class WorkflowStore {
  readonly dataDir: string;
  readonly workflowsPath: string;
  readonly runsDir: string;
  readonly triggerEventsPath: string;
  private readonly workflowsFile: OwnedFile;
  private readonly triggerEventsFile: OwnedFile;
  private readonly runFiles = new Map<string, OwnedFile>();

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.workflowsPath = join(dataDir, "workflows.json");
    this.runsDir = join(dataDir, "workflow-runs");
    this.triggerEventsPath = join(dataDir, "workflow-trigger-events.json");
    this.workflowsFile = new OwnedFile(this.workflowsPath, { mode: FILE_MODE });
    this.triggerEventsFile = new OwnedFile(this.triggerEventsPath, { mode: FILE_MODE });
    mkdirSync(this.runsDir, { recursive: true });
  }

  private runFile(runId: string): OwnedFile {
    let file = this.runFiles.get(runId);
    if (!file) {
      file = new OwnedFile(join(this.runsDir, `${runId}.json`), { mode: FILE_MODE });
      this.runFiles.set(runId, file);
    }
    return file;
  }

  loadWorkflows(now: () => number): Workflow[] {
    let text: string;
    try {
      text = readFileSync(this.workflowsPath, "utf8");
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
      return [];
    }
    this.workflowsFile.loaded(text);
    const raw = JSON.parse(text) as { workflows?: unknown };
    const workflows: Workflow[] = [];
    if (!Array.isArray(raw.workflows)) return workflows;
    for (const entry of raw.workflows) {
      if (!entry || typeof entry !== "object") continue;
      const row = entry as Record<string, unknown>;
      if (typeof row.id !== "string" || !row.id) continue;
      const name = cleanName(row.name);
      const graph = cleanGraph({ nodes: row.nodes, edges: row.edges });
      if (!name || !graph.graph) continue;
      const description = cleanDescription(typeof row.description === "string" ? row.description : undefined);
      workflows.push({
        id: row.id,
        workspaceId: typeof row.workspaceId === "string" ? row.workspaceId : "local",
        name,
        ...(typeof description === "string" && description ? { description } : {}),
        version: 1,
        createdAt: typeof row.createdAt === "number" ? row.createdAt : now(),
        updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : now(),
        viewport: cleanViewport(row.viewport),
        nodes: graph.graph.nodes,
        edges: graph.graph.edges,
      });
    }
    return workflows;
  }

  saveWorkflows(workflows: Iterable<Workflow>): void {
    this.workflowsFile.write(JSON.stringify({ version: 1, workflows: [...workflows] }));
  }

  /** Durable trigger receipt map: `${eventId}\u0000${workflowId}` -> run id. */
  loadTriggerEvents(): Record<string, string> {
    let text: string;
    try {
      text = readFileSync(this.triggerEventsPath, "utf8");
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
      return {};
    }
    this.triggerEventsFile.loaded(text);
    try {
      const raw = JSON.parse(text) as { runs?: unknown };
      if (!raw || typeof raw !== "object" || !raw.runs || typeof raw.runs !== "object" || Array.isArray(raw.runs)) return {};
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(raw.runs as Record<string, unknown>)) {
        if (typeof value === "string") out[key] = value;
      }
      return out;
    } catch {
      return {};
    }
  }

  saveTriggerEvents(runs: ReadonlyMap<string, string>): void {
    this.triggerEventsFile.write(JSON.stringify({ version: 1, runs: Object.fromEntries(runs) }));
  }

  readRuns(): LoadedRunFile[] {
    let files: string[];
    try {
      files = readdirSync(this.runsDir).filter((name) => name.endsWith(".json"));
    } catch {
      return [];
    }
    const out: LoadedRunFile[] = [];
    for (const file of files) {
      try {
        const text = readFileSync(join(this.runsDir, file), "utf8");
        const id = file.slice(0, -".json".length);
        this.runFile(id).loaded(text);
        out.push({ file, text });
      } catch {
        // The runner logs unreadable files.
      }
    }
    return out;
  }

  writeRun(run: WorkflowRun): void {
    this.runFile(run.id).write(JSON.stringify(run));
  }

  deleteRun(runId: string): void {
    this.runFiles.delete(runId);
    try {
      unlinkSync(join(this.runsDir, `${runId}.json`));
    } catch {
      // already gone
    }
  }

  /** Removes terminal runs beyond the newest 100 or older than 30 days; active runs are always kept. */
  pruneRuns(runs: readonly WorkflowRun[], now: number, active: (run: WorkflowRun) => boolean): string[] {
    const cutoff = now - RUN_KEEP_MS;
    const sorted = [...runs].sort((a, b) => b.queuedAt - a.queuedAt);
    const removed: string[] = [];
    let kept = 0;
    for (const run of sorted) {
      if (active(run)) continue;
      if (kept < RUN_KEEP_COUNT && run.queuedAt >= cutoff) {
        kept += 1;
        continue;
      }
      removed.push(run.id);
      this.deleteRun(run.id);
    }
    return removed;
  }
}
