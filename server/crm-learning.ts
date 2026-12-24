// CRM learning derives proposed learning memories from real CRM rows only.
// It reuses the module 6 learning store, proposal flow and limits, and never
// applies a memory by itself.
import type { CrmManager } from "./crm.ts";
import type { LearningManager } from "./learning.ts";
import { formatMinorInput } from "../shared/crm.ts";
import {
  LEARNING_CRM_SIGNALS,
  crmLearningSignals,
  defaultLearningCrmSignals,
  isLearningMasterEnabled,
  type LearningActor,
  type LearningCrmSignals,
  type LearningInput,
  type LearningMemory,
} from "../shared/learning.ts";

const DAY = 86_400_000;
const REPLY_WINDOW_DAYS = 14;
export const CRM_LEARNING_SMALL_SAMPLE = 5;
export const CRM_LEARNING_MIN_SAMPLE = 2;
const MAX_PER_SIGNAL = 3;

export interface CrmLearningDeal {
  id: string;
  pipelineId: string;
  pipelineName: string;
  stageId: string;
  stageName: string;
  closedFromStage: string;
  source: string;
  leadType: string;
  outcome: string;
  wonLostReason: string;
  amount: number | null;
  currency: string;
  closedAt: number | null;
  createdAt: number;
  updatedAt: number;
  lastActivityAt: number;
  stageEnteredAt: number;
  rottenDays: number;
}

export interface CrmLearningMail {
  id: string;
  direction: "inbound" | "outbound";
  status: string;
  templateId: string;
  templateName: string;
  dealId: string | null;
  contactId: string | null;
  mailbox: string;
  threadKey: string;
  createdAt: number;
}

export interface CrmLearningSnapshot {
  workspaceId: string;
  deals: CrmLearningDeal[];
  mails: CrmLearningMail[];
}

export interface CrmLearningManagerOptions {
  crm(): CrmManager | null;
  learning(): LearningManager | null;
  crmEnabled(): boolean;
  now?: () => number;
}

const CRM_LEARNING_ACTOR: LearningActor = {
  id: "crm-learning",
  role: "member",
};

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
}

function plural(noun: string, count: number): string {
  if (count === 1) return noun;
  if (noun === "reply") return "replies";
  return `${noun}s`;
}

function dateRange(times: readonly number[]): string {
  const days = [
    ...new Set(
      times
        .filter((time) => Number.isFinite(time) && time > 0)
        .map((time) => new Date(time).toISOString().slice(0, 10)),
    ),
  ].sort();
  if (!days.length) return "";
  return `${days[0]} to ${days[days.length - 1]}`;
}

function evidence(
  main: string,
  count: number,
  noun: string,
  times: readonly number[],
): string {
  const range = dateRange(times);
  const based = `Based on ${count} ${plural(noun, count)}${range ? ` from ${range}` : ""}.`;
  const small =
    count < CRM_LEARNING_SMALL_SAMPLE
      ? ` Small sample (${count} ${plural(noun, count)}).`
      : "";
  return `${clip(main, 320)} ${based}${small}`;
}

function moneyText(minor: number, currency: string): string {
  const code = /^[A-Z]{3}$/.test(currency) ? currency : "ZAR";
  if (minor % 100 === 0) {
    return `${code} ${Math.round(minor / 100).toLocaleString("en-US")}`;
  }
  return `${code} ${formatMinorInput(minor)}`;
}

function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const left = sorted[middle - 1] ?? 0;
  const right = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? right : Math.round((left + right) / 2);
}

function topCounts(
  values: readonly string[],
): { label: string; count: number } | null {
  const counts = new Map<string, { label: string; count: number }>();
  for (const raw of values) {
    const label = raw.replace(/\s+/g, " ").trim();
    if (!label) continue;
    const key = label.toLowerCase();
    const found = counts.get(key);
    if (found) found.count += 1;
    else counts.set(key, { label, count: 1 });
  }
  const ranked = [...counts.values()].sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label),
  );
  return ranked[0] ?? null;
}

function topValue(values: readonly string[]): string {
  return topCounts(values)?.label ?? "";
}

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

function isClosed(deal: CrmLearningDeal): boolean {
  return (
    (deal.outcome === "won" || deal.outcome === "lost") &&
    typeof deal.closedAt === "number" &&
    deal.closedAt > 0
  );
}

