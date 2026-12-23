// Per-Worker email recipient allowlists. A full address or an @domain pattern lets a Worker send without the approval
// card; the Worker's existing "Sending on your behalf" rule is checked alongside this list. Tiny, non-secret JSON.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import type { EmailSendRuleView } from "../../shared/email.ts";

export const EMAIL_RULES_FILE = "email-rules.json";
export const MAX_EMAIL_RULES = 100;

const pattern = z.string().trim().min(3).max(320).refine((value) => {
  const lower = value.toLowerCase();
  if (lower.startsWith("@")) return /^@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(lower);
  return /^[^\s@<>()",;:]{1,200}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(lower);
}, "Use a full email address or @domain.");
const ruleSchema = z.object({ botId: z.string().min(1).max(200), recipients: z.array(pattern).max(MAX_EMAIL_RULES), updatedAt: z.number() });
const fileSchema = z.object({ version: z.literal(1), rules: z.array(ruleSchema) });
type RuleRecord = z.infer<typeof ruleSchema>;

const addressOf = (value: string): string | null => {
  const match = /<([^<>\s]+@[^<>\s]+)>/u.exec(value);
  const candidate = (match?.[1] ?? value).trim().toLowerCase();
  const at = candidate.lastIndexOf("@");
  if (at <= 0 || at === candidate.length - 1 || /[\s,;<>"]/u.test(candidate)) return null;
  return candidate;
};

export function normalizeRecipient(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.startsWith("@")) return /^@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(trimmed) ? trimmed : null;
  const address = addressOf(value);
  if (!address) return null;
  return /^[^\s@<>()",;:]{1,200}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(address) ? address : null;
}

/** Whether an allowlist covers every recipient of one message. */
export function ruleAllows(rule: Pick<RuleRecord, "recipients"> | null | undefined, recipients: readonly string[]): boolean {
  if (!rule?.recipients.length || !recipients.length) return false;
  const allowed = rule.recipients.map(normalizeRecipient).filter((entry): entry is string => Boolean(entry));
  return recipients.every((raw) => {
    const address = addressOf(raw);
    if (!address) return false;
    const domain = `@${address.slice(address.lastIndexOf("@") + 1)}`;
    return allowed.includes(address) || allowed.includes(domain);
  });
}

export class EmailRulesStore {
  private readonly file: string;
  private readonly now: () => number;
  private cache: z.infer<typeof fileSchema> | null = null;

  constructor(dataDir: string, now = Date.now) {
    this.file = join(dataDir, EMAIL_RULES_FILE);
    this.now = now;
  }

  private read(): z.infer<typeof fileSchema> {
    if (this.cache) return this.cache;
    let data: z.infer<typeof fileSchema> = { version: 1, rules: [] };
    if (existsSync(this.file)) {
      try { data = fileSchema.parse(JSON.parse(readFileSync(this.file, "utf8"))); } catch { data = { version: 1, rules: [] }; }
    }
    this.cache = data;
    return data;
  }

  list(): EmailSendRuleView[] {
    return this.read().rules.map(({ botId, recipients, updatedAt }) => ({ botId, recipients: [...recipients], updatedAt }));
  }

  forBot(botId: string): EmailSendRuleView | null {
    const rule = this.read().rules.find((entry) => entry.botId === botId);
    return rule ? { botId: rule.botId, recipients: [...rule.recipients], updatedAt: rule.updatedAt } : null;
  }

  allows(botId: string, recipients: readonly string[]): boolean {
    return ruleAllows(this.read().rules.find((entry) => entry.botId === botId), recipients);
  }

  set(botId: string, recipients: readonly string[]): EmailSendRuleView {
    const clean = [...new Set(recipients.map(normalizeRecipient).filter((entry): entry is string => Boolean(entry)))];
    const rest = this.read().rules.filter((entry) => entry.botId !== botId);
    const next = [...rest, ...(clean.length ? [{ botId, recipients: clean, updatedAt: this.now() }] : [])];
    const parsed = fileSchema.parse({ version: 1, rules: next });
    mkdirSync(join(this.file, ".."), { recursive: true });
    writeFileAtomic(this.file, JSON.stringify(parsed), { mode: 0o600 });
    this.cache = parsed;
    return { botId, recipients: clean, updatedAt: parsed.rules.find((entry) => entry.botId === botId)?.updatedAt ?? this.now() };
  }
}
