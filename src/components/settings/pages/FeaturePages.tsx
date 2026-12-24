import { useCallback, useEffect, useState } from "react";
import { api, type ConfigStatus } from "@/state/store";
import { t } from "@/lib/i18n";
import { useStoreSelector } from "@/state/store-select";
import type { EmailStatus } from "../../../../shared/email";
import { WORKFLOW_LIMITS } from "../../../../shared/workflows";
import { defaultLearningBrowseEnabled } from "../../../../shared/learning";
import {
  SettingRow,
  SettingsEmptyRow,
  SettingsGroup,
  SettingsRows,
  Switch,
} from "../../SettingsPrimitives";
import { KeysPage } from "../../keys/KeysPage";

function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<T>(path));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, setData, failed, loading, load };
}

function RetryRow({ label, onRetry }: { label: string; onRetry: () => void }) {
  return (
    <SettingRow title={label}>
      <button type="button" className="ui-button" onClick={onRetry}>
        {t("settings.email.retry")}
      </button>
    </SettingRow>
  );
}

/* ------------------------------------------------------------------ Email */

interface EmailRuleView {
  botId: string;
  recipients: string[];
  updatedAt: number;
}

const SIGNATURE_KEY = "knowaly.emailSignature";

function readSignature(): string {
  try {
    return typeof localStorage === "undefined"
      ? ""
      : localStorage.getItem(SIGNATURE_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeSignature(value: string): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(SIGNATURE_KEY, value);
    return true;
  } catch {
    return false;
  }
}

export function EmailSettingsPage() {
  const mailboxes = useLoad<EmailStatus>("/api/email");
  const rules = useLoad<{ rules?: EmailRuleView[] }>("/api/email/rules");
  const [signature, setSignature] = useState(readSignature);
  const [signatureSaved, setSignatureSaved] = useState(false);
  const [signatureFailed, setSignatureFailed] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [ruleBusy, setRuleBusy] = useState<string | null>(null);
  const [ruleFailed, setRuleFailed] = useState<string | null>(null);

  const ruleList = rules.data?.rules ?? [];

  const saveSignature = () => {
    const ok = writeSignature(signature.trim());
    setSignatureFailed(!ok);
    setSignatureSaved(ok);
  };

  const saveRule = async (rule: EmailRuleView) => {
    if (ruleBusy) return;
    setRuleBusy(rule.botId);
    setRuleFailed(null);
    const raw = drafts[rule.botId] ?? rule.recipients.join(", ");
    const recipients = raw.split(/[\s,;]+/u).map((entry) => entry.trim()).filter(Boolean);
    try {
      const answer = await api<{ rule: EmailRuleView }>(
        `/api/email/rules/${encodeURIComponent(rule.botId)}`,
        { method: "PUT", body: JSON.stringify({ recipients }) },
      );
      rules.setData((current) => {
        const list = current?.rules ?? [];
        return { rules: list.map((entry) => (entry.botId === rule.botId ? answer.rule : entry)) };
      });
      setDrafts((current) => {
        const next = { ...current };
        delete next[rule.botId];
        return next;
      });
    } catch {
      setRuleFailed(rule.botId);
    } finally {
      setRuleBusy(null);
    }
  };

  const status = mailboxes.data;
  const statusLine = status
    ? status.state === "unavailable"
      ? t("settings.email.state.unavailable", { reason: status.reason ?? "" })
      : status.state === "connected"
        ? t("settings.email.state.connected", { count: status.accounts.length })
        : status.vaultLocked
          ? t("settings.email.vaultLocked")
          : t("settings.email.state.signedOut")
    : undefined;

  return (
    <>
      <SettingsGroup label={t("settings.email.mailboxes")} block="mailboxes" description={statusLine}>
        <SettingsRows>
          {mailboxes.loading && !status && <SettingsEmptyRow>{t("settings.email.loading")}</SettingsEmptyRow>}
          {mailboxes.failed && !status && (
            <RetryRow label={t("settings.email.loadError")} onRetry={() => void mailboxes.load()} />
          )}
          {status?.accounts.map((account) => (
            <SettingRow
              key={account.address}
              title={account.address}
              subtitle={`${account.imapHost}${account.problem ? ` · ${account.problem}` : ""}`}
              message={account.sendingProblem ?? (account.smtpHost ? undefined : t("settings.email.smtpMissing"))}
            >
              <span className="text-[13px] leading-5 text-ink-secondary">
                {account.problem ? t("settings.email.needsAttention") : t("settings.email.ready")}
              </span>
            </SettingRow>
          ))}
          {status && status.accounts.length === 0 && (
            <SettingsEmptyRow>{t("settings.email.none")}</SettingsEmptyRow>
          )}
        </SettingsRows>
      </SettingsGroup>

      <SettingsGroup label={t("settings.email.signatures")} block="signatures" description={t("settings.email.signaturesLine")}>
        <SettingsRows>
          <SettingRow
            title={t("settings.email.signatureLabel")}
            message={
              signatureFailed
                ? <span role="alert">{t("settings.email.signatureError")}</span>
                : signatureSaved
                  ? <span role="status">{t("settings.email.signatureSaved")}</span>
                  : undefined
            }
          >
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              <input
                aria-label={t("settings.email.signatureLabel")}
                className="h-8 w-56 max-w-full min-w-0 rounded-lg bg-app px-2 text-[13px] leading-5 text-ink shadow-[inset_0_0_0_0.5px_var(--settings-edge,var(--color-hairline))] outline-none placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus"
                value={signature}
                maxLength={500}
                placeholder={t("settings.email.signaturePlaceholder")}
                onChange={(event) => {
                  setSignature(event.target.value);
                  setSignatureSaved(false);
                  setSignatureFailed(false);
                }}
              />
              <button type="button" className="ui-button" onClick={saveSignature}>
                {t("settings.email.signatureSave")}
              </button>
            </div>
          </SettingRow>
        </SettingsRows>
      </SettingsGroup>

      <SettingsGroup label={t("settings.email.approval")} block="approval" description={t("settings.email.approvalLine")}>
        <SettingsRows>
          {rules.loading && !rules.data && <SettingsEmptyRow>{t("settings.email.rulesLoading")}</SettingsEmptyRow>}
          {rules.failed && !rules.data && (
            <RetryRow label={t("settings.email.rulesError")} onRetry={() => void rules.load()} />
          )}
          {rules.data && ruleList.length === 0 && (
            <SettingsEmptyRow>{t("settings.email.noApprovalRules")}</SettingsEmptyRow>
          )}
          {ruleList.map((rule) => (
            <SettingRow
              key={rule.botId}
              title={rule.botId}
              subtitle={t("settings.email.ruleLine", { count: rule.recipients.length })}
              message={ruleFailed === rule.botId ? <span role="alert">{t("settings.email.ruleSaveError")}</span> : undefined}
            >
              <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                <input
                  aria-label={t("settings.email.ruleInput", { bot: rule.botId })}
                  className="h-8 w-56 max-w-full min-w-0 rounded-lg bg-app px-2 text-[13px] leading-5 text-ink shadow-[inset_0_0_0_0.5px_var(--settings-edge,var(--color-hairline))] outline-none placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus"
                  value={drafts[rule.botId] ?? rule.recipients.join(", ")}
                  placeholder={t("settings.email.rulePlaceholder")}
                  onChange={(event) => setDrafts((current) => ({ ...current, [rule.botId]: event.target.value }))}
                />
                <button
                  type="button"
                  className="ui-button"
                  disabled={ruleBusy === rule.botId}
                  onClick={() => void saveRule(rule)}
                >
                  {t("settings.home.workspaceNameSave")}
                </button>
              </div>
            </SettingRow>
          ))}
        </SettingsRows>
      </SettingsGroup>
    </>
  );
}

/* ------------------------------------------------------------------ Flows */

interface WorkflowListView {
  id: string;
  name: string;
  updatedAt?: number;
  lastRun?: { status?: string } | null;
}

interface WorkflowRunView {
  id: string;
  workflowName: string;
  status: string;
  stepsUsed: number;
  queuedAt?: number;
}

function flowStatusLabel(status: string): string {
  switch (status) {
    case "queued": return t("settings.flows.status.queued");
    case "running": return t("settings.flows.status.running");
    case "waiting": return t("settings.flows.status.waiting");
    case "completed": return t("settings.flows.status.completed");
    case "failed": return t("settings.flows.status.failed");
    case "cancelled": return t("settings.flows.status.cancelled");
    default: return status;
  }
}

export function FlowsSettingsPage() {
  const workflows = useLoad<{ workflows?: WorkflowListView[] }>("/api/workflows");
  const runs = useLoad<{ runs?: WorkflowRunView[] }>("/api/workflows/runs?limit=50");
  const list = workflows.data?.workflows ?? [];
  const allRuns = runs.data?.runs ?? [];
  const activeRuns = allRuns.filter((run) => ["queued", "running", "waiting"].includes(run.status));

  return (
    <>
      <SettingsGroup label={t("settings.flows.limits")} block="limits" description={t("settings.flows.limitsLine")}>
        <SettingsRows>
          <SettingRow title={t("settings.flows.limit.nodes")}><span className="text-[13px] tabular-nums leading-5 text-ink-secondary">{WORKFLOW_LIMITS.maxNodes}</span></SettingRow>
          <SettingRow title={t("settings.flows.limit.edges")}><span className="text-[13px] tabular-nums leading-5 text-ink-secondary">{WORKFLOW_LIMITS.maxEdges}</span></SettingRow>
          <SettingRow title={t("settings.flows.limit.steps")}><span className="text-[13px] tabular-nums leading-5 text-ink-secondary">{WORKFLOW_LIMITS.maxSteps}</span></SettingRow>
          <SettingRow title={t("settings.flows.limit.runMinutes")}><span className="text-[13px] tabular-nums leading-5 text-ink-secondary">{WORKFLOW_LIMITS.runMinutes}</span></SettingRow>
          <SettingRow title={t("settings.flows.limit.loopItems")}><span className="text-[13px] tabular-nums leading-5 text-ink-secondary">{WORKFLOW_LIMITS.maxLoopItems}</span></SettingRow>
          <SettingRow title={t("settings.flows.limit.queuedRuns")}><span className="text-[13px] tabular-nums leading-5 text-ink-secondary">{WORKFLOW_LIMITS.maxQueuedRuns}</span></SettingRow>
          <SettingRow title={t("settings.flows.limit.approvalDays")}><span className="text-[13px] tabular-nums leading-5 text-ink-secondary">{WORKFLOW_LIMITS.approvalDays}</span></SettingRow>
          <SettingRow title={t("settings.flows.limit.outputBytes")}><span className="text-[13px] tabular-nums leading-5 text-ink-secondary">{WORKFLOW_LIMITS.outputBytes}</span></SettingRow>
        </SettingsRows>
      </SettingsGroup>

      <SettingsGroup label={t("settings.flows.runs")} block="runs" description={t("settings.flows.runsLine")}>
        <SettingsRows>
          {runs.loading && !runs.data && <SettingsEmptyRow>{t("settings.flows.loading")}</SettingsEmptyRow>}
          {runs.failed && !runs.data && (
            <RetryRow label={t("settings.flows.loadError")} onRetry={() => void runs.load()} />
          )}
          {runs.data && activeRuns.length === 0 && <SettingsEmptyRow>{t("settings.flows.noRuns")}</SettingsEmptyRow>}
          {activeRuns.map((run) => (
            <SettingRow
              key={run.id}
              title={run.workflowName}
              subtitle={t("settings.flows.steps", { used: run.stepsUsed, limit: WORKFLOW_LIMITS.maxSteps })}
            >
              <span className="text-[13px] leading-5 text-ink-secondary">{flowStatusLabel(run.status)}</span>
            </SettingRow>
          ))}
        </SettingsRows>
      </SettingsGroup>

      <SettingsGroup label={t("settings.flows.workflows")} block="workflows">
        <SettingsRows>
          {workflows.loading && !workflows.data && <SettingsEmptyRow>{t("settings.flows.loading")}</SettingsEmptyRow>}
          {workflows.failed && !workflows.data && (
            <RetryRow label={t("settings.flows.loadError")} onRetry={() => void workflows.load()} />
          )}
          {workflows.data && list.length === 0 && <SettingsEmptyRow>{t("settings.flows.noWorkflows")}</SettingsEmptyRow>}
          {list.map((workflow) => (
            <SettingRow
              key={workflow.id}
              title={workflow.name}
              subtitle={workflow.lastRun?.status ? flowStatusLabel(workflow.lastRun.status) : t("settings.flows.neverRun")}
            >
              <span className="text-[13px] leading-5 text-ink-secondary">{workflow.lastRun?.status ? flowStatusLabel(workflow.lastRun.status) : t("settings.flows.neverRun")}</span>
            </SettingRow>
          ))}
        </SettingsRows>
      </SettingsGroup>
    </>
  );
}

/* ------------------------------------------------------------- Proactivity */

interface ProactivityPolicyView {
  enabled: boolean;
  [key: string]: unknown;
}

interface ProactivityEntryView {
  botId: string;
  botName: string;
  policy: ProactivityPolicyView;
  usage?: { messages?: number; questions?: number };
}

interface ProactivityStateView {
  paused: boolean;
  entries: ProactivityEntryView[];
}

export function ProactivitySettingsPage() {
  const state = useLoad<{ proactivity?: ProactivityStateView }>("/api/proactivity");
  const [busy, setBusy] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const view = state.data?.proactivity ?? null;
  const entries = view?.entries ?? [];
  const enabled = entries.some((entry) => entry.policy.enabled);
  const paused = view?.paused === true;

  const reload = useCallback(async () => {
    await state.load();
  }, [state]);

  const toggle = async (next: boolean) => {
    if (busy || !view) return;
    setBusy(true);
    setSaveFailed(false);
    try {
      if (next && paused) {
        await api("/api/proactivity/pause", { method: "POST", body: JSON.stringify({ paused: false }) });
      }
      await Promise.all(entries.map((entry) =>
        api(`/api/proactivity/${encodeURIComponent(entry.botId)}`, {
          method: "PATCH",
          body: JSON.stringify({ policy: { ...entry.policy, enabled: next } }),
        }),
      ));
      await reload();
    } catch {
      setSaveFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const resume = async () => {
    if (busy) return;
    setBusy(true);
    setSaveFailed(false);
    try {
      await api("/api/proactivity/pause", { method: "POST", body: JSON.stringify({ paused: false }) });
      await reload();
    } catch {
      setSaveFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SettingsGroup label={t("settings.home.proactivity")} block="proactivity">
        <SettingsRows>
          {state.loading && !view && <SettingsEmptyRow>{t("settings.proactivity.loading")}</SettingsEmptyRow>}
          {state.failed && !view && <RetryRow label={t("settings.proactivity.loadError")} onRetry={() => void state.load()} />}
          {view && (
            <SettingRow
              title={t("settings.proactivity.switch")}
              subtitle={t("settings.proactivity.switchLine")}
              message={
                saveFailed
                  ? <span role="alert">{t("settings.proactivity.saveError")}</span>
                  : entries.length === 0
                    ? t("settings.proactivity.none")
                    : enabled
                      ? t("settings.proactivity.on", { count: entries.filter((entry) => entry.policy.enabled).length })
                      : t("settings.proactivity.off")
              }
            >
              <Switch
                id="proactivity-master"
                checked={enabled}
                disabled={busy || entries.length === 0}
                aria-label={t("settings.proactivity.switch")}
                onClick={() => void toggle(!enabled)}
              />
            </SettingRow>
          )}
          {paused && (
            <SettingRow title={t("settings.proactivity.paused")} subtitle={t("settings.proactivity.pausedLine")}>
              <button type="button" className="ui-button" disabled={busy} onClick={() => void resume()}>
                {t("settings.proactivity.resume")}
              </button>
            </SettingRow>
          )}
        </SettingsRows>
      </SettingsGroup>
      {entries.length > 0 && (
        <SettingsGroup label={t("settings.proactivity.workers")} block="proactivity-workers">
          <SettingsRows>
            {entries.map((entry) => (
              <SettingRow
                key={entry.botId}
                title={entry.botName}
                subtitle={t("settings.proactivity.usageLine", {
                  messages: entry.usage?.messages ?? 0,
                  questions: entry.usage?.questions ?? 0,
                })}
              >
                <span className="text-[13px] leading-5 text-ink-secondary">
                  {entry.policy.enabled ? t("settings.proactivity.workerOn") : t("settings.proactivity.workerOff")}
                </span>
              </SettingRow>
            ))}
          </SettingsRows>
        </SettingsGroup>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- Learning */

interface LearningSettingsView {
  workspaceId: string;
  enabled: boolean;
  browseEnabled?: boolean;
  stats?: { active?: number; proposed?: number; superseded?: number };
}

export function LearningSettingsPage() {
  const state = useLoad<{ learning?: LearningSettingsView }>("/api/learning?workspace=default");
  const [busy, setBusy] = useState<"master" | "browse" | null>(null);
  const [saveFailed, setSaveFailed] = useState<string | null>(null);
  const view = state.data?.learning ?? null;
  const workspaceId = view?.workspaceId ?? "default";
  const enabled = view?.enabled === true;
  const browseEnabled = view?.browseEnabled ?? defaultLearningBrowseEnabled();
  const stats = view?.stats ?? {};

  const update = async (which: "master" | "browse", next: boolean) => {
    if (busy) return;
    setBusy(which);
    setSaveFailed(null);
    try {
      const path = which === "master" ? "/api/learning/master" : "/api/learning/browse";
      const answer = await api<{ learning: LearningSettingsView }>(
        `${path}?workspace=${encodeURIComponent(workspaceId)}`,
        { method: "PUT", body: JSON.stringify({ enabled: next }) },
      );
      state.setData({ learning: answer.learning });
    } catch {
      setSaveFailed(which);
    } finally {
      setBusy(null);
    }
  };

  const reviewLine = t("settings.learning.reviewLine", {
    active: stats.active ?? 0,
    proposed: stats.proposed ?? 0,
    superseded: stats.superseded ?? 0,
  });

  return (
    <SettingsGroup label={t("settings.home.learning")} block="learning">
      <SettingsRows>
        {state.loading && !view && <SettingsEmptyRow>{t("settings.learning.loading")}</SettingsEmptyRow>}
        {state.failed && !view && <RetryRow label={t("settings.learning.loadError")} onRetry={() => void state.load()} />}
        {view && (
          <>
            <SettingRow
              title={t("settings.learning.switch")}
              subtitle={t("settings.learning.switchLine")}
              message={saveFailed === "master" ? <span role="alert">{t("settings.learning.saveError")}</span> : undefined}
            >
              <Switch
                id="learning-master"
                checked={enabled}
                disabled={busy !== null}
                aria-label={t("settings.learning.switch")}
                onClick={() => void update("master", !enabled)}
              />
            </SettingRow>
            <SettingRow
              title={t("settings.learning.review")}
              subtitle={reviewLine}
              message={(stats.proposed ?? 0) > 0 ? t("settings.learning.reviewPending") : t("settings.learning.reviewNone")}
            >
              {null}
            </SettingRow>
            <SettingRow
              title={t("settings.learning.browse")}
              subtitle={t("settings.learning.browseLine")}
              message={saveFailed === "browse" ? <span role="alert">{t("settings.learning.saveError")}</span> : undefined}
            >
              <Switch
                id="learning-browse"
                checked={browseEnabled}
                disabled={busy !== null}
                aria-label={t("settings.learning.browse")}
                onClick={() => void update("browse", !browseEnabled)}
              />
            </SettingRow>
          </>
        )}
      </SettingsRows>
    </SettingsGroup>
  );
}

/* --------------------------------------------------------------------- CRM */

export function CrmSettingsPage() {
  return (
    <SettingsGroup label={t("settings.page.crm")} block="crm" description={t("settings.crm.available")}>
      <SettingsRows>
        <SettingRow title={t("settings.crm.open")} subtitle={t("settings.crm.openLine")}>
          {null}
        </SettingRow>
      </SettingsRows>
    </SettingsGroup>
  );
}

/* ---------------------------------------------------------- Speech & voice */

export function VoiceSettingsPage() {
  const config = useStoreSelector((state) => state.config);
  const tts = (config as ConfigStatus | null)?.tts;
  const ready = tts?.ready === true || tts?.included === true;
  const provider = tts?.provider ?? "elevenlabs";
  const voice = tts?.voice?.trim();
  return (
    <>
      <SettingsGroup label={t("settings.voice.status")} block="voice-status" description={t("settings.voice.statusLine")}>
        <SettingsRows>
          <SettingRow
            title={ready ? t("settings.voice.ready") : t("settings.voice.notReady")}
            subtitle={t("settings.voice.provider", { provider })}
            message={voice ? t("settings.voice.voice", { voice }) : undefined}
          >
            <span className="text-[13px] leading-5 text-ink-secondary">{ready ? t("settings.voice.ready") : t("settings.voice.notReady")}</span>
          </SettingRow>
        </SettingsRows>
      </SettingsGroup>
      <SettingsGroup label={t("settings.voice.keys")} description={t("settings.voice.keysLine")} block="voice-keys">
        <KeysPage bare exclude={["ai", "servers", "computers", "apps", "helpers"]} />
      </SettingsGroup>
    </>
  );
}
