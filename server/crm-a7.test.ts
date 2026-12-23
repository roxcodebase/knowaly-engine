import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { CRM_SCHEMA_VERSION, fillCrmTemplate, type CrmActor } from "../shared/crm.ts";
import { CrmManager } from "./crm.ts";
import type { CrmMailSummaryEntry, CrmMailTransport } from "./crm-mail.ts";

const NOW = Date.UTC(2026, 11, 23, 12, 0);
const OWNER: CrmActor = { id: "owner", role: "owner", kind: "person", name: "Owner" };
const ADMIN: CrmActor = { id: "admin-1", role: "admin", kind: "person", name: "Admin" };
const MEMBER: CrmActor = { id: "member-1", role: "member", kind: "person", name: "Member" };
const MEMBER2: CrmActor = { id: "member-2", role: "member", kind: "person", name: "Other" };
const AGENT: CrmActor = { id: "agent:bot-1", role: "member", kind: "agent", name: "Worker" };

class FakeMail implements CrmMailTransport {
  accounts = ["me@example.com"];
  state: "connected" | "signed-out" | "unavailable" = "connected";
  foldersData = [
    { path: "INBOX", name: "Inbox", role: "inbox", selectable: true, unread: 0, total: 0 },
    { path: "Drafts", name: "Drafts", role: "drafts", selectable: true, unread: 0, total: 0 },
    { path: "Sent", name: "Sent", role: "sent", selectable: true, unread: 0, total: 0 },
    { path: "Trash", name: "Trash", role: "trash", selectable: true, unread: 0, total: 0 },
  ];
  foldersByAccount: Record<string, CrmMailSummaryEntry[]> = {};
  bodies: Record<string, string> = {};
  sent: Array<{ to: string[]; subject: string; text: string }> = [];
  drafts: Array<{ subject: string; text: string; to?: string[] }> = [];
  reject = new Set<string>();
  failNext = "";
  seq = 0;

