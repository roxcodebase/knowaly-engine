import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CRM_FEATURE,
  crmEntitlementSigningText,
  type CrmEntitlementPayload,
} from "../shared/entitlements.ts";
import {
  clearCrmGate,
  crmGateActive,
  readCrmGate,
  verifyCrmEntitlement,
  writeCrmGate,
  type CrmGateOptions,
} from "./crm-gate.ts";
import { createEntitlementRoutes } from "./routes/entitlements.ts";
import type { RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const publicKey = keys.publicKey.export({ type: "spki", format: "der" }).toString("base64");

function record(overrides: Partial<CrmEntitlementPayload> = {}) {
  const payload: CrmEntitlementPayload = {
    feature: CRM_FEATURE,
    subject: "org-1",
    plan: "business",
    active: true,
    issuedAt: NOW - 5000,
    expiresAt: NOW + 60_000,
    ...overrides,
  };
  const signature = sign(
    "sha256",
    Buffer.from(crmEntitlementSigningText(payload), "utf8"),
    { key: keys.privateKey, dsaEncoding: "ieee-p1363" },
  ).toString("base64url");
  return { ...payload, signature };
}

function gate(dataDir: string, extra: Partial<CrmGateOptions> = {}): CrmGateOptions {
  return { dataDir, publicKey, now: () => NOW, ...extra };
}

describe("CRM engine gate", () => {
  it("defaults off and verifies P-256 signatures, active flag, expiry and subject", () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-crm-gate-"));
    expect(crmGateActive(gate(dir))).toBe(false);
    expect(readCrmGate(gate(dir))).toMatchObject({ active: false, reason: "no_entitlement" });

    expect(
      verifyCrmEntitlement(record(), { publicKey, now: NOW, subject: "org-1" }).active,
    ).toBe(true);
    expect(
      verifyCrmEntitlement({ ...record(), plan: "free" }, { publicKey, now: NOW }).active,
    ).toBe(false);
    expect(
      verifyCrmEntitlement(record({ active: false }), { publicKey, now: NOW }),
    ).toMatchObject({ active: false, reason: "not_active" });
    expect(
      verifyCrmEntitlement(record({ expiresAt: NOW - 1 }), { publicKey, now: NOW }),
    ).toMatchObject({ active: false, reason: "expired" });
    expect(
      verifyCrmEntitlement(record(), { publicKey, now: NOW, subject: "org-2" }),
    ).toMatchObject({ active: false, reason: "wrong_subject" });
    expect(
      verifyCrmEntitlement(record(), { publicKey: "", now: NOW }),
    ).toMatchObject({ active: false, reason: "no_public_key" });
  });

  it("stores only verified records, persists across reads and clears cleanly", () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-crm-gate-"));
    expect(writeCrmGate(gate(dir), record()).ok).toBe(true);
    expect(crmGateActive(gate(dir))).toBe(true);
    expect(readCrmGate(gate(dir))).toMatchObject({
      active: true,
      record: { subject: "org-1", plan: "business" },
    });

    expect(writeCrmGate(gate(dir), { ...record(), signature: "bad" }).ok).toBe(false);
    expect(crmGateActive(gate(dir))).toBe(true);

    expect(writeCrmGate(gate(dir), record({ active: false }))).toMatchObject({
      ok: true,
      enabled: false,
    });
    expect(crmGateActive(gate(dir))).toBe(false);

    clearCrmGate(dir);
    expect(crmGateActive(gate(dir))).toBe(false);
  });

  it("honours the dev override only under NODE_ENV=test", () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-crm-gate-"));
    const previous = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "test";
      expect(crmGateActive(gate(dir, { devOverride: true }))).toBe(true);
      process.env.NODE_ENV = "production";
      expect(crmGateActive(gate(dir, { devOverride: true }))).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });

  it("lets only owner/admin install or clear the record", async () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-crm-gate-"));
    let changed = 0;
    const route = createEntitlementRoutes({
      gate: gate(dir),
      onChange: () => {
        changed += 1;
      },
    });
    const call = async (method: string, auth: RequestAuth, payload?: unknown) => {
      const calls: Array<{ status: number; body: unknown }> = [];
      const ctx = {
        path: "/api/entitlements/crm",
        method,
        url: new URL("http://local/api/entitlements/crm"),
        auth,
        json: ((_res: unknown, status: number, body: unknown) => {
          calls.push({ status, body });
        }) as RouteContext["json"],
        readBody: async () => payload,
        res: {},
        req: {},
      } as unknown as RouteContext;
      const out = await route(ctx);
      return { out, call: calls[0] };
    };
    const owner = { kind: "loopback" } as unknown as RequestAuth;
    const member = {
      kind: "session",
      session: { id: "s-1" },
      via: "cookie",
      scopes: [],
    } as unknown as RequestAuth;

    expect((await call("GET", member)).call?.body).toMatchObject({
      enabled: false,
      role: "member",
    });
    expect((await call("POST", member, { record: record() })).call?.status).toBe(403);
    expect(crmGateActive(gate(dir))).toBe(false);

    const installed = await call("POST", owner, { record: record() });
    expect(installed.call).toMatchObject({ status: 200, body: { ok: true, enabled: true } });
    expect(crmGateActive(gate(dir))).toBe(true);
    expect(changed).toBe(1);

    const cleared = await call("DELETE", owner);
    expect(cleared.call).toMatchObject({ status: 200, body: { ok: true, enabled: false } });
    expect(crmGateActive(gate(dir))).toBe(false);
    expect(changed).toBe(2);
    expect((await call("GET", owner)).call?.body).toMatchObject({ enabled: false });
  });
});
