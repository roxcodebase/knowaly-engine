import { mkdtempSync } from "node:fs";
import { createHmac } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CRM_SCHEMA_VERSION,
  CRM_WEBHOOK_EVENTS,
  CRM_WEBFORM_HONEYPOT_FIELD,
  type CrmActor,
} from "../shared/crm.ts";
import { CrmError, CrmManager, type CrmWebhookSender } from "./crm.ts";
import { createCrmRoutes } from "./routes/crm.ts";
import type { RouteContext } from "./routes/pass.ts";
import type { RequestAuth } from "./request-auth.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };

type Scheduled = { task: () => void; delayMs: number };
type Sent = { url: string; body: string; headers: Record<string, string>; timeoutMs: number };

function setup(overrides: {
  responses?: Array<{ status: number; error?: string }>;
  webformRateLimit?: { tokenLimit?: number; addressLimit?: number; windowMs?: number; minFillMs?: number };
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-a9-"));
  let now = NOW;
  const scheduled: Scheduled[] = [];
  const sent: Sent[] = [];
  let responseIndex = 0;
  const responses = overrides.responses ?? [{ status: 200 }];
  const sender: CrmWebhookSender = async (input) => {
    sent.push(input);
    const response = responses[Math.min(responseIndex, responses.length - 1)] ?? { status: 200 };
    responseIndex += 1;
    return response;
  };
  const manager = new CrmManager({
    file: join(dir, "crm.db"),
    filesDir: join(dir, "files"),
    now: () => now,
    webhookSender: sender,
    webhookSchedule: (task, delayMs) => { scheduled.push({ task, delayMs }); },
    webformRateLimit: overrides.webformRateLimit,
  });
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const runNext = async () => {
    const next = scheduled.shift();
    if (!next) throw new Error("No scheduled webhook delivery.");
    next.task();
    await flush();
    return next;
  };
  const runAll = async () => {
    const delays: number[] = [];
    while (scheduled.length > 0) delays.push((await runNext()).delayMs);
    return delays;
  };
  return {
    manager,
    scheduled,
    sent,
    flush,
    runNext,
    runAll,
    setNow: (value: number) => { now = value; return now; },
    getNow: () => now,
  };
}

function pipeline(crm: CrmManager, ws = "ws-1") {
  return crm.listPipelines(ws).find((item) => item.isDefault)!;
}

function routeSetup(crm: CrmManager | null) {
  const route = createCrmRoutes({
    crm: () => crm,
    actorFor: (auth: RequestAuth) => (auth.kind === "loopback" ? OWNER : { ...MEMBER }),
  });
  return async (method: string, path: string, payload?: unknown, owner = false, extra: { headers?: Record<string, string> } = {}) => {
    const calls: Array<{ status: number; body: unknown }> = [];
    const ctx = {
      path: new URL(`http://local${path}`).pathname,
      method,
      url: new URL(`http://local${path}`),
      auth: (owner ? { kind: "loopback", scopes: ["admin", "client"] } : { kind: "session", session: { id: "s-1" }, via: "cookie", scopes: [] }) as unknown as RequestAuth,
      json: ((_res: unknown, status: number, body: unknown) => { calls.push({ status, body }); }) as RouteContext["json"],
      readBody: async () => payload,
      res: {},
      req: { headers: extra.headers ?? {} },
    } as unknown as RouteContext;
    const out = await route(ctx);
    return { out, call: calls[0] };
  };
}

const SIGNUP_FIELDS = [
  { id: "f_name", label: "Full name", key: "full_name", type: "text", required: true, position: 0, options: [], mapping: { target: "person", key: "name" } },
  { id: "f_email", label: "Email", key: "email", type: "email", required: true, position: 1, options: [], mapping: { target: "person", key: "email" } },
  { id: "f_title", label: "Enquiry", key: "enquiry", type: "text", required: false, position: 2, options: [], mapping: { target: "lead", key: "title" } },
  { id: "f_notes", label: "Notes", key: "notes", type: "longtext", required: false, position: 3, options: [], mapping: { target: "lead", key: "description" } },
  { id: "f_priority", label: "Priority", key: "priority", type: "select", required: true, position: 4, options: ["Low", "High"], mapping: { target: "custom", entity: "lead", key: "priority" } },
];

describe("A9 webhooks and webforms", () => {
  it("lists events, signs the raw body with HMAC SHA256, hides the secret after creation and delivers after the save", async () => {
    expect(CRM_SCHEMA_VERSION).toBe(7);
    expect(CRM_WEBHOOK_EVENTS).toEqual([
      "lead.created", "lead.updated", "lead.stage_moved", "lead.won", "lead.lost",
      "person.created", "activity.created", "mail.sent", "mail.reply_received",
      "quote.sent", "quote.accepted",
    ]);
    const { manager: crm, sent, scheduled, runAll } = setup();
    const ws = "ws-1";
    const contact = crm.saveContact(ws, null, { name: "Ada", email: "ada@example.com" }, OWNER);
    const company = crm.saveCompany(ws, null, { name: "Acme" }, OWNER);
    const created = crm.saveWebhook(ws, null, {
      name: "Receiver", url: "https://hooks.example.com/crm", active: true, events: ["lead.created"],
    }, OWNER);
    expect(created.secret).toMatch(/^whsec_[a-f0-9]+$/);
    expect(created.endpoint).not.toHaveProperty("secret");
    expect(crm.listWebhooks(ws, OWNER).items[0]).not.toHaveProperty("secret");
    expect(JSON.stringify(crm.listWebhooks(ws, OWNER))).not.toContain(created.secret!);

    const deal = crm.saveDeal(ws, null, {
      title: "Signed deal", contactId: contact.id, companyId: company.id,
      pipelineId: pipeline(crm, ws).id, stageId: pipeline(crm, ws).stages[0]!.id,
    }, OWNER);
    // The save returns before any HTTP request runs.
    expect(sent).toHaveLength(0);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.delayMs).toBe(0);
    expect(scheduled).toHaveLength(1);
    await runAll();

    expect(sent).toHaveLength(1);
    const request = sent[0]!;
    const expected = createHmac("sha256", created.secret!).update(request.body, "utf8").digest("hex");
    expect(request.headers["x-knowaly-signature"]).toBe(expected);
    expect(request.headers["x-knowaly-event"]).toBe("lead.created");
    expect(request.headers["content-type"]).toBe("application/json");
    const payload = JSON.parse(request.body);
    expect(payload).toMatchObject({
      type: "lead.created",
      workspaceId: ws,
      record: { id: deal.id, type: "lead", title: "Signed deal", linkCount: 2 },
    });
    expect(typeof payload.id).toBe("string");
    expect(payload.time).toBe(NOW);
    expect(request.body).not.toContain(created.secret!);
    expect(payload.record).not.toHaveProperty("secret");

    // Delivery success is logged.
    const log = crm.listWebhookDeliveries(ws, created.endpoint.id, OWNER);
    expect(log.items[0]).toMatchObject({ event: "lead.created", status: "success", responseCode: 200, attempts: 1, triesLeft: 0 });
    expect(log.items[0]!.deliveredAt).toBe(NOW);

    // Rotate shows a new secret once.
    const rotated = crm.rotateWebhookSecret(ws, created.endpoint.id, OWNER);
    expect(rotated.secret).not.toBe(created.secret);
    expect(rotated.endpoint).not.toHaveProperty("secret");

    // Endpoint cap.
    for (let i = 0; i < 19; i += 1) {
      crm.saveWebhook(ws, null, { name: `Hook ${i}`, url: `https://hooks.example.com/${i}`, events: ["lead.updated"], active: false }, OWNER);
    }
    expect(() => crm.saveWebhook(ws, null, { name: "Too many", url: "https://hooks.example.com/x", events: ["lead.updated"] }, OWNER)).toThrow(/at most 20/);
    // Invalid URLs are refused.
    expect(() => crm.saveWebhook(ws, null, { name: "Bad", url: "ftp://x", events: ["lead.updated"] }, OWNER)).toThrow(CrmError);
    expect(() => crm.saveWebhook(ws, null, { name: "Bad", url: "https://user:pass@x.example", events: ["lead.updated"] }, OWNER)).toThrow(CrmError);
  });

  it("retries three times with growing waits, marks the delivery failed, and lets the log resend or send a test", async () => {
    const { manager: crm, scheduled, sent, runNext, flush } = setup({
      responses: [{ status: 500, error: "HTTP 500" }, { status: 503, error: "HTTP 503" }, { status: 0, error: "network down" }, { status: 200 }],
    });
    const ws = "ws-1";
    const saved = crm.saveWebhook(ws, null, { name: "Flaky", url: "https://hooks.example.com/flaky", events: ["person.created"] }, OWNER);
    crm.saveContact(ws, null, { name: "Grace", email: "grace@example.com" }, OWNER);
    const deliveryId = crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).items[0]!.id;

    const initial = await runNext();
    expect(initial.delayMs).toBe(0);
    expect(crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).items[0]).toMatchObject({
      status: "retrying", attempts: 1, triesLeft: 2, responseCode: 500, lastError: "HTTP 500",
    });
    const first = await runNext();
    expect(first.delayMs).toBe(1000);
    expect(crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).items[0]).toMatchObject({
      status: "retrying", attempts: 2, triesLeft: 1, responseCode: 503, lastError: "HTTP 503",
    });
    const second = await runNext();
    expect(second.delayMs).toBe(5000);
    expect(sent).toHaveLength(3);
    expect(crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).items[0]).toMatchObject({
      status: "failed", attempts: 3, triesLeft: 0, responseCode: null, lastError: "network down",
    });
    expect(scheduled).toHaveLength(0);

    // Resend creates a new pending delivery and sends the same signed event again.
    const resent = crm.resendWebhookDelivery(ws, saved.endpoint.id, deliveryId, OWNER);
    expect(resent).toMatchObject({ event: "person.created", status: "pending", attempts: 0, triesLeft: 3 });
    await runNext();
    expect(crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).items.find((item) => item.id === resent.id)).toMatchObject({
      status: "success", responseCode: 200, triesLeft: 0,
    });
    expect(sent).toHaveLength(4);

    // Test send is logged and does not fire a CRM event.
    const before = crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).total;
    const test = crm.testWebhook(ws, saved.endpoint.id, OWNER);
    expect(test).toMatchObject({ event: "webhook.test", status: "pending" });
    expect(crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).total).toBe(before + 1);
    await runNext();
    expect(crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).items.find((item) => item.id === test.id)).toMatchObject({ status: "success" });
    expect(scheduled).toHaveLength(0);
    expect(crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).total).toBe(before + 1);
    await flush();
  });

  it("fires the listed event types and never loops a webhook delivery into another event", async () => {
    const { manager: crm, scheduled, sent, runAll } = setup();
    const ws = "ws-1";
    const saved = crm.saveWebhook(ws, null, {
      name: "All events", url: "https://hooks.example.com/all", active: true, events: [...CRM_WEBHOOK_EVENTS],
    }, OWNER);
    const p = pipeline(crm, ws);
    const contact = crm.saveContact(ws, null, { name: "Linus", email: "linus@example.com" }, OWNER);
    const activity = crm.createActivity(ws, { kind: "task", title: "Call Linus", recordType: "contact", recordId: contact.id }, OWNER);
    const deal = crm.saveDeal(ws, null, { title: "Loop check", contactId: contact.id, pipelineId: p.id, stageId: p.stages[0]!.id }, OWNER);
    crm.saveDeal(ws, deal.id, { title: "Loop check updated" }, OWNER);
    crm.moveDealStage(ws, deal.id, { stageId: p.stages[1]!.id }, OWNER);
    crm.moveDealStage(ws, deal.id, { stageId: p.stages.find((stage) => stage.name === "Won")!.id, wonLostReason: "Signed" }, OWNER);
    const quote = crm.saveQuote(ws, null, { subject: "Loop quote", contactId: contact.id, items: [{ name: "Work", quantity: 1, unitPrice: "100" }] }, OWNER);
    crm.setQuoteStatus(ws, quote.id, "sent", OWNER);
    crm.setQuoteStatus(ws, quote.id, "accepted", OWNER);
    expect(activity.id).toBeTruthy();

    // One delivery per matching event, and no extra event is created by delivering them.
    const before = crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER);
    const events = before.items.map((item) => item.event).sort();
    expect(events).toEqual(expect.arrayContaining([
      "person.created", "activity.created", "lead.created", "lead.updated",
      "lead.stage_moved", "lead.won", "quote.sent", "quote.accepted",
    ]));
    expect(scheduled).toHaveLength(before.total);
    const delays = await runAll();
    expect(delays.every((delay) => delay === 0)).toBe(true);
    expect(sent).toHaveLength(before.total);
    expect(crm.listWebhookDeliveries(ws, saved.endpoint.id, OWNER).total).toBe(before.total);
    expect(scheduled).toHaveLength(0);
  });

  it("validates a public form, applies the mapping, ignores rights fields, logs rejections, blocks spam and rate limits", async () => {
    const { manager: crm, setNow, getNow } = setup({
      webformRateLimit: { tokenLimit: 100, addressLimit: 100, windowMs: 60_000, minFillMs: 1000 },
    });
    const ws = "ws-1";
    crm.saveAttribute(ws, null, { entity: "lead", label: "Priority", key: "priority", type: "select", options: ["Low", "High"], required: true }, OWNER);
    crm.saveAttribute(ws, null, { entity: "person", label: "VIP", key: "vip", type: "boolean" }, OWNER);
    const other = crm.createPipeline(ws, { name: "Partner" }, OWNER);
    const targetStage = other.stages[1]!;
    const form = crm.saveWebform(ws, null, {
      name: "Demo request", active: true, fields: SIGNUP_FIELDS,
      targetPipelineId: other.id, targetStageId: targetStage.id, ownerId: "web-owner",
      source: "website", tags: "spring, demo", thankYouMessage: "Thanks from Knowaly!",
      redirectUrl: "https://example.com/thanks",
    }, OWNER);
    expect(form.token).toMatch(/^wf_/);
    expect(JSON.stringify(crm.listWebforms(ws, OWNER))).not.toContain("secret");
    const started = getNow() - 2000;
    const valid = {
      full_name: "  Ada   Lovelace ", email: "ADA@Example.com", enquiry: "Need a demo", notes: "Hello there",
      priority: "High", _startedAt: String(started),
      workspaceId: "other-workspace", pipelineId: "hacked", stageId: "hacked", ownerId: "hacker",
      permissions: ["settings.change"], gate: "open", active: false,
    };
    const result = crm.submitWebform(form.token, valid, { address: "203.0.113.5" });
    expect(result).toMatchObject({ ok: true, message: "Thanks from Knowaly!", redirectUrl: "https://example.com/thanks" });
    expect(result.leadId).toBeTruthy();
    expect(result.personId).toBeTruthy();
    const deals = crm.listDeals(ws, { pipelineId: other.id, stageId: targetStage.id });
    const lead = deals.items.find((item) => item.id === result.leadId)!;
    expect(lead).toMatchObject({
      title: "Need a demo", description: "Hello there", pipelineId: other.id, stageId: targetStage.id,
      ownerId: "web-owner", source: "website", contactId: result.personId,
    });
    expect(lead.tags).toEqual(["spring", "demo"]);
    expect(lead.attributes).toMatchObject({ priority: "High" });
    const person = crm.getContact(ws, result.personId!);
    expect(person.contact).toMatchObject({ name: "Ada Lovelace", email: "ada@example.com" });
    expect(crm.listDeals("other-workspace", {}).items).toHaveLength(0);

    const log = crm.listWebformSubmissions(ws, form.id, OWNER);
    expect(log.items[0]).toMatchObject({ status: "created", reason: "", leadId: result.leadId, personId: result.personId });
    expect(log.items[0]!.values).toMatchObject({ full_name: "  Ada   Lovelace ", email: "ADA@Example.com", priority: "High" });

    // Required and type checks reject and log the reason.
    const missing = { ...valid, email: "", _startedAt: String(getNow() - 2000) };
    expect(() => crm.submitWebform(form.token, missing, { address: "203.0.113.6" })).toThrow(/required/i);
    const badEmail = { ...valid, email: "not-an-email", _startedAt: String(getNow() - 2000) };
    expect(() => crm.submitWebform(form.token, badEmail, { address: "203.0.113.7" })).toThrow(/email/i);
    const badOption = { ...valid, priority: "Urgent", _startedAt: String(getNow() - 2000) };
    expect(() => crm.submitWebform(form.token, badOption, { address: "203.0.113.8" })).toThrow(/priority|option/i);
    const reasons = crm.listWebformSubmissions(ws, form.id, OWNER).items.map((item) => item.reason);
    expect(reasons.some((reason) => /Required field missing: Email/.test(reason))).toBe(true);
    expect(reasons.some((reason) => /Invalid Email/.test(reason))).toBe(true);

    // Honeypot and minimum fill time block spam.
    const honeypot = { ...valid, [CRM_WEBFORM_HONEYPOT_FIELD]: "https://spam.example", _startedAt: String(getNow() - 2000) };
    expect(() => crm.submitWebform(form.token, honeypot, { address: "203.0.113.9" })).toThrow(/could not be submitted/i);
    expect(crm.listWebformSubmissions(ws, form.id, OWNER).items[0]).toMatchObject({ status: "rejected", reason: "honeypot" });
    const tooFast = { ...valid, _startedAt: String(getNow() - 100) };
    expect(() => crm.submitWebform(form.token, tooFast, { address: "203.0.113.10" })).toThrow(/too quickly/i);
    expect(crm.listWebformSubmissions(ws, form.id, OWNER).items[0]).toMatchObject({ status: "rejected", reason: "too_fast" });

    // Embed HTML has a plain form post, honeypot and start time.
    const html = crm.publicWebformHtml(form.token);
    expect(html).toContain(`action="/api/crm/public/forms/${form.token}/submit"`);
    expect(html).toContain(`name="${CRM_WEBFORM_HONEYPOT_FIELD}"`);
    expect(html).toContain("_startedAt");

    // Inactive forms reject and log.
    crm.saveWebform(ws, form.id, {
      name: "Demo request", active: false, fields: SIGNUP_FIELDS,
      targetPipelineId: other.id, targetStageId: targetStage.id, ownerId: "web-owner",
      source: "website", tags: "spring, demo", thankYouMessage: "Thanks from Knowaly!",
      redirectUrl: "https://example.com/thanks",
    }, OWNER);
    setNow(getNow() + 1000);
    const fresh = { ...valid, email: "second@example.com", _startedAt: String(getNow() - 2000) };
    expect(() => crm.submitWebform(form.token, fresh, { address: "198.51.100.9" })).toThrow(/not active/i);
    expect(crm.listWebformSubmissions(ws, form.id, OWNER).items[0]).toMatchObject({ status: "rejected", reason: "inactive" });
  });

  it("enforces the rate limit per address and per token", async () => {
    const { manager: crm, getNow } = setup({
      webformRateLimit: { tokenLimit: 5, addressLimit: 2, windowMs: 60_000, minFillMs: 500 },
    });
    const ws = "ws-1";
    crm.saveAttribute(ws, null, { entity: "lead", label: "Priority", key: "priority", type: "select", options: ["Low", "High"], required: true }, OWNER);
    const form = crm.saveWebform(ws, null, {
      name: "Token limit", active: true, fields: SIGNUP_FIELDS,
      targetPipelineId: "", targetStageId: "", ownerId: "", source: "web", tags: [],
      thankYouMessage: "Thanks!", redirectUrl: "",
    }, OWNER);
    const payload = { full_name: "One", email: "one@example.com", priority: "Low", _startedAt: String(getNow() - 1000) };
    expect(crm.submitWebform(form.token, payload, { address: "10.0.0.1" }).ok).toBe(true);
    expect(crm.submitWebform(form.token, { ...payload, email: "two@example.com" }, { address: "10.0.0.1" }).ok).toBe(true);
    expect(() => crm.submitWebform(form.token, { ...payload, email: "three@example.com" }, { address: "10.0.0.1" })).toThrow(/Too many submissions/);
    // That rejected attempt still counts against the token limit.
    expect(crm.submitWebform(form.token, { ...payload, email: "four@example.com" }, { address: "10.0.0.2" }).ok).toBe(true);
    expect(crm.submitWebform(form.token, { ...payload, email: "five@example.com" }, { address: "10.0.0.3" }).ok).toBe(true);
    expect(() => crm.submitWebform(form.token, { ...payload, email: "six@example.com" }, { address: "10.0.0.4" })).toThrow(/Too many submissions/);
  });

  it("refuses roles without settings rights on routes and keeps gate-off routes closed", async () => {
    const { manager: crm } = setup();
    const ws = "ws-1";
    const saved = crm.saveWebhook(ws, null, { name: "Route hook", url: "https://hooks.example.com/r", events: ["lead.created"] }, OWNER);
    crm.saveAttribute(ws, null, { entity: "lead", label: "Priority", key: "priority", type: "select", options: ["Low", "High"], required: true }, OWNER);
    const form = crm.saveWebform(ws, null, {
      name: "Route form", active: true, fields: SIGNUP_FIELDS, targetPipelineId: "", targetStageId: "",
      ownerId: "", source: "web", tags: [], thankYouMessage: "Thanks!", redirectUrl: "",
    }, OWNER);
    const call = routeSetup(crm);
    const listPaths = [
      "/api/crm/webhooks?workspace=ws-1",
      "/api/crm/webforms?workspace=ws-1",
      `/api/crm/webhooks/${saved.endpoint.id}/deliveries?workspace=ws-1`,
      `/api/crm/webforms/${form.id}/submissions?workspace=ws-1`,
    ];
    const role = crm.saveRole(ws, null, { name: "No settings", permissions: [], memberIds: [MEMBER.id] }, OWNER);
    for (const path of listPaths) {
      const result = await call("GET", path);
      expect(result.call?.status, path).toBe(403);
      expect(JSON.stringify(result.call?.body)).toMatch(/Missing right/);
    }
    const writeCases: Array<[string, string, unknown]> = [
      ["POST", "/api/crm/webhooks?workspace=ws-1", { name: "Blocked", url: "https://hooks.example.com/b", events: ["lead.created"] }],
      ["PATCH", `/api/crm/webhooks/${saved.endpoint.id}?workspace=ws-1`, { name: "Blocked", url: "https://hooks.example.com/b", events: ["lead.created"] }],
      ["DELETE", `/api/crm/webhooks/${saved.endpoint.id}?workspace=ws-1`, undefined],
      ["POST", `/api/crm/webhooks/${saved.endpoint.id}/rotate?workspace=ws-1`, {}],
      ["POST", `/api/crm/webhooks/${saved.endpoint.id}/test?workspace=ws-1`, {}],
      ["POST", "/api/crm/webforms?workspace=ws-1", { name: "Blocked", fields: [] }],
      ["PATCH", `/api/crm/webforms/${form.id}?workspace=ws-1`, { name: "Blocked", fields: [] }],
      ["DELETE", `/api/crm/webforms/${form.id}?workspace=ws-1`, undefined],
    ];
    for (const [method, path, payload] of writeCases) {
      const result = await call(method, path, payload);
      expect(result.call?.status, `${method} ${path}`).toBe(403);
      expect(JSON.stringify(result.call?.body)).toMatch(/Missing right/);
    }
    // settings.view allows reads but not writes.
    crm.saveRole(ws, role.id, { name: "View settings", permissions: ["settings.view"], memberIds: [MEMBER.id] }, OWNER);
    for (const path of listPaths) expect((await call("GET", path)).call?.status, path).toBe(200);
    expect((await call("POST", "/api/crm/webhooks?workspace=ws-1", { name: "Blocked", url: "https://hooks.example.com/b", events: ["lead.created"] })).call?.status).toBe(403);
    // settings.change allows writes.
    crm.saveRole(ws, role.id, { name: "Change settings", permissions: ["settings.view", "settings.change"], memberIds: [MEMBER.id] }, OWNER);
    expect((await call("POST", "/api/crm/webhooks?workspace=ws-1", { name: "Allowed", url: "https://hooks.example.com/a", events: ["lead.created"] })).call?.status).toBe(201);
    // Owner list never exposes endpoint secrets.
    const owned = await call("GET", "/api/crm/webhooks?workspace=ws-1", undefined, true);
    expect(JSON.stringify(owned.call?.body)).not.toContain("whsec_");

    // Public submit works without login rights and the form token finds its own workspace.
    crm.saveRole(ws, role.id, { name: "No settings", permissions: [], memberIds: [MEMBER.id] }, OWNER);
    const publicPayload = { full_name: "Public User", email: "public@example.com", priority: "High", _startedAt: String(NOW - 5000) };
    const submitted = await call("POST", `/api/crm/public/forms/${form.token}/submit?workspace=evil`, publicPayload);
    expect(submitted.call?.status).toBe(200);
    expect(JSON.stringify(submitted.call?.body)).toMatch(/Thanks!/);

    // Gate off: no manager means CRM routes, including public forms, return 404 and nothing throws.
    const closed = routeSetup(null);
    for (const [method, path, payload] of [
      ["GET", "/api/crm/webhooks?workspace=ws-1", undefined],
      ["GET", "/api/crm/webforms?workspace=ws-1", undefined],
      ["POST", `/api/crm/public/forms/${form.token}/submit`, publicPayload],
    ] as Array<[string, string, unknown]>) {
      const result = await closed(method, path, payload);
      expect(result.call?.status).toBe(404);
    }
  });
});
