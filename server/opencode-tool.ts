// The local OpenCode tool used by the first free route. It reuses the existing checksum-verified standalone installer
// (engine-standalone.ts) and the existing OpenCode ACP driver (drivers/acp/opencode-go.ts). Nothing here downloads at
// import or status time: the pinned release is fetched on first use or from the Providers card, checked against its
// SHA-256, and kept at the fixed pin (OpenCode's own self-updater is disabled for the app's copy).
import { rm } from "node:fs/promises";

import { DATA_DIR } from "./config.ts";
import { OPENCODE_STANDALONE } from "./drivers/acp/opencode-release.ts";
import { resetPathCache } from "./env-path.ts";
import {
  installStandaloneEngine,
  standaloneAssetFor,
  standaloneCurrentVersion,
  standaloneEngineDir,
} from "./engine-standalone.ts";

export type OpenCodeToolState =
  | "missing"
  | "outdated"
  | "downloading"
  | "ready"
  | "error";

export interface OpenCodeToolStatus {
  state: OpenCodeToolState;
  pinnedVersion: string;
  installedVersion: string | null;
  downloadBytes: number | null;
  availableForPlatform: boolean;
  error?: string;
}

interface Runtime {
  installing?: Promise<void>;
  error?: string;
}

const runtimes = new Map<string, Runtime>();

function runtimeFor(baseDir: string): Runtime {
  let runtime = runtimes.get(baseDir);
  if (!runtime) {
    runtime = {};
    runtimes.set(baseDir, runtime);
  }
  return runtime;
}

/** The current state of the app's OpenCode copy. Reads the install pointer only; never starts a download. */
export function openCodeToolStatus(baseDir: string = DATA_DIR): OpenCodeToolStatus {
  const installedVersion = standaloneCurrentVersion(OPENCODE_STANDALONE, baseDir);
  const asset = standaloneAssetFor(OPENCODE_STANDALONE);
  const runtime = runtimes.get(baseDir);
  const pinnedVersion = OPENCODE_STANDALONE.version;
  let state: OpenCodeToolState;
  if (runtime?.installing) state = "downloading";
  else if (installedVersion === pinnedVersion) {
    // A successful install clears an earlier failure.
    if (runtime) runtime.error = undefined;
    state = "ready";
  } else if (runtime?.error) state = "error";
  else if (installedVersion) state = "outdated";
  else state = "missing";
  return {
    state,
    pinnedVersion,
    installedVersion,
    downloadBytes: asset?.approxBytes ?? null,
    availableForPlatform: Boolean(asset),
    ...(state === "error" && runtime?.error ? { error: runtime.error } : {}),
  };
}

export interface OpenCodeToolOptions {
  /** Tests only: replace the standalone installer so no test reaches the network. */
  install?: typeof installStandaloneEngine;
  /** Tests only: remove the installed copy. */
  remove?: (dir: string) => Promise<void>;
}

/** Install or update to the fixed pinned release, sharing one run when calls overlap. */
export function installOpenCodeTool(
  baseDir: string = DATA_DIR,
  options: OpenCodeToolOptions = {},
): Promise<void> {
  const runtime = runtimeFor(baseDir);
  if (runtime.installing) return runtime.installing;
  runtime.error = undefined;
  const install = options.install ?? installStandaloneEngine;
  const run = install(OPENCODE_STANDALONE, { baseDir })
    .then(() => undefined)
    .catch((error: unknown) => {
      runtime.error = error instanceof Error ? error.message : String(error);
      throw error;
    })
    .finally(() => {
      if (runtime.installing === run) runtime.installing = undefined;
    });
  runtime.installing = run;
  return run;
}

/** First-use path: make sure the pinned copy is installed, then return. A failed download is remembered until the
 * person retries from Providers, so later turns fall through to OpenRouter at once instead of downloading again. */
export async function ensureOpenCodeTool(
  baseDir: string = DATA_DIR,
  options: OpenCodeToolOptions = {},
): Promise<void> {
  if (standaloneCurrentVersion(OPENCODE_STANDALONE, baseDir) === OPENCODE_STANDALONE.version) return;
  const cached = runtimes.get(baseDir)?.error;
  if (cached) throw new Error(cached);
  await installOpenCodeTool(baseDir, options);
}

/** Remove the app's OpenCode copy. The next use installs the pinned release again. */
export async function removeOpenCodeTool(
  baseDir: string = DATA_DIR,
  options: Pick<OpenCodeToolOptions, "remove"> = {},
): Promise<void> {
  const runtime = runtimes.get(baseDir);
  if (runtime?.installing) {
    throw new Error("OpenCode is still downloading. Wait for it to finish, then remove it.");
  }
  const dir = standaloneEngineDir(OPENCODE_STANDALONE.engine, baseDir);
  if (options.remove) await options.remove(dir);
  else await rm(dir, { recursive: true, force: true });
  if (runtime) runtime.error = undefined;
  resetPathCache();
}

/** Tests only: forget in-memory install state for a folder. */
export function resetOpenCodeToolStateForTests(baseDir?: string): void {
  if (baseDir) runtimes.delete(baseDir);
  else runtimes.clear();
}
