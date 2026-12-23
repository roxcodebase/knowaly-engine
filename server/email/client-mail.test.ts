import { beforeEach, describe, expect, it, vi } from "vitest";

import { downloadAttachment, labelMessages, listAttachmentParts, openGuard, removeDraft, replyAllRecipients, setSeen } from "./client.ts";
import type { EmailAccount } from "./store.ts";

const imap = vi.hoisted(() => ({
  capabilities: new Map<string, boolean | number>(),
  enabled: new Set<string>(),
  folders: [] as Array<{ path: string }>,
  present: [] as number[],
  fetchOne: vi.fn(),
  search: vi.fn(),
  download: vi.fn(),
  copies: [] as Array<{ range: number[]; destination: string }>,
  deletes: [] as Array<{ range: unknown; options: unknown }>,
  flagsAdd: [] as Array<{ range: number[]; flags: string[] }>,
  flagsRemove: [] as Array<{ range: number[]; flags: string[] }>,
  release: vi.fn(),
  logout: vi.fn(async () => {}),
}));

vi.mock("imapflow", () => ({
  ImapFlow: class {
    capabilities = imap.capabilities;
    enabled = imap.enabled;
    on() {}
    async connect() {}
    async list() { return imap.folders; }
    async getMailboxLock() { return { release: imap.release }; }
    fetch = async function* (range: number[]) { for (const uid of imap.present) if (range.includes(uid)) yield { uid }; };
    fetchOne = imap.fetchOne;
    search = imap.search;
    download = imap.download;
    async messageCopy(range: number[], destination: string) { imap.copies.push({ range, destination }); return { uidMap: new Map() }; }
    async messageDelete(range: unknown, options: unknown) { imap.deletes.push({ range, options }); return true; }
    async messageFlagsAdd(range: number[], flags: string[]) { imap.flagsAdd.push({ range, flags }); return true; }
    async messageFlagsRemove(range: number[], flags: string[]) { imap.flagsRemove.push({ range, flags }); return true; }
    logout = imap.logout;
    close() {}
  },
}));

const account: EmailAccount = {
  address: "me@shop.example", username: "me", password: "fixture-only", connectedAt: 0,
  imap: { host: "imap.shop.example", port: 993, secure: true },
};

function streamOf(text: string) {
  return (async function* () { yield Buffer.from(text); })();
}

beforeEach(() => {
  vi.clearAllMocks();
  imap.capabilities = new Map([["X-GM-EXT-1", true], ["UIDPLUS", true]]);
  imap.enabled = new Set();
  imap.folders = [{ path: "INBOX" }, { path: "[Gmail]/Work" }];
  imap.present = [];
  imap.copies = [];
  imap.deletes = [];
  imap.flagsAdd = [];
  imap.flagsRemove = [];
  imap.fetchOne.mockResolvedValue(null);
  imap.search.mockResolvedValue([]);
  imap.download.mockReturnValue({ content: streamOf("attachment bytes") });
});

