import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { preloadConnectedApps } from "@/lib/connected-apps";
import { t } from "@/lib/i18n";
import { profileLabel } from "@/lib/profile-name";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { useTeamPeople } from "@/state/team-people";
import { BotSandboxRow } from "../../BotSandboxRow";
import { TeamPeopleCard } from "../../CloudAccountSettings";
import { CustomDomainSettings } from "../../CustomDomainSettings";
import { DefaultBotSidebarRow } from "../../DefaultBotControls";
import { LicenceCard } from "../../LicenceCard";
import { PlaceLookRows } from "../../PlaceLookCard";
import { ServerUpdateRow } from "../../ServerUpdateRow";
import { SETTINGS_INPUT, SettingRow, SettingsGroup, SettingsLinkRow, SettingsRows } from "../../SettingsPrimitives";
import { useYou } from "../account-summary";
import { AdvancedSection } from "../AdvancedSection";
import { usePhonePlaceState } from "../phone-status";
import { versionLine } from "../settings-context";
import { useSettingsShell } from "../settings-shell";

const GROUPED_NOTE = "omb-settings-grouped-note";
const GROUPED_DAYS = 30;

/** Shown for 30 days to a device that used Settings before it was grouped; never on a new install. */
function useGroupedNote(): [boolean, () => void] {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(GROUPED_NOTE);
      if (raw === "dismissed") return;
      const first = raw ? Number(raw) : null;
      if (first === null) {
        const before = ["omb-skin", "omb-advanced-mode", "omb-send-key"].some((key) => localStorage.getItem(key) !== null);
        if (!before) { localStorage.setItem(GROUPED_NOTE, "dismissed"); return; }
        localStorage.setItem(GROUPED_NOTE, String(Date.now()));
        setShown(true);
        return;
      }
      setShown(Date.now() - first < GROUPED_DAYS * 86_400_000);
    } catch { /* storage may be blocked */ }
  }, []);
  return [shown, () => { setShown(false); try { localStorage.setItem(GROUPED_NOTE, "dismissed"); } catch { /* storage may be blocked */ } }];
}

