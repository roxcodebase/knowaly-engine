// B8 booking calendar adapter. Reads busy times through the existing
// connected-reads path and writes/deletes Google Calendar events through the
// same Composio MCP relay the connector gate uses. No new calendar stack.
import type { AppConfig } from "./config.ts";
import { createConnectedReads, toolData } from "./connected-reads.ts";
import { parseMcpResponse } from "./connector-tools-list.ts";
import { busyTimes } from "./host/person-calendar.ts";
import type {
  BookingCalendar,
  BookingCalendarEventInput,
  BookingCalendarEventResult,
} from "./booking.ts";

interface BookingComposio {
  configured(cfg: AppConfig): boolean;
  connectedServices(
    cfg: AppConfig,
  ): Promise<Record<string, { connected?: boolean; pending?: boolean }>>;
  relayMcp(
    cfg: AppConfig,
    payload: never,
    transportSessionId?: string,
    beforeSend?: () => void,
    signal?: AbortSignal,
  ): Promise<{
    status: number;
    bytes: Uint8Array;
    transportSessionId?: string;
  }>;
}

export interface ComposioBookingCalendarDeps {
  composio: BookingComposio;
  cfg: () => AppConfig;
}

const CALENDAR_TIMEOUT_MS = 15_000;
const MULTI_EXECUTE = "COMPOSIO_MULTI_EXECUTE_TOOL";
const CREATE_EVENT = "GOOGLECALENDAR_CREATE_EVENT";
const DELETE_EVENT = "GOOGLECALENDAR_DELETE_EVENT";

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function findJoinUrl(value: unknown): string {
  const body = record(value);
  if (!body) return "";
  const event = record(body.event) ?? body;
  const direct = [
    event.hangoutLink,
    event.hangout_link,
    event.htmlLink,
    event.html_link,
  ].find(
    (item): item is string =>
      typeof item === "string" && /^https?:\/\//i.test(item),
  );
  if (direct) return direct;
  const conference =
    record(event.conferenceData) ?? record(event.conference_data);
  const points = Array.isArray(conference?.entryPoints)
    ? conference.entryPoints
    : Array.isArray(conference?.entry_points)
      ? conference.entry_points
      : [];
  for (const point of points) {
    const uri = record(point)?.uri;
    if (typeof uri === "string" && /^https?:\/\//i.test(uri)) return uri;
  }
  return "";
}

function findEventId(value: unknown): string {
  const body = record(value);
  if (!body) return "";
  const event = record(body.event) ?? body;
  for (const candidate of [event.id, body.event_id, body.id]) {
    if (typeof candidate === "string" && candidate.trim())
      return candidate.trim();
  }
  return "";
}

export function createComposioBookingCalendar(
  deps: ComposioBookingCalendarDeps,
): BookingCalendar {
  const relay = (
    payload: unknown,
    session: string | undefined,
    signal: AbortSignal,
  ) =>
    deps.composio.relayMcp(
      deps.cfg(),
      payload as never,
      session,
      undefined,
      signal,
    );

  async function invoke(
    slug: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const signal = AbortSignal.timeout(CALENDAR_TIMEOUT_MS);
    const cfg = deps.cfg();
    if (!deps.composio.configured(cfg))
      throw new Error("Connected apps are not configured.");
    const init = await relay(
      {
        jsonrpc: "2.0",
        id: "omb-booking-init",
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "openmausbot-booking", version: "1" },
        },
      },
      undefined,
      signal,
    );
    if (init.status !== 200)
      throw new Error(`Connected apps answered HTTP ${init.status}.`);
    await relay(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      init.transportSessionId,
      signal,
    ).catch(() => undefined);
    const id = "omb-booking-call";
    const answer = await relay(
      {
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: MULTI_EXECUTE,
          arguments: { tools: [{ tool_slug: slug, arguments: args }] },
        },
      },
      init.transportSessionId,
      signal,
    );
    if (answer.status !== 200)
      throw new Error(`${slug} answered HTTP ${answer.status}.`);
    return toolData(
      slug,
      parseMcpResponse(new TextDecoder().decode(answer.bytes), id),
    );
  }

  return {
    async busy(fromMs: number, toMs: number) {
      const cfg = deps.cfg();
      if (!deps.composio.configured(cfg)) return [];
      const reads = createConnectedReads({
        connected: async () => {
          const services = await deps.composio.connectedServices(cfg);
          return {
            gmail: false,
            googlecalendar: services.googlecalendar?.connected === true,
          };
        },
        relay: (payload, session, signal) => relay(payload, session, signal),
      });
      const events = await reads.session().events(fromMs, toMs);
      return busyTimes(events);
    },

    async createEvent(
      input: BookingCalendarEventInput,
    ): Promise<BookingCalendarEventResult | null> {
      const cfg = deps.cfg();
      if (!deps.composio.configured(cfg)) return null;
      const services = await deps.composio.connectedServices(cfg);
      if (services.googlecalendar?.connected !== true) return null;
      const minutes = Math.max(
        1,
        Math.round((input.end - input.start) / 60_000),
      );
      const data = await invoke(CREATE_EVENT, {
        calendar_id: "primary",
        summary: input.title,
        description: input.description,
        start_datetime: new Date(input.start).toISOString(),
        end_datetime: new Date(input.end).toISOString(),
        timezone: "UTC",
        event_duration_hour: Math.floor(minutes / 60),
        event_duration_minutes: minutes % 60,
        attendees: input.attendees,
        send_updates: "all",
        create_meeting_room: true,
      });
      return {
        ...(findEventId(data) ? { id: findEventId(data) } : {}),
        ...(findJoinUrl(data) ? { joinUrl: findJoinUrl(data) } : {}),
      };
    },

    async deleteEvent(eventId: string): Promise<void> {
      if (!eventId) return;
      const cfg = deps.cfg();
      if (!deps.composio.configured(cfg)) return;
      const services = await deps.composio.connectedServices(cfg);
      if (services.googlecalendar?.connected !== true) return;
      await invoke(DELETE_EVENT, { calendar_id: "primary", event_id: eventId });
    },
  };
}
