// B8 meeting booking: per-user availability in CRM preferences, stable links,
// public hold/confirm with atomic reservation, CRM lead linking through
// crm_book_meeting, B7 confirmation mail, Composio calendar and proactivity.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeFileAtomic } from "./atomic.ts";
import { crmWorkspaceId, type CrmManager } from "./crm.ts";
import type { ClientFinderManager } from "./client-finder.ts";
import type { ProactivityManager } from "./proactivity.ts";
import type {
  BookingAvailability,
  BookingPreferences,
  CrmActor,
  CrmContact,
  CrmDeal,
  CrmPreferences,
} from "../shared/crm.ts";
import {
  fillCrmTemplate,
  normalizeBookingAvailability,
} from "../shared/crm.ts";
import { CLIENT_FINDER_TEMPLATES } from "../shared/client-finder.ts";
import {
  BOOKING_DEFAULT_DAYS,
  BOOKING_HOLD_MINUTES,
  BOOKING_MAX_RANGE_DAYS,
  BOOKING_REMINDER_LEAD_MINUTES,
  bookingDefaults,
  formatBookingTime,
  generateBookingSlots,
  normalizeVisitorTimeZone,
  parseSlotStart,
  slotInVisitorTimeZone,
  validateBookingDetails,
  validateCancelReason,
  type BookingDetails,
} from "../shared/booking.ts";

const DAY_MS = 86_400_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export class BookingError extends Error {
  readonly status: number;
  readonly errors?: Record<string, string>;
  constructor(
    status: number,
    message: string,
    errors?: Record<string, string>,
  ) {
    super(message);
    this.name = "BookingError";
    this.status = status;
    this.errors = errors;
  }
}

export interface BookingCalendarEventInput {
  workspaceId: string;
  userId: string;
  title: string;
  description: string;
  start: number;
  end: number;
  timeZone: string;
  attendees: string[];
}

export interface BookingCalendarEventResult {
  id?: string;
  joinUrl?: string;
}

export interface BookingCalendar {
  busy(
    fromMs: number,
    toMs: number,
  ): Promise<Array<{ start: number; end: number }>>;
  createEvent(
    input: BookingCalendarEventInput,
  ): Promise<BookingCalendarEventResult | null>;
  deleteEvent(eventId: string): Promise<void>;
}

export interface BookingManagerOptions {
  file: string;
  crm(): CrmManager | null;
  crmEnabled(): boolean;
  clientFinder?: () => ClientFinderManager | null;
  proactivity?: () => ProactivityManager | null;
  calendar?: BookingCalendar | null;
  publicUrl?: () => string | null;
  now?: () => number;
  holdMinutes?: number;
}

export type BookingStatus = "confirmed" | "cancelled";

export interface BookingConfirmationState {
  sent: boolean;
  reason?: string;
  subject?: string;
  text?: string;
  at?: number;
}

export interface BookingHostNoticeState {
  delivered: boolean;
  reason?: string;
  at?: number;
}

