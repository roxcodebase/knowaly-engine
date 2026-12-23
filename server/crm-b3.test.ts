import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { crmThreadKey, type CrmActor } from "../shared/crm.ts";
import { CrmError, CrmManager } from "./crm.ts";
import type { CrmMailSummaryEntry, CrmMailTransport } from "./crm-mail.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };

class FakeMail implements CrmMailTransport {
  accounts = ["me@example.com"];
  state: "connected" | "signed-out" | "unavailable" = "connected";
  foldersData = [
    { path: "INBOX", name: "Inbox", role: "inbox", selectable: true, unread: 0, total: 0 },
    { path: "Sent", name: "Sent", role: "sent", selectable: true, unread: 0, total: 0 },
    { path: "Drafts", name: "Drafts", role: "drafts", selectable: true, unread: 0, total: 0 },
    { path: "Trash", name: "Trash", role: "trash", selectable: true, unread: 0, total: 0 },
  ];
  data: Record<string, CrmMailSummaryEntry[]> = {};
  bodies: Record<string, string> = {};
  sent: Array<{ to: string[]; subject: string; text: string }> = [];
  seq = 0;

  status() { return { state: this.state, accounts: this.accounts }; }
  async folders(address: string) { return { account: address, folders: this.foldersData }; }
  async messages(address: string, input: { mailbox?: string; limit?: number }) {
    const mailbox = input.mailbox ?? "INBOX";
    const list = this.messagesFor(address, mailbox);
    return { account: address, mailbox, total: list.length, messages: list.slice(0, input.limit ?? 50) };
  }
  async read(address: string, input: { mailbox?: string; uid: number }) {
    const mailbox = input.mailbox ?? "INBOX";
    const summary = this.messagesFor(address, mailbox).find((item) => item.uid === input.uid);
    return {
      account: address, mailbox, uid: input.uid, from: summary?.from ?? "", to: summary?.to ?? [], cc: [], replyTo: [],
      subject: summary?.subject ?? "", date: summary?.date ?? null, unread: summary?.unread ?? false,
      text: this.bodies[`${address}:${mailbox}:${input.uid}`] ?? "Message text",
      truncated: false, attachments: [], messageId: summary?.messageId, inReplyTo: summary?.inReplyTo, references: summary?.references,
    };
  }
  async saveDraft() { return { account: "me@example.com", mailbox: "Drafts", uid: 1 }; }
  async send(address: string, input: { to?: string[]; subject: string; text: string }) {
    const to = input.to ?? [];
    this.seq += 1;
    const messageId = `<sent-${this.seq}@example.com>`;
    this.sent.push({ to, subject: input.subject, text: input.text });
    this.messagesFor(address, "Sent").push({ uid: this.seq, from: address, to, subject: input.subject, date: new Date(NOW).toISOString(), unread: false, messageId });
    return { account: address, messageId, accepted: to, rejected: [], filed: true };
  }
  async move() { return { moved: [] }; }
  async setSeen() { return { seen: true }; }
  messagesFor(address: string, mailbox: string) {
    const key = `${address}:${mailbox}`;
    this.data[key] ??= [];
    return this.data[key];
  }
  addMail(address: string, mailbox: string, summary: Omit<CrmMailSummaryEntry, "uid">, text = "") {
    this.seq += 1;
    const uid = this.seq;
    this.messagesFor(address, mailbox).push({ ...summary, uid });
    this.bodies[`${address}:${mailbox}:${uid}`] = text;
    return uid;
  }
}

function setup(mail: FakeMail | null = new FakeMail()) {
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-b3-"));
  let now = NOW;
  const manager = new CrmManager({ file: join(dir, "crm.db"), filesDir: join(dir, "files"), now: () => now, mail });
  return { crm: manager, mail: mail as FakeMail, file: join(dir, "crm.db"), setNow: (value: number) => { now = value; return now; } };
}

function pipelineOf(crm: CrmManager, ws = "ws-1") {
  return crm.listPipelines(ws).find((item) => item.isDefault)!;
}
function person(crm: CrmManager, ws: string, name: string, email: string, actor: CrmActor = OWNER, methods: unknown[] = []) {
  return crm.saveContact(ws, null, { name, email, status: "lead", ...(methods.length ? { methods } : {}) }, actor);
}
function lead(crm: CrmManager, ws: string, title: string, contactId: string, actor: CrmActor = OWNER) {
  const p = pipelineOf(crm, ws);
  return crm.saveDeal(ws, null, { title, amount: "1250", pipelineId: p.id, stageId: p.stages[0]!.id, contactId }, actor);
}
function incoming(mail: FakeMail, from: string, subject: string, messageId: string, to = ["me@example.com"], inReplyTo?: string, references?: string[]) {
  return mail.addMail("me@example.com", "INBOX", {
    from, to, subject, date: new Date(NOW + 1000).toISOString(), unread: true, messageId, inReplyTo, references,
  }, "Reply body");
}

