// biome-ignore-all lint/style/noNonNullAssertion: test fixtures use asserted booking ids, tokens and slot results.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CrmActor } from "../shared/crm.ts";
import {
  defaultProactivityCrmSettings,
  type ProactivityPolicy,
} from "../shared/proactivity.ts";
import {
  formatBookingTime,
  generateBookingSlots,
  slotInVisitorTimeZone,
  zonedTimeToUtc,
} from "../shared/booking.ts";
import {
  BookingError,
  BookingManager,
  type BookingCalendar,
} from "./booking.ts";
import { CrmManager } from "./crm.ts";
import type { CrmMailSummaryEntry, CrmMailTransport } from "./crm-mail.ts";
import { ProactivityManager } from "./proactivity.ts";
import type { BotRecord } from "./store.ts";

const NOW = Date.UTC(2027, 0, 3, 12, 0); // Sunday 3 January 2027, 12:00 UTC
const WS = "ws-1";
const WS2 = "ws-2";
const OWNER: CrmActor = {
  id: "owner",
  role: "owner",
  kind: "person",
  name: "Owner",
};
const MEMBER: CrmActor = {
  id: "member-1",
  role: "member",
  kind: "person",
  name: "Member",
};
const AVAIL = {
  workingDays: [1, 2, 3, 4, 5],
  startTime: "09:00",
  endTime: "12:00",
  slotLengthMinutes: 60,
  bufferMinutes: 0,
  timeZone: "America/New_York",
  dailyCap: 4,
  minNoticeMinutes: 120,
};
const SLOT_1 = Date.UTC(2027, 0, 4, 14, 0); // Mon 4 Jan, 09:00 New York
const SLOT_2 = Date.UTC(2027, 0, 4, 15, 0);
const SLOT_3 = Date.UTC(2027, 0, 4, 16, 0);
const NEXT_DAY = Date.UTC(2027, 0, 5, 14, 0);
const HOUR = 3_600_000;

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

class FakeMail implements CrmMailTransport {
  accounts = ["me@example.com"];
  state: "connected" | "signed-out" | "unavailable" = "connected";
  foldersData = [
    {
      path: "INBOX",
      name: "Inbox",
      role: "inbox",
      selectable: true,
      unread: 0,
      total: 0,
    },
    {
      path: "Sent",
      name: "Sent",
      role: "sent",
      selectable: true,
      unread: 0,
      total: 0,
    },
    {
      path: "Drafts",
      name: "Drafts",
      role: "drafts",
      selectable: true,
      unread: 0,
      total: 0,
    },
    {
      path: "Trash",
      name: "Trash",
      role: "trash",
      selectable: true,
      unread: 0,
      total: 0,
    },
  ];
  data: Record<string, CrmMailSummaryEntry[]> = {};
  sent: Array<{ to: string[]; subject: string; text: string }> = [];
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
    return {
      account: address,
      mailbox,
      total: list.length,
      messages: list.slice(0, input.limit ?? 50),
    };
  }
  async read(address: string, input: { mailbox?: string; uid: number }) {
    const mailbox = input.mailbox ?? "INBOX";
    const summary = this.messagesFor(address, mailbox).find(
      (item) => item.uid === input.uid,
    );
    return {
      account: address,
      mailbox,
      uid: input.uid,
      from: summary?.from ?? "",
      to: summary?.to ?? [],
      cc: [],
      replyTo: [],
      subject: summary?.subject ?? "",
      date: summary?.date ?? null,
      unread: summary?.unread ?? false,
      text: "Message text",
      truncated: false,
      attachments: [],
      messageId: summary?.messageId,
    };
  }
  async saveDraft() {
    return { account: "me@example.com", mailbox: "Drafts", uid: 1 };
  }
  async send(
    address: string,
    input: { to?: string[]; subject: string; text: string },
  ) {
    const to = input.to ?? [];
    this.seq += 1;
    const messageId = `<sent-${this.seq}@example.com>`;
    this.sent.push({ to, subject: input.subject, text: input.text });
    this.messagesFor(address, "Sent").push({
      uid: this.seq,
      from: address,
      to,
      subject: input.subject,
      date: new Date(NOW).toISOString(),
      unread: false,
      messageId,
    });
    return {
      account: address,
      messageId,
      accepted: to,
      rejected: [],
      filed: true,
    };
  }
  async move() {
    return { moved: [] };
  }
  async setSeen() {
    return { seen: true };
  }
  messagesFor(address: string, mailbox: string) {
    const key = `${address}:${mailbox}`;
    this.data[key] ??= [];
    return this.data[key];
  }
}

