import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { api, type ConfigStatus } from "@/state/store";
import {
  sameFields,
  useStoreDispatch,
  useStoreSelector,
} from "@/state/store-select";
import {
  FREE_ROUTES,
  type FreeRouteFailureKind,
  type FreeRouteId,
} from "../../shared/free-routes.ts";
import {
  LearnMore,
  SettingRow,
  SettingsGroup,
  SettingsRows,
  Switch,
} from "./SettingsPrimitives";

interface RouteView {
  id: FreeRouteId;
  provider: string;
  endpoint: string;
  modelId: string;
  dailyLimit: number;
  needsKey: boolean;
  hasKey: boolean;
  usedToday: number;
  available: boolean;
  limitNote: string;
  keyUrl: string;
  docsUrl: string;
}

interface FreeRouteStatus {
  enabled: boolean;
  routes: RouteView[];
  lastAnswered?: { routeId: FreeRouteId; provider: string };
  lastSwitch?: {
    fromId: FreeRouteId;
    from: string;
    toId?: FreeRouteId;
    to: string;
    reason: FreeRouteFailureKind;
  };
}

const REASON_KEYS = {
  rate_limit: "settings.freeRoutes.reasonLimit",
  quota: "settings.freeRoutes.reasonLimit",
  no_key: "settings.freeRoutes.reasonNoKey",
  server: "settings.freeRoutes.reasonServer",
  other: "settings.freeRoutes.reasonOther",
} as const satisfies Record<FreeRouteFailureKind, string>;

/** Free automatic providers card, inside Settings → AI → Providers. Matches the Settings row look (SettingsRows). */
export function FreeRoutesSettings() {
  const state = useStoreSelector((s) => ({ config: s.config }), sameFields),
    dispatch = useStoreDispatch();
  const [status, setStatus] = useState<FreeRouteStatus | null>(null);
  const [loadError, setLoadError] = useState("");
  const [draft, setDraft] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const inFlight = useRef(false);
  const enabled = draft ?? state.config?.freeRoutes?.enabled !== false;

  const refresh = useCallback(async () => {
    try {
      setStatus(await api<FreeRouteStatus>("/api/free-routes"));
      setLoadError("");
    } catch {
      setLoadError(t("settings.freeRoutes.loadError"));
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggle = async (next: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setDraft(next);
    setError("");
    try {
      const config = await api<ConfigStatus>("/api/config", {
        method: "PUT",
        body: JSON.stringify({ freeRoutes: { enabled: next } }),
      });
      dispatch({ type: "configStatus", config });
      await refresh();
      setDraft(null);
    } catch (cause) {
      setDraft(null);
      setError(
        cause instanceof Error
          ? cause.message
          : t("settings.freeRoutes.saveError"),
      );
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const viewOf = (id: FreeRouteId): RouteView | undefined =>
    status?.routes.find((route) => route.id === id);
  const answered = status?.lastAnswered;
  const switched = status?.lastSwitch;
  const todayLine = (
    <span data-free-routes-today="">
      {answered && (
        <span>
          {t("settings.freeRoutes.answered", {
            provider: answered.provider,
          })}{" "}
        </span>
      )}
      {switched && (
        <span>
          {t("settings.freeRoutes.switched", {
            from: switched.from,
            to: switched.to,
            reason: t(
              REASON_KEYS[switched.reason] ?? "settings.freeRoutes.reasonOther",
            ),
          })}
        </span>
      )}
      {!answered && !switched && (
        <span>{loadError || t("settings.freeRoutes.noAnswer")}</span>
      )}
    </span>
  );

  return (
    <div data-free-routes="">
      <SettingsGroup
        label={t("settings.freeRoutes.title")}
        description={t("settings.freeRoutes.short")}
        block="free-routes"
      >
        <SettingsRows>
          <SettingRow
            title={t("settings.freeRoutes.enable")}
            subtitle={
              <span id="free-routes-help">
                {t("settings.freeRoutes.short")}{" "}
                <LearnMore onClick={() => setMore((open) => !open)} />
              </span>
            }
            message={
              <>
                {more && (
                  <span data-free-routes-more="">
                    {t("settings.freeRoutes.help")}
                  </span>
                )}
                {saving && (
                  <span role="status">{t("settings.threads.saving")}</span>
                )}
                {error && (
                  <span role="alert" className="text-danger">
                    {error}
                  </span>
                )}
              </>
            }
          >
            <Switch
              id="free-routes-enabled"
              checked={enabled}
              disabled={saving || !state.config}
              aria-label={t("settings.freeRoutes.enable")}
              aria-describedby="free-routes-help"
              onClick={() => void toggle(!enabled)}
            />
          </SettingRow>
          {enabled &&
            FREE_ROUTES.map((route, index) => {
              const view = viewOf(route.id);
              const usedToday = view?.usedToday ?? 0;
              const hasKey = view?.hasKey ?? false;
              const limitReached = usedToday >= route.dailyLimit;
              const keyLabel = limitReached
                ? t("settings.freeRoutes.full")
                : !hasKey
                  ? t("settings.freeRoutes.noKey")
                  : view && !view.available
                    ? t("settings.freeRoutes.notAvailable")
                    : t("settings.freeRoutes.ready");
              return (
                <SettingRow
                  key={route.id}
                  title={`${index + 1}. ${route.provider}`}
                  subtitle={`${route.modelId} · ${route.limitNote}`}
                  message={
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>
                        {t("settings.freeRoutes.usage", {
                          used: usedToday,
                          limit: route.dailyLimit,
                        })}
                        {" · "}
                        {route.endpoint}
                      </span>
                      {!hasKey && route.needsKey && (
                        <a
                          className="underline underline-offset-2 hover:text-ink"
                          href={route.keyUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t("settings.freeRoutes.getKey")}
                        </a>
                      )}
                    </span>
                  }
                >
                  <span
                    data-free-route-state={route.id}
                    className="text-[13px] text-ink-secondary"
                  >
                    {keyLabel}
                  </span>
                </SettingRow>
              );
            })}
          {enabled && (
            <SettingRow
              title={t("settings.freeRoutes.today")}
              subtitle={loadError && !status ? loadError : todayLine}
            >
              {null}
            </SettingRow>
          )}
        </SettingsRows>
      </SettingsGroup>
    </div>
  );
}
