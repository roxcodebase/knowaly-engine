import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OPENCODE_STANDALONE } from "./drivers/acp/opencode-release.ts";
import { standaloneEngineDir } from "./engine-standalone.ts";
import {
  ensureOpenCodeTool,
  installOpenCodeTool,
  openCodeToolStatus,
  removeOpenCodeTool,
  resetOpenCodeToolStateForTests,
} from "./opencode-tool.ts";
import { removeTempDir } from "./testing/cleanup.ts";

function writeInstalled(baseDir: string, version: string): void {
  const dir = standaloneEngineDir(OPENCODE_STANDALONE.engine, baseDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "current.json"), JSON.stringify({ version }));
}

describe("local OpenCode tool", () => {
  let baseDir: string;
  beforeEach(() => {
    baseDir = mkdtempSync(join(tmpdir(), "omb-opencode-tool-"));
    resetOpenCodeToolStateForTests(baseDir);
  });
  afterEach(async () => {
    resetOpenCodeToolStateForTests(baseDir);
    await removeTempDir(baseDir);
  });

  it("pins v2.6.7 with a checksum for every platform and keeps earlier program hashes", () => {
    expect(OPENCODE_STANDALONE.version).toBe("2.6.7");
    expect(OPENCODE_STANDALONE.runEnv).toEqual({
      OPENCODE_DISABLE_AUTOUPDATE: "1",
    });
    expect(Object.keys(OPENCODE_STANDALONE.assets).sort()).toEqual([
      "darwin-arm64",
      "darwin-x64",
      "linux-arm64",
      "linux-arm64-musl",
      "linux-x64",
      "linux-x64-musl",
      "win32-arm64",
      "win32-x64",
    ]);
    for (const asset of Object.values(OPENCODE_STANDALONE.assets)) {
      expect(asset?.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(asset?.executableSha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(OPENCODE_STANDALONE.previousPrograms?.["win32-x64"]).toHaveLength(3);
    expect(OPENCODE_STANDALONE.previousPrograms?.["win32-x64"]).toContain(
      "ba343b5c0fd8d7daabc0501bd1c1866c0fd91e8ff7b4404f5524fbc0cc233882",
    );
  });

  it("reports missing, outdated, ready and error states without downloading", () => {
    expect(openCodeToolStatus(baseDir)).toMatchObject({
      state: "missing",
      pinnedVersion: "2.6.7",
      installedVersion: null,
      availableForPlatform: true,
    });
    writeInstalled(baseDir, "2.3.2");
    expect(openCodeToolStatus(baseDir)).toMatchObject({
      state: "outdated",
      installedVersion: "2.3.2",
    });
    writeInstalled(baseDir, "2.6.7");
    expect(openCodeToolStatus(baseDir)).toMatchObject({
      state: "ready",
      installedVersion: "2.6.7",
    });
  });

  it("installs through the injected installer, dedupes overlapping installs and removes the copy", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const install = vi.fn(async () => {
      await gate;
      writeInstalled(baseDir, "2.6.7");
      return {} as never;
    });
    const first = installOpenCodeTool(baseDir, { install });
    const second = installOpenCodeTool(baseDir, { install });
    expect(openCodeToolStatus(baseDir).state).toBe("downloading");
    expect(second).toBe(first);
    release();
    await first;
    expect(install).toHaveBeenCalledTimes(1);
    expect(openCodeToolStatus(baseDir).state).toBe("ready");

    const remove = vi.fn(async (dir: string) => {
      const { rm } = await import("node:fs/promises");
      await rm(dir, { recursive: true, force: true });
    });
    await removeOpenCodeTool(baseDir, { remove });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(openCodeToolStatus(baseDir).state).toBe("missing");

    // Removed: the next use installs again, and after that ensure does not call the installer.
    await ensureOpenCodeTool(baseDir, { install });
    expect(install).toHaveBeenCalledTimes(2);
    await ensureOpenCodeTool(baseDir, { install });
    expect(install).toHaveBeenCalledTimes(2);
  });

  it("keeps a clear download-failed state with retry through ensure", async () => {
    const install = vi
      .fn()
      .mockRejectedValueOnce(new Error("Could not install OpenCode: download did not match its checksum"))
      .mockImplementationOnce(async () => {
        writeInstalled(baseDir, "2.6.7");
        return {} as never;
      });
    await expect(ensureOpenCodeTool(baseDir, { install })).rejects.toThrow(
      "checksum",
    );
    expect(openCodeToolStatus(baseDir)).toMatchObject({
      state: "error",
      error: expect.stringContaining("checksum"),
    });
    // Later first-use attempts fall through at once without downloading again.
    await expect(ensureOpenCodeTool(baseDir, { install })).rejects.toThrow(
      "checksum",
    );
    expect(install).toHaveBeenCalledTimes(1);
    // Retry from Providers clears the remembered failure and installs.
    await installOpenCodeTool(baseDir, { install });
    expect(install).toHaveBeenCalledTimes(2);
    expect(openCodeToolStatus(baseDir).state).toBe("ready");
  });
});