function WorkspaceDisplayNameRow() {
  const config = useStoreSelector((state) => state.config);
  const dispatch = useStoreDispatch();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = config?.workspaceDisplayName ?? "";
  const value = draft ?? current;
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setSaved(false);
    setFailed(false);
    try {
      const next = await api<ConfigStatus>("/api/config", {
        method: "PUT",
        body: JSON.stringify({ workspaceDisplayName: value.trim() }),
      });
      dispatch({ type: "configStatus", config: next });
      setDraft(null);
      setSaved(true);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  return (
    <SettingRow
      title={t("settings.home.workspaceName")}
      subtitle={t("settings.home.workspaceNameLine")}
      message={failed
        ? <span role="alert">{t("settings.home.workspaceNameError")}</span>
        : saved ? <span role="status">{t("settings.home.workspaceNameSaved")}</span> : undefined}
    >
      <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
        <input
          aria-label={t("settings.home.workspaceName")}
          className={SETTINGS_INPUT}
          style={{ width: 160, maxWidth: "100%" }}
          value={value}
          maxLength={80}
          placeholder={t("settings.home.workspaceNamePlaceholder")}
          onChange={(event) => { setDraft(event.target.value); setSaved(false); setFailed(false); }}
        />
        <button type="button" className="ui-button" disabled={saving} onClick={() => void save()}>
          {t("settings.home.workspaceNameSave")}
        </button>
      </div>
    </SettingRow>
  );
}

export function OverviewPage() {
  const { ctx, place, go } = useSettingsShell();
  const { profile } = useYou();
  const team = useStoreSelector((state) => state.config?.team), dispatch = useStoreDispatch();
  const sandboxShown = useStoreSelector((state) => Boolean(state.config?.botSandbox));
  const engines = useStoreSelector((state) => state.instances.filter((instance) => instance.snapshot.state === "available").length);
  const [note, dismiss] = useGroupedNote();
  const phone = usePhonePlaceState(!ctx.client);
  const teamOwner = useTeamPeople()?.me?.role === "owner";
  const phoneValue = phone.kind === "paired" || phone.kind === "attention" ? t("settings.glance.phonePaired", { count: phone.count })
    : phone.kind === "none" ? t("settings.glance.notSetUp") : undefined;
  const apps = useConnectedAppCount();
  return <>
    {note && (
      <SettingsRows>
        <div className="flex min-h-11 items-center gap-6 py-2 pl-4 pr-2" data-settings-grouped-note="">
          <p className="min-w-0 flex-1 text-[14px] leading-5 text-ink">{t(ctx.desktop ? "settings.overview.grouped" : "settings.overview.groupedBrowser", { place: place.name })}</p>
          <button type="button" aria-label={t("settings.dismiss")} onClick={dismiss} className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-secondary hover:bg-menu-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"><X size={14} aria-hidden="true" /></button>
        </div>
      </SettingsRows>
    )}
    {!ctx.client && <>
      <SettingsGroup label={t("settings.home.general")} block="home-general">
        <SettingsRows>
          <SettingsLinkRow title={t("settings.home.profile")} subtitle={t("settings.home.profileLine")} value={profileLabel(profile)} onClick={() => go("bots", "about-you")} data={{ "data-home": "profile" }} />
          <WorkspaceDisplayNameRow />
          <SettingsLinkRow title={t("settings.home.appearance")} subtitle={t("settings.home.appearanceLine")} onClick={() => go("appearance")} data={{ "data-home": "appearance" }} />
        </SettingsRows>
      </SettingsGroup>
      <SettingsGroup label={t("settings.home.email")} block="home-email">
        <SettingsRows>
          <SettingsLinkRow title={t("settings.home.emailMailboxes")} subtitle={t("settings.home.emailMailboxesLine")} onClick={() => go("email", "mailboxes")} data={{ "data-home": "email-mailboxes" }} />
          <SettingsLinkRow title={t("settings.home.emailSignatures")} subtitle={t("settings.home.emailSignaturesLine")} onClick={() => go("email", "signatures")} data={{ "data-home": "email-signatures" }} />
          <SettingsLinkRow title={t("settings.home.emailApproval")} subtitle={t("settings.home.emailApprovalLine")} onClick={() => go("email", "approval")} data={{ "data-home": "email-approval" }} />
        </SettingsRows>
      </SettingsGroup>
      <SettingsGroup label={t("settings.home.vault")} block="home-vault">
        <SettingsRows>
          <SettingsLinkRow title={t("settings.home.vault")} subtitle={t("settings.home.vaultLine")} onClick={() => go("vault")} data={{ "data-home": "vault" }} />
        </SettingsRows>
      </SettingsGroup>
      <SettingsGroup label={t("settings.home.flows")} block="home-flows">
        <SettingsRows>
          <SettingsLinkRow title={t("settings.flows.limits")} subtitle={t("settings.flows.limitsLine")} onClick={() => go("flows", "limits")} data={{ "data-home": "flows-limits" }} />
          <SettingsLinkRow title={t("settings.flows.runs")} subtitle={t("settings.flows.runsLine")} onClick={() => go("flows", "runs")} data={{ "data-home": "flows-runs" }} />
        </SettingsRows>
      </SettingsGroup>
      <SettingsGroup label={t("settings.home.proactivity")} block="home-proactivity">
        <SettingsRows>
          <SettingsLinkRow title={t("settings.home.proactivity")} subtitle={t("settings.home.proactivityLine")} onClick={() => go("proactivity")} data={{ "data-home": "proactivity" }} />
        </SettingsRows>
      </SettingsGroup>
      <SettingsGroup label={t("settings.home.learning")} block="home-learning">
        <SettingsRows>
          <SettingsLinkRow title={t("settings.home.learning")} subtitle={t("settings.home.learningLine")} onClick={() => go("learning")} data={{ "data-home": "learning" }} />
        </SettingsRows>
      </SettingsGroup>
      {ctx.crm && <SettingsGroup label={t("settings.home.crm")} block="home-crm">
        <SettingsRows>
          <SettingsLinkRow title={t("settings.home.crm")} subtitle={t("settings.home.crmLine")} onClick={() => go("crm")} data={{ "data-home": "crm" }} />
        </SettingsRows>
      </SettingsGroup>}
      <SettingsGroup label={t("settings.home.voice")} block="home-voice">
        <SettingsRows>
          <SettingsLinkRow title={t("settings.home.voice")} subtitle={t("settings.home.voiceLine")} onClick={() => go("voice")} data={{ "data-home": "voice" }} />
        </SettingsRows>
      </SettingsGroup>
      <SettingsGroup label={t("settings.home.providers")} block="home-providers">
        <SettingsRows>
          <SettingsLinkRow title={t("settings.home.providers")} subtitle={t("settings.home.providersLine")} onClick={() => go("ai", "providers")} data={{ "data-home": "providers" }} />
        </SettingsRows>
      </SettingsGroup>
    </>}
    {place.kind === "server" && !ctx.client && !window.ogb?.updater && <SettingsGroup label={t("settings.updates.title")} block="version"><SettingsRows><ServerUpdateRow title={versionLine()} />{ctx.admin && <BotSandboxRow />}</SettingsRows></SettingsGroup>}
    {/* Where this app updates itself the Updates group is not shown; an admin still sees the bots' sandbox. */}
    {place.kind === "server" && !ctx.client && window.ogb?.updater && ctx.admin && sandboxShown && <SettingsGroup label={t("settings.updates.title")} block="version"><SettingsRows><BotSandboxRow /></SettingsRows></SettingsGroup>}
    {place.kind === "server" && !ctx.client && ctx.admin && <LicenceCard enabled />}
    <SettingsGroup label={t("settings.overview.glance")} block="glance">
      <SettingsRows>
        {!ctx.client && <SettingsLinkRow title={t("settings.page.devices")} value={phoneValue} onClick={() => go("devices", "phones")} data={{ "data-glance": "devices" }} />}
        {!ctx.client && <SettingsLinkRow title={t("settings.group.ai")} onClick={() => go("ai", "providers")} data={{ "data-glance": "ai" }}
          value={ctx.admin ? engines > 0 ? t("settings.glance.aiReady", { count: engines }) : t("settings.glance.aiStart") : t("settings.glance.aiAdmin")} />}
        {/* Simple's sidebar footer has Connect apps right beside the avatar, so Simple's Overview leaves the jump out and
            stays one window tall at 900 px even while the grouped note shows. */}
        {ctx.advanced && <SettingsLinkRow title={t("settings.glance.apps")} external value={apps === null ? undefined : apps > 0 ? t("settings.glance.appsConnected", { count: apps }) : t("settings.glance.appsNone")}
          onClick={() => { dispatch({ type: "toggleAppSettings", open: false }); dispatch({ type: "togglePlugins", open: true }); }} data={{ "data-glance": "apps" }} />}
      </SettingsRows>
    </SettingsGroup>
    <SettingsGroup label={t("settings.overview.sidebar")} block="sidebar">
      <SettingsRows><PlaceLookRows /><DefaultBotSidebarRow simple /></SettingsRows>
    </SettingsGroup>
    {ctx.cloud && team && team.cloudPage && <div data-settings-block="people-and-plan"><TeamPeopleCard team={team} admin={ctx.admin} owner={teamOwner} /></div>}
    {/* Address: a self-hosted server's own web address, Advanced only. A Cloud's address is MausBot's to manage, so it
        has none here (no administrator or proxy steps for a person who has no server to set up). */}
    {place.kind === "server" && !ctx.client && <AdvancedSection anchor="address"><CustomDomainSettings /></AdvancedSection>}
  </>;
}

/** How many apps this place has connected, for At a glance; null until it is known. */
function useConnectedAppCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void preloadConnectedApps().then((inventory) => { if (alive) setCount(Object.values(inventory.services).filter((status) => status.connected).length); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return count;
}
