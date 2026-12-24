import { useEffect, useState } from "react";
import { api } from "@/state/store";
import { t } from "@/lib/i18n";
import { SettingRow, SettingsGroup, SettingsLinkRow, SettingsRows } from "../../SettingsPrimitives";
import { useSettingsShell } from "../settings-shell";

interface ProviderRouteView {
  id: string;
  provider: string;
  modelId: string;
}

interface ProviderStatusView {
  routes?: ProviderRouteView[];
  lastAnswered?: { routeId: string; provider: string };
}

/** Plain next steps beside the module 9 free-provider card: own paid key and the model in use. */
export function ProvidersInfo() {
  const { go } = useSettingsShell();
  const [status, setStatus] = useState<ProviderStatusView | null>(null);
  useEffect(() => {
    let alive = true;
    void api<ProviderStatusView>("/api/free-routes")
      .then((next) => { if (alive) setStatus(next); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const answered = status?.lastAnswered;
  const route = answered ? status?.routes?.find((entry) => entry.id === answered.routeId) : undefined;
  const modelLine = answered
    ? t("settings.providersInfo.modelValue", {
        provider: answered.provider,
        model: route?.modelId ?? "",
      })
    : t("settings.providersInfo.modelNone");
  return (
    <SettingsGroup
      label={t("settings.providersInfo.group")}
      description={t("settings.providersInfo.noPaidKey")}
      block="provider-info"
    >
      <SettingsRows>
        <SettingsLinkRow
          title={t("settings.providersInfo.ownKey")}
          subtitle={t("settings.providersInfo.ownKeyLine")}
          onClick={() => go("ai", "ai-keys")}
          data={{ "data-provider-own-key": "" }}
        />
        <SettingRow
          title={t("settings.providersInfo.model")}
          subtitle={t("settings.providersInfo.modelLine")}
        >
          <span className="max-w-[220px] min-w-0 text-pretty text-[13px] leading-5 text-ink-secondary [overflow-wrap:anywhere]">
            {modelLine}
          </span>
        </SettingRow>
      </SettingsRows>
    </SettingsGroup>
  );
}
