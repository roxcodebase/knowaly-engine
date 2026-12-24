// The Agency client finder blueprint pack: one editable set of CRM stages,
// mail templates and Flow graphs. There is no separate engine here; the pack
// describes what the existing CRM, Flows and Mail features receive on install.

export const CLIENT_FINDER_PACK_ID = "agency-client-finder";
export const CLIENT_FINDER_PACK_NAME = "Agency client finder";
export const CLIENT_FINDER_PIPELINE_NAME = "Agency clients";
export const CLIENT_FINDER_TOUCH_LIMIT = 3;
export const CLIENT_FINDER_FOLLOW_UP_AFTER_DAYS = 3;
export const CLIENT_FINDER_CLOSE_OUT_REASON = "no reply after 3 tries";
export const CLIENT_FINDER_DRY_RUN_DEFAULT = true;

export const CLIENT_FINDER_STAGE_KEYS = [
  "new",
  "researched",
  "audited",
  "contacted",
  "replied",
  "meetingBooked",
  "won",
  "lost",
] as const;
export type ClientFinderStageKey = (typeof CLIENT_FINDER_STAGE_KEYS)[number];

export const CLIENT_FINDER_STAGES: ReadonlyArray<{
  key: ClientFinderStageKey;
  name: string;
}> = [
  { key: "new", name: "New" },
  { key: "researched", name: "Researched" },
  { key: "audited", name: "Audited" },
  { key: "contacted", name: "Contacted" },
  { key: "replied", name: "Replied" },
  { key: "meetingBooked", name: "Meeting booked" },
  { key: "won", name: "Won" },
  { key: "lost", name: "Lost" },
];

export const CLIENT_FINDER_TEMPLATE_KEYS = [
  "audit",
  "followUp1",
  "followUp2",
  "closeOut",
  "meetingConfirmation",
] as const;
export type ClientFinderTemplateKey =
  (typeof CLIENT_FINDER_TEMPLATE_KEYS)[number];

export interface ClientFinderTemplateBlueprint {
  key: ClientFinderTemplateKey;
  name: string;
  category: string;
  subject: string;
  body: string;
  tags: string[];
}

export const CLIENT_FINDER_TEMPLATES: readonly ClientFinderTemplateBlueprint[] =
  [
    {
      key: "audit",
      name: "Agency client finder · Audit findings",
      category: "Agency client finder",
      subject: "Quick website fix for {{organisation.name}}",
      body:
        "Hi {{person.name}},\n\n" +
        "I looked at {{organisation.name}}'s website and found a few quick fixes that could help turn more visitors into enquiries. The top one is worth doing first.\n\n" +
        "Would you like me to send the short audit with the top three fixes?\n\n" +
        "{{owner.name}}",
      tags: ["agency-client-finder", "audit"],
    },
    {
      key: "followUp1",
      name: "Agency client finder · Follow-up 1",
      category: "Agency client finder",
      subject: "Re: Quick website fix for {{organisation.name}}",
      body:
        "Hi {{person.name}},\n\n" +
        "Just following up on the website notes for {{organisation.name}}. The top three fixes are small changes that should make it easier for visitors to get in touch.\n\n" +
        "Is it worth me sending the short audit over?\n\n" +
        "{{owner.name}}",
      tags: ["agency-client-finder", "follow-up-1"],
    },
    {
      key: "followUp2",
      name: "Agency client finder · Follow-up 2",
      category: "Agency client finder",
      subject: "Last note on {{organisation.name}}'s website",
      body:
        "Hi {{person.name}},\n\n" +
        'This is my last note about the website fixes for {{organisation.name}}. If you would like the short audit with the top three changes, reply "send it" and I will pass it on.\n\n' +
        "{{owner.name}}",
      tags: ["agency-client-finder", "follow-up-2"],
    },
    {
      key: "closeOut",
      name: "Agency client finder · Close-out",
      category: "Agency client finder",
      subject: "Closing the file on {{organisation.name}}",
      body:
        "Hi {{person.name}},\n\n" +
        "I have not heard back, so I will close this file for now. If you want the website audit later, reply to this email and I will reopen it.\n\n" +
        "Thanks,\n{{owner.name}}",
      tags: ["agency-client-finder", "close-out"],
    },
    {
      key: "meetingConfirmation",
      name: "Agency client finder · Meeting confirmation",
      category: "Agency client finder",
      subject: "Meeting confirmed with {{organisation.name}}",
      body:
        "Hi {{person.name}},\n\n" +
        "Thanks for booking a meeting. Your meeting is booked for {{booking.time}}.\n\n" +
        "Join: {{booking.joinUrl}}\n\n" +
        "Need to change it? Reschedule: {{booking.rescheduleUrl}}\n" +
        "Cancel: {{booking.cancelUrl}}\n\n" +
        "See you soon,\n{{owner.name}}",
      tags: ["agency-client-finder", "meeting-confirmation"],
    },
  ];