  status() {
    return { state: this.state, accounts: this.accounts };
  }
  async folders(address: string) {
    return { account: address, folders: this.foldersData };
  }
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
  async saveDraft(address: string, input: { subject: string; text: string; to?: string[]; mailbox?: string }) {
    this.drafts.push(input);
    const uid = this.messagesFor(address, "Drafts").length + 1;
    const summary: CrmMailSummaryEntry = { uid, from: address, to: input.to ?? [], subject: input.subject, date: new Date(NOW).toISOString(), unread: false };
    this.messagesFor(address, "Drafts").push(summary);
    return { account: address, mailbox: "Drafts", uid };
  }
  async send(address: string, input: { to?: string[]; subject: string; text: string }) {
    if (this.failNext) {
      const message = this.failNext;
      this.failNext = "";
      throw new Error(message);
    }
    const to = input.to ?? [];
    const rejected = to.filter((item) => this.reject.has(item));
    this.seq += 1;
    const messageId = `<sent-${this.seq}@example.com>`;
    if (rejected.length) return { account: address, messageId, accepted: [], rejected, filed: false };
    this.sent.push({ to, subject: input.subject, text: input.text });
    this.messagesFor(address, "Sent").push({
      uid: this.seq, from: address, to, subject: input.subject, date: new Date(NOW).toISOString(), unread: false, messageId,
    });
    return { account: address, messageId, accepted: to, rejected: [], filed: true };
  }
  async move() { return { moved: [] }; }
  async setSeen() { return { seen: true }; }
  messagesFor(address: string, mailbox: string) {
    const key = `${address}:${mailbox}`;
    this.foldersByAccount[key] ??= [];
    return this.foldersByAccount[key];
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
  const dir = mkdtempSync(join(tmpdir(), "omb-crm-a7-"));
  let now = NOW;
  const manager = new CrmManager({ file: join(dir, "crm.db"), filesDir: join(dir, "files"), now: () => now, mail });
  return {
    file: join(dir, "crm.db"), manager, mail,
    setNow: (value: number) => { now = value; return now; },
  };
}

function person(crm: CrmManager, ws: string, name = "Ada Lovelace", email = "ada@example.com", actor: CrmActor = OWNER) {
  return crm.saveContact(ws, null, { name, email, status: "lead" }, actor);
}
function company(crm: CrmManager, ws: string, name = "Acme & Sons", actor: CrmActor = OWNER) {
  return crm.saveCompany(ws, null, { name, domain: "acme.example" }, actor);
}
function lead(crm: CrmManager, ws: string, title = "Website <Redesign>", contactId?: string, companyId?: string, actor: CrmActor = OWNER) {
  const pipeline = crm.listPipelines(ws).find((item) => item.isDefault)!;
  return crm.saveDeal(ws, null, { title, amount: "1250.50", pipelineId: pipeline.id, stageId: pipeline.stages[0]!.id, ...(contactId ? { contactId } : {}), ...(companyId ? { companyId } : {}) }, actor);
}
function activeTemplate(crm: CrmManager, ws: string, actor: CrmActor = OWNER) {
  return crm.saveTemplate(ws, null, {
    name: "Intro", subject: "Hello {{person.name}} - {{lead.title}}",
    body: "Hi {{person.name}},\nOrganisation: {{organisation.name}}\nLead: {{lead.title}}\nQuote: {{quote.number}}\nWorkspace: {{workspace.name}}\nOwner: {{owner.name}}",
    category: "Sales", active: true, isDefault: true, tags: ["intro"],
  }, actor);
}

describe("A7 CRM mail, templates, events and campaigns", () => {
  it("fills and escapes templates, keeps one default and enforces roles and workspace", () => {
    const { manager: crm, file } = setup();
    const ws = "ws-1";
    const ada = person(crm, ws, "Ada <Admin> & Co");
    const acme = company(crm, ws);
    const deal = lead(crm, ws, "Website <Redesign>", ada.id, acme.id);
    const quote = crm.saveQuote(ws, null, { subject: "Proposal", contactId: ada.id, dealId: deal.id, companyId: acme.id, items: [{ name: "Work", quantity: 1, unitPrice: "100" }] }, OWNER);
    const template = activeTemplate(crm, ws);
    expect(template).toMatchObject({ name: "Intro", active: true, isDefault: true, ownerId: OWNER.id, tags: ["intro"] });

    const preview = crm.previewTemplate(ws, { templateId: template.id, contactId: ada.id, dealId: deal.id, companyId: acme.id, quoteId: quote.id }, OWNER);
    expect(preview.subject).toBe("Hello Ada <Admin> & Co - Website <Redesign>");
    expect(preview.body).toContain("Organisation: Acme & Sons");
    expect(preview.body).toContain(`Quote: ${quote.number}`);
    expect(preview.body).toContain(`Workspace: ${ws}`);
    expect(preview.body).toContain("Owner: Owner");
    expect(preview.variables["lead.amount"]).toBe("ZAR 1250.50");
    expect(preview.html).toContain("&lt;Admin&gt;");
    expect(preview.html).toContain("&lt;Redesign&gt;");
    expect(preview.html).toContain("&amp;");
    expect(preview.html).not.toContain("<Admin>");
    expect(preview.html).not.toContain("<Redesign>");
    const filled = fillCrmTemplate("Hi {{person.name}}", "Line {{person.name}}\nNext", { "person.name": "<b>x</b>" });
    expect(filled.html).toBe("<div>Line &lt;b&gt;x&lt;/b&gt;<br>Next</div>");

    const adminDefault = crm.saveTemplate(ws, null, { name: "Admin default", subject: "Admin", body: "Body", isDefault: true }, ADMIN);
    expect(crm.getTemplate(ws, template.id, OWNER).isDefault).toBe(false);
    expect(crm.getTemplate(ws, adminDefault.id, OWNER).isDefault).toBe(true);
    const own = crm.saveTemplate(ws, null, { name: "Member template", subject: "Hi {{person.name}}", body: "Member body" }, MEMBER);
    expect(own.ownerId).toBe(MEMBER.id);
    const memberList = crm.listTemplates(ws, {}, MEMBER);
    expect(memberList.items.map((item) => item.id).sort()).toEqual([own.id, adminDefault.id].sort());
    expect(() => crm.saveTemplate(ws, adminDefault.id, { name: "Hijack" }, MEMBER)).toThrow(/owner or an admin/i);
    expect(() => crm.removeTemplate(ws, adminDefault.id, MEMBER)).toThrow(/owner or an admin/i);
    expect(crm.listTemplates(ws, {}, ADMIN).total).toBe(3);
    expect(() => crm.saveTemplate(ws, null, { name: "Unknown var", subject: "Hi {{person.nope}}", body: "Body" }, MEMBER)).toThrow(/Unknown variable/i);
    expect(() => crm.saveTemplate(ws, null, { name: "Bad default", subject: "Hi", body: "Body", active: false, isDefault: true }, MEMBER)).toThrow(/inactive template/i);
    expect(() => crm.saveTemplate(ws, null, { name: "Agent", subject: "Hi", body: "Body" }, AGENT)).toThrow(/only people/i);
    expect(() => crm.saveTemplate(ws, null, { name: "Wrong owner", subject: "Hi", body: "Body", ownerId: OWNER.id }, MEMBER)).toThrow(/own templates/i);

    expect(crm.listTemplates("ws-2", {}, OWNER).total).toBe(0);
    expect(() => crm.getTemplate("ws-2", template.id, OWNER)).toThrow(/not found/i);
    expect(crm.removeTemplate(ws, adminDefault.id, ADMIN)).toEqual({ ok: true });
    const db = new DatabaseSync(file);
    const row = db.prepare("SELECT deleted_at, is_default FROM crm_templates WHERE id = ?").get(adminDefault.id) as { deleted_at: number | null; is_default: number };
    expect(row).toEqual({ deleted_at: NOW, is_default: 0 });
    db.close();
    expect(CRM_SCHEMA_VERSION).toBe(6);
    expect(crm.previewTemplate(ws, { subject: "Hi {{person.name}}", body: "Body", contactId: ada.id }, MEMBER).subject).toBe("Hi Ada <Admin> & Co");
  });

  it("sends CRM mail through the Module 3 adapter with approval, links, labels, events and replies", async () => {
    const mail = new FakeMail();
    const { manager: crm } = setup(mail);
    const ws = "ws-1";
    const ada = person(crm, ws);
    const acme = company(crm, ws);
    const deal = lead(crm, ws, "Website redesign", ada.id, acme.id);
    const quote = crm.saveQuote(ws, null, { subject: "Proposal", contactId: ada.id, dealId: deal.id, companyId: acme.id, items: [{ name: "Work", quantity: 1, unitPrice: "100" }] }, OWNER);
    const template = activeTemplate(crm, ws);

    const queued = await crm.composeMail(ws, {
      account: "me@example.com", contactId: ada.id, dealId: deal.id, companyId: acme.id, quoteId: quote.id,
      templateId: template.id, subject: "ignored", text: "ignored", cc: ["ops@example.com"],
    }, MEMBER);
    expect(queued).toMatchObject({ status: "queued", subject: "Hello Ada Lovelace - Website redesign", mailbox: "me@example.com" });
    expect(mail.drafts).toHaveLength(1);
    expect(mail.drafts[0]!.text).toContain("Organisation: Acme & Sons");
    const outbox = await crm.listMail(ws, { view: "outbox" }, ADMIN);
    expect(outbox.items).toHaveLength(1);
    expect(outbox.items[0]).toMatchObject({ eventId: queued.id, eventStatus: "queued", subject: "Hello Ada Lovelace - Website redesign" });
    expect(outbox.items[0]!.links.map((link) => link.recordType).sort()).toEqual(["company", "contact", "deal", "quote"]);

    await expect(crm.approveMailSend(ws, queued.id, MEMBER2)).rejects.toThrow(/sender or an admin/i);
    await expect(crm.approveMailSend(ws, queued.id, AGENT)).rejects.toThrow(/only people/i);
    const sent = await crm.approveMailSend(ws, queued.id, MEMBER);
    expect(sent).toMatchObject({ status: "sent", error: "" });
    expect(sent.threadKey).toBe("thread:sent-1@example.com");
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.subject).toBe("Hello Ada Lovelace - Website redesign");

    const sentView = await crm.listMail(ws, { view: "sent" }, MEMBER);
    expect(sentView.items).toHaveLength(1);
    expect(sentView.items[0]).toMatchObject({ eventId: queued.id, eventStatus: "sent" });
    expect(sentView.items[0]!.links.map((link) => link.recordType).sort()).toEqual(["company", "contact", "deal", "quote"]);

    const labels = crm.setMailLabels(ws, { mailbox: "me@example.com", threadKey: sent.threadKey, label: "Hot lead" }, MEMBER);
    expect(labels).toEqual(["Hot lead"]);
    expect((await crm.listMail(ws, { view: "sent", label: "hot lead" }, MEMBER)).items).toHaveLength(1);

    // A reply in the inbox updates the event and both timelines.
    mail.addMail("me@example.com", "INBOX", {
      from: "Ada Lovelace <ada@example.com>", to: ["me@example.com"], subject: "Re: Hello Ada Lovelace",
      date: new Date(NOW + 1000).toISOString(), unread: true, messageId: "<reply-1@example.com>", inReplyTo: "<sent-1@example.com>",
      references: ["<sent-1@example.com>"],
    }, "Thanks, looks good.");
    const inbox = await crm.listMail(ws, { view: "inbox" }, MEMBER);
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]!.eventStatus).toBe("reply_received");
    const thread = await crm.getMailThread(ws, { account: "me@example.com", folder: "INBOX", uid: inbox.items[0]!.uid }, MEMBER);
    expect(thread.events.map((event) => event.status)).toContain("reply_received");
    expect(thread.links.map((link) => link.recordType).sort()).toEqual(["company", "contact", "deal", "quote"]);
    const contactTimeline = crm.timeline(ws, "contact", ada.id, OWNER);
    expect(contactTimeline.some((entry) => entry.kind === "mail" && entry.title.startsWith("Reply received:") && entry.at >= NOW)).toBe(true);
    const dealTimeline = crm.timeline(ws, "deal", deal.id, OWNER);
    expect(dealTimeline.some((entry) => entry.kind === "mail" && entry.title.startsWith("Reply received:"))).toBe(true);

    // Manual link and show-all switch, labels and soft unlink.
    const looseUid = mail.addMail("me@example.com", "INBOX", {
      from: "Someone <someone@example.net>", to: ["me@example.com"], subject: "Loose message",
      date: new Date(NOW - 5000).toISOString(), unread: true, messageId: "<loose@example.net>",
    });
    expect((await crm.listMail(ws, { view: "inbox", all: false }, MEMBER)).items).toHaveLength(1);
    expect((await crm.listMail(ws, { view: "inbox", all: true }, MEMBER)).items).toHaveLength(2);
    const looseKey = "thread:loose@example.net";
    const link = crm.linkMailThread(ws, { mailbox: "me@example.com", threadKey: looseKey, folder: "INBOX", uid: looseUid, subject: "Loose message", lastAt: NOW, recordType: "organisation", recordId: acme.id }, MEMBER);
    expect(link).toMatchObject({ recordType: "company", name: "Acme & Sons", subtitle: "Organisation" });
    expect((await crm.listMail(ws, { view: "inbox", all: false }, MEMBER)).items).toHaveLength(2);
    expect((await crm.listMail("ws-2", { view: "inbox", all: false }, OWNER)).items).toHaveLength(0);
    expect(() => crm.unlinkMailThread(ws, link.id, MEMBER2)).toThrow(/person who linked|cannot|admin/i);
    expect(() => crm.linkMailThread("ws-2", { mailbox: "me@example.com", threadKey: looseKey, recordType: "company", recordId: acme.id }, OWNER)).toThrow(/not found/i);
    expect(crm.unlinkMailThread(ws, link.id, MEMBER)).toEqual({ ok: true });
    const db = new DatabaseSync(join(tmpdir(), "unused"));
    db.close();

    // Bounce and rejected recipient become failed events.
    const bounceQueued = await crm.composeMail(ws, { account: "me@example.com", contactId: ada.id, subject: "Second", text: "Body" }, MEMBER);
    const bounceSent = await crm.approveMailSend(ws, bounceQueued.id, MEMBER);
    expect(bounceSent.status).toBe("sent");
    mail.addMail("me@example.com", "INBOX", {
      from: "Mail Delivery System <mailer-daemon@example.com>", to: ["me@example.com"], subject: "Delivery Status Notification (Failure)",
      date: new Date(NOW + 2000).toISOString(), unread: true, messageId: "<bounce@example.com>",
    }, "Your message to ada@example.com could not be delivered.");
    const synced = await crm.syncMail(ws, MEMBER);
    expect(synced.failures).toBe(1);
    const failedTimeline = crm.timeline(ws, "contact", ada.id, OWNER);
    expect(failedTimeline.some((entry) => entry.title.startsWith("Email failed:"))).toBe(true);

    const bad = person(crm, ws, "Bad Recipient", "bad@example.com");
    const rejectedQueued = await crm.composeMail(ws, { account: "me@example.com", contactId: bad.id, subject: "Rejected", text: "Body" }, MEMBER);
    mail.reject.add("bad@example.com");
    const rejected = await crm.approveMailSend(ws, rejectedQueued.id, MEMBER);
    expect(rejected.status).toBe("failed");
    expect(rejected.error).toMatch(/Rejected by the mail server/);
    await expect(crm.composeMail(ws, { account: "me@example.com", contactId: ada.id, subject: "Agent", text: "Body" }, AGENT)).rejects.toThrow(/only people/i);

    // With no mail adapter, views stay safe and nothing else breaks.
    const plain = setup(null);
    expect(plain.manager.mailAccountStatus("ws-1", OWNER).connected).toBe(false);
    expect((await plain.manager.listMail("ws-1", { view: "inbox" }, OWNER)).items).toEqual([]);
    await expect(plain.manager.composeMail("ws-1", { account: "me@example.com", to: ["ada@example.com"], subject: "Hi", text: "Body" }, OWNER)).rejects.toThrow(/not available/i);
  });

  it("runs approved campaigns with review snapshots, daily caps, pause/stop and stop-on-reply", async () => {
    const mail = new FakeMail();
    const { manager: crm, setNow, file } = setup(mail);
    const ws = "ws-1";
    const ada = person(crm, ws, "Ada Lovelace", "ada@example.com");
    const ben = person(crm, ws, "Ben Carter", "ben@example.com");
    const cara = person(crm, ws, "Cara Diaz", "cara@example.com");
    const dan = person(crm, ws, "Dan Evans", "dan@example.com");
    const acme = company(crm, ws);
    const deal = lead(crm, ws, "Website redesign", ada.id, acme.id);
    const template = activeTemplate(crm, ws);

    const draft = await crm.saveCampaign(ws, null, {
      name: "Launch", templateId: template.id, mailbox: "me@example.com", sendAt: null, dailyCap: 1,
      recipients: [{ type: "contact", id: ben.id }, { type: "deal", id: deal.id }],
    }, MEMBER);
    expect(draft.campaign).toMatchObject({ status: "draft", recipientsTotal: 2, recipientsQueued: 2, dailyCap: 1 });
    expect(draft.recipients.map((item) => item.subject)).toEqual(["Hello Ben Carter -", "Hello Ada Lovelace - Website redesign"]);
    expect(draft.recipients[1]!.body).toContain("Organisation: Acme & Sons");
    expect((await crm.listCampaigns(ws, {}, MEMBER)).items.map((item) => item.id)).toEqual([draft.campaign.id]);
    expect((await crm.listCampaigns(ws, {}, MEMBER2)).items).toHaveLength(0);
    expect((await crm.listCampaigns(ws, {}, ADMIN)).items).toHaveLength(1);
    expect(mail.sent).toHaveLength(0);
    await expect(crm.approveCampaign(ws, draft.campaign.id, MEMBER2)).rejects.toThrow(/owner or an admin/i);
    await expect(crm.saveCampaign(ws, null, { name: "Agent", templateId: template.id, recipients: [{ type: "contact", id: ben.id }] }, AGENT)).rejects.toThrow(/only people/i);
    expect((await crm.listCampaigns("ws-2", {}, OWNER)).items).toHaveLength(0);

    // Draft never sends, even after its send time passes.
    const reviewed = await crm.getCampaign(ws, draft.campaign.id, MEMBER);
    expect(reviewed.campaign.status).toBe("draft");
    expect(reviewed.recipients.every((item) => item.status === "queued")).toBe(true);
    expect(mail.sent).toHaveLength(0);

    // Approval sends up to the daily cap; the rest waits for the next day.
    const approved = await crm.approveCampaign(ws, draft.campaign.id, MEMBER);
    expect(approved.campaign.status).toBe("approved");
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.to).toEqual(["ben@example.com"]);
    expect(approved.recipients.map((item) => item.status)).toEqual(["sent", "queued"]);
    expect(approved.campaign).toMatchObject({ recipientsSent: 1, recipientsQueued: 1 });
    const firstEvent = (await crm.listMail(ws, { view: "sent" }, MEMBER)).items[0]!;
    expect(firstEvent.eventId).toBeTruthy();

    // Pause stops dispatch; resume sends the next batch.
    const paused = await crm.setCampaignStatus(ws, draft.campaign.id, "pause", MEMBER);
    expect(paused.campaign.status).toBe("paused");
    setNow(NOW + 86_400_000);
    await crm.listCampaigns(ws, {}, MEMBER);
    expect(mail.sent).toHaveLength(1);
    const resumed = await crm.setCampaignStatus(ws, draft.campaign.id, "resume", MEMBER);
    expect(mail.sent).toHaveLength(2);
    expect(mail.sent[1]!.to).toEqual(["ada@example.com"]);
    expect(resumed.campaign.status).toBe("completed");

    // A reply stops queued campaign mail for that person as well.
    const queuedForReply = await crm.saveCampaign(ws, null, {
      name: "Follow-up", templateId: template.id, mailbox: "me@example.com", sendAt: NOW + 86_400_000 + 5000, dailyCap: 5,
      recipients: [{ type: "contact", id: ada.id }],
    }, MEMBER);
    await crm.approveCampaign(ws, queuedForReply.campaign.id, MEMBER);
    const adaSentEvent = (await crm.listMail(ws, { view: "sent" }, MEMBER)).items.find((item) => item.to.includes("ada@example.com"))!;
    const adaSent = mail.messagesFor("me@example.com", "Sent").find((item) => item.uid === adaSentEvent.uid)!;
    mail.addMail("me@example.com", "INBOX", {
      from: "Ada Lovelace <ada@example.com>", to: ["me@example.com"], subject: "Re: Hello Ada",
      date: new Date(NOW + 86_400_000 + 6000).toISOString(), unread: true, messageId: "<reply-2@example.com>",
      inReplyTo: adaSent.messageId, references: [adaSent.messageId!],
    });
    await crm.listMail(ws, { view: "inbox" }, MEMBER);
    const stoppedByReply = await crm.getCampaign(ws, queuedForReply.campaign.id, MEMBER);
    expect(stoppedByReply.recipients[0]!.status).toBe("stopped");
    expect(stoppedByReply.recipients[0]!.error).toMatch(/reply/i);
    setNow(NOW + 86_400_000 + 10_000);
    await crm.listCampaigns(ws, {}, MEMBER);
    expect(mail.sent).toHaveLength(2);

    // Stop marks queued recipients stopped; delete is soft.
    const third = await crm.saveCampaign(ws, null, {
      name: "Paused then stopped", templateId: template.id, mailbox: "me@example.com", sendAt: null, dailyCap: 1,
      recipients: [{ type: "contact", id: cara.id }, { type: "contact", id: dan.id }],
    }, MEMBER);
    await crm.approveCampaign(ws, third.campaign.id, MEMBER);
    expect(mail.sent).toHaveLength(3);
    const stopped = await crm.setCampaignStatus(ws, third.campaign.id, "stop", MEMBER);
    expect(stopped.campaign.status).toBe("stopped");
    expect(stopped.recipients.map((item) => item.status)).toEqual(["sent", "stopped"]);
    setNow(NOW + 2 * 86_400_000);
    await crm.listCampaigns(ws, {}, MEMBER);
    expect(mail.sent).toHaveLength(3);
    await expect(crm.setCampaignStatus(ws, third.campaign.id, "resume", MEMBER)).rejects.toThrow(/paused/i);

    expect(await crm.removeCampaign(ws, third.campaign.id, MEMBER)).toEqual({ ok: true });
    expect((await crm.listCampaigns(ws, {}, ADMIN)).items.map((item) => item.id)).not.toContain(third.campaign.id);
    const db = new DatabaseSync(file);
    const row = db.prepare("SELECT deleted_at, status FROM crm_campaigns WHERE id = ?").get(third.campaign.id) as { deleted_at: number | null; status: string };
    expect(row.deleted_at).toBe(NOW + 2 * 86_400_000);
    expect(row.status).toBe("stopped");
    db.close();
    expect(() => crm.listTemplates("ws-2", {}, OWNER)).not.toThrow();
  });
});
