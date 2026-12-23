import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { BotLogins } from "../bot-logins.ts";
import { json, readBody } from "../harness/http.ts";
import { OnePasswordLogins } from "../onepassword.ts";
import type { RequestAuth } from "../request-auth.ts";
import { VaultItems } from "../vault-items.ts";
import { VaultStore } from "../vault-store.ts";
import { dispatchRoutes } from "./table.ts";
import { createVaultRoutes } from "./vault.ts";

const CARD_NUMBER = "4111111111111234";
const TOKEN = "test-internal-token";
const servers: Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function serve() {
  const dir = mkdtempSync(join(tmpdir(), "omb-vault-item-routes-"));
  dirs.push(dir);
  const store = new VaultStore({ dataDir: dir });
  const items = new VaultItems(store);
  const onePassword = new OnePasswordLogins({ token: () => null, grants: () => ({}), connect: () => Promise.reject(new Error("unused")) });
  const logins = new BotLogins(store, onePassword).routes(() => false);
  const routes = createVaultRoutes({
    logins,
    secrets: store,
    items,
    internalToken: TOKEN,
  });
  const answers: string[] = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const auth = { kind: "loopback", scopes: ["admin"] } as unknown as RequestAuth;
    if (!await dispatchRoutes([routes], { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody })) json(res, 404, {});
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const response = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(token ? { "x-vault-internal-token": token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    answers.push(text);
    return { status: response.status, body: JSON.parse(text) };
  };
  return { call, answers };
}

describe("the Vault item routes", () => {
  it("adds, edits and deletes items without returning values, and locks and unlocks", async () => {
    const { call, answers } = await serve();
    const created = await call("POST", "/api/vault/items", {
      type: "card", name: "Travel card", fields: { number: CARD_NUMBER, expiry: "12/30", name: "Fake Person" },
    });
    expect(created.status).toBe(201);
    const id = created.body.item.id as string;
    expect(JSON.stringify(created.body)).not.toContain(CARD_NUMBER);

    const listed = await call("GET", "/api/vault");
    expect(listed.body).toMatchObject({ locked: false, items: [{ id, type: "card", name: "Travel card" }], logins: [], secrets: [] });
    expect(JSON.stringify(listed.body)).not.toContain(CARD_NUMBER);

    expect((await call("POST", `/api/vault/items/${id}/reveal`, { field: "number" })).status).toBe(403);
    const revealed = await call("POST", `/api/vault/items/${id}/reveal`, { field: "number" }, TOKEN);
    expect(revealed).toMatchObject({ status: 200, body: { value: CARD_NUMBER } });
    expect(revealed.body).toEqual({ value: CARD_NUMBER });

    const edited = await call("PATCH", `/api/vault/items/${id}`, { name: "Travel card 2" });
    expect(edited).toMatchObject({ status: 200, body: { item: { id, name: "Travel card 2" } } });
    expect(JSON.stringify(edited.body)).not.toContain(CARD_NUMBER);

    expect(await call("POST", "/api/vault/lock")).toMatchObject({ status: 200, body: { locked: true } });
    const locked = await call("GET", "/api/vault");
    expect(locked.body).toMatchObject({ locked: true, items: [], logins: [], secrets: [] });
    expect((await call("POST", `/api/vault/items/${id}/reveal`, { field: "number" }, TOKEN)).status).toBe(423);
    expect((await call("PATCH", `/api/vault/items/${id}`, { name: "x" })).status).toBe(423);
    expect((await call("POST", "/api/vault/unlock")).status).toBe(403);
    expect(await call("POST", "/api/vault/unlock", undefined, TOKEN)).toMatchObject({ status: 200, body: { locked: false } });

    expect(await call("DELETE", `/api/vault/items/${id}`)).toMatchObject({ status: 200, body: { ok: true } });
    expect((await call("GET", "/api/vault")).body.items).toEqual([]);
    for (const answer of answers) {
      if (!answer.includes(CARD_NUMBER)) continue;
      expect(answer).toBe(JSON.stringify({ value: CARD_NUMBER }));
    }
  });
});