export const CLIENT_FINDER_FLOW_KEYS = [
  "job",
  "followUps",
  "replies",
  "bookings",
  "dailySummary",
] as const;
export type ClientFinderFlowKey = (typeof CLIENT_FINDER_FLOW_KEYS)[number];

export interface ClientFinderFlowBlueprint {
  key: ClientFinderFlowKey;
  name: string;
  description: string;
  trigger?: {
    on: string;
    days?: number;
    conditions?: Array<{
      field: string;
      op: string;
      value?: string | number | boolean | null;
    }>;
  };
  prompts: Array<{ id: string; name: string; prompt: string }>;
}

const FLOW_PREFIX = "Agency client finder";

export function clientFinderFlowBlueprints(
  pipelineId: string,
  followUpAfterDays = CLIENT_FINDER_FOLLOW_UP_AFTER_DAYS,
): ClientFinderFlowBlueprint[] {
  const leadRule =
    'Follow the pack rules: 3 touches total per lead (1 audit mail plus 2 follow-ups), then move the lead to Lost with reason "no reply after 3 tries". A reply moves the lead to Replied and stops all follow-ups. A booking moves it to Meeting booked. Leads come only from the existing web search tool, browser, public sites or CSV import. Never use a paid lead database and never scrape a page that forbids it. Every lead needs a real public contact detail and a short note on why it fits. Never invent an email.';
  const dryRunRule =
    "Dry-run is on by default: build the list and the mails and show them, and send nothing until the user turns dry-run off in the Agency client finder pack settings.";
  return [
    {
      key: "job",
      name: `${FLOW_PREFIX} — find leads`,
      description:
        "Find leads, research each one, audit its site, add the lead with real contact details and why it fits, send the audit mail, then hand off to follow-ups.",
      prompts: [
        {
          id: "find",
          name: "Find leads",
          prompt: `Find up to 100 suitable agency clients for this workspace using only the existing web search tool, the browser and public websites (or use a CSV import when the user supplies one). ${leadRule} ${dryRunRule}`,
        },
        {
          id: "research",
          name: "Research each lead",
          prompt:
            "Research each found lead from public sources. Confirm the business, what it does, who the public contact is, and why it fits the agency's services. Record the public source link for every fact.",
        },
        {
          id: "audit",
          name: "Audit site",
          prompt:
            "Audit each lead's public website. Note the top three practical fixes that would help it win more enquiries. Do not scrape pages that forbid it. Keep the findings short and specific.",
        },
        {
          id: "add",
          name: "Add lead with contact and fit note",
          prompt: `Add each ready lead to the "${CLIENT_FINDER_PIPELINE_NAME}" pipeline in the Audited stage with its real public contact detail and a short note on why it fits. Use the existing CRM tools. Do not add a lead without a real public contact email and a fit note.`,
        },
        {
          id: "send",
          name: "Send audit mail",
          prompt: `Draft the audit findings mail from the "Agency client finder · Audit findings" template for each added lead and run the pack's outreach step. If dry-run is on, show the list and the mails and send nothing. When dry-run is off, sending the audit mail moves the lead to Contacted.`,
        },
        {
          id: "follow-ups",
          name: "Run follow-ups",
          prompt: `Run the Agency client finder follow-ups: after ${followUpAfterDays} days without a reply, send follow-up 1; after ${followUpAfterDays} more days, send follow-up 2; then close the lead out as Lost with reason "${CLIENT_FINDER_CLOSE_OUT_REASON}". Never send more than 3 touches in total.`,
        },
      ],
    },
    {
      key: "followUps",
      name: `${FLOW_PREFIX} — follow-ups`,
      description:
        "Runs when a lead has no reply after the wait. Sends follow-up 1, then follow-up 2, then closes the lead out. Stops on any reply.",
      trigger: {
        on: "crm.lead.no_reply_after",
        days: followUpAfterDays,
        conditions: [{ field: "pipelineId", op: "equals", value: pipelineId }],
      },
      prompts: [
        {
          id: "follow-up",
          name: "Run due follow-ups",
          prompt: `Open the "${CLIENT_FINDER_PIPELINE_NAME}" pipeline and check leads in Contacted that have no reply. Use the "Agency client finder · Follow-up 1" and "Agency client finder · Follow-up 2" templates only. ${leadRule} ${dryRunRule}`,
        },
      ],
    },
    {
      key: "replies",
      name: `${FLOW_PREFIX} — replies`,
      description:
        "Runs when a linked CRM mail thread gets a reply. Keeps the lead in Replied and stops all follow-ups.",
      trigger: {
        on: "crm.mail.reply_received",
        conditions: [{ field: "leadId", op: "exists" }],
      },
      prompts: [
        {
          id: "reply",
          name: "Handle reply",
          prompt: `A lead replied. Confirm the lead from the "${CLIENT_FINDER_PIPELINE_NAME}" pipeline is in the Replied stage and that all follow-ups are stopped. Read the reply and suggest a short, helpful next response in the user's voice.`,
        },
      ],
    },
    {
      key: "bookings",
      name: `${FLOW_PREFIX} — bookings`,
      description:
        "Runs when a lead moves to Meeting booked. Sends the meeting confirmation mail after the booking is made.",
      trigger: {
        on: "crm.lead.stage_moved",
        conditions: [
          { field: "pipelineId", op: "equals", value: pipelineId },
          { field: "toStageName", op: "equals", value: "Meeting booked" },
        ],
      },
      prompts: [
        {
          id: "booking",
          name: "Confirm meeting",
          prompt: `A lead moved to Meeting booked in the "${CLIENT_FINDER_PIPELINE_NAME}" pipeline. Send the "Agency client finder · Meeting confirmation" template after the booking is made. ${dryRunRule}`,
        },
      ],
    },
    {
      key: "dailySummary",
      name: `${FLOW_PREFIX} — daily summary`,
      description:
        "Prepares the daily summary of leads found, emailed, replied, booked and closed out today.",
      prompts: [
        {
          id: "summary",
          name: "Daily summary",
          prompt:
            "Prepare the Agency client finder daily summary for today: how many leads were found, emailed, replied, booked and closed out today. Report it to the user only when proactivity caps and quiet hours allow it.",
        },
      ],
    },
  ];
}