function replyAt(file: string, table: "crm_contacts" | "crm_deals", id: string): number | null {
  const db = new DatabaseSync(file);
  const row = db.prepare(`SELECT reply_at FROM ${table} WHERE id = ?`).get(id) as { reply_at: number | null } | undefined;
  db.close();
  return row?.reply_at ?? null;
}

describe("B3 CRM mail panel, auto-link, reply detection and unlink", () => {
  it("auto-links a new thread on sync when there is one match and shows it on the timeline", async () => {
    const { crm, mail } = setup();
    const ws = "ws-1";
    const ada = person(crm, ws, "Ada Lovelace", "ada@work.test", OWNER, [
      { kind: "email", label: "work", value: "ada@work.test", primary: true },
      { kind: "email", label: "home", value: "ada@home.test", primary: false },
    ]);
    const acme = crm.saveCompany(ws, null, { name: "Acme" }, OWNER);
    crm.saveContact(ws, ada.id, { companyId: acme.id }, OWNER);
    const uid = incoming(mail, "Ada <ada@home.test>", "Hello from home", "<auto-1@home.test>");
    const synced = await crm.syncMail(ws, MEMBER);
    expect(synced.accounts).toBe(1);
    const panel = await crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid }, MEMBER);
    expect(panel.links).toHaveLength(1);
    expect(panel.links[0]).toMatchObject({ recordType: "contact", recordId: ada.id, name: "Ada Lovelace", subtitle: "Acme", owner: OWNER.id });
    expect(panel.links[0]!.lastActivity).toBeGreaterThan(0);
    expect(panel.candidates).toEqual([]);
    const timeline = crm.timeline(ws, "contact", ada.id, OWNER);
    expect(timeline.some((entry) => entry.kind === "mail" && /auto-linked|Linked mail|Hello from home/i.test(`${entry.title} ${entry.body}`))).toBe(true);
  });

  it("shows a chooser for several matches and keeps the thread unlinked until one is picked", async () => {
    const { crm, mail } = setup();
    const ws = "ws-1";
    const ada = person(crm, ws, "Ada Lovelace", "ada@work.test");
    const deal = lead(crm, ws, "Ada redesign", ada.id);
    const uid = incoming(mail, "Ada <ada@work.test>", "Several matches", "<several-1@work.test>");
    await crm.syncMail(ws, MEMBER);
    const before = await crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid }, MEMBER);
    expect(before.links).toEqual([]);
    expect(before.candidates.map((item) => `${item.recordType}:${item.recordId}`).sort()).toEqual([`contact:${ada.id}`, `deal:${deal.id}`].sort());
    const key = crmThreadKey({ messageId: "<several-1@work.test>" });
    expect(key).toMatch(/several-1@work.test/);
    crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: key, recordType: "deal", recordId: deal.id, subject: "Several matches", folder: "INBOX", uid, lastAt: NOW }, MEMBER);
    const after = await crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid }, MEMBER);
    expect(after.links.map((item) => item.recordId)).toEqual([deal.id]);
    expect(after.links[0]).toMatchObject({ recordType: "deal", name: "Ada redesign", stage: pipelineOf(crm, ws).stages[0]!.name, owner: OWNER.id });
    expect(after.candidates).toEqual([]);
  });

  it("offers no chooser for no match, adds a person or a lead with a person, and Undo removes what it created", async () => {
    const { crm, mail } = setup();
    const ws = "ws-1";
    const uid = incoming(mail, "Stranger <stranger@example.com>", "New enquiry", "<no-match-1@example.com>");
    await crm.syncMail(ws, MEMBER);
    const panel = await crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid }, MEMBER);
    expect(panel.links).toEqual([]);
    expect(panel.candidates).toEqual([]);
    const key = crmThreadKey({ messageId: "<no-match-1@example.com>" });
    const mailPayload = { name: "Stranger", email: "stranger@example.com", mailbox: "me@example.com", folder: "INBOX", uid, threadKey: key, subject: "New enquiry", lastAt: NOW };
    const addedLead = crm.addToCrmFromMail(ws, { ...mailPayload, target: "lead" }, MEMBER);
    expect(addedLead.createdContact).toBe(true);
    expect(addedLead.createdDeal).toBe(true);
    expect(addedLead.contact).toMatchObject({ name: "Stranger", email: "stranger@example.com" });
    expect(addedLead.deal).toMatchObject({ title: "New enquiry", contactId: addedLead.contact.id });
    expect(addedLead.dealLink?.recordType).toBe("deal");
    let linked = await crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid }, MEMBER);
    expect(linked.links.map((item) => item.recordType).sort()).toEqual(["contact", "deal"]);
    const undone = crm.undoMailAdd(ws, addedLead.undo, MEMBER);
    expect(undone).toEqual({ ok: true, removedContact: true, removedDeal: true });
    expect(crm.listContacts(ws, { q: "stranger@example.com" }).total).toBe(0);
    expect(crm.listDeals(ws, { q: "New enquiry" }).total).toBe(0);
    linked = await crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid }, MEMBER);
    expect(linked.links).toEqual([]);

    // Person-only add and Undo leaves no contact behind.
    const uid2 = incoming(mail, "Solo <solo@example.com>", "Solo question", "<no-match-2@example.com>");
    await crm.syncMail(ws, MEMBER);
    const key2 = crmThreadKey({ messageId: "<no-match-2@example.com>" });
    const addedPerson = crm.addToCrmFromMail(ws, { ...mailPayload, name: "Solo", email: "solo@example.com", uid: uid2, threadKey: key2, subject: "Solo question" }, MEMBER);
    expect(addedPerson.createdContact).toBe(true);
    expect(addedPerson.deal).toBeNull();
    expect(crm.undoMailAdd(ws, addedPerson.undo, MEMBER)).toEqual({ ok: true, removedContact: true });
    expect(crm.listContacts(ws, { q: "solo@example.com" }).total).toBe(0);
  });

  it("marks replies on linked threads, moves the reply stage, logs the event and stops campaigns", async () => {
    const { crm, mail, file } = setup();
    const ws = "ws-1";
    const p = pipelineOf(crm, ws);
    const replyStage = p.stages[1]!;
    crm.updatePipeline(ws, p.id, { replyStageId: replyStage.id }, OWNER);
    const ada = person(crm, ws, "Ada Lovelace", "ada@example.com");
    const deal = lead(crm, ws, "Website", ada.id);
    const uid0 = incoming(mail, "Ada <ada@example.com>", "First contact", "<linked-root@example.com>");
    const key = crmThreadKey({ messageId: "<linked-root@example.com>" });
    crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: key, recordType: "deal", recordId: deal.id, subject: "First contact", folder: "INBOX", uid: uid0, lastAt: NOW }, OWNER);
    crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: key, recordType: "contact", recordId: ada.id, subject: "First contact", folder: "INBOX", uid: uid0, lastAt: NOW }, OWNER);

    const template = crm.saveTemplate(ws, null, { name: "Intro", subject: "Hello {{person.name}}", body: "Body", active: true, isDefault: true }, OWNER);
    const campaign = await crm.saveCampaign(ws, null, {
      name: "Follow-up", templateId: template.id, mailbox: "me@example.com", sendAt: NOW + 86_400_000, dailyCap: 5,
      recipients: [{ type: "contact", id: ada.id }],
    }, OWNER);
    await crm.approveCampaign(ws, campaign.campaign.id, OWNER);
    expect((await crm.getCampaign(ws, campaign.campaign.id, OWNER)).recipients[0]!.status).toBe("queued");

    incoming(mail, "Ada <ada@example.com>", "Re: First contact", "<reply-linked-1@example.com>", ["me@example.com"], "<linked-root@example.com>", ["<linked-root@example.com>"]);
    const inbox = await crm.listMail(ws, { view: "inbox" }, MEMBER);
    const replyItem = inbox.items.find((item) => item.subject === "Re: First contact")!;
    expect(replyAt(file, "crm_contacts", ada.id)).toBe(NOW);
    const moved = crm.getDeal(ws, deal.id).deal;
    expect(replyAt(file, "crm_deals", deal.id)).toBe(NOW);
    expect(moved.stageId).toBe(replyStage.id);
    expect(crm.timeline(ws, "deal", deal.id, OWNER).some((entry) => entry.kind === "mail" && entry.title.startsWith("Reply received:"))).toBe(true);
    expect(crm.timeline(ws, "contact", ada.id, OWNER).some((entry) => entry.kind === "mail" && entry.title.startsWith("Reply received:"))).toBe(true);
    const stopped = await crm.getCampaign(ws, campaign.campaign.id, OWNER);
    expect(stopped.recipients[0]!.status).toBe("stopped");
    expect(stopped.recipients[0]!.error).toMatch(/reply/i);
    const thread = await crm.getMailThread(ws, { account: "me@example.com", folder: "INBOX", uid: replyItem.uid }, OWNER);
    expect(thread.events.some((event) => event.direction === "inbound" && event.status === "reply_received")).toBe(true);
  });

  it("sets reply time without moving the stage when no reply stage is set, and ignores unlinked addresses", async () => {
    const { crm, mail, file } = setup();
    const ws = "ws-1";
    const p = pipelineOf(crm, ws);
    expect(p.replyStageId ?? null).toBeNull();
    const ada = person(crm, ws, "Ada Lovelace", "ada@example.com");
    const deal = lead(crm, ws, "Website", ada.id);
    const beforeStage = deal.stageId;
    const uid0 = incoming(mail, "Ada <ada@example.com>", "Thread root", "<plain-root@example.com>");
    const key = crmThreadKey({ messageId: "<plain-root@example.com>" });
    crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: key, recordType: "deal", recordId: deal.id, subject: "Thread root", folder: "INBOX", uid: uid0, lastAt: NOW }, OWNER);
    crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: key, recordType: "contact", recordId: ada.id, subject: "Thread root", folder: "INBOX", uid: uid0, lastAt: NOW }, OWNER);
    incoming(mail, "Ada <ada@example.com>", "Re: Thread root", "<plain-reply@example.com>", ["me@example.com"], "<plain-root@example.com>", ["<plain-root@example.com>"]);
    await crm.listMail(ws, { view: "inbox" }, MEMBER);
    expect(replyAt(file, "crm_contacts", ada.id)).toBe(NOW);
    expect(crm.getDeal(ws, deal.id).deal.stageId).toBe(beforeStage);
    expect(replyAt(file, "crm_deals", deal.id)).toBe(NOW);

    const stranger = person(crm, ws, "Other Person", "other@example.com");
    crm.saveContact(ws, stranger.id, { name: "Other Person" }, OWNER);
    const otherUid = incoming(mail, "Nobody <nobody@unknown.test>", "Unlinked note", "<unknown-1@unknown.test>");
    await crm.listMail(ws, { view: "inbox" }, MEMBER);
    expect(replyAt(file, "crm_contacts", stranger.id)).toBeNull();
    const panel = await crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid: otherUid }, OWNER);
    expect(panel.links).toEqual([]);
  });

  it("records outbound mail from the mail page on a linked thread and links unlink only", async () => {
    const { crm, mail } = setup();
    const ws = "ws-1";
    const ada = person(crm, ws, "Ada Lovelace", "ada@example.com");
    const deal = lead(crm, ws, "Website", ada.id);
    const uid0 = incoming(mail, "Ada <ada@example.com>", "Outbound thread", "<out-root@example.com>");
    const key = crmThreadKey({ messageId: "<out-root@example.com>" });
    const link = crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: key, recordType: "deal", recordId: deal.id, subject: "Outbound thread", folder: "INBOX", uid: uid0, lastAt: NOW }, MEMBER);
    crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: key, recordType: "contact", recordId: ada.id, subject: "Outbound thread", folder: "INBOX", uid: uid0, lastAt: NOW }, MEMBER);

    const recorded = crm.recordMailPageSent(ws, { mailbox: "me@example.com", folder: "Sent", uid: 99, threadKey: key, subject: "Re: Outbound thread", text: "Hello", to: ["ada@example.com"], messageId: "<page-sent-1@example.com>" }, OWNER);
    expect(recorded.recorded).toBe(true);
    expect(recorded.event).toMatchObject({ direction: "outbound", status: "sent", dealId: deal.id, contactId: ada.id, threadKey: key });
    const unlinked = crm.recordMailPageSent(ws, { mailbox: "me@example.com", threadKey: "thread:unlinked", subject: "Loose", to: ["ada@example.com"] }, OWNER);
    expect(unlinked).toEqual({ ok: true, recorded: false, event: null });
    const timelineBefore = crm.timeline(ws, "contact", ada.id, OWNER).filter((entry) => entry.kind === "mail");
    expect(timelineBefore.some((entry) => entry.title.startsWith("Email sent:"))).toBe(true);

    crm.unlinkMailThread(ws, link.id, MEMBER);
    expect(crm.getDeal(ws, deal.id).deal.id).toBe(deal.id);
    expect(crm.getContact(ws, ada.id).contact.id).toBe(ada.id);
    const timelineAfter = crm.timeline(ws, "contact", ada.id, OWNER).filter((entry) => entry.kind === "mail");
    expect(timelineAfter.some((entry) => entry.title.startsWith("Email sent:"))).toBe(true);
    expect(crm.timeline(ws, "deal", deal.id, OWNER).some((entry) => entry.kind === "mail")).toBe(true);
    const panel = await crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid: uid0 }, OWNER);
    expect(panel.links.some((item) => item.recordId === deal.id)).toBe(false);
    expect(panel.links.some((item) => item.recordId === ada.id)).toBe(true);
  });

  it("refuses rights, wrong workspace and missing mail plugin, and checks panel and sent route rights", async () => {
    const { crm, mail } = setup();
    const ws = "ws-1";
    const ada = person(crm, ws, "Ada Lovelace", "ada@example.com");
    const deal = lead(crm, ws, "Website", ada.id);
    const uid = incoming(mail, "Ada <ada@example.com>", "Rights thread", "<rights-root@example.com>");
    const key = crmThreadKey({ messageId: "<rights-root@example.com>" });
    crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: key, recordType: "deal", recordId: deal.id, subject: "Rights thread", folder: "INBOX", uid, lastAt: NOW }, OWNER);
    crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: key, recordType: "contact", recordId: ada.id, subject: "Rights thread", folder: "INBOX", uid, lastAt: NOW }, OWNER);

    const noMail = crm.saveRole(ws, null, { name: "No mail", permissions: [], memberIds: [MEMBER.id] }, OWNER);
    await expect(crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid }, MEMBER)).rejects.toThrow(/Missing right|mail\.view/i);
    expect(() => crm.checkRoutePermission(ws, "GET", "/api/crm/mail/panel", MEMBER)).toThrow(/Missing right/);
    expect(() => crm.checkRoutePermission(ws, "POST", "/api/crm/mail/sent", MEMBER)).toThrow(/Missing right/);
    const mailPayload = { name: "X", email: "x@example.com", mailbox: "me@example.com", folder: "INBOX", uid, threadKey: key, subject: "Rights thread", lastAt: NOW };
    expect(() => crm.addToCrmFromMail(ws, mailPayload, MEMBER)).toThrow(/Missing right/);
    expect(() => crm.recordMailPageSent(ws, { mailbox: "me@example.com", threadKey: key, subject: "X", to: ["ada@example.com"] }, MEMBER)).toThrow(/Missing right/);

    // Mail view without person view: a linked person gets a clear entity-right error.
    crm.saveRole(ws, noMail.id, { name: "Mail only", permissions: ["mail.view"], memberIds: [MEMBER.id] }, OWNER);
    await expect(crm.mailPanel(ws, { account: "me@example.com", folder: "INBOX", uid }, MEMBER)).rejects.toThrow(/Missing right: persons\.view/i);
    expect(() => crm.checkRoutePermission(ws, "GET", "/api/crm/mail/panel", MEMBER)).not.toThrow();
    expect(() => crm.checkRoutePermission(ws, "POST", "/api/crm/mail/sent", MEMBER)).toThrow(/Missing right/);

    // A different workspace cannot see the panel or link.
    await expect(crm.mailPanel("ws-2", { account: "me@example.com", folder: "INBOX", uid, threadKey: key }, OWNER)).resolves.toMatchObject({ links: [], candidates: [] });
    expect(() => crm.addToCrmFromMail("ws-2", { ...mailPayload, contactId: ada.id }, OWNER)).toThrow(/not found/i);

    // No mail adapter (mail plugin off): the panel is unavailable with a clear error.
    const off = setup(null);
    await expect(off.crm.mailPanel("ws-1", { account: "me@example.com", folder: "INBOX", uid, threadKey: key }, OWNER)).rejects.toBeInstanceOf(CrmError);
  });
});