function learnWinLossReasons(snapshot: CrmLearningSnapshot): LearningInput[] {
  const out: LearningInput[] = [];
  const closed = snapshot.deals.filter(isClosed);
  const byPipeline = new Map<string, CrmLearningDeal[]>();
  for (const deal of closed) {
    const list = byPipeline.get(deal.pipelineId);
    if (list) list.push(deal);
    else byPipeline.set(deal.pipelineId, [deal]);
  }
  const pipelines = [...byPipeline.values()].sort((a, b) =>
    (a[0]?.pipelineName ?? "").localeCompare(b[0]?.pipelineName ?? ""),
  );
  for (const group of pipelines) {
    if (group.length < CRM_LEARNING_MIN_SAMPLE) continue;
    const reasoned = group.filter(
      (deal) => deal.wonLostReason.trim().length > 0,
    );
    if (reasoned.length < CRM_LEARNING_MIN_SAMPLE) continue;
    const won = reasoned.filter((deal) => deal.outcome === "won");
    const lost = reasoned.filter((deal) => deal.outcome === "lost");
    const topWon = topCounts(won.map((deal) => deal.wonLostReason));
    const topLost = topCounts(lost.map((deal) => deal.wonLostReason));
    const repeated =
      (topWon?.count ?? 0) >= CRM_LEARNING_MIN_SAMPLE ||
      (topLost?.count ?? 0) >= CRM_LEARNING_MIN_SAMPLE;
    if (!repeated) continue;
    const parts: string[] = [];
    if (topWon && won.length) {
      parts.push(
        `won deals close most on ${clip(topWon.label, 60)} (${topWon.count} of ${won.length} won)`,
      );
    }
    if (topLost && lost.length) {
      parts.push(
        `lost deals close most on ${clip(topLost.label, 60)} (${topLost.count} of ${lost.length} lost)`,
      );
    }
    const pipelineName = clip(group[0]?.pipelineName || "this pipeline", 55);
    let main = `In ${pipelineName}, ${parts.join("; ")}.`;
    const amounts = group
      .map((deal) => deal.amount)
      .filter(
        (amount): amount is number => typeof amount === "number" && amount >= 0,
      );
    if (amounts.length) {
      const usual = median(amounts);
      if (usual !== null) {
        const currency =
          topValue(group.map((deal) => deal.currency || "ZAR")) || "ZAR";
        main += ` Usual deal size ${moneyText(usual, currency)}.`;
      }
    }
    const stage = topValue(
      group
        .map((deal) => deal.closedFromStage || deal.stageName)
        .filter(Boolean),
    );
    if (stage) main += ` Usually closes from ${clip(stage, 50)}.`;
    out.push({
      kind: "fact",
      title: clip(`Won and lost reasons: ${pipelineName}`, 80),
      text: evidence(
        main,
        group.length,
        "closed deal",
        group.map((deal) => deal.closedAt ?? 0),
      ),
    });
  }
  return out;
}

function learnCloseBy(
  snapshot: CrmLearningSnapshot,
  field: "source" | "leadType",
): LearningInput[] {
  const out: LearningInput[] = [];
  const closed = snapshot.deals.filter((deal) => {
    if (!isClosed(deal)) return false;
    const value = field === "source" ? deal.source : deal.leadType;
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (field === "source" && trimmed.toLowerCase() === "person") return false;
    return true;
  });
  const groups = new Map<string, { label: string; deals: CrmLearningDeal[] }>();
  for (const deal of closed) {
    const raw = (field === "source" ? deal.source : deal.leadType)
      .replace(/\s+/g, " ")
      .trim();
    const key = raw.toLowerCase();
    const found = groups.get(key);
    if (found) found.deals.push(deal);
    else groups.set(key, { label: raw, deals: [deal] });
  }
  const ranked = [...groups.values()]
    .filter((group) => group.deals.length >= CRM_LEARNING_MIN_SAMPLE)
    .map((group) => {
      const won = group.deals.filter((deal) => deal.outcome === "won").length;
      return { ...group, won, rate: won / group.deals.length };
    })
    .filter((group) => group.won >= 1)
    .sort(
      (a, b) =>
        b.rate - a.rate ||
        b.won - a.won ||
        b.deals.length - a.deals.length ||
        a.label.localeCompare(b.label),
    );
  for (const group of ranked.slice(0, MAX_PER_SIGNAL)) {
    const name = clip(group.label, 55);
    const main =
      field === "source"
        ? `Leads from ${name} won ${group.won} of ${group.deals.length} closed deals (${pct(group.won, group.deals.length)}%).`
        : `Leads of type ${name} won ${group.won} of ${group.deals.length} closed deals (${pct(group.won, group.deals.length)}%).`;
    out.push({
      kind: "fact",
      title: clip(
        field === "source" ? `Lead source: ${name}` : `Lead type: ${name}`,
        80,
      ),
      text: evidence(
        main,
        group.deals.length,
        "closed deal",
        group.deals.map((deal) => deal.closedAt ?? 0),
      ),
    });
  }
  return out;
}

interface OutboundMail {
  mail: CrmLearningMail;
  replied: boolean;
  gapDays: number | null;
}

