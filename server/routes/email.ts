// Owner/admin routes for the person's mailboxes and the Mail page. A client session never reaches these: request-auth
// denies any route not on its allow-list. No answer ever carries a password.
import { dirname, resolve } from "node:path";
import { z } from "zod";

import { ATTACHMENTS_DIR } from "../attachments.ts";
import type { EmailService } from "../email/service.ts";
import { EmailError } from "../email/client.ts";
import { normalizeRecipient } from "../email/rules.ts";
import { VaultLockedError } from "../vault-store.ts";
import { userError } from "../user-errors.ts";
import { PASS, type RouteHandler } from "./table.ts";

const outgoing = z.object({
  smtpHost: z.string().trim().max(253).optional(),
  smtpPort: z.number().int().min(1).max(65_535).optional(),
  smtpSecurity: z.enum(["tls", "starttls"]).optional(),
  smtpUsername: z.string().trim().max(320).optional(),
  smtpPassword: z.string().max(4_096).optional(),
}).strict();

const body = outgoing.extend({
  address: z.string().trim().min(3).max(320),
  password: z.string().min(1).max(4_096),
  imapHost: z.string().trim().max(253).optional(),
  imapPort: z.number().int().min(1).max(65_535).optional(),
  imapSecurity: z.enum(["tls", "starttls"]).optional(),
  username: z.string().trim().max(320).optional(),
}).strict();

const addressList = z.array(z.string().min(3).max(320).regex(/^[^\r\n]+$/u)).max(50).optional();
const storedFile = z.object({
  path: z.string().min(1).max(4096).regex(/^[^\r\n]+$/u),
  name: z.string().min(1).max(200).regex(/^[^\r\n]+$/u),
  mime: z.string().max(120).optional(),
}).strict();
const storedFiles = z.array(storedFile).max(10).optional();
const draftBody = z.object({
  mailbox: z.string().trim().min(1).max(200).optional(),
  replaceUid: z.number().int().min(1).optional(),
  to: addressList, cc: addressList, bcc: addressList,
  subject: z.string().max(500).regex(/^[^\r\n]*$/u),
  text: z.string().min(1).max(200_000),
  html: z.string().min(1).max(200_000).optional(),
  attachments: storedFiles,
}).strict();
const sendBody = z.object({
  mailbox: z.string().trim().min(1).max(200).optional(),
  to: addressList, cc: addressList, bcc: addressList,
  subject: z.string().max(500).regex(/^[^\r\n]*$/u),
  text: z.string().min(1).max(200_000),
  html: z.string().min(1).max(200_000).optional(),
  attachments: storedFiles,
  replyToUid: z.number().int().min(1).optional(),
  replyAll: z.boolean().optional(),
  draftMailbox: z.string().trim().min(1).max(200).optional(),
  draftUid: z.number().int().min(1).optional(),
}).strict();
const uids = z.array(z.number().int().min(1)).min(1).max(50).refine((list) => new Set(list).size === list.length, "uids must be unique");
const flagsBody = z.object({ mailbox: z.string().trim().min(1).max(200).optional(), uids, seen: z.boolean() }).strict();
const moveBody = z.object({
  mailbox: z.string().trim().min(1).max(200).optional(), uids,
  to: z.string().trim().min(1).max(200).optional(), role: z.enum(["trash", "junk", "archive"]).optional(),
}).strict().refine((value) => (value.to === undefined) !== (value.role === undefined), "give exactly one of to or role");
const labelBody = z.object({
  mailbox: z.string().trim().min(1).max(200).optional(), uids,
  label: z.string().trim().min(1).max(200), action: z.enum(["add", "remove"]).optional(),
}).strict();
const rulesBody = z.object({ recipients: z.array(z.string().max(320)).max(100) }).strict();

const ACCOUNT = /^\/api\/email\/accounts\/([^/]{3,960})(?:\/(.*))?$/u;
const RULES = /^\/api\/email\/rules\/([^/]{1,200})$/u;
const MESSAGE = /^messages\/(\d{1,10})(?:\/attachments(?:\/(\d{1,4}))?)?$/u;