function activePolicy(
  overrides: Partial<ProactivityPolicy> = {},
): ProactivityPolicy {
  return {
    enabled: true,
    actions: {
      ideas: true,
      askingForIdeas: false,
      questions: false,
      nextSteps: true,
    },
    quietHours: { start: "22:00", end: "08:00" },
    maxMessagesPerDay: 4,
    maxQuestionsPerDay: 1,
    cadenceMinutes: 120,
    topics: [],
    ...overrides,
  };
}

class FakeCalendar implements BookingCalendar {
  busyList: Array<{ start: number; end: number }> = [];
  created: Array<{
    id: string;
    start: number;
    end: number;
    title: string;
    attendees: string[];
  }> = [];
  deleted: string[] = [];
  seq = 0;

  async busy() {
    return this.busyList;
  }
  async createEvent(input: {
    start: number;
    end: number;
    title: string;
    attendees: string[];
  }) {
    this.seq += 1;
    const id = `evt-${this.seq}`;
    this.created.push({
      id,
      start: input.start,
      end: input.end,
      title: input.title,
      attendees: input.attendees,
    });
    return { id, joinUrl: `https://meet.example/${id}` };
  }
  async deleteEvent(eventId: string) {
    this.deleted.push(eventId);
  }
}

function setup(options: { holdMinutes?: number; crmEnabled?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "omb-booking-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  let now = NOW;
  let crmEnabled = options.crmEnabled ?? true;
  const mail = new FakeMail();
  const crm = new CrmManager({
    file: join(dir, "crm.db"),
    filesDir: join(dir, "files"),
    now: () => now,
    mail,
  });
  const bot = {
    id: "bot-1",
    name: "Bestie",
    threadId: "thread-1",
  } as BotRecord;
  const delivered: Array<{ botId: string; threadId: string; text: string }> =
    [];
  const proactivity = new ProactivityManager({
    store: {
      bots: [bot],
      bot: (id: string) => (id === bot.id ? bot : null),
      patchBot: (_id: string, patch: Partial<BotRecord>) => {
        Object.assign(bot, patch);
        return bot;
      },
    } as never,
    routines: () =>
      ({
        listRoutines: () => [],
        create: () => null,
        update: () => null,
        runNow: () => null,
      }) as never,
    file: join(dir, "proactivity.json"),
    crmSettingsFile: join(dir, "crm-proactivity.json"),
    now: () => now,
    timeZone: "UTC",
    crm: {
      enabled: () => crmEnabled,
      candidates: () => [],
      canSee: () => true,
      targets: (userId) =>
        userId === "owner" || userId === "member-1"
          ? [{ botId: bot.id, threadId: bot.threadId }]
          : [],
      deliver: () => false,
      deliverText: (target, text) => {
        delivered.push({
          botId: target.botId,
          threadId: target.threadId,
          text,
        });
        return true;
      },
    },
  });
  proactivity.updatePolicy(bot.id, activePolicy());
  proactivity.updateCrmSettings(WS, {
    ...defaultProactivityCrmSettings(),
    quietHours: { start: "22:00", end: "08:00" },
    maxMessagesPerDay: 10,
  });
  proactivity.updateCrmSettings(WS2, {
    ...defaultProactivityCrmSettings(),
    quietHours: { start: "22:00", end: "08:00" },
    maxMessagesPerDay: 10,
  });
  const calendar = new FakeCalendar();
  const booking = new BookingManager({
    file: join(dir, "booking.json"),
    crm: () => crm,
    crmEnabled: () => crmEnabled,
    proactivity: () => proactivity,
    calendar,
    publicUrl: () => "https://book.example.test",
    now: () => now,
    holdMinutes: options.holdMinutes ?? 10,
  });
  return {
    dir,
    crm,
    mail,
    proactivity,
    delivered,
    calendar,
    booking,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
      return now;
    },
    setCrmEnabled: (value: boolean) => {
      crmEnabled = value;
    },
  };
}