function conversationGroups(snapshot: CrmLearningSnapshot): OutboundMail[][] {
  const groups = new Map<string, CrmLearningMail[]>();
  for (const mail of snapshot.mails) {
    const thread = mail.threadKey.trim();
    const key = thread
      ? `${mail.mailbox}\u0000${thread}`
      : mail.dealId
        ? `deal:${mail.dealId}`
        : mail.contactId
          ? `contact:${mail.contactId}`
          : `mail:${mail.id}`;
    const list = groups.get(key);
    if (list) list.push(mail);
    else groups.set(key, [mail]);
  }
  const out: OutboundMail[][] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    );
    let lastOutbound: OutboundMail | null = null;
    let lastMessage: CrmLearningMail | null = null;
    const outbounds: OutboundMail[] = [];
    for (const mail of sorted) {
      if (mail.direction === "inbound") {
        if (
          lastOutbound &&
          mail.createdAt >= lastOutbound.mail.createdAt &&
          mail.createdAt - lastOutbound.mail.createdAt <=
            REPLY_WINDOW_DAYS * DAY
        ) {
          lastOutbound.replied = true;
        }
      } else if (
        mail.direction === "outbound" &&
        (mail.status === "sent" || mail.status === "reply_received")
      ) {
        const entry: OutboundMail = {
          mail,
          replied: mail.status === "reply_received",
          gapDays: lastMessage
            ? Math.max(
                0,
                Math.floor((mail.createdAt - lastMessage.createdAt) / DAY),
              )
            : null,
        };
        outbounds.push(entry);
        lastOutbound = entry;
      }
      lastMessage = mail;
    }
    if (outbounds.length) out.push(outbounds);
  }
  return out;
}

function learnMailTemplates(
  groups: readonly OutboundMail[][],
): LearningInput[] {
  const byTemplate = new Map<
    string,
    { name: string; outbounds: OutboundMail[] }
  >();
  for (const group of groups) {
    for (const outbound of group) {
      const id = outbound.mail.templateId.trim();
      const name = outbound.mail.templateName.trim();
      if (!id || !name) continue;
      const found = byTemplate.get(id);
      if (found) found.outbounds.push(outbound);
      else byTemplate.set(id, { name, outbounds: [outbound] });
    }
  }
  const ranked = [...byTemplate.values()]
    .filter((item) => item.outbounds.length >= CRM_LEARNING_MIN_SAMPLE)
    .map((item) => {
      const replied = item.outbounds.filter((entry) => entry.replied).length;
      return {
        ...item,
        replied,
        rate: replied / item.outbounds.length,
      };
    })
    .filter((item) => item.replied >= 1)
    .sort(
      (a, b) =>
        b.rate - a.rate ||
        b.replied - a.replied ||
        b.outbounds.length - a.outbounds.length ||
        a.name.localeCompare(b.name),
    );
  return ranked.slice(0, MAX_PER_SIGNAL).map((item) => {
    const name = clip(item.name, 55);
    const sends = item.outbounds.length;
    const main = `Template "${name}" got ${item.replied} ${plural("reply", item.replied)} from ${sends} ${plural("sent email", sends)} (${pct(item.replied, sends)}%).`;
    return {
      kind: "fact",
      title: clip(`Mail template: ${name}`, 80),
      text: evidence(
        main,
        sends,
        "sent email",
        item.outbounds.map((entry) => entry.mail.createdAt),
      ),
    };
  });
}

function timingBucket(gapDays: number): string {
  if (gapDays <= 2) return "0-2 days";
  if (gapDays <= 7) return "3-7 days";
  if (gapDays <= 14) return "8-14 days";
  return "15+ days";
}

function learnFollowUpTimings(
  groups: readonly OutboundMail[][],
): LearningInput[] {
  const buckets = new Map<string, OutboundMail[]>();
  for (const group of groups) {
    for (const outbound of group) {
      if (outbound.gapDays === null) continue;
      const label = timingBucket(outbound.gapDays);
      const list = buckets.get(label);
      if (list) list.push(outbound);
      else buckets.set(label, [outbound]);
    }
  }
  const ranked = [...buckets.entries()]
    .filter(([, entries]) => entries.length >= CRM_LEARNING_MIN_SAMPLE)
    .map(([label, entries]) => {
      const replied = entries.filter((entry) => entry.replied).length;
      return { label, entries, replied, rate: replied / entries.length };
    })
    .filter((item) => item.replied >= 1)
    .sort(
      (a, b) =>
        b.rate - a.rate ||
        b.replied - a.replied ||
        b.entries.length - a.entries.length ||
        a.label.localeCompare(b.label),
    );
  return ranked.slice(0, MAX_PER_SIGNAL).map((item) => {
    const count = item.entries.length;
    const main = `Follow-ups ${item.label} after the last message got ${item.replied} ${plural("reply", item.replied)} from ${count} ${plural("follow-up", count)} (${pct(item.replied, count)}%).`;
    return {
      kind: "fact",
      title: clip(`Follow-up timing: ${item.label}`, 80),
      text: evidence(
        main,
        count,
        "follow-up",
        item.entries.map((entry) => entry.mail.createdAt),
      ),
    };
  });
}