describe("mail client operations", () => {
  it("marks only present messages read or unread", async () => {
    imap.present = [4, 9];
    expect(await setSeen(account, openGuard, { mailbox: "INBOX", uids: [9, 12], seen: true })).toEqual({ mailbox: "INBOX", uids: [9], seen: true });
    expect(imap.flagsAdd).toEqual([{ range: [9], flags: ["\\Seen"] }]);
    await setSeen(account, openGuard, { mailbox: "INBOX", uids: [4], seen: false });
    expect(imap.flagsRemove).toEqual([{ range: [4], flags: ["\\Seen"] }]);
  });

  it("refuses labels when the server has no Gmail extensions, without faking keywords", async () => {
    imap.capabilities = new Map([["UIDPLUS", true]]);
    imap.present = [1];
    await expect(labelMessages(account, openGuard, { mailbox: "INBOX", uids: [1], label: "[Gmail]/Work", action: "add" }))
      .rejects.toMatchObject({ code: "refused", message: expect.stringContaining("does not support labels") });
    expect(imap.copies).toEqual([]);
    expect(imap.flagsAdd).toEqual([]);
  });

  it("adds a label by copying into the label folder and removes only the copy in that folder", async () => {
    imap.present = [1, 2];
    expect(await labelMessages(account, openGuard, { mailbox: "INBOX", uids: [1, 2, 3], label: "[Gmail]/Work", action: "add" }))
      .toEqual({ label: "[Gmail]/Work", action: "add", changed: 2, not_found: [3] });
    expect(imap.copies).toEqual([{ range: [1, 2], destination: "[Gmail]/Work" }]);
    imap.fetchOne.mockImplementation(async (uid: string) => (uid === "3" ? null : { uid: Number(uid), headers: Buffer.from(`Message-ID: <${uid}@shop.example>\r\n`) }));
    imap.search.mockImplementation(async (query: { header?: Record<string, string> }) => {
      const id = query.header?.["message-id"] ?? "";
      return id === "<1@shop.example>" ? [10, 11] : [];
    });
    expect(await labelMessages(account, openGuard, { mailbox: "INBOX", uids: [1, 2, 3], label: "[Gmail]/Work", action: "remove" }))
      .toEqual({ label: "[Gmail]/Work", action: "remove", changed: 2, not_found: [3] });
    expect(imap.deletes).toEqual([{ range: [10, 11], options: { uid: true } }]);
  });

  it("lists attachments from BODYSTRUCTURE without downloading, then downloads by index", async () => {
    imap.fetchOne.mockResolvedValue({
      uid: 7,
      bodyStructure: {
        childNodes: [
          { type: "text", subtype: "plain", part: "1" },
          { type: "application", subtype: "pdf", part: "2", disposition: "attachment", dispositionParameters: { filename: "report.pdf" }, size: 1200 },
          { type: "image", subtype: "png", part: "3", parameters: { name: "shot.png" }, size: 300 },
        ],
      },
    });
    expect(await listAttachmentParts(account, openGuard, { mailbox: "INBOX", uid: 7 })).toEqual([
      { index: 0, part: "2", filename: "report.pdf", contentType: "application/pdf", size: 1200 },
      { index: 1, part: "3", filename: "shot.png", contentType: "image/png", size: 300 },
    ]);
    expect(imap.download).not.toHaveBeenCalled();
    const file = await downloadAttachment(account, openGuard, { mailbox: "INBOX", uid: 7, index: 0 });
    expect(file).toEqual({ filename: "report.pdf", contentType: "application/pdf", content: Buffer.from("attachment bytes") });
    expect(imap.download).toHaveBeenCalledWith("7", "2", expect.objectContaining({ uid: true }));
    await expect(downloadAttachment(account, openGuard, { mailbox: "INBOX", uid: 7, index: 9 })).rejects.toMatchObject({ code: "not-found" });
  });

  it("builds Reply all recipients without the mailbox itself or duplicates", () => {
    expect(replyAllRecipients({
      from: "Ada <ada@shop.example>", replyTo: [], to: ["me@shop.example", "bob@shop.example", "ada@shop.example"], cc: ["cid@shop.example", "bob@shop.example"],
    }, "me@shop.example")).toEqual({ to: ["Ada <ada@shop.example>", "bob@shop.example"], cc: ["cid@shop.example"] });
    expect(replyAllRecipients({
      from: "ada@shop.example", replyTo: ["replies@shop.example"], to: ["me@shop.example"], cc: [],
    }, "me@shop.example")).toEqual({ to: ["replies@shop.example", "ada@shop.example"], cc: [] });
  });

  it("removes a sent draft only when it is still flagged as a draft", async () => {
    imap.fetchOne.mockResolvedValueOnce({ uid: 5, flags: new Set(["\\Seen"]) });
    expect(await removeDraft(account, openGuard, { mailbox: "Drafts", uid: 5 })).toBe(false);
    expect(imap.deletes).toEqual([]);
    imap.fetchOne.mockResolvedValueOnce({ uid: 5, flags: new Set(["\\Draft"]) });
    expect(await removeDraft(account, openGuard, { mailbox: "Drafts", uid: 5 })).toBe(true);
    expect(imap.deletes).toEqual([{ range: "5", options: { uid: true } }]);
  });
});