export interface BookingRecord {
  id: string;
  workspaceId: string;
  userId: string;
  hostRole: CrmActor["role"];
  hostName: string;
  status: BookingStatus;
  start: number;
  end: number;
  timeZone: string;
  name: string;
  email: string;
  company: string;
  note: string;
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
  activityId: string | null;
  leadCreated: boolean;
  personCreated: boolean;
  calendarEventId: string | null;
  joinUrl: string;
  calendarError?: string;
  cancelToken: string;
  rescheduleToken: string;
  cancelledAt: number | null;
  cancelReason: string;
  rescheduledAt: number | null;
  confirmation: BookingConfirmationState;
  hostNotice: BookingHostNoticeState;
  visitorReminderSentAt: number | null;
  hostReminderSentAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface BookingHoldRecord {
  id: string;
  workspaceId: string;
  userId: string;
  start: number;
  end: number;
  token: string;
  createdAt: number;
  expiresAt: number;
}

type StoredBookingState = {
  version: 1;
  bookings: BookingRecord[];
  holds: BookingHoldRecord[];
};

function emptyState(): StoredBookingState {
  return { version: 1, bookings: [], holds: [] };
}

function loadState(file: string): StoredBookingState {
  try {
    const raw = JSON.parse(
      readFileSync(file, "utf8"),
    ) as Partial<StoredBookingState>;
    return {
      version: 1,
      bookings: Array.isArray(raw.bookings)
        ? raw.bookings.filter(
            (item): item is BookingRecord =>
              Boolean(item) &&
              typeof item === "object" &&
              typeof item.id === "string",
          )
        : [],
      holds: Array.isArray(raw.holds)
        ? raw.holds.filter(
            (item): item is BookingHoldRecord =>
              Boolean(item) &&
              typeof item === "object" &&
              typeof item.id === "string",
          )
        : [],
    };
  } catch {
    return emptyState();
  }
}

function token(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

interface ResolvedBookingLink {
  workspaceId: string;
  userId: string;
  actor: CrmActor;
  preferences: CrmPreferences;
  booking: BookingPreferences;
  availability: BookingAvailability;
  hostName: string;
}

function emptyBookingPreferences(actor: CrmActor): BookingPreferences {
  return {
    token: "",
    availability: bookingDefaults(),
    stageId: null,
    pipelineId: null,
    displayName: actor.name?.trim() ?? "",
    role: actor.role,
    linkCreatedAt: 0,
  };
}

export class BookingManager {
  private readonly options: BookingManagerOptions;
  private readonly now: () => number;
  private readonly holdMs: number;
  private state: StoredBookingState;

  constructor(options: BookingManagerOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.holdMs = Math.max(
      5_000,
      (options.holdMinutes ?? BOOKING_HOLD_MINUTES) * 60_000,
    );
    this.state = loadState(options.file);
  }

  private save(): void {
    mkdirSync(dirname(this.options.file), { recursive: true });
    writeFileAtomic(this.options.file, JSON.stringify(this.state), {
      mode: 0o600,
    });
  }

  private requireGate(): CrmManager {
    if (!this.options.crmEnabled()) {
      throw new BookingError(
        403,
        "The paid CRM add-on is off. Turn it on to use meeting booking.",
      );
    }
    const crm = this.options.crm();
    if (!crm)
      throw new BookingError(503, "The CRM is not available on this engine.");
    return crm;
  }

  private publicBase(): string {
    try {
      return (this.options.publicUrl?.() ?? "").trim().replace(/\/+$/, "");
    } catch {
      return "";
    }
  }

  private linkUrl(linkToken: string): string {
    return `${this.publicBase()}/book/${linkToken}`;
  }

  private cancelUrl(cancelToken: string): string {
    return `${this.publicBase()}/booking/cancel/${cancelToken}`;
  }

  private rescheduleUrl(rescheduleToken: string): string {
    return `${this.publicBase()}/booking/reschedule/${rescheduleToken}`;
  }

  private releaseExpiredHolds(now: number): boolean {
    const before = this.state.holds.length;
    this.state.holds = this.state.holds.filter((hold) => hold.expiresAt > now);
    const changed = this.state.holds.length !== before;
    if (changed) this.save();
    return changed;
  }

  private activeBookings(workspaceId: string, userId: string): BookingRecord[] {
    return this.state.bookings.filter(
      (booking) =>
        booking.workspaceId === workspaceId &&
        booking.userId === userId &&
        booking.status === "confirmed",
    );
  }

  private activeHolds(
    workspaceId: string,
    userId: string,
  ): BookingHoldRecord[] {
    return this.state.holds.filter(
      (hold) => hold.workspaceId === workspaceId && hold.userId === userId,
    );
  }

  private resolveLinkByToken(tokenRaw: unknown): ResolvedBookingLink {
    const crm = this.requireGate();
    const linkToken = typeof tokenRaw === "string" ? tokenRaw.trim() : "";
    if (!TOKEN_PATTERN.test(linkToken))
      throw new BookingError(404, "Booking page not found.");
    const found = crm.findBookingLink(linkToken);
    if (!found) throw new BookingError(404, "Booking page not found.");
    const booking = found.preferences.booking;
    if (!booking) throw new BookingError(404, "Booking page not found.");
    const availability = normalizeBookingAvailability(booking.availability);
    return {
      ...found,
      actor: {
        ...found.actor,
        name: booking.displayName || found.actor.name || found.userId,
      },
      booking,
      availability,
      hostName: booking.displayName || found.actor.name || "Host",
    };
  }

  private resolveLinkForBooking(booking: BookingRecord): ResolvedBookingLink {
    const crm = this.requireGate();
    const actor: CrmActor = {
      id: booking.userId,
      role: booking.hostRole,
      kind: "person",
      name: booking.hostName,
    };
    const preferences = crm.getPreferences(booking.workspaceId, actor);
    const saved = preferences.booking;
    const availability = saved
      ? normalizeBookingAvailability(saved.availability)
      : normalizeBookingAvailability({ timeZone: booking.timeZone });
    return {
      workspaceId: booking.workspaceId,
      userId: booking.userId,
      actor,
      preferences,
      booking: saved ?? {
        ...emptyBookingPreferences(actor),
        availability,
        displayName: booking.hostName,
      },
      availability,
      hostName: booking.hostName || saved?.displayName || actor.name || "Host",
    };
  }

  private viewSettings(
    workspaceId: string,
    actor: CrmActor,
    prefs: CrmPreferences,
  ) {
    const booking = prefs.booking;
    const availability = booking
      ? normalizeBookingAvailability(booking.availability)
      : bookingDefaults();
    const linkToken = booking?.token ?? null;
    return {
      workspaceId,
      availability,
      token: linkToken,
      link: linkToken ? this.linkUrl(linkToken) : null,
      stageId: booking?.stageId ?? null,
      pipelineId: booking?.pipelineId ?? null,
      displayName: booking?.displayName || actor.name || "",
      hostName: booking?.displayName || actor.name || "Host",
    };
  }

  // ---------------------------------------------------------------- authenticated settings

  getSettings(workspaceIdInput: string, actor: CrmActor) {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    const crm = this.requireGate();
    if (actor.kind !== "person")
      throw new BookingError(403, "Only people can manage a booking link.");
    const prefs = crm.getPreferences(workspaceId, actor);
    return this.viewSettings(workspaceId, actor, prefs);
  }

  saveSettings(
    workspaceIdInput: string,
    actor: CrmActor,
    raw: Record<string, unknown>,
  ) {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    const crm = this.requireGate();
    if (actor.kind !== "person")
      throw new BookingError(403, "Only people can manage a booking link.");
    const prefs = crm.getPreferences(workspaceId, actor);
    const existing = prefs.booking ?? emptyBookingPreferences(actor);
    const availabilityFields = [
      "workingDays",
      "startTime",
      "endTime",
      "slotLengthMinutes",
      "bufferMinutes",
      "timeZone",
      "dailyCap",
      "minNoticeMinutes",
    ];
    const direct = availabilityFields.some((key) => raw[key] !== undefined);
    const availability =
      raw.availability !== undefined
        ? normalizeBookingAvailability(raw.availability)
        : direct
          ? normalizeBookingAvailability(raw)
          : normalizeBookingAvailability(existing.availability);
    const stageRaw = raw.stageId !== undefined ? raw.stageId : existing.stageId;
    const stageId =
      typeof stageRaw === "string" && stageRaw.trim() ? stageRaw.trim() : null;
    const pipelineRaw =
      raw.pipelineId !== undefined ? raw.pipelineId : existing.pipelineId;
    let pipelineId =
      typeof pipelineRaw === "string" && pipelineRaw.trim()
        ? pipelineRaw.trim()
        : null;
    if (stageId) {
      const pipelines = crm.listPipelines(workspaceId);
      const stagePipeline = pipelines.find((pipeline) =>
        pipeline.stages.some((stage) => stage.id === stageId),
      );
      if (!stagePipeline)
        throw new BookingError(
          400,
          "Choose a valid stage for booked meetings.",
        );
      if (
        pipelineId &&
        !stagePipeline.stages.some((stage) => stage.id === stageId)
      ) {
        throw new BookingError(
          400,
          "The chosen stage is not in that pipeline.",
        );
      }
      pipelineId = stagePipeline.id;
    } else {
      pipelineId = null;
    }
    const displayRaw =
      raw.displayName !== undefined ? raw.displayName : existing.displayName;
    const displayName =
      typeof displayRaw === "string"
        ? displayRaw.replace(/\s+/g, " ").trim().slice(0, 80)
        : "";
    const keepToken = TOKEN_PATTERN.test(existing.token) ? existing.token : "";
    const linkToken = keepToken || token();
    const booking: BookingPreferences = {
      token: linkToken,
      availability,
      stageId,
      pipelineId,
      displayName: displayName || actor.name?.trim() || "",
      role: actor.role,
      linkCreatedAt:
        keepToken && existing.linkCreatedAt
          ? existing.linkCreatedAt
          : this.now(),
    };
    const saved = crm.savePreferences(workspaceId, actor, {
      ...prefs,
      booking,
    });
    return this.viewSettings(workspaceId, actor, saved);
  }

  createLink(workspaceIdInput: string, actor: CrmActor) {
    return this.saveSettings(workspaceIdInput, actor, {});
  }

  listBookings(workspaceIdInput: string, actor: CrmActor) {
    const workspaceId = crmWorkspaceId(workspaceIdInput);
    this.requireGate();
    if (actor.kind !== "person")
      throw new BookingError(403, "Only people can view their bookings.");
    const items = this.state.bookings
      .filter(
        (booking) =>
          booking.workspaceId === workspaceId && booking.userId === actor.id,
      )
      .sort((a, b) => b.start - a.start)
      .map((booking) => ({
        id: booking.id,
        status: booking.status,
        start: booking.start,
        end: booking.end,
        timeZone: booking.timeZone,
        name: booking.name,
        email: booking.email,
        company: booking.company,
        note: booking.note,
        contactId: booking.contactId,
        companyId: booking.companyId,
        dealId: booking.dealId,
        activityId: booking.activityId,
        cancelToken: booking.cancelToken,
        rescheduleToken: booking.rescheduleToken,
        cancelUrl: this.cancelUrl(booking.cancelToken),
        rescheduleUrl: this.rescheduleUrl(booking.rescheduleToken),
        cancelReason: booking.cancelReason,
        cancelledAt: booking.cancelledAt,
        createdAt: booking.createdAt,
        updatedAt: booking.updatedAt,
      }));
    return { items };
  }

  // ---------------------------------------------------------------- public information and slots

  publicInfo(tokenRaw: unknown) {
    const link = this.resolveLinkByToken(tokenRaw);
    return {
      hostName: link.hostName,
      timeZone: link.availability.timeZone,
      slotLengthMinutes: link.availability.slotLengthMinutes,
    };
  }

  private async calendarBusy(
    from: number,
    to: number,
  ): Promise<Array<{ start: number; end: number }>> {
    const calendar = this.options.calendar;
    if (!calendar) return [];
    try {
      const busy = await calendar.busy(from, to);
      return Array.isArray(busy)
        ? busy.filter(
            (item) =>
              Number.isFinite(item.start) &&
              Number.isFinite(item.end) &&
              item.end > item.start,
          )
        : [];
    } catch {
      return [];
    }
  }

  private async slotsForLink(
    link: ResolvedBookingLink,
    input: {
      from?: number;
      to?: number;
      visitorTimeZone?: string;
      now?: number;
      excludeBookingId?: string;
    },
  ) {
    const now = input.now ?? this.now();
    this.releaseExpiredHolds(now);
    const maxTo = now + BOOKING_MAX_RANGE_DAYS * DAY_MS;
    const from =
      typeof input.from === "number" && Number.isFinite(input.from)
        ? Math.max(now - DAY_MS, input.from)
        : now;
    const requestedTo =
      typeof input.to === "number" && Number.isFinite(input.to)
        ? input.to
        : from + BOOKING_DEFAULT_DAYS * DAY_MS;
    const to = Math.min(maxTo, Math.max(from + DAY_MS, requestedTo));
    const visitorTimeZone = normalizeVisitorTimeZone(input.visitorTimeZone);
    const busy = await this.calendarBusy(from, to);
    const bookings = this.activeBookings(link.workspaceId, link.userId);
    const holds = this.activeHolds(link.workspaceId, link.userId);
    const slots = generateBookingSlots({
      availability: link.availability,
      from,
      to,
      now,
      bookings,
      holds,
      busy,
      ...(input.excludeBookingId
        ? { excludeBookingId: input.excludeBookingId }
        : {}),
    }).map((slot) => slotInVisitorTimeZone(slot, visitorTimeZone));
    return {
      generatedAt: now,
      hostTimeZone: link.availability.timeZone,
      visitorTimeZone,
      from,
      to,
      slots,
    };
  }

  async publicSlots(
    tokenRaw: unknown,
    query: { from?: unknown; to?: unknown; tz?: unknown } = {},
  ) {
    const link = this.resolveLinkByToken(tokenRaw);
    const parse = (value: unknown): number | undefined => {
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim()) {
        const asNumber = Number(value);
        if (Number.isFinite(asNumber)) return asNumber;
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed)) return parsed;
      }
      return undefined;
    };
    return this.slotsForLink(link, {
      ...(parse(query.from) !== undefined ? { from: parse(query.from) } : {}),
      ...(parse(query.to) !== undefined ? { to: parse(query.to) } : {}),
      visitorTimeZone: typeof query.tz === "string" ? query.tz : undefined,
    });
  }

  private slotEnd(link: ResolvedBookingLink, start: number): number {
    return start + link.availability.slotLengthMinutes * 60_000;
  }

  /** Synchronous check after the calendar busy read: callers reserve without yielding afterwards. */
  private ensureSlotOpen(
    link: ResolvedBookingLink,
    start: number,
    now: number,
    busy: ReadonlyArray<{ start: number; end: number }>,
    options: { excludeBookingId?: string; excludeHoldId?: string } = {},
  ): number {
    const end = this.slotEnd(link, start);
    const slots = generateBookingSlots({
      availability: link.availability,
      from: start,
      to: end,
      now,
      bookings: this.activeBookings(link.workspaceId, link.userId),
      holds: this.activeHolds(link.workspaceId, link.userId).filter(
        (hold) => !options.excludeHoldId || hold.id !== options.excludeHoldId,
      ),
      busy,
      ...(options.excludeBookingId
        ? { excludeBookingId: options.excludeBookingId }
        : {}),
    });
    if (!slots.some((slot) => slot.start === start)) {
      throw new BookingError(
        409,
        "That time is no longer available. Pick another slot.",
      );
    }
    return end;
  }

  async createHold(tokenRaw: unknown, slotStartRaw: unknown) {
    const link = this.resolveLinkByToken(tokenRaw);
    const now = this.now();
    this.releaseExpiredHolds(now);
    const start = parseSlotStart(slotStartRaw);
    if (start === null)
      throw new BookingError(400, "Choose a valid slot.", {
        slotStart: "Choose a slot.",
      });
    const busy = await this.calendarBusy(start, this.slotEnd(link, start));
    // Synchronous from here to the saved hold: two concurrent holds cannot both win.
    const end = this.ensureSlotOpen(link, start, now, busy);
    const hold: BookingHoldRecord = {
      id: randomUUID(),
      workspaceId: link.workspaceId,
      userId: link.userId,
      start,
      end,
      token: token(18),
      createdAt: now,
      expiresAt: now + this.holdMs,
    };
    this.state.holds.push(hold);
    this.save();
    return {
      holdId: hold.id,
      holdToken: hold.token,
      slotStart: start,
      slotEnd: end,
      expiresAt: hold.expiresAt,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
    };
  }

  releaseHold(
    tokenRaw: unknown,
    holdIdRaw: unknown,
    holdTokenRaw: unknown,
  ): { released: boolean } {
    const link = this.resolveLinkByToken(tokenRaw);
    const holdId = typeof holdIdRaw === "string" ? holdIdRaw : "";
    const holdToken = typeof holdTokenRaw === "string" ? holdTokenRaw : "";
    const index = this.state.holds.findIndex(
      (hold) =>
        hold.id === holdId &&
        hold.token === holdToken &&
        hold.workspaceId === link.workspaceId &&
        hold.userId === link.userId,
    );
    if (index < 0) return { released: false };
    this.state.holds.splice(index, 1);
    this.save();
    return { released: true };
  }

  // ---------------------------------------------------------------- booking and side effects

  private listUrls(
    booking: Pick<BookingRecord, "cancelToken" | "rescheduleToken">,
  ) {
    return {
      cancelUrl: this.cancelUrl(booking.cancelToken),
      rescheduleUrl: this.rescheduleUrl(booking.rescheduleToken),
    };
  }

  private makeBooking(
    link: ResolvedBookingLink,
    start: number,
    end: number,
    details: BookingDetails,
    now: number,
  ): BookingRecord {
    const workspaceId = link.workspaceId;
    const userId = link.userId;
    const bookingToken = token();
    return {
      id: randomUUID(),
      workspaceId,
      userId,
      hostRole: link.actor.role,
      hostName: link.hostName,
      status: "confirmed",
      start,
      end,
      timeZone: link.availability.timeZone,
      name: details.name,
      email: details.email,
      company: details.company,
      note: details.note,
      contactId: null,
      companyId: null,
      dealId: null,
      activityId: null,
      leadCreated: false,
      personCreated: false,
      calendarEventId: null,
      joinUrl: "",
      cancelToken: token(),
      rescheduleToken: bookingToken,
      cancelledAt: null,
      cancelReason: "",
      rescheduledAt: null,
      confirmation: { sent: false },
      hostNotice: { delivered: false },
      visitorReminderSentAt: null,
      hostReminderSentAt: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  private rollbackBooking(bookingId: string): void {
    this.state.bookings = this.state.bookings.filter(
      (booking) => booking.id !== bookingId,
    );
    this.save();
  }

  private hostNotice(
    link: Pick<ResolvedBookingLink, "workspaceId" | "userId" | "hostName">,
    key: string,
    text: string,
    now: number,
  ): BookingHostNoticeState {
    const proactivity = this.options.proactivity?.();
    if (!proactivity)
      return { delivered: false, reason: "proactivity-unavailable" };
    try {
      const delivered = proactivity.deliverWorkspaceSummary(
        link.workspaceId,
        link.userId,
        key,
        text,
        now,
      );
      return {
        delivered: delivered.delivered,
        ...(delivered.reason ? { reason: delivered.reason } : {}),
        at: now,
      };
    } catch {
      return { delivered: false, reason: "delivery-failed", at: now };
    }
  }

  private async sendMail(
    crm: CrmManager,
    workspaceId: string,
    actor: CrmActor,
    payload: {
      to: string;
      subject: string;
      text: string;
      html: string;
      contactId?: string | null;
      companyId?: string | null;
      dealId?: string | null;
    },
  ): Promise<{
    sent: boolean;
    reason?: string;
    subject: string;
    text: string;
  }> {
    let status: ReturnType<CrmManager["mailAccountStatus"]>;
    try {
      status = crm.mailAccountStatus(workspaceId, actor);
    } catch (error) {
      return {
        sent: false,
        reason: errorText(error, "Mail could not be read."),
        subject: payload.subject,
        text: payload.text,
      };
    }
    const account = status.accounts[0];
    if (!status.connected || !account) {
      return {
        sent: false,
        reason: status.error || "Mail is not connected.",
        subject: payload.subject,
        text: payload.text,
      };
    }
    try {
      const event = await crm.composeMail(
        workspaceId,
        {
          account,
          to: [payload.to],
          subject: payload.subject,
          text: payload.text,
          html: payload.html,
          ...(payload.contactId ? { contactId: payload.contactId } : {}),
          ...(payload.companyId ? { companyId: payload.companyId } : {}),
          ...(payload.dealId ? { dealId: payload.dealId } : {}),
        },
        actor,
      );
      const sent = await crm.approveMailSend(workspaceId, event.id, actor);
      if (sent.status !== "sent") {
        return {
          sent: false,
          reason: sent.error || "The mail server did not accept the message.",
          subject: sent.subject || payload.subject,
          text: payload.text,
        };
      }
      return {
        sent: true,
        subject: sent.subject || payload.subject,
        text: payload.text,
      };
    } catch (error) {
      return {
        sent: false,
        reason: errorText(error, "The confirmation could not be sent."),
        subject: payload.subject,
        text: payload.text,
      };
    }
  }

  private bookingTemplate(
    crm: CrmManager,
    workspaceId: string,
    templateId: string | undefined,
    actor: CrmActor,
  ): { subject: string; body: string } {
    const fallback = CLIENT_FINDER_TEMPLATES.find(
      (template) => template.key === "meetingConfirmation",
    );
    let subject = fallback?.subject ?? "Meeting confirmed";
    let body =
      fallback?.body ??
      "Hi {{person.name}},\n\nYour meeting is booked for {{booking.time}}.\n\nReschedule: {{booking.rescheduleUrl}}\nCancel: {{booking.cancelUrl}}\n\n{{owner.name}}";
    if (templateId) {
      try {
        const template = crm.getTemplate(workspaceId, templateId, actor);
        if (template.active) {
          subject = template.subject;
          body = template.body;
        }
      } catch {
        // The host's A8 rights may not include the pack template; the B7 blueprint copy stays valid.
      }
    }
    return { subject, body };
  }

  private renderConfirmation(
    crm: CrmManager,
    booking: BookingRecord,
    link: ResolvedBookingLink,
  ): { subject: string; text: string; html: string } {
    const state = this.options.clientFinder?.()?.getState(booking.workspaceId);
    const templateId = state?.templateIds?.meetingConfirmation;
    const template = this.bookingTemplate(
      crm,
      booking.workspaceId,
      templateId,
      link.actor,
    );
    const urls = this.listUrls(booking);
    const context: Record<string, string> = {
      "person.name": booking.name,
      "person.email": booking.email,
      "person.phone": "",
      "organisation.name": booking.company,
      "organisation.domain": "",
      "lead.title": `Meeting with ${booking.company || booking.name}`,
      "lead.amount": "",
      "quote.number": "",
      "quote.total": "",
      "workspace.name": booking.workspaceId,
      "owner.name": link.hostName,
      "booking.time": `${formatBookingTime(booking.start, link.availability.timeZone)} (${link.availability.timeZone})`,
      "booking.joinUrl":
        booking.joinUrl ||
        "The host will send call details before the meeting.",
      "booking.cancelUrl": urls.cancelUrl,
      "booking.rescheduleUrl": urls.rescheduleUrl,
    };
    let rendered = fillCrmTemplate(template.subject, template.body, context);
    let finalBody = rendered.body;
    if (!finalBody.includes(urls.cancelUrl))
      finalBody += `\n\nCancel: ${urls.cancelUrl}`;
    if (!finalBody.includes(urls.rescheduleUrl))
      finalBody += `\nReschedule: ${urls.rescheduleUrl}`;
    if (finalBody !== rendered.body)
      rendered = fillCrmTemplate(rendered.subject, finalBody, context);
    return {
      subject: rendered.subject || "Meeting confirmed",
      text: rendered.body,
      html: rendered.html,
    };
  }

  private async syncCrm(
    crm: CrmManager,
    booking: BookingRecord,
    link: ResolvedBookingLink,
    now: number,
  ): Promise<void> {
    const workspaceId = booking.workspaceId;
    const actor = link.actor;
    const urls = this.listUrls(booking);
    let company = crm.findCompanyByName(workspaceId, booking.company);
    if (!company) {
      company = crm.saveCompany(
        workspaceId,
        null,
        {
          name: booking.company,
          description: "Added from a meeting booking.",
        },
        actor,
        { source: "booking" },
      );
    }
    let contact: CrmContact | null = crm.findContactByEmail(
      workspaceId,
      booking.email,
    );
    const personCreated = !contact;
    if (!contact) {
      contact = crm.saveContact(
        workspaceId,
        null,
        {
          name: booking.name,
          email: booking.email,
          companyId: company.id,
        },
        actor,
        { source: "booking" },
      );
    }
    const existingDeal: CrmDeal | null = crm.latestDealForContact(
      workspaceId,
      contact.id,
    );
    let deal: CrmDeal;
    let leadCreated = false;
    if (existingDeal) {
      deal = existingDeal;
      if (link.booking.stageId) {
        deal = crm.moveDealStage(
          workspaceId,
          deal.id,
          {
            stageId: link.booking.stageId,
            ...(link.booking.pipelineId
              ? { pipelineId: link.booking.pipelineId }
              : {}),
          },
          actor,
        );
      }
    } else {
      leadCreated = true;
      deal = crm.saveDeal(
        workspaceId,
        null,
        {
          title: `Meeting with ${booking.company || booking.name}`,
          contactId: contact.id,
          companyId: company.id,
          source: "booking",
          description: `Booked from a meeting link by ${booking.name} <${booking.email}>.`,
          ...(link.booking.stageId ? { stageId: link.booking.stageId } : {}),
          ...(link.booking.pipelineId
            ? { pipelineId: link.booking.pipelineId }
            : {}),
        },
        actor,
        { source: "booking" },
      );
    }
    const location = booking.joinUrl || "Video call";
    const toolResult = crm.tool(
      workspaceId,
      {
        tool: "crm_book_meeting",
        args: {
          title: `Meeting with ${booking.company || booking.name}`,
          startsAt: booking.start,
          endsAt: booking.end,
          lengthMinutes: Math.round((booking.end - booking.start) / 60_000),
          location,
          body: [
            booking.note,
            `Booked from booking link by ${booking.name} (${booking.email}).`,
            `Reschedule: ${urls.rescheduleUrl}`,
            `Cancel: ${urls.cancelUrl}`,
          ]
            .filter(Boolean)
            .join("\n"),
          recordType: "deal",
          recordId: deal.id,
          contactId: contact.id,
          companyId: company.id,
          reminderAt: booking.start - BOOKING_REMINDER_LEAD_MINUTES * 60_000,
        },
      },
      actor,
    );
    const activityId =
      toolResult &&
      typeof toolResult === "object" &&
      typeof (toolResult as { id?: unknown }).id === "string"
        ? (toolResult as { id: string }).id
        : null;
    if (!activityId)
      throw new BookingError(500, "The meeting activity could not be logged.");
    booking.contactId = contact.id;
    booking.companyId = company.id;
    booking.dealId = deal.id;
    booking.activityId = activityId;
    booking.personCreated = personCreated;
    booking.leadCreated = leadCreated;
    booking.updatedAt = now;
    this.save();
  }

  private async createCalendarEvent(booking: BookingRecord): Promise<void> {
    const calendar = this.options.calendar;
    if (!calendar) return;
    try {
      const event = await calendar.createEvent({
        workspaceId: booking.workspaceId,
        userId: booking.userId,
        title: `Meeting with ${booking.name}${booking.company ? ` (${booking.company})` : ""}`,
        description: [
          `Booked by ${booking.name} <${booking.email}>.`,
          booking.note,
          `Reschedule: ${this.rescheduleUrl(booking.rescheduleToken)}`,
          `Cancel: ${this.cancelUrl(booking.cancelToken)}`,
        ]
          .filter(Boolean)
          .join("\n"),
        start: booking.start,
        end: booking.end,
        timeZone: booking.timeZone,
        attendees: [booking.email],
      });
      if (event) {
        if (event.id) booking.calendarEventId = event.id;
        if (event.joinUrl) booking.joinUrl = event.joinUrl;
        delete booking.calendarError;
      }
    } catch (error) {
      booking.calendarError = errorText(
        error,
        "The calendar event could not be created.",
      );
    }
  }

  private async finalizeBooking(
    booking: BookingRecord,
    link: ResolvedBookingLink,
    now: number,
  ): Promise<void> {
    const crm = this.requireGate();
    await this.syncCrm(crm, booking, link, now);
    await this.createCalendarEvent(booking);
    const confirmation = this.renderConfirmation(crm, booking, link);
    const sent = await this.sendMail(crm, booking.workspaceId, link.actor, {
      to: booking.email,
      subject: confirmation.subject,
      text: confirmation.text,
      html: confirmation.html,
      contactId: booking.contactId,
      companyId: booking.companyId,
      dealId: booking.dealId,
    });
    booking.confirmation = {
      sent: sent.sent,
      ...(sent.reason ? { reason: sent.reason } : {}),
      subject: sent.subject,
      text: sent.text,
      at: now,
    };
    const when = formatBookingTime(booking.start, link.availability.timeZone);
    booking.hostNotice = this.hostNotice(
      {
        workspaceId: booking.workspaceId,
        userId: booking.userId,
        hostName: link.hostName,
      },
      `booking-created:${booking.workspaceId}:${booking.id}`,
      `New meeting booked: ${booking.name}${booking.company ? ` from ${booking.company}` : ""} on ${when}.`,
      now,
    );
    booking.updatedAt = now;
    this.save();
  }

  private publicResult(booking: BookingRecord) {
    const urls = this.listUrls(booking);
    return {
      booking: clone(booking),
      cancelUrl: urls.cancelUrl,
      rescheduleUrl: urls.rescheduleUrl,
      confirmation: clone(booking.confirmation),
    };
  }

  async confirmBooking(tokenRaw: unknown, payload: Record<string, unknown>) {
    const link = this.resolveLinkByToken(tokenRaw);
    const checked = validateBookingDetails(payload);
    if (!checked.ok)
      throw new BookingError(
        400,
        Object.values(checked.errors)[0] ?? "Check your details.",
        checked.errors,
      );
    const now = this.now();
    this.releaseExpiredHolds(now);
    const holdId = typeof payload.holdId === "string" ? payload.holdId : "";
    const holdToken =
      typeof payload.holdToken === "string" ? payload.holdToken : "";
    const hold = this.state.holds.find(
      (item) =>
        item.id === holdId &&
        item.token === holdToken &&
        item.workspaceId === link.workspaceId &&
        item.userId === link.userId,
    );
    if (!hold)
      throw new BookingError(409, "The held time expired. Pick a slot again.");
    const busy = await this.calendarBusy(
      hold.start,
      this.slotEnd(link, hold.start),
    );
    let end: number;
    try {
      end = this.ensureSlotOpen(link, hold.start, now, busy, {
        excludeHoldId: hold.id,
      });
    } catch (error) {
      this.state.holds = this.state.holds.filter((item) => item.id !== hold.id);
      this.save();
      throw error;
    }
    // Atomic reservation: drop the hold and add the confirmed booking without yielding to the event loop.
    const booking = this.makeBooking(link, hold.start, end, checked.value, now);
    this.state.holds = this.state.holds.filter((item) => item.id !== hold.id);
    this.state.bookings.push(booking);
    this.save();
    try {
      await this.finalizeBooking(booking, link, now);
    } catch (error) {
      this.rollbackBooking(booking.id);
      throw error;
    }
    return this.publicResult(booking);
  }

  async bookSlot(tokenRaw: unknown, payload: Record<string, unknown>) {
    const link = this.resolveLinkByToken(tokenRaw);
    const checked = validateBookingDetails(payload);
    if (!checked.ok)
      throw new BookingError(
        400,
        Object.values(checked.errors)[0] ?? "Check your details.",
        checked.errors,
      );
    const start = parseSlotStart(
      payload.slotStart ?? payload.start ?? payload.startsAt,
    );
    if (start === null)
      throw new BookingError(400, "Choose a valid slot.", {
        slotStart: "Choose a slot.",
      });
    const now = this.now();
    this.releaseExpiredHolds(now);
    const busy = await this.calendarBusy(start, this.slotEnd(link, start));
    // Synchronous from here to the saved booking: the submit race has one winner.
    const end = this.ensureSlotOpen(link, start, now, busy);
    const booking = this.makeBooking(link, start, end, checked.value, now);
    this.state.bookings.push(booking);
    this.save();
    try {
      await this.finalizeBooking(booking, link, now);
    } catch (error) {
      this.rollbackBooking(booking.id);
      throw error;
    }
    return this.publicResult(booking);
  }

  // ---------------------------------------------------------------- cancel and reschedule

  private findBookingByCancelToken(tokenRaw: unknown): BookingRecord {
    this.requireGate();
    const value = typeof tokenRaw === "string" ? tokenRaw.trim() : "";
    if (!TOKEN_PATTERN.test(value))
      throw new BookingError(404, "Booking not found.");
    const booking = this.state.bookings.find(
      (item) => item.cancelToken === value,
    );
    if (!booking) throw new BookingError(404, "Booking not found.");
    return booking;
  }

  private findBookingByRescheduleToken(tokenRaw: unknown): BookingRecord {
    this.requireGate();
    const value = typeof tokenRaw === "string" ? tokenRaw.trim() : "";
    if (!TOKEN_PATTERN.test(value))
      throw new BookingError(404, "Booking not found.");
    const booking = this.state.bookings.find(
      (item) => item.rescheduleToken === value,
    );
    if (!booking) throw new BookingError(404, "Booking not found.");
    return booking;
  }

  publicCancelInfo(tokenRaw: unknown) {
    const booking = this.findBookingByCancelToken(tokenRaw);
    return {
      hostName: booking.hostName,
      name: booking.name,
      start: booking.start,
      end: booking.end,
      timeZone: booking.timeZone,
      status: booking.status,
      cancelledAt: booking.cancelledAt,
      cancelReason: booking.cancelReason,
      label: formatBookingTime(booking.start, booking.timeZone),
    };
  }

  async cancelBooking(tokenRaw: unknown, reasonRaw: unknown) {
    const booking = this.findBookingByCancelToken(tokenRaw);
    if (booking.status === "cancelled") return this.publicResult(booking);
    const now = this.now();
    const reason = validateCancelReason(reasonRaw);
    booking.status = "cancelled";
    booking.cancelReason = reason;
    booking.cancelledAt = now;
    booking.updatedAt = now;
    this.save();
    const link = this.resolveLinkForBooking(booking);
    const calendar = this.options.calendar;
    if (calendar && booking.calendarEventId) {
      try {
        await calendar.deleteEvent(booking.calendarEventId);
      } catch {
        // The slot stays free here even if the external calendar event was already gone.
      }
    }
    const crm = this.requireGate();
    if (booking.dealId) {
      try {
        crm.tool(
          booking.workspaceId,
          {
            tool: "crm_log_activity",
            args: {
              kind: "note",
              title: `Meeting cancelled: ${booking.name}`,
              body: `Cancelled from the booking link. Reason: ${reason || "No reason given."}`,
              recordType: "deal",
              recordId: booking.dealId,
            },
          },
          link.actor,
        );
      } catch {
        // A8 rights may not allow the extra note; the cancellation itself is still recorded.
      }
    }
    booking.hostNotice = this.hostNotice(
      {
        workspaceId: booking.workspaceId,
        userId: booking.userId,
        hostName: booking.hostName,
      },
      `booking-cancelled:${booking.workspaceId}:${booking.id}`,
      `Meeting cancelled: ${booking.name}${booking.company ? ` from ${booking.company}` : ""} was due ${formatBookingTime(booking.start, booking.timeZone)}.${reason ? ` Reason: ${reason}` : ""}`,
      now,
    );
    booking.updatedAt = now;
    this.save();
    return this.publicResult(booking);
  }

  async rescheduleInfo(
    tokenRaw: unknown,
    query: { from?: unknown; to?: unknown; tz?: unknown } = {},
  ) {
    const booking = this.findBookingByRescheduleToken(tokenRaw);
    if (booking.status === "cancelled")
      throw new BookingError(
        409,
        "This booking was cancelled and can no longer be rescheduled.",
      );
    const link = this.resolveLinkForBooking(booking);
    const parse = (value: unknown): number | undefined => {
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim()) {
        const asNumber = Number(value);
        if (Number.isFinite(asNumber)) return asNumber;
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed)) return parsed;
      }
      return undefined;
    };
    const from = parse(query.from);
    const to = parse(query.to);
    const slots = await this.slotsForLink(link, {
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
      visitorTimeZone:
        typeof query.tz === "string" ? query.tz : booking.timeZone,
      excludeBookingId: booking.id,
    });
    return {
      booking: {
        id: booking.id,
        name: booking.name,
        hostName: booking.hostName,
        start: booking.start,
        end: booking.end,
        timeZone: booking.timeZone,
        label: formatBookingTime(booking.start, booking.timeZone),
      },
      ...slots,
    };
  }

  async rescheduleBooking(tokenRaw: unknown, slotStartRaw: unknown) {
    const booking = this.findBookingByRescheduleToken(tokenRaw);
    if (booking.status === "cancelled")
      throw new BookingError(
        409,
        "This booking was cancelled and can no longer be rescheduled.",
      );
    const link = this.resolveLinkForBooking(booking);
    const now = this.now();
    this.releaseExpiredHolds(now);
    const start = parseSlotStart(slotStartRaw);
    if (start === null)
      throw new BookingError(400, "Choose a valid slot.", {
        slotStart: "Choose a slot.",
      });
    const busy = await this.calendarBusy(start, this.slotEnd(link, start));
    const end = this.ensureSlotOpen(link, start, now, busy, {
      excludeBookingId: booking.id,
    });
    const oldStart = booking.start;
    const oldEventId = booking.calendarEventId;
    booking.start = start;
    booking.end = end;
    booking.timeZone = link.availability.timeZone;
    booking.rescheduledAt = now;
    booking.visitorReminderSentAt = null;
    booking.hostReminderSentAt = null;
    booking.updatedAt = now;
    this.save();
    const calendar = this.options.calendar;
    if (calendar) {
      try {
        if (oldEventId) await calendar.deleteEvent(oldEventId);
        booking.calendarEventId = null;
        booking.joinUrl = "";
        await this.createCalendarEvent(booking);
      } catch (error) {
        booking.calendarError = errorText(
          error,
          "The calendar event could not be moved.",
        );
      }
    }
    const crm = this.requireGate();
    if (booking.activityId) {
      try {
        crm.updateActivity(
          booking.workspaceId,
          booking.activityId,
          {
            startsAt: start,
            endsAt: end,
            reminderAt: start - BOOKING_REMINDER_LEAD_MINUTES * 60_000,
          },
          link.actor,
        );
      } catch {
        // A8 rights may not allow editing the original activity; keep the booking move.
      }
    }
    const confirmation = this.renderConfirmation(crm, booking, link);
    const sent = await this.sendMail(crm, booking.workspaceId, link.actor, {
      to: booking.email,
      subject: confirmation.subject,
      text: confirmation.text,
      html: confirmation.html,
      contactId: booking.contactId,
      companyId: booking.companyId,
      dealId: booking.dealId,
    });
    booking.confirmation = {
      sent: sent.sent,
      ...(sent.reason ? { reason: sent.reason } : {}),
      subject: sent.subject,
      text: sent.text,
      at: now,
    };
    const when = formatBookingTime(start, link.availability.timeZone);
    booking.hostNotice = this.hostNotice(
      {
        workspaceId: booking.workspaceId,
        userId: booking.userId,
        hostName: booking.hostName,
      },
      `booking-rescheduled:${booking.workspaceId}:${booking.id}:${start}`,
      `Meeting rescheduled: ${booking.name}${booking.company ? ` from ${booking.company}` : ""} moved from ${formatBookingTime(oldStart, booking.timeZone)} to ${when}.`,
      now,
    );
    booking.updatedAt = now;
    this.save();
    return this.publicResult(booking);
  }

  // ---------------------------------------------------------------- reminders and sweep

  private async sendVisitorReminder(
    booking: BookingRecord,
    link: ResolvedBookingLink,
  ): Promise<{ sent: boolean; reason?: string }> {
    const crm = this.requireGate();
    const urls = this.listUrls(booking);
    const when = `${formatBookingTime(booking.start, link.availability.timeZone)} (${link.availability.timeZone})`;
    const subject = `Reminder: meeting with ${link.hostName}`;
    const text = [
      `Hi ${booking.name},`,
      "",
      `This is a reminder of your meeting with ${link.hostName} on ${when}.`,
      booking.joinUrl
        ? `Join: ${booking.joinUrl}`
        : "The host will send call details before the meeting.",
      "",
      `Reschedule: ${urls.rescheduleUrl}`,
      `Cancel: ${urls.cancelUrl}`,
      "",
      link.hostName,
    ].join("\n");
    const html = fillCrmTemplate("", text, {}).html;
    const sent = await this.sendMail(crm, booking.workspaceId, link.actor, {
      to: booking.email,
      subject,
      text,
      html,
      contactId: booking.contactId,
      companyId: booking.companyId,
      dealId: booking.dealId,
    });
    return { sent: sent.sent, ...(sent.reason ? { reason: sent.reason } : {}) };
  }

  async sweep(now = this.now()): Promise<Array<Record<string, unknown>>> {
    if (!this.options.crmEnabled()) return [];
    const out: Array<Record<string, unknown>> = [];
    this.releaseExpiredHolds(now);
    for (const booking of this.state.bookings) {
      if (booking.status !== "confirmed") continue;
      if (booking.start <= now) continue;
      const dueAt = booking.start - BOOKING_REMINDER_LEAD_MINUTES * 60_000;
      if (now < dueAt) continue;
      if (
        booking.visitorReminderSentAt !== null &&
        booking.hostReminderSentAt !== null
      )
        continue;
      try {
        const link = this.resolveLinkForBooking(booking);
        if (booking.visitorReminderSentAt === null) {
          const visitor = await this.sendVisitorReminder(booking, link);
          if (visitor.sent) booking.visitorReminderSentAt = now;
          out.push({ bookingId: booking.id, visitorReminder: visitor });
        }
        if (booking.hostReminderSentAt === null) {
          const when = formatBookingTime(
            booking.start,
            link.availability.timeZone,
          );
          const notice = this.hostNotice(
            {
              workspaceId: booking.workspaceId,
              userId: booking.userId,
              hostName: link.hostName,
            },
            `booking-reminder:${booking.workspaceId}:${booking.id}:${booking.start}`,
            `Meeting reminder: ${booking.name}${booking.company ? ` from ${booking.company}` : ""} at ${when}.`,
            now,
          );
          if (notice.delivered || notice.reason === "already-sent")
            booking.hostReminderSentAt = now;
          out.push({ bookingId: booking.id, hostReminder: notice });
        }
        booking.updatedAt = now;
        this.save();
      } catch (error) {
        out.push({
          bookingId: booking.id,
          error: errorText(error, "The booking reminder failed."),
        });
      }
    }
    return out;
  }
}
