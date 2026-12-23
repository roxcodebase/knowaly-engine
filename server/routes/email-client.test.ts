import { describe, expect, it } from "vitest";
import type { EmailService } from "../email/service.ts";
import { EmailError } from "../email/client.ts";
import { VaultLockedError } from "../vault-store.ts";
import { createEmailRoutes } from "./email.ts";

const OWNER = encodeURIComponent("me@shop.example");

async function call(input: { method: string; path: string; query?: string; body?: unknown; admin?: boolean; service?: Partial<EmailService>; type?: string }) {
  const answers: Array<{ status: number; body: unknown }> = [];
  const headers: Record<string, string> = {};
  let binary: Buffer | null = null;
  const res = {
    setHeader(name: string, value: string) { headers[name.toLowerCase()] = value; },
    writeHead() {},
    end(value?: Buffer) { binary = value ?? Buffer.alloc(0); },
  };
  const service = input.service ?? {};
  const fullPath = `/api/email${input.path}`;
  await createEmailRoutes({ service: service as EmailService })({
    req: { headers: { "content-type": input.type ?? "application/json" }, url: `${fullPath}${input.query ? `?${input.query}` : ""}` },
    res, url: new URL(`http://local${fullPath}${input.query ? `?${input.query}` : ""}`), path: fullPath,
    method: input.method, auth: { scopes: input.admin === false ? [] : ["admin"] },
    json: (_res: unknown, status: number, body: unknown) => answers.push({ status, body }), readBody: async () => input.body,
  } as never);
  return { answers, headers, binary };
}

