import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createEmailSendApproval } from "./approval.ts";
import { createEmailHost, type EmailBot } from "./host.ts";
import { createEmailService } from "./service.ts";
import { openGuard } from "./client.ts";
import { OutboundRequestService } from "../outbound-requests.ts";

const PASSWORD = "fake-mailbox-password-1";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
function dir() { const value = mkdtempSync(join(tmpdir(), "omb-mail-approval-")); dirs.push(value); return value; }

const bot: EmailBot = { id: "b1", name: "Ada", color: "blue", outbound: { policy: "ask" } };

async function hostWith(options: { rule?: boolean; approve?: (summary: string) => Promise<{ ok: true; approved: boolean } | { ok: false; text: string }> } = {}) {
  const dataDir = dir();
  const service = createEmailService({ dataDir, publicOnly: false, guard: openGuard, discover: { fetchText: async () => null, mx: async () => [], srv: async () => [], cname: async () => [], reverse: async () => [] }, test: { mailbox: (async () => ({ messages: 1 })) as never, sending: (async () => {}) as never } });
  await service.connect({ address: "me@shop.example", password: PASSWORD });
  const sent: Array<Record<string, unknown>> = [];
  const rows: Array<Record<string, unknown>> = [];
  const summaries: string[] = [];
  const host = createEmailHost({
    service, dataDir, bot: () => bot, inRoom: () => false, appendMessage: (_thread, message) => rows.push(message),
    sendRule: (who, recipients) => (options.rule || service.rules.allows(who.id, recipients) ? "recipients" : null),
    approveSend: async (input) => { summaries.push(input.summary); return options.approve ? options.approve(input.summary) : { ok: true, approved: true }; },
    run: {
      sendMessage: (async (_a: unknown, _g: unknown, input: Record<string, unknown>) => { sent.push(input); return { messageId: "<1@x>", accepted: ["a@b.example"], rejected: [], filed: true }; }) as never,
    },
  });
  const call = (args: Record<string, unknown>) => host.handle({ method: "tools/call", params: { name: "EMAIL_SEND_MESSAGE", arguments: args } }, { botId: "b1", threadId: "t1" }, () => {});
  return { service, host, call, sent, rows, summaries, dataDir };
}

describe("the email send approval card", () => {
  it("shows a Module 1 outbound card with the card summary and no body, then sends on Allow", async () => {
    const dataDir = dir();
    const outboundRequests = new OutboundRequestService();
    const rows: Array<Record<string, unknown>> = [];
    const approval = createEmailSendApproval({ outboundRequests, dataDir, holdMs: 5_000, appendMessage: (_thread, message) => rows.push(message) });
    const pending = approval.hold({ bot, threadId: "t1", summary: "From: me@shop.example\nTo: a@b.example\nSubject: Hi", active: () => true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const requestId = outboundRequests.pending("t1")[0]!;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      role: "bot", kind: "options",
      card: {
        title: "Send this email?", subtitle: "From: me@shop.example\nTo: a@b.example\nSubject: Hi", options: ["Allow", "Deny"],
        requestId, tool: "EMAIL_SEND_MESSAGE", outboundRequest: { tool: "EMAIL_SEND_MESSAGE", app: "Email", calls: [{ app: "Email", label: "Send email" }] },
      },
    });
    expect(JSON.stringify(rows)).not.toContain(PASSWORD);
    expect(outboundRequests.resolve({ threadId: "t1", requestId, behavior: "allow" })).toMatchObject({ claimed: true, state: "allowed" });
    expect(await pending).toEqual({ ok: true, approved: true });
  });

  it("stops the send on Deny and on timeout", async () => {
    const outboundRequests = new OutboundRequestService();
    const approval = createEmailSendApproval({ outboundRequests, dataDir: dir(), holdMs: 5_000, appendMessage: () => {} });
    const pending = approval.hold({ bot, threadId: "t1", summary: "To: a@b.example", active: () => true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const requestId = outboundRequests.pending("t1")[0]!;
    expect(outboundRequests.resolve({ threadId: "t1", requestId, behavior: "deny" })).toMatchObject({ claimed: true, state: "denied" });
    expect(await pending).toEqual({ ok: false, text: expect.stringContaining("the user declined") });

    const timed = createEmailSendApproval({ outboundRequests: new OutboundRequestService(), dataDir: dir(), holdMs: 5, appendMessage: () => {} });
    expect(await timed.hold({ bot, threadId: "t1", summary: "To: a@b.example", active: () => true })).toEqual({ ok: false, text: expect.stringContaining("nobody answered the approval in time") });

    const endedRequests = new OutboundRequestService();
    const ended = createEmailSendApproval({ outboundRequests: endedRequests, dataDir: dir(), holdMs: 5_000, appendMessage: () => {} });
    const pendingEnded = ended.hold({ bot, threadId: "t1", summary: "To: a@b.example", active: () => false });
    await new Promise((resolve) => setTimeout(resolve, 10));
    endedRequests.resolve({ threadId: "t1", requestId: endedRequests.pending("t1")[0]!, behavior: "allow" });
    expect(await pendingEnded).toEqual({ ok: false, text: "The turn ended before this email was sent." });
  });

  it("requires the card when neither the sending rule nor the recipient allowlist allows the message", async () => {
    const { call, sent, summaries, rows } = await hostWith({ approve: async () => ({ ok: false, text: "OpenMausBot did not send this: the user declined." }) });
    const answer = await call({ to: ["a@b.example"], subject: "Hi", text: "SECRET BODY TEXT" });
    expect(answer).toMatchObject({ isError: true });
    expect(sent).toEqual([]);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toContain("To: a@b.example");
    expect(summaries[0]).toContain("Subject: Hi");
    expect(summaries[0]).not.toContain("SECRET BODY TEXT");
    expect(JSON.stringify(rows)).not.toContain("SECRET BODY TEXT");
  });

  it("sends after Allow, and skips the card under an explicit sending rule or an allowlisted recipient", async () => {
    const allowed = await hostWith();
    expect(await allowed.call({ to: ["a@b.example"], subject: "Hi", text: "Body" })).not.toMatchObject({ isError: true });
    expect(allowed.sent).toHaveLength(1);
    expect(allowed.summaries[0]).toContain("a@b.example");

    const ruled = await hostWith({ rule: true, approve: async () => { throw new Error("the card must not be shown"); } });
    expect(await ruled.call({ to: ["any@other.example"], subject: "Hi", text: "Body" })).not.toMatchObject({ isError: true });
    expect(ruled.sent).toHaveLength(1);

    const listed = await hostWith({ approve: async () => ({ ok: false, text: "declined" }) });
    listed.service.rules.set("b1", ["@partner.example"]);
    expect(await listed.call({ to: ["ada@partner.example"], subject: "Hi", text: "Body" })).not.toMatchObject({ isError: true });
    expect(listed.sent).toHaveLength(1);
    expect(await listed.call({ to: ["ada@partner.example", "bob@other.example"], subject: "Hi", text: "Body" })).toMatchObject({ isError: true });
    expect(listed.sent).toHaveLength(1);
  });
});
