import { useContext, useState } from "react";
import { api, type ConfigStatus } from "@/state/store";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { intlLocale, t } from "@/lib/i18n";
import { ownElevenLabsKey } from "@/lib/speech";
import { Select } from "./Select";
import { SettingRow, SettingsLook } from "./SettingsPrimitives";

/** Languages offered for Scribe (ISO 639-1); Scribe hears more, and "" lets it detect the language itself. */
export const HEAR_LANGUAGES = [
  "ar", "bn", "zh", "cs", "da", "nl",
  "en", "fi", "fr", "de", "el", "he", "hi", "hu", "id", "it", "ja", "ko", "ms",
  "no", "fa", "pl", "pt", "ro", "ru", "es", "sv", "th", "tr", "uk", "ur", "vi",
] as const;

/** The picker's languages, plus the saved code when it is one the list does not offer, so the picker never shows "automatic" for it. */
export function languageOptions(saved = ""): Array<{ code: string; name: string }> {
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([intlLocale()], { type: "language" });
  } catch {
    // Without display names the codes themselves are shown.
  }
  const codes: readonly string[] = saved && !(HEAR_LANGUAGES as readonly string[]).includes(saved) ? [...HEAR_LANGUAGES, saved] : HEAR_LANGUAGES;
  return codes.map((code) => ({ code, name: names?.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, intlLocale()));
}

type Hearing = "device" | "local" | "elevenlabs";

/** How Knowaly hears the person: this computer's usual dictation, Parakeet on this computer with no network, or
 * ElevenLabs Scribe with their own key. The local model is offered beside the cloud choice even with no key. */
export function VoiceHearingSetting() {
  const { hasKey, hearWith, language } = useStoreSelector((s) => ({
    hasKey: ownElevenLabsKey(s.config),
    hearWith: s.config?.tts?.hearWith ?? "device",
    language: s.config?.tts?.hearLanguage ?? "",
  }), sameFields);
  const dispatch = useStoreDispatch();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = useContext(SettingsLook);
  const value: Hearing = hearWith === "local" ? "local" : hearWith === "elevenlabs" && hasKey ? "elevenlabs" : "device";
  const save = (tts: { hearWith?: Hearing; hearLanguage?: string }) => {
    setSaving(true);
    setError(null);
    api("/api/config", { method: "PUT", body: JSON.stringify({ tts }) })
      .then((status: ConfigStatus) => dispatch({ type: "configStatus", config: status }))
      .catch((failure: Error) => setError(failure.message))
      .finally(() => setSaving(false));
  };
  const picker = (
    <Select size="sm" aria-label={t("voice.hearWith")} value={value} disabled={saving} onChange={(event) => save({ hearWith: event.target.value as Hearing })}>
      <option value="device">{t("voice.hearWith.device")}</option>
      <option value="local">{t("voice.hearWith.local")}</option>
      {hasKey && <option value="elevenlabs">{t("voice.hearWith.eleven")}</option>}
    </Select>
  );
  const languagePicker = (
    <Select size="sm" aria-label={t("voice.hearLanguage")} value={language} disabled={saving} onChange={(event) => save({ hearLanguage: event.target.value })}>
      <option value="">{t("voice.hearLanguage.auto")}</option>
      {languageOptions(language).map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
    </Select>
  );
  const alert = error ? <span role="alert" className="text-danger">{error}</span> : undefined;
  if (settings) {
    return (
      <div data-voice-hearing className="contents">
        <SettingRow title={t("voice.hearWith")} subtitle={t("voice.hearWith.help")} leading={<span aria-hidden="true" />} message={alert}>
          {picker}
        </SettingRow>
        {value === "local" && (
          <SettingRow title={t("voice.hearWith.local")} subtitle={t("voice.hearWith.localHelp")} leading={<span aria-hidden="true" />}>
            <span aria-hidden="true" />
          </SettingRow>
        )}
        {value === "elevenlabs" && (
          <SettingRow title={t("voice.hearLanguage")} subtitle={t("voice.hearLanguage.help")} leading={<span aria-hidden="true" />}>
            {languagePicker}
          </SettingRow>
        )}
      </div>
    );
  }
  return (
    <div data-voice-hearing className="flex flex-col">
      <div className="flex items-center justify-between gap-4 px-3 py-2.5">
        <div className="min-w-0">
          <div className="text-[14px] font-medium leading-5 text-ink">{t("voice.hearWith")}</div>
          <div className="mt-0.5 text-[12px] leading-4 text-ink-secondary">{t("voice.hearWith.help")}</div>
          {error && <div role="alert" className="mt-1 text-[12px] text-danger">{error}</div>}
        </div>
        {picker}
      </div>
      {value === "local" && (
        <div className="px-3 pb-2.5 text-[12px] leading-4 text-ink-secondary">{t("voice.hearWith.localHelp")}</div>
      )}
      {value === "elevenlabs" && (
        <div className="flex items-center justify-between gap-4 px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-[14px] font-medium leading-5 text-ink">{t("voice.hearLanguage")}</div>
            <div className="mt-0.5 text-[12px] leading-4 text-ink-secondary">{t("voice.hearLanguage.help")}</div>
          </div>
          {languagePicker}
        </div>
      )}
    </div>
  );
}