export type ClientFinderLeadSource =
  | "web_search"
  | "browser"
  | "public_site"
  | "csv_import"
  | "manual";

export const CLIENT_FINDER_LEAD_SOURCES: readonly ClientFinderLeadSource[] = [
  "web_search",
  "browser",
  "public_site",
  "csv_import",
  "manual",
];

export interface ClientFinderLead {
  contactName: string;
  email: string;
  companyName: string;
  website: string;
  sourceUrl: string;
  fitNote: string;
  source: ClientFinderLeadSource;
  title: string;
}

export interface ClientFinderLeadError {
  field: string;
  message: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function text(value: unknown, max: number): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

function pick(raw: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (raw[key] !== undefined && raw[key] !== null && raw[key] !== "")
      return raw[key];
  }
  return undefined;
}

function sourceValue(raw: unknown): ClientFinderLeadSource | null {
  if (raw === undefined || raw === null || raw === "") return "web_search";
  const value = String(raw)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (value === "web_search" || value === "websearch" || value === "search")
    return "web_search";
  if (value === "browser") return "browser";
  if (
    value === "public_site" ||
    value === "public_site_visit" ||
    value === "public_website" ||
    value === "website"
  )
    return "public_site";
  if (value === "csv_import" || value === "csv" || value === "import")
    return "csv_import";
  if (value === "manual" || value === "person" || value === "user")
    return "manual";
  return null;
}

/** Reads a lead from a tool call or CSV row. Unknown fields are ignored. */
export function normalizeClientFinderLead(
  input: unknown,
):
  | { ok: true; value: ClientFinderLead }
  | { ok: false; errors: ClientFinderLeadError[]; error: string } {
  const raw =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const errors: ClientFinderLeadError[] = [];
  const add = (field: string, message: string) =>
    errors.push({ field, message });
  const contactName = text(
    pick(raw, ["contactName", "name", "person", "contact", "fullName"]),
    160,
  );
  const emailRaw = text(
    pick(raw, [
      "email",
      "contactEmail",
      "publicEmail",
      "publicContact",
      "contact_detail",
      "contactDetail",
    ]),
    254,
  ).toLowerCase();
  const companyName = text(
    pick(raw, [
      "companyName",
      "company",
      "organisation",
      "organization",
      "business",
    ]),
    160,
  );
  const website = text(
    pick(raw, ["website", "site", "companyWebsite", "domain"]),
    300,
  );
  const sourceUrl = text(
    pick(raw, ["sourceUrl", "source_url", "profileUrl", "url", "link"]),
    500,
  );
  const fitNote = text(
    pick(raw, ["fitNote", "fit_note", "whyItFits", "why", "note", "reason"]),
    500,
  );
  const source = sourceValue(
    pick(raw, ["source", "foundVia", "method", "found_with"]),
  );
  const title = text(pick(raw, ["title", "role", "jobTitle"]), 120);
  if (!contactName) add("contactName", "Add the public contact's name.");
  if (!EMAIL.test(emailRaw))
    add("email", "Add a real public contact email. Do not invent an email.");
  if (!companyName) add("companyName", "Add the company or organisation name.");
  if (fitNote.length < 8)
    add("fitNote", "Add a short note on why this lead fits.");
  if (source === null) {
    add(
      "source",
      "Use web search, browser, a public site, CSV import or manual entry. Paid lead databases are not allowed.",
    );
  }
  if (sourceUrl && !/^https?:\/\/[^\s]+$/i.test(sourceUrl)) {
    add("sourceUrl", "Use a public http or https source link.");
  }
  if (
    website &&
    !/^https?:\/\/[^\s]+$/i.test(website) &&
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(website)
  ) {
    add("website", "Use a website address or full http(s) link.");
  }
  if (errors.length || !source) {
    return {
      ok: false,
      errors,
      error: errors[0]?.message ?? "Check the lead.",
    };
  }
  return {
    ok: true,
    value: {
      contactName,
      email: emailRaw,
      companyName,
      website,
      sourceUrl,
      fitNote,
      source,
      title,
    },
  };
}