describe("Mail page routes", () => {
  it("requires an owner or admin session", async () => {
    expect((await call({ method: "GET", path: `/accounts/${OWNER}/folders`, admin: false })).answers).toMatchObject([{ status: 403 }]);
  });

  it("reads folders, pages, messages and attachment lists, with cached=1 passed through", async () => {
    const seen: Array<[string, unknown]> = [];
    const service = {
      folders: async (address: string, options: unknown) => { seen.push(["folders", [address, options]]); return { account: address, folders: [], stale: true }; },
      messages: async (address: string, input: unknown, options: unknown) => { seen.push(["messages", [address, input, options]]); return { account: address, mailbox: "INBOX", total: 0, messages: [], stale: true }; },
      read: async (address: string, input: unknown, options: unknown) => { seen.push(["read", [address, input, options]]); return { account: address, mailbox: "INBOX", uid: 9, subject: "s", text: "body" }; },
      attachments: async (address: string, input: unknown) => { seen.push(["attachments", [address, input]]); return { account: address, mailbox: "INBOX", uid: 9, attachments: [{ index: 0, filename: "a.pdf", contentType: "application/pdf", size: 3 }] }; },
    } as unknown as Partial<EmailService>;
    const base = "/accounts/me@shop.example";
    expect((await call({ method: "GET", path: `${base}/folders`, query: "cached=1", service })).answers[0]!.status).toBe(200);
    expect((await call({ method: "GET", path: `${base}/messages`, query: "mailbox=Archive&limit=99&beforeUid=40&cached=1", service })).answers[0]!.status).toBe(200);
    expect((await call({ method: "GET", path: `${base}/messages/9`, query: "mailbox=Archive&cached=1", service })).answers[0]!.status).toBe(200);
    expect((await call({ method: "GET", path: `${base}/messages/9/attachments`, service })).answers[0]!.status).toBe(200);
    expect(seen).toEqual([
      ["folders", ["me@shop.example", { cachedOnly: true }]],
      ["messages", ["me@shop.example", { mailbox: "Archive", limit: 50, beforeUid: 40 }, { cachedOnly: true }]],
      ["read", ["me@shop.example", { mailbox: "Archive", uid: 9 }, { cachedOnly: true }]],
      ["attachments", ["me@shop.example", { mailbox: "INBOX", uid: 9 }]],
    ]);
  });

  it("downloads attachment bytes with safe headers and no-store", async () => {
    const service = { attachment: async () => ({ filename: "bad\r\nname\".pdf", contentType: "application/pdf", content: Buffer.from("PDF") }) } as unknown as Partial<EmailService>;
    const result = await call({ method: "GET", path: `/accounts/me@shop.example/messages/9/attachments/0`, query: "mailbox=INBOX", service });
    expect(result.answers).toEqual([]);
    expect(result.binary).toEqual(Buffer.from("PDF"));
    expect(result.headers["content-type"]).toBe("application/pdf");
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.headers["content-disposition"]).toContain("attachment;");
    expect(result.headers["content-disposition"]).not.toMatch(/[\r\n]/u);
  });

  it("validates draft and send bodies and keeps reply-all tied to a reply uid", async () => {
    const sent: unknown[] = [];
    const service = { send: async (_a: string, body: unknown) => { sent.push(body); return { account: "me@shop.example", messageId: "<1@x>", accepted: ["a@b.example"], rejected: [], filed: true }; } } as unknown as Partial<EmailService>;
    const bad = await call({ method: "POST", path: "/accounts/me@shop.example/send", body: { to: ["a@b.example"], subject: "Hi", text: "Body", replyAll: true }, service });
    expect(bad.answers).toMatchObject([{ status: 400, body: { error: expect.stringContaining("Reply all") } }]);
    const badFiles = await call({ method: "POST", path: "/accounts/me@shop.example/send", body: { to: ["a@b.example"], subject: "Hi", text: "Body", attachments: [{ path: "/tmp/not-uploaded/passwd", name: "x" }] }, service });
    expect(badFiles.answers[0]!.status).toBe(400);
    const good = await call({ method: "POST", path: "/accounts/me@shop.example/send", body: { to: ["a@b.example"], subject: "Hi", text: "Body" }, service });
    expect(good.answers).toEqual([{ status: 200, body: { account: "me@shop.example", messageId: "<1@x>", accepted: ["a@b.example"], rejected: [], filed: true } }]);
    expect(sent).toHaveLength(1);
  });

  it("saves recipient rules only as valid addresses or @domains", async () => {
    const rules = { set: (botId: string, recipients: string[]) => ({ botId, recipients, updatedAt: 1 }) };
    const service = { rules, rulesList: () => ({ rules: [] }) } as unknown as Partial<EmailService>;
    const good = await call({ method: "PUT", path: "/rules/b1", body: { recipients: ["ada@shop.example", "@team.example"] }, service });
    expect(good.answers).toMatchObject([{ status: 200, body: { rule: { botId: "b1", recipients: ["ada@shop.example", "@team.example"] } } }]);
    const bad = await call({ method: "PUT", path: "/rules/b1", body: { recipients: ["nonsense"] }, service });
    expect(bad.answers[0]!.status).toBe(400);
  });

  it("maps errors to statuses without adding passwords or server text", async () => {
    const service = {
      folders: async () => { throw new VaultLockedError(); },
      messages: async () => { throw new EmailError("not-found", "No mailbox me@shop.example is connected."); },
      read: async () => { throw new EmailError("too-big", "This message is 90 MB, too big to read here."); },
      send: async () => { throw new EmailError("password", "The mail server did not accept this address and password. Check them and try again."); },
    } as unknown as Partial<EmailService>;
    const base = "/accounts/me@shop.example";
    expect((await call({ method: "GET", path: `${base}/folders`, service })).answers[0]).toMatchObject({ status: 423, body: { error: expect.stringContaining("Vault is locked") } });
    expect((await call({ method: "GET", path: `${base}/messages`, service })).answers[0]!.status).toBe(404);
    expect((await call({ method: "GET", path: `${base}/messages/1`, service })).answers[0]!.status).toBe(413);
    const failure = await call({ method: "POST", path: `${base}/send`, body: { to: ["a@b.example"], subject: "Hi", text: "Body" }, service });
    expect(failure.answers[0]!.status).toBe(400);
    expect(JSON.stringify(failure.answers)).not.toContain("fixture-only");
  });
});