const isJson = (req: { headers: Record<string, unknown> }) => String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json");
const safeFilename = (name: string) => name.replace(/[\r\n"\\/]/gu, "_");
const uploadedFiles = (files: readonly { path: string }[] | undefined, root = resolve(ATTACHMENTS_DIR)) =>
  (files ?? []).every((file) => dirname(resolve(file.path)) === root);

function failure(res: any, json: any, error: unknown): void {
  if (error instanceof VaultLockedError) {
    json(res, 423, { error: "The Vault is locked on this computer. Unlock it in the Vault page to use saved mailboxes." });
    return;
  }
  if (error instanceof EmailError) {
    const status = error.code === "not-found" ? 404 : error.code === "too-big" ? 413 : error.code === "network" || error.code === "server" || error.code === "sending" ? 502 : 400;
    json(res, status, { error: error.message, code: error.code });
    return;
  }
  json(res, 500, { error: error instanceof Error ? error.message : "The mailbox request could not be finished." });
}

export function createEmailRoutes(deps: { service: EmailService }): RouteHandler {
  const { service } = deps;
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (path !== "/api/email" && !path.startsWith("/api/email/")) return PASS;
    if (!auth.scopes.includes("admin")) return json(res, 403, userError("serverError.mailbox.adminOnly"));
    res.setHeader("Cache-Control", "no-store");
    const search = (url as URL | undefined)?.searchParams ?? new URLSearchParams((req.url ?? "").split("?")[1] ?? "");
    if (path === "/api/email") return method === "GET" ? json(res, 200, service.status()) : json(res, 405, { error: "method not allowed" });

    if (path === "/api/email/rules") {
      if (method !== "GET") return json(res, 405, { error: "method not allowed" });
      return json(res, 200, service.rulesList());
    }
    const ruleMatch = RULES.exec(path);
    if (ruleMatch) {
      if (method !== "PUT") return json(res, 405, { error: "method not allowed" });
      if (!isJson(req)) return json(res, 415, { error: "content-type must be application/json" });
      let botId: string;
      try { botId = decodeURIComponent(ruleMatch[1]!); } catch { return json(res, 400, { error: "That Worker id is not valid." }); }
      const parsed = rulesBody.safeParse(await readBody(req, 20_480));
      if (!parsed.success) return json(res, 400, { error: "Enter a list of email addresses or @domain patterns." });
      const invalid = parsed.data.recipients.find((entry) => normalizeRecipient(entry) === null);
      if (invalid) return json(res, 400, { error: `"${invalid}" is not a full email address or an @domain.` });
      return json(res, 200, { rule: service.rules.set(botId, parsed.data.recipients) });
    }

    if (path === "/api/email/accounts") {
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      if (!isJson(req)) return json(res, 415, { error: "content-type must be application/json" });
      const parsed = body.safeParse(await readBody(req, 20_480));
      if (!parsed.success) return json(res, 400, userError("serverError.mailbox.addressAndPassword"));
      try { return json(res, 200, await service.connect(parsed.data)); }
      catch (error) { failure(res, json, error); return; }
    }

    const one = ACCOUNT.exec(path);
    let address: string | null = null;
    try { address = one ? decodeURIComponent(one[1]!) : null; } catch {}
    if (!one || !address) return json(res, 404, { error: "not found" });
    const rest = one[2] ?? "";
    try {
      if (!rest) return method === "DELETE" ? json(res, 200, service.disconnect(address)) : json(res, 405, { error: "method not allowed" });

      if (rest === "folders") {
        if (method !== "GET") return json(res, 405, { error: "method not allowed" });
        return json(res, 200, await service.folders(address, { cachedOnly: search.get("cached") === "1" }));
      }
      if (rest === "messages") {
        if (method !== "GET") return json(res, 405, { error: "method not allowed" });
        const mailbox = search.get("mailbox") || "INBOX";
        const limit = Math.min(50, Math.max(1, Number(search.get("limit") ?? 20) || 20));
        const beforeRaw = search.get("beforeUid");
        const beforeUid = beforeRaw && /^\d+$/u.test(beforeRaw) ? Number(beforeRaw) : undefined;
        return json(res, 200, await service.messages(address, { mailbox, limit, ...(beforeUid ? { beforeUid } : {}) }, { cachedOnly: search.get("cached") === "1" }));
      }
      if (rest === "search") {
        if (method !== "GET") return json(res, 405, { error: "method not allowed" });
        const mailbox = search.get("mailbox") || "INBOX";
        const limit = Math.min(50, Math.max(1, Number(search.get("limit") ?? 20) || 20));
        return json(res, 200, await service.search(address, {
          mailbox, limit,
          ...(search.get("text") ? { text: search.get("text")! } : {}), ...(search.get("from") ? { from: search.get("from")! } : {}),
          ...(search.get("to") ? { to: search.get("to")! } : {}), ...(search.get("subject") ? { subject: search.get("subject")! } : {}),
          ...(search.get("since") ? { since: search.get("since")! } : {}), ...(search.get("before") ? { before: search.get("before")! } : {}),
          ...(search.get("unread") === "1" ? { unread: true } : {}),
        }));
      }
      const messageMatch = MESSAGE.exec(rest);
      if (messageMatch) {
        if (method !== "GET") return json(res, 405, { error: "method not allowed" });
        const uid = Number(messageMatch[1]);
        const mailbox = search.get("mailbox") || "INBOX";
        if (messageMatch[2] === undefined && messageMatch[0].endsWith("/attachments")) {
          return json(res, 200, await service.attachments(address, { mailbox, uid }));
        }
        if (messageMatch[2] === undefined) {
          return json(res, 200, await service.read(address, { mailbox, uid }, { cachedOnly: search.get("cached") === "1" }));
        }
        const index = Number(messageMatch[2]);
        const file = await service.attachment(address, { mailbox, uid, index });
        const name = safeFilename(file.filename);
        res.setHeader("Content-Type", file.contentType || "application/octet-stream");
        res.setHeader("Content-Length", String(file.content.length));
        res.setHeader("Content-Disposition", `attachment; filename="${name.replace(/[^\x20-\x7e]/gu, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.writeHead(200);
        res.end(file.content);
        return;
      }

      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      if (!isJson(req)) return json(res, 415, { error: "content-type must be application/json" });

      if (rest === "test") return json(res, 200, await service.sendTest(address));
      if (rest === "outgoing") {
        const fields = outgoing.safeParse(await readBody(req, 20_480));
        if (!fields.success) return json(res, 400, userError("serverError.mailbox.outgoingFields"));
        return json(res, 200, await service.checkOutgoing(address, fields.data));
      }
      if (rest === "flags") {
        const parsed = flagsBody.safeParse(await readBody(req, 20_480));
        if (!parsed.success) return json(res, 400, { error: "Choose 1 to 50 messages and whether they are read." });
        return json(res, 200, await service.setSeen(address, parsed.data));
      }
      if (rest === "move") {
        const parsed = moveBody.safeParse(await readBody(req, 20_480));
        if (!parsed.success) return json(res, 400, { error: "Choose 1 to 50 messages and one folder or role to move them to." });
        return json(res, 200, await service.move(address, parsed.data));
      }
      if (rest === "label") {
        const parsed = labelBody.safeParse(await readBody(req, 20_480));
        if (!parsed.success) return json(res, 400, { error: "Choose 1 to 50 messages and one label folder." });
        return json(res, 200, await service.label(address, parsed.data));
      }
      if (rest === "drafts") {
        const parsed = draftBody.safeParse(await readBody(req, 900_000));
        if (!parsed.success) return json(res, 400, { error: "The draft is missing a subject or text, or has invalid fields." });
        if (!uploadedFiles(parsed.data.attachments)) return json(res, 400, { error: "Only files uploaded to Knowaly can be attached." });
        return json(res, 200, await service.saveDraft(address, parsed.data));
      }
      if (rest === "send") {
        const parsed = sendBody.safeParse(await readBody(req, 900_000));
        if (!parsed.success) return json(res, 400, { error: "The message is missing a recipient or text, or has invalid fields." });
        if (!uploadedFiles(parsed.data.attachments)) return json(res, 400, { error: "Only files uploaded to Knowaly can be attached." });
        if (!parsed.data.to?.length && !parsed.data.replyToUid) return json(res, 400, { error: "Give at least one recipient." });
        if (parsed.data.replyAll && !parsed.data.replyToUid) return json(res, 400, { error: "Reply all needs the message it answers." });
        return json(res, 200, await service.send(address, parsed.data));
      }
      return json(res, 404, { error: "not found" });
    } catch (error) {
      failure(res, json, error);
    }
  };
}
