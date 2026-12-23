// Small CRM hook over the Module 3 mail service. CRM mail views and sends
// reuse the connected mailboxes, folders, sync, drafts and send path there.
// There is no second mail stack and no new settings or credentials.
import type { EmailDraftRequest, EmailReadMessageView, EmailSendRequest } from "../shared/email.ts";
import type { EmailService } from "./email/service.ts";

export type CrmMailFolderEntry = {
  path: string;
  name: string;
  role?: string;
  selectable: boolean;
  unread: number;
  total: number;
};

export type CrmMailSummaryEntry = {
  uid: number;
  from: string;
  to: string[];
  subject: string;
  date: string | null;
  unread: boolean;
  size?: number;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
};

export type CrmMailMessageEntry = Omit<EmailReadMessageView, "attachments"> & {
  account?: string;
  mailbox?: string;
  attachments: Array<{ index: number; filename: string; contentType: string; size: number }>;
};

export type CrmMailSendEntry = {
  account: string;
  messageId: string;
  accepted: string[];
  rejected: string[];
  filed: boolean;
};

export interface CrmMailTransport {
  status(): { state: "unavailable" | "signed-out" | "connected"; accounts: string[]; reason?: string; vaultLocked?: boolean };
  folders(address: string, options?: { cachedOnly?: boolean }): Promise<{ account: string; folders: CrmMailFolderEntry[]; stale?: boolean }>;
  messages(
    address: string,
    input: { mailbox?: string; limit?: number; beforeUid?: number },
    options?: { cachedOnly?: boolean },
  ): Promise<{ account: string; mailbox: string; total: number; messages: CrmMailSummaryEntry[]; stale?: boolean }>;
  read(
    address: string,
    input: { mailbox?: string; uid: number },
    options?: { cachedOnly?: boolean },
  ): Promise<CrmMailMessageEntry & { account: string; mailbox: string }>;
  saveDraft(address: string, input: EmailDraftRequest): Promise<{ account: string; mailbox: string; uid?: number; replaced?: number; oldDraftKept?: number }>;
  send(address: string, input: EmailSendRequest, assertActive?: () => void): Promise<CrmMailSendEntry>;
  move(address: string, input: { mailbox?: string; uids: number[]; to?: string; role?: "trash" | "junk" | "archive" }): Promise<unknown>;
  setSeen(address: string, input: { mailbox?: string; uids: number[]; seen: boolean }): Promise<unknown>;
  search?(
    address: string,
    input: { mailbox?: string; limit?: number; text?: string; from?: string; subject?: string; unread?: boolean },
  ): Promise<{ account: string; mailbox: string; total: number; messages: CrmMailSummaryEntry[] }>;
}

/** Wraps the existing Module 3 EmailService without adding any mailbox code. */
export function createCrmMailTransport(service: EmailService): CrmMailTransport {
  return {
    status: () => {
      const status = service.status();
      return {
        state: status.state,
        accounts: status.accounts.map((account) => account.address),
        ...(status.reason ? { reason: status.reason } : {}),
        ...(status.vaultLocked ? { vaultLocked: true } : {}),
      };
    },
    folders: async (address, options) => service.folders(address, options),
    messages: async (address, input, options) => service.messages(address, input, options),
    read: async (address, input, options) => service.read(address, input, options),
    saveDraft: async (address, input) => service.saveDraft(address, input),
    send: async (address, input, assertActive) => service.send(address, input, assertActive),
    move: async (address, input) => service.move(address, input),
    setSeen: async (address, input) => service.setSeen(address, input),
    search: async (address, input) => service.search(address, input),
  };
}
