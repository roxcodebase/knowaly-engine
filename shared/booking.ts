// B8 meeting booking: pure timezone, slot generation and input validation.
// Timezone arithmetic uses Intl only, so no calendar library is needed.
import {
  CRM_DEFAULT_BOOKING_AVAILABILITY,
  isValidBookingTimeZone,
  type BookingAvailability,
} from "./crm.ts";

export const BOOKING_HOLD_MINUTES = 10;
export const BOOKING_REMINDER_LEAD_MINUTES = 60;
export const BOOKING_DEFAULT_DAYS = 14;
export const BOOKING_MAX_RANGE_DAYS = 62;

export interface BookingInterval {
  start: number;
  end: number;
}

export type BookingBusyInterval = BookingInterval;

export interface BookingSlot {
  start: number;
  end: number;
}

export interface BookingSlotWithLocal extends BookingSlot {
  local: {
    date: string;
    time: string;
    label: string;
  };
}

export interface BookingDetails {
  name: string;
  email: string;
  company: string;
  note: string;
}

function validTimeZone(value: string | undefined, fallback = "UTC"): string {
  return isValidBookingTimeZone(value) ? value.trim() : fallback;
}

function localParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: validTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const pick = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour: pick("hour"),
    minute: pick("minute"),
    second: pick("second"),
  };
}

/** Offset in ms of local wall time minus UTC at the given instant. */
function timeZoneOffset(ms: number, timeZone: string): number {
  const p = localParts(ms, timeZone);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Convert a local wall-clock time in an IANA timezone to a UTC millisecond instant. */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const tz = validTimeZone(timeZone);
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const first = timeZoneOffset(guess, tz);
  let utc = guess - first;
  const second = timeZoneOffset(utc, tz);
  if (second !== first) utc = guess - second;
  return utc;
}

