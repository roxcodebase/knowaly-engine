import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { json, readBody } from "../harness/http.ts";
import { standaloneEngineDir } from "../engine-standalone.ts";
import { OPENCODE_STANDALONE } from "../drivers/acp/opencode-release.ts";
import { resetOpenCodeToolStateForTests } from "../opencode-tool.ts";
import { dispatchRoutes } from "./table.ts";
import { createFreeRouteRoutes } from "./free-routes.ts";

const servers: Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((done) => server.close(done))),
  );
  for (const dir of dirs.splice(0)) resetOpenCodeToolStateForTests(dir);
});

async function serve(
  openCode = {
    install: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    changed: vi.fn(),
  },
) {
  const dataDir = mkdtempSync(join(tmpdir(), "omb-free-routes-route-"));
  dirs.push(dataDir);
  const routes = [
    createFreeRouteRoutes({
      dataDir,
      cfg: () => ({
        freeRoutes: { enabled: true },
        openrouter: { key: "sk-or-test" },
        groq: { key: "gsk_test" },
      }),
      openCode,
    }),
  ];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const handled = await dispatchRoutes(routes, {
      req,
      res,
      url,
      path: url.pathname,
      method: req.method ?? "GET",
      auth: { kind: "loopback", scopes: ["admin", "client"] },
      json,
      readBody,
    });
    if (!handled) json(res, 404, { from: "inline routes" });
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    dataDir,
    openCode,
  };
}

const post = (base: string, action: string) =>
  fetch(`${base}/api/free-routes/opencode/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });

describe("/api/free-routes OpenCode actions", () => {
  it("returns OpenCode first with pinned version, free models and today's usage", async () => {
    const { base, dataDir } = await serve();
    const status = (await (await fetch(`${base}/api/free-routes`)).json()) as {
      routes: Array<Record<string, unknown>>;
    };
    expect(status.routes[0]).toMatchObject({
      id: "opencode",
      provider: "OpenCode",
      dailyLimit: null,
      needsKey: false,
      localTool: { state: "missing", pinnedVersion: "2.6.7" },
    });
    expect(status.routes[0]?.freeModels).toContain("opencode/big-pickle");

    // Simulate a completed install pointer; status reads it without any download.
    const dir = standaloneEngineDir(OPENCODE_STANDALONE.engine, dataDir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "current.json"), JSON.stringify({ version: "2.6.7" }));
    const ready = (await (await fetch(`${base}/api/free-routes`)).json()) as {
      routes: Array<Record<string, unknown>>;
    };
    expect(ready.routes[0]?.localTool).toMatchObject({
      state: "ready",
      installedVersion: "2.6.7",
    });
  });

  it("installs, updates, retries and removes through JSON actions", async () => {
    const { base, openCode } = await serve();
    for (const action of ["install", "update", "retry", "remove"]) {
      const response = await post(base, action);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ enabled: true });
    }
    expect(openCode.install).toHaveBeenCalledTimes(3);
    expect(openCode.remove).toHaveBeenCalledTimes(1);
    expect(openCode.changed).toHaveBeenCalledTimes(4);
  });

  it("shows the error and keeps the server up when install fails", async () => {
    const openCode = {
      install: vi.fn(async () => {
        throw new Error("Could not install OpenCode: download did not match its checksum");
      }),
      remove: vi.fn(async () => {}),
      changed: vi.fn(),
    };
    const { base } = await serve(openCode);
    const response = await post(base, "retry");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Could not install OpenCode: download did not match its checksum",
    });
    expect(openCode.changed).not.toHaveBeenCalled();
  });

  it("requires JSON content type on actions", async () => {
    const { base, openCode } = await serve();
    const response = await fetch(`${base}/api/free-routes/opencode/install`, {
      method: "POST",
    });
    expect(response.status).toBe(415);
    expect(openCode.install).not.toHaveBeenCalled();
  });
});