function learnRottenStages(
  snapshot: CrmLearningSnapshot,
  now: number,
): LearningInput[] {
  const open = snapshot.deals.filter(
    (deal) => deal.outcome !== "won" && deal.outcome !== "lost",
  );
  if (open.length < CRM_LEARNING_MIN_SAMPLE) return [];
  const stages = new Map<
    string,
    { name: string; open: number; rotten: number }
  >();
  for (const deal of open) {
    const lastTouch =
      deal.lastActivityAt ||
      deal.stageEnteredAt ||
      deal.updatedAt ||
      deal.createdAt;
    const rotten =
      deal.rottenDays > 0 && now - lastTouch > deal.rottenDays * DAY;
    const key = `${deal.pipelineId}:${deal.stageId}`;
    const name = deal.stageName.trim() || "Unknown stage";
    const found = stages.get(key);
    if (found) {
      found.open += 1;
      if (rotten) found.rotten += 1;
    } else {
      stages.set(key, { name, open: 1, rotten: rotten ? 1 : 0 });
    }
  }
  const ranked = [...stages.values()]
    .filter((stage) => stage.rotten >= 1)
    .sort(
      (a, b) =>
        b.rotten - a.rotten ||
        b.rotten / b.open - a.rotten / a.open ||
        b.open - a.open ||
        a.name.localeCompare(b.name),
    );
  const top = ranked[0];
  if (!top) return [];
  const name = clip(top.name, 50);
  const main = `Deals rot most in ${name}: ${top.rotten} of ${top.open} open deals there are rotten (${pct(top.rotten, top.open)}%).`;
  return [
    {
      kind: "fact",
      title: clip(`Stages where deals rot: ${name}`, 80),
      text: evidence(
        main,
        open.length,
        "open deal",
        open.map((deal) => deal.createdAt),
      ),
    },
  ];
}

export function deriveCrmLearning(
  snapshot: CrmLearningSnapshot,
  now: number,
  signals: LearningCrmSignals = defaultLearningCrmSignals(),
): LearningInput[] {
  const out: LearningInput[] = [];
  if (signals.winLossReasons) out.push(...learnWinLossReasons(snapshot));
  if (signals.leadSources) out.push(...learnCloseBy(snapshot, "source"));
  if (signals.leadTypes) out.push(...learnCloseBy(snapshot, "leadType"));
  if (signals.mailTemplateReplies || signals.followUpTimings) {
    const groups = conversationGroups(snapshot);
    if (signals.mailTemplateReplies) out.push(...learnMailTemplates(groups));
    if (signals.followUpTimings) out.push(...learnFollowUpTimings(groups));
  }
  if (signals.rottenStages) out.push(...learnRottenStages(snapshot, now));
  return out;
}

export class CrmLearningManager {
  private readonly crm: () => CrmManager | null;
  private readonly learning: () => LearningManager | null;
  private readonly crmEnabled: () => boolean;
  private readonly now: () => number;

  constructor(options: CrmLearningManagerOptions) {
    this.crm = options.crm;
    this.learning = options.learning;
    this.crmEnabled = options.crmEnabled;
    this.now = options.now ?? Date.now;
  }

  /** Creates pending learning proposals from CRM rows; never approves them. */
  sweep(now = this.now()): LearningMemory[] {
    if (!this.crmEnabled()) return [];
    const crm = this.crm();
    const learning = this.learning();
    if (!crm || !learning) return [];
    const created: LearningMemory[] = [];
    for (const workspaceId of crm.proactivityWorkspaceIds()) {
      try {
        const view = learning.view(workspaceId);
        if (!isLearningMasterEnabled(view)) continue;
        const signals = crmLearningSignals(view);
        if (!LEARNING_CRM_SIGNALS.some((signal) => signals[signal])) continue;
        const existingIds = new Set(view.memories.map((memory) => memory.id));
        const proposals = deriveCrmLearning(
          crm.learningSnapshot(workspaceId),
          now,
          signals,
        );
        for (const input of proposals) {
          try {
            const memory = learning.propose(
              workspaceId,
              input,
              CRM_LEARNING_ACTOR,
              {
                type: "agent",
                at: now,
                agentName: "CRM learning",
              },
            );
            if (!existingIds.has(memory.id)) {
              existingIds.add(memory.id);
              created.push(memory);
            }
          } catch {
            // Duplicates, dismissed proposals and the pending limit stay as they are.
          }
        }
      } catch {
        // One unreadable workspace must not stop learning in the others.
      }
    }
    return created;
  }
}