export function localDayKey(ms: number, timeZone: string): string {
  const p = localParts(ms, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function isoWeekday(year: number, month: number, day: number): number {
  const js = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return js === 0 ? 7 : js;
}

function parseDateKey(
  key: string,
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function addDays(
  date: { year: number; month: number; day: number },
  days: number,
) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function clockMinutes(value: string): number {
  const [hour, minute] = value.split(":").map((part) => Number(part));
  return (hour || 0) * 60 + (minute || 0);
}

function overlapWithBuffer(
  start: number,
  end: number,
  interval: BookingInterval,
  bufferMs: number,
): boolean {
  return start < interval.end + bufferMs && end > interval.start - bufferMs;
}

export interface GenerateBookingSlotsInput {
  availability: BookingAvailability;
  from: number;
  to: number;
  now: number;
  /** Confirmed bookings for this user/workspace. */
  bookings?: ReadonlyArray<BookingInterval & { id?: string }>;
  /** Active holds for this user/workspace. */
  holds?: ReadonlyArray<BookingInterval>;
  /** Busy intervals from the connected calendar. */
  busy?: ReadonlyArray<BookingBusyInterval>;
  /** A booking being rescheduled does not block its own current slot. */
  excludeBookingId?: string;
}

/**
 * Free slots in the host's scheduling rules. Slots are returned as UTC
 * instants; the caller formats them in the visitor's timezone.
 */
export function generateBookingSlots(
  input: GenerateBookingSlotsInput,
): BookingSlot[] {
  const availability = input.availability;
  const timeZone = validTimeZone(availability.timeZone);
  const slotMs = availability.slotLengthMinutes * 60_000;
  const bufferMs = availability.bufferMinutes * 60_000;
  const from = input.from;
  const to = input.to;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [];
  const earliest = input.now + availability.minNoticeMinutes * 60_000;
  const startDay = localDayKey(from, timeZone);
  const endDay = localDayKey(to, timeZone);
  const first = parseDateKey(startDay) ?? { year: 1970, month: 1, day: 1 };
  const last = parseDateKey(endDay) ?? first;
  const daySpan =
    Math.ceil(
      (Date.UTC(last.year, last.month - 1, last.day) -
        Date.UTC(first.year, first.month - 1, first.day)) /
        86_400_000,
    ) + 2;
  const days = Math.min(daySpan, 400);
  const startMinute = clockMinutes(availability.startTime);
  const endMinute = clockMinutes(availability.endTime);
  const bookings = (input.bookings ?? []).filter(
    (booking) =>
      !input.excludeBookingId || booking.id !== input.excludeBookingId,
  );
  const holds = input.holds ?? [];
  const busy = input.busy ?? [];
  const capByDay = new Map<string, number>();
  for (const booking of bookings) {
    const day = localDayKey(booking.start, timeZone);
    capByDay.set(day, (capByDay.get(day) ?? 0) + 1);
  }
  const slots: BookingSlot[] = [];
  for (let offset = -1; offset < days; offset += 1) {
    const date = addDays(first, offset);
    const weekday = isoWeekday(date.year, date.month, date.day);
    if (!availability.workingDays.includes(weekday)) continue;
    const dayKey = `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
    if ((capByDay.get(dayKey) ?? 0) >= availability.dailyCap) continue;
    for (
      let minute = startMinute;
      minute + availability.slotLengthMinutes <= endMinute;
      minute += availability.slotLengthMinutes + availability.bufferMinutes
    ) {
      const start = zonedTimeToUtc(
        date.year,
        date.month,
        date.day,
        Math.floor(minute / 60),
        minute % 60,
        timeZone,
      );
      const end = start + slotMs;
      if (start < from || end > to) continue;
      if (start < earliest) continue;
      if (
        bookings.some((booking) =>
          overlapWithBuffer(start, end, booking, bufferMs),
        )
      )
        continue;
      if (holds.some((hold) => overlapWithBuffer(start, end, hold, bufferMs)))
        continue;
      if (
        busy.some((interval) =>
          overlapWithBuffer(start, end, interval, bufferMs),
        )
      )
        continue;
      slots.push({ start, end });
    }
  }
  slots.sort((a, b) => a.start - b.start);
  return slots;
}

export function formatBookingTime(ms: number, timeZone: string): string {
  const tz = validTimeZone(timeZone);
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

export function slotInVisitorTimeZone(
  slot: BookingSlot,
  visitorTimeZone: string,
): BookingSlotWithLocal {
  const tz = validTimeZone(visitorTimeZone);
  const date = localDayKey(slot.start, tz);
  let time = "";
  try {
    time = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(slot.start));
  } catch {
    time = new Date(slot.start).toISOString().slice(11, 16);
  }
  return {
    start: slot.start,
    end: slot.end,
    local: {
      date,
      time,
      label: formatBookingTime(slot.start, tz),
    },
  };
}

export function normalizeVisitorTimeZone(value: unknown): string {
  return typeof value === "string" && isValidBookingTimeZone(value)
    ? value.trim()
    : "UTC";
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  let out = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31))
      continue;
    out += char;
  }
  return out.trim().slice(0, max);
}

export function validateBookingDetails(
  raw: Record<string, unknown>,
):
  | { ok: true; value: BookingDetails }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = cleanText(raw.name, 120);
  const email = cleanText(raw.email, 320).toLowerCase();
  const company = cleanText(raw.company, 120);
  const note = cleanText(raw.note, 2000);
  if (!name) errors.name = "Add your name.";
  else if (name.length < 2) errors.name = "Add your full name.";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))
    errors.email = "Add a valid email address.";
  if (!company) errors.company = "Add your company.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, email, company, note } };
}

export function validateCancelReason(raw: unknown): string {
  return cleanText(raw, 500);
}

export function parseSlotStart(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function bookingDefaults(): BookingAvailability {
  return {
    ...CRM_DEFAULT_BOOKING_AVAILABILITY,
    workingDays: [...CRM_DEFAULT_BOOKING_AVAILABILITY.workingDays],
  };
}