function makeLink(
  ctx: ReturnType<typeof setup>,
  actor: CrmActor = OWNER,
  overrides: Record<string, unknown> = {},
) {
  return ctx.booking.saveSettings(WS, actor, {
    availability: AVAIL,
    ...overrides,
  });
}

function details(overrides: Record<string, unknown> = {}) {
  return {
    name: "Ada Lovelace",
    email: "ada@acme.test",
    company: "Acme Co",
    note: "Interested in the audit.",
    ...overrides,
  };
}

describe("B8 meeting booking", () => {
  it("generates slots across timezones and DST, and formats them in the visitor timezone", () => {
    const summer = generateBookingSlots({
      availability: {
        workingDays: [1, 2, 3, 4, 5],
        startTime: "09:00",
        endTime: "11:00",
        slotLengthMinutes: 30,
        bufferMinutes: 10,
        timeZone: "America/New_York",
        dailyCap: 5,
        minNoticeMinutes: 0,
      },
      from: Date.UTC(2027, 6, 5, 0),
      to: Date.UTC(2027, 6, 6, 0),
      now: Date.UTC(2027, 6, 1),
    });
    expect(
      summer.map((slot) => new Date(slot.start).toISOString().slice(11, 16)),
    ).toEqual(["13:00", "13:40", "14:20"]);
    const summerVisitor = slotInVisitorTimeZone(summer[0]!, "Europe/London");
    expect(summerVisitor.local).toMatchObject({
      date: "2027-07-05",
      time: "14:00",
    });
    expect(summerVisitor.local.label).toContain("14:00");

    const winter = generateBookingSlots({
      availability: {
        workingDays: [1],
        startTime: "09:00",
        endTime: "11:00",
        slotLengthMinutes: 30,
        bufferMinutes: 10,
        timeZone: "America/New_York",
        dailyCap: 5,
        minNoticeMinutes: 0,
      },
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
      now: Date.UTC(2027, 0, 1),
    });
    expect(
      winter.map((slot) => new Date(slot.start).toISOString().slice(11, 16)),
    ).toEqual(["14:00", "14:40", "15:20"]);
    expect(slotInVisitorTimeZone(winter[0]!, "Europe/London").local.time).toBe(
      "14:00",
    );

    const londonWinter = zonedTimeToUtc(2027, 1, 4, 9, 0, "Europe/London");
    const londonSummer = zonedTimeToUtc(2027, 7, 5, 9, 0, "Europe/London");
    expect(new Date(londonWinter).toISOString()).toBe(
      "2027-01-04T09:00:00.000Z",
    );
    expect(new Date(londonSummer).toISOString()).toBe(
      "2027-07-05T08:00:00.000Z",
    );
  });

  it("holds a slot while the visitor finishes, releases it, and expires unfinished holds", async () => {
    const ctx = setup();
    const settings = makeLink(ctx);
    const token = settings.token!;
    const before = await ctx.booking.publicSlots(token, {
      tz: "America/New_York",
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(before.slots.map((slot) => slot.start)).toContain(SLOT_1);

    const hold = await ctx.booking.createHold(token, SLOT_1);
    expect(hold.expiresAt).toBe(NOW + 10 * 60_000);
    const held = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(held.slots.map((slot) => slot.start)).not.toContain(SLOT_1);

    const released = ctx.booking.releaseHold(
      token,
      hold.holdId,
      hold.holdToken,
    );
    expect(released.released).toBe(true);
    const afterRelease = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(afterRelease.slots.map((slot) => slot.start)).toContain(SLOT_1);

    const expiring = await ctx.booking.createHold(token, SLOT_1);
    ctx.advance(11 * 60_000);
    const afterExpiry = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(afterExpiry.slots.map((slot) => slot.start)).toContain(SLOT_1);
    await expect(
      ctx.booking.confirmBooking(token, { ...expiring, ...details() }),
    ).rejects.toMatchObject({ status: 409 });
    expect(ctx.mail.sent).toHaveLength(0);
  });

  it("rejects double booking and makes concurrent submit race-safe", async () => {
    const ctx = setup();
    const settings = makeLink(ctx);
    const token = settings.token!;
    const results = await Promise.allSettled([
      ctx.booking.bookSlot(token, { ...details(), slotStart: SLOT_1 }),
      ctx.booking.bookSlot(token, { ...details(), slotStart: SLOT_1 }),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      status: 409,
    });
    expect(ctx.mail.sent).toHaveLength(1);
    await expect(
      ctx.booking.bookSlot(token, {
        ...details({ email: "second@acme.test" }),
        slotStart: SLOT_1,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(ctx.booking.listBookings(WS, OWNER).items).toHaveLength(1);

    // Busy calendar time blocks a slot too.
    ctx.calendar.busyList = [{ start: SLOT_2, end: SLOT_2 + HOUR }];
    const slots = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(slots.slots.map((slot) => slot.start)).not.toContain(SLOT_2);
  });

  it("creates a new CRM lead or links an existing person and lead, logs the activity and moves the configured stage", async () => {
    const ctx = setup();
    const pipeline = ctx.crm.listPipelines(WS)[0]!;
    const qualified = pipeline.stages.find(
      (stage) => stage.name === "Qualified",
    )!;
    const settings = makeLink(ctx, OWNER, { stageId: qualified.id });
    const token = settings.token!;

    const existingCompany = ctx.crm.saveCompany(
      WS,
      null,
      { name: "Existing Co" },
      OWNER,
    );
    const existingContact = ctx.crm.saveContact(
      WS,
      null,
      {
        name: "Ada Lovelace",
        email: "ada@existing.test",
        companyId: existingCompany.id,
      },
      OWNER,
    );
    const existingDeal = ctx.crm.saveDeal(
      WS,
      null,
      {
        title: "Existing lead",
        contactId: existingContact.id,
        companyId: existingCompany.id,
        source: "manual",
      },
      OWNER,
      { source: "manual" },
    );
    const first = await ctx.booking.bookSlot(token, {
      slotStart: SLOT_1,
      name: "Ada Lovelace",
      email: "ada@existing.test",
      company: "Existing Co",
      note: "Existing lead booking.",
    });
    expect(first.booking.personCreated).toBe(false);
    expect(first.booking.leadCreated).toBe(false);
    expect(first.booking.contactId).toBe(existingContact.id);
    expect(first.booking.companyId).toBe(existingCompany.id);
    expect(first.booking.dealId).toBe(existingDeal.id);
    expect(ctx.crm.getDeal(WS, existingDeal.id).deal.stageId).toBe(
      qualified.id,
    );
    expect(ctx.crm.listDeals(WS, { contactId: existingContact.id }).total).toBe(
      1,
    );
    const existingActivity = ctx.crm.listActivities(WS, {
      recordType: "deal",
      recordId: existingDeal.id,
    });
    expect(
      existingActivity.items.some(
        (item) =>
          item.kind === "meeting" &&
          item.title.includes("Existing Co") &&
          item.startsAt === SLOT_1,
      ),
    ).toBe(true);

    const second = await ctx.booking.bookSlot(token, {
      slotStart: SLOT_2,
      name: "Grace Hopper",
      email: "grace@new.test",
      company: "New Co",
      note: "New lead booking.",
    });
    expect(second.booking.personCreated).toBe(true);
    expect(second.booking.leadCreated).toBe(true);
    const createdContact = ctx.crm.findContactByEmail(WS, "grace@new.test");
    const createdCompany = ctx.crm.findCompanyByName(WS, "New Co");
    expect(createdContact?.id).toBe(second.booking.contactId);
    expect(createdCompany?.id).toBe(second.booking.companyId);
    const createdDeal = ctx.crm.getDeal(WS, second.booking.dealId!).deal;
    expect(createdDeal.stageId).toBe(qualified.id);
    expect(createdDeal.contactId).toBe(createdContact!.id);
    const newActivity = ctx.crm.listActivities(WS, {
      recordType: "deal",
      recordId: createdDeal.id,
    });
    expect(
      newActivity.items.some(
        (item) =>
          item.kind === "meeting" &&
          item.startsAt === SLOT_2 &&
          item.endsAt === SLOT_2 + HOUR,
      ),
    ).toBe(true);
  });

  it("sends the B7 confirmation with cancel and reschedule links, and sends one reminder to the visitor and the user", async () => {
    const ctx = setup();
    const settings = makeLink(ctx);
    const token = settings.token!;
    const result = await ctx.booking.bookSlot(token, {
      ...details(),
      slotStart: SLOT_1,
    });
    expect(result.confirmation.sent).toBe(true);
    expect(ctx.mail.sent).toHaveLength(1);
    const confirmation = ctx.mail.sent[0]!;
    expect(confirmation.to).toEqual(["ada@acme.test"]);
    expect(confirmation.subject).toContain("Meeting confirmed with Acme Co");
    expect(confirmation.text).toContain(result.cancelUrl);
    expect(confirmation.text).toContain(result.rescheduleUrl);
    expect(confirmation.text).toContain(
      formatBookingTime(SLOT_1, "America/New_York"),
    );
    expect(ctx.delivered).toHaveLength(1);
    expect(ctx.delivered[0]!.text).toContain(
      "New meeting booked: Ada Lovelace from Acme Co",
    );

    // Not due until one hour before the meeting.
    ctx.advance(Date.UTC(2027, 0, 4, 12, 30) - NOW);
    await ctx.booking.sweep();
    expect(ctx.mail.sent).toHaveLength(1);
    expect(ctx.delivered).toHaveLength(1);

    ctx.advance(30 * 60_000); // 13:00 UTC, one hour before SLOT_1.
    const firstSweep = await ctx.booking.sweep();
    expect(
      firstSweep.some(
        (item) => (item.visitorReminder as { sent?: boolean })?.sent === true,
      ),
    ).toBe(true);
    expect(
      firstSweep.some(
        (item) =>
          (item.hostReminder as { delivered?: boolean })?.delivered === true,
      ),
    ).toBe(true);
    expect(ctx.mail.sent).toHaveLength(2);
    expect(ctx.mail.sent[1]!.subject).toContain("Reminder");
    expect(ctx.mail.sent[1]!.text).toContain(result.cancelUrl);
    expect(ctx.delivered).toHaveLength(2);
    expect(ctx.delivered[1]!.text).toContain(
      "Meeting reminder: Ada Lovelace from Acme Co",
    );

    await ctx.booking.sweep();
    expect(ctx.mail.sent).toHaveLength(2);
    expect(ctx.delivered).toHaveLength(2);
  });

  it("cancels with a reason and reschedules to a free slot with a new confirmation", async () => {
    const ctx = setup();
    const settings = makeLink(ctx);
    const token = settings.token!;
    const first = await ctx.booking.bookSlot(token, {
      ...details(),
      slotStart: SLOT_1,
    });
    const cancelToken = first.booking.cancelToken;
    expect(ctx.booking.publicCancelInfo(cancelToken)).toMatchObject({
      status: "confirmed",
      name: "Ada Lovelace",
    });
    const cancelled = await ctx.booking.cancelBooking(
      cancelToken,
      "Schedule clash",
    );
    expect(cancelled.booking.status).toBe("cancelled");
    expect(cancelled.booking.cancelReason).toBe("Schedule clash");
    expect(ctx.calendar.deleted).toContain(first.booking.calendarEventId);
    const afterCancel = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(afterCancel.slots.map((slot) => slot.start)).toContain(SLOT_1);

    const second = await ctx.booking.bookSlot(token, {
      ...details({ email: "grace@acme.test", name: "Grace Hopper" }),
      slotStart: SLOT_1,
    });
    const rescheduleToken = second.booking.rescheduleToken;
    const info = await ctx.booking.rescheduleInfo(rescheduleToken, {
      tz: "America/New_York",
    });
    expect(info.booking.start).toBe(SLOT_1);
    expect(info.slots.map((slot) => slot.start)).toContain(SLOT_2);
    const beforeMail = ctx.mail.sent.length;
    const moved = await ctx.booking.rescheduleBooking(rescheduleToken, SLOT_2);
    expect(moved.booking.start).toBe(SLOT_2);
    expect(moved.booking.end).toBe(SLOT_2 + HOUR);
    expect(moved.booking.visitorReminderSentAt).toBeNull();
    expect(moved.booking.hostReminderSentAt).toBeNull();
    expect(ctx.mail.sent.length).toBe(beforeMail + 1);
    expect(ctx.mail.sent.at(-1)!.text).toContain(moved.cancelUrl);
    expect(ctx.mail.sent.at(-1)!.text).toContain(moved.rescheduleUrl);
    expect(ctx.calendar.deleted).toContain(second.booking.calendarEventId);
    expect(ctx.calendar.created.at(-1)!.start).toBe(SLOT_2);
    const afterMove = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(afterMove.slots.map((slot) => slot.start)).toContain(SLOT_1);
    expect(afterMove.slots.map((slot) => slot.start)).not.toContain(SLOT_2);

    // Another visitor takes the freed slot; moving back to it is rejected.
    await ctx.booking.bookSlot(token, {
      ...details({ email: "other@acme.test", name: "Other Person" }),
      slotStart: SLOT_1,
    });
    await expect(
      ctx.booking.rescheduleBooking(rescheduleToken, SLOT_1),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("enforces the daily booking cap and minimum notice", async () => {
    const ctx = setup();
    const settings = makeLink(ctx, OWNER, {
      availability: { ...AVAIL, dailyCap: 1, minNoticeMinutes: 120 },
    });
    const token = settings.token!;
    const dayOne = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(dayOne.slots.map((slot) => slot.start)).toEqual([
      SLOT_1,
      SLOT_2,
      SLOT_3,
    ]);
    await ctx.booking.bookSlot(token, { ...details(), slotStart: SLOT_1 });
    const capped = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(capped.slots).toEqual([]);
    await expect(
      ctx.booking.bookSlot(token, {
        ...details({ email: "second@acme.test" }),
        slotStart: SLOT_2,
      }),
    ).rejects.toMatchObject({ status: 409 });
    const nextDay = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 5, 0),
      to: Date.UTC(2027, 0, 6, 0),
    });
    expect(nextDay.slots.map((slot) => slot.start)).toContain(NEXT_DAY);
    await expect(
      ctx.booking.bookSlot(token, {
        ...details({ email: "next@acme.test" }),
        slotStart: NEXT_DAY,
      }),
    ).resolves.toBeTruthy();

    // Minimum notice: 120 minutes from 12:30 UTC means the first UTC slot is 14:30.
    const notice = generateBookingSlots({
      availability: {
        workingDays: [1],
        startTime: "09:00",
        endTime: "17:00",
        slotLengthMinutes: 30,
        bufferMinutes: 0,
        timeZone: "UTC",
        dailyCap: 10,
        minNoticeMinutes: 120,
      },
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 4, 23, 59),
      now: Date.UTC(2027, 0, 4, 12, 30),
    });
    expect(notice[0]?.start).toBe(Date.UTC(2027, 0, 4, 14, 30));
    const cappedSlots = generateBookingSlots({
      availability: {
        workingDays: [1],
        startTime: "09:00",
        endTime: "17:00",
        slotLengthMinutes: 30,
        bufferMinutes: 0,
        timeZone: "UTC",
        dailyCap: 1,
        minNoticeMinutes: 0,
      },
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
      now: Date.UTC(2027, 0, 4, 0),
      bookings: [
        {
          id: "b1",
          start: Date.UTC(2027, 0, 4, 9),
          end: Date.UTC(2027, 0, 4, 9, 30),
        },
      ],
    });
    expect(cappedSlots).toEqual([]);
  });

  it("respects the CRM gate, workspace isolation and A8 rights", async () => {
    const ctx = setup();
    const wsOne = makeLink(ctx);
    const token = wsOne.token!;
    // A grid-only CRM preferences save keeps the booking settings and stable link.
    ctx.crm.savePreferences(WS, OWNER, { grids: {} });
    expect(ctx.booking.getSettings(WS, OWNER).token).toBe(token);
    ctx.setCrmEnabled(false);
    expect(() => ctx.booking.getSettings(WS, OWNER)).toThrowError(BookingError);
    expect(() => ctx.booking.publicInfo(token)).toThrowError(BookingError);
    await expect(ctx.booking.publicSlots(token)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      ctx.booking.bookSlot(token, { ...details(), slotStart: SLOT_1 }),
    ).rejects.toMatchObject({ status: 403 });
    expect(await ctx.booking.sweep()).toEqual([]);
    ctx.setCrmEnabled(true);

    const wsTwo = ctx.booking.saveSettings(WS2, OWNER, { availability: AVAIL });
    const secondToken = wsTwo.token!;
    await ctx.booking.bookSlot(secondToken, {
      ...details({ email: "two@acme.test", name: "Two" }),
      slotStart: SLOT_1,
    });
    const oneSlots = await ctx.booking.publicSlots(token, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(oneSlots.slots.map((slot) => slot.start)).toContain(SLOT_1);
    expect(ctx.crm.findContactByEmail(WS, "two@acme.test")).toBeNull();
    expect(ctx.crm.findContactByEmail(WS2, "two@acme.test")).not.toBeNull();
    expect(ctx.booking.listBookings(WS, OWNER).items).toHaveLength(0);
    expect(ctx.booking.listBookings(WS2, OWNER).items).toHaveLength(1);

    // A8: a member with a role that has no create rights cannot book through their link.
    const memberLink = makeLink(ctx, MEMBER);
    ctx.crm.saveRole(
      WS,
      null,
      { name: "No rights", permissions: [], memberIds: [MEMBER.id] },
      OWNER,
    );
    await expect(
      ctx.booking.bookSlot(memberLink.token!, {
        ...details({ email: "blocked@acme.test", name: "Blocked" }),
        slotStart: SLOT_2,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(ctx.crm.findContactByEmail(WS, "blocked@acme.test")).toBeNull();
    expect(ctx.booking.listBookings(WS, MEMBER).items).toHaveLength(0);
    const stillOpen = await ctx.booking.publicSlots(memberLink.token!, {
      from: Date.UTC(2027, 0, 4, 0),
      to: Date.UTC(2027, 0, 5, 0),
    });
    expect(stillOpen.slots.map((slot) => slot.start)).toContain(SLOT_2);
  });
});
