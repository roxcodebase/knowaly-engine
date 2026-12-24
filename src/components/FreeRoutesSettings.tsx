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

interface LocalToolView {
  state: "missing" | "outdated" | "downloading" | "ready" | "error";
  pinnedVersion: string;
  installedVersion: string | null;
  downloadBytes: number | null;
  availableForPlatform: boolean;
  error?: string;
}

interface RouteView {
  id: FreeRouteId;
  provider: string;
  endpoint: string;
  modelId: string;
  dailyLimit: number | null;
  needsKey: boolean;
  hasKey: boolean;
  usedToday: number;
  available: boolean;
  limitNote: string;
  keyUrl: string;
  docsUrl: string;
  localTool?: LocalToolView;
  freeModels?: readonly string[];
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
  const [toolBusy, setToolBusy] = useState<"install" | "remove" | null>(null);
  const [toolError, setToolError] = useState("");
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

  const runToolAction = async (action: "install" | "remove") => {
    if (toolBusy) return;
    setToolBusy(action);
    setToolError("");
    try {
      const next = await api<FreeRouteStatus>(
        `/api/free-routes/opencode/${action}`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setStatus(next);
      setLoadError("");
    } catch (cause) {
      setToolError(
        cause instanceof Error
          ? cause.message
          : t(
              action === "remove"
                ? "settings.freeRoutes.removeFailed"
                : "settings.freeRoutes.installFailed",
            ),
      );
      await refresh();
    } finally {
      setToolBusy(null);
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
              const tool = route.localTool ? view?.localTool : undefined;
              const limitReached =
                route.dailyLimit !== null && usedToday >= route.dailyLimit;
              const keyLabel = route.localTool
                ? !tool
                  ? t("settings.freeRoutes.loadingTool")
                  : !tool.availableForPlatform
                    ? t("settings.freeRoutes.toolUnavailable")
                    : tool.state === "downloading" ||
                        toolBusy === "install"
                      ? t("settings.freeRoutes.installing")
                      : toolBusy === "remove"
                        ? t("settings.freeRoutes.removing")
                        : tool.state === "error"
                          ? t("settings.freeRoutes.downloadFailed")
                          : tool.state === "outdated"
                            ? t("settings.freeRoutes.outdated")
                            : tool.state === "missing"
                              ? t("settings.freeRoutes.missing")
                              : t("settings.freeRoutes.ready")
                : limitReached
                  ? t("settings.freeRoutes.full")
                  : !hasKey
                    ? t("settings.freeRoutes.noKey")
                    : view && !view.available
                      ? t("settings.freeRoutes.notAvailable")
                      : t("settings.freeRoutes.ready");
              const busiest = tool?.state === "downloading" || toolBusy !== null;
              return (
                <SettingRow
                  key={route.id}
                  title={`${index + 1}. ${route.provider}`}
                  subtitle={
                    route.localTool
                      ? `${route.endpoint} · ${route.limitNote}`
                      : `${route.modelId} · ${route.limitNote}`
                  }
                  message={
                    route.localTool ? (
                      <span className="flex flex-col gap-1" data-free-route-tools={route.id}>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span>
                            {t("settings.freeRoutes.usageToday", {
                              used: usedToday,
                            })}
                            {" · "}
                            {route.endpoint}
                          </span>
                          {tool && (
                            <span data-free-route-version="">
                              {t("settings.freeRoutes.pinnedVersion", {
                                version: tool.pinnedVersion,
                              })}
                              {tool.installedVersion &&
                                ` · ${t("settings.freeRoutes.installedVersion", {
                                  version: tool.installedVersion,
                                })}`}
                            </span>
                          )}
                        </span>
                        {route.freeModels?.length ? (
                          <span data-free-route-models="">
                            {t("settings.freeRoutes.freeModels", {
                              models: route.freeModels.join(", "),
                            })}
                          </span>
                        ) : null}
                        <span>{t("settings.freeRoutes.opencodeNote")}</span>
                        {tool?.state === "error" && tool.error && (
                          <span className="text-danger" data-free-route-error="">
                            {tool.error}
                          </span>
                        )}
                        {toolError && (
                          <span role="alert" className="text-danger">
                            {toolError}
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>
                          {t("settings.freeRoutes.usage", {
                            used: usedToday,
                            limit: route.dailyLimit ?? 0,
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
                    )
                  }
                >
                  <span className="flex flex-wrap items-center justify-end gap-2">
                    {route.localTool && tool && tool.availableForPlatform && (
                      <>
                        <button
                          type="button"
                          disabled={busiest}
                          data-free-route-action={
                            tool.state === "error"
                              ? "retry"
                              : tool.installedVersion
                                ? "update"
                                : "install"
                          }
                          onClick={() => void runToolAction("install")}
                          className="rounded-lg border border-hairline/50 bg-control px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:bg-raised-hover disabled:cursor-wait disabled:opacity-60"
                        >
                          {tool.state === "error"
                            ? t("settings.freeRoutes.retry")
                            : tool.installedVersion
                              ? t("settings.freeRoutes.update")
                              : t("settings.freeRoutes.install")}
                        </button>
                        {tool.installedVersion && (
                          <button
                            type="button"
                            disabled={busiest}
                            data-free-route-action="remove"
                            onClick={() => void runToolAction("remove")}
                            className="rounded-lg border border-hairline/50 bg-control px-2.5 py-1.5 text-[12px] font-semibold text-ink-secondary hover:bg-raised-hover hover:text-ink disabled:cursor-wait disabled:opacity-60"
                          >
                            {t("settings.freeRoutes.remove")}
                          </button>
                        )}
                      </>
                    )}
                    <span
                      data-free-route-state={route.id}
                      className="text-[13px] text-ink-secondary"
                    >
                      {keyLabel}
                    </span>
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