export interface ClientFinderDailySummarySettings {
  enabled: boolean;
  time: string;
  template: string;
}

export const CLIENT_FINDER_DEFAULT_SUMMARY_TEMPLATE =
  "Agency client finder today: {found} found, {emailed} emailed, {replied} replied, {booked} booked, {closedOut} closed out.";

export function defaultClientFinderDailySummary(): ClientFinderDailySummarySettings {
  return {
    enabled: true,
    time: "08:00",
    template: CLIENT_FINDER_DEFAULT_SUMMARY_TEMPLATE,
  };
}

export interface ClientFinderSummaryCounts {
  day: string;
  found: number;
  emailed: number;
  replied: number;
  booked: number;
  closedOut: number;
}

export function formatClientFinderSummary(
  counts: ClientFinderSummaryCounts,
  template: string = CLIENT_FINDER_DEFAULT_SUMMARY_TEMPLATE,
): string {
  const values: Record<string, string | number> = counts as unknown as Record<
    string,
    string | number
  >;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : match,
  );
}

export function validateClientFinderSummaryPatch(
  raw: unknown,
):
  | { ok: true; value: Partial<ClientFinderDailySummarySettings> }
  | { ok: false; errors: Record<string, string>; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      errors: { dailySummary: "Send the daily summary settings." },
      error: "Send the daily summary settings.",
    };
  }
  const value = raw as Record<string, unknown>;
  const out: Partial<ClientFinderDailySummarySettings> = {};
  const errors: Record<string, string> = {};
  if (value.enabled !== undefined) {
    if (typeof value.enabled !== "boolean")
      errors.enabled = "Use true or false.";
    else out.enabled = value.enabled;
  }
  if (value.time !== undefined) {
    if (
      typeof value.time !== "string" ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.time)
    ) {
      errors.time = "Use a 24-hour time like 08:00.";
    } else out.time = value.time;
  }
  if (value.template !== undefined) {
    if (typeof value.template !== "string" || !value.template.trim()) {
      errors.template = "Write what the summary should say.";
    } else if (value.template.length > 500) {
      errors.template = "Keep the summary under 500 characters.";
    } else out.template = value.template.trim();
  }
  if (Object.keys(errors).length) {
    return {
      ok: false,
      errors,
      error: Object.values(errors)[0] ?? "Check the daily summary.",
    };
  }
  return { ok: true, value: out };
}

export function clientFinderBlueprintCatalog() {
  return {
    id: CLIENT_FINDER_PACK_ID,
    name: CLIENT_FINDER_PACK_NAME,
    description:
      "Find agency clients, research and audit their sites, add them to CRM with real contact details and a fit note, send audit mail, and run a 3-touch follow-up sequence with a daily summary.",
    pipeline: {
      name: CLIENT_FINDER_PIPELINE_NAME,
      stages: CLIENT_FINDER_STAGES.map((stage) => stage.name),
    },
    templates: CLIENT_FINDER_TEMPLATES.map((template) => ({
      key: template.key,
      name: template.name,
      subject: template.subject,
      body: template.body,
    })),
    flows: clientFinderFlowBlueprints(
      "",
      CLIENT_FINDER_FOLLOW_UP_AFTER_DAYS,
    ).map((flow) => ({
      key: flow.key,
      name: flow.name,
      description: flow.description,
      trigger: flow.trigger ?? null,
      steps: flow.prompts.map((prompt) => prompt.name),
    })),
    touchRule: {
      touches: CLIENT_FINDER_TOUCH_LIMIT,
      sequence: ["audit", "followUp1", "followUp2"],
      closeOutReason: CLIENT_FINDER_CLOSE_OUT_REASON,
    },
    dryRunDefault: CLIENT_FINDER_DRY_RUN_DEFAULT,
    leadSources: CLIENT_FINDER_LEAD_SOURCES,
  };
}
