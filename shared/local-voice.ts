// Local voice choices shared by the engine server and its screens.
// Both models run on this computer through Knowaly's native bridge; no cloud
// key or network call is needed.

export const LOCAL_TTS_VOICES = [
  { id: "F1", label: "Female 1" },
  { id: "F2", label: "Female 2" },
  { id: "F3", label: "Female 3" },
  { id: "F4", label: "Female 4" },
  { id: "F5", label: "Female 5" },
  { id: "M1", label: "Male 1" },
  { id: "M2", label: "Male 2" },
  { id: "M3", label: "Male 3" },
  { id: "M4", label: "Male 4" },
  { id: "M5", label: "Male 5" },
] as const;

export type LocalTtsVoice = (typeof LOCAL_TTS_VOICES)[number]["id"];
export const DEFAULT_LOCAL_VOICE: LocalTtsVoice = "F1";

export const LOCAL_TTS_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "ar", name: "Arabic" },
  { code: "bg", name: "Bulgarian" },
  { code: "cs", name: "Czech" },
  { code: "da", name: "Danish" },
  { code: "de", name: "German" },
  { code: "el", name: "Greek" },
  { code: "es", name: "Spanish" },
  { code: "et", name: "Estonian" },
  { code: "fi", name: "Finnish" },
  { code: "fr", name: "French" },
  { code: "hi", name: "Hindi" },
  { code: "hr", name: "Croatian" },
  { code: "hu", name: "Hungarian" },
  { code: "id", name: "Indonesian" },
  { code: "it", name: "Italian" },
  { code: "ja", name: "Japanese" },
  { code: "ko", name: "Korean" },
  { code: "lt", name: "Lithuanian" },
  { code: "lv", name: "Latvian" },
  { code: "nl", name: "Dutch" },
  { code: "pl", name: "Polish" },
  { code: "pt", name: "Portuguese" },
  { code: "ro", name: "Romanian" },
  { code: "ru", name: "Russian" },
  { code: "sk", name: "Slovak" },
  { code: "sl", name: "Slovenian" },
  { code: "sv", name: "Swedish" },
  { code: "tr", name: "Turkish" },
  { code: "uk", name: "Ukrainian" },
  { code: "vi", name: "Vietnamese" },
] as const;

export type LocalTtsLanguage = (typeof LOCAL_TTS_LANGUAGES)[number]["code"];
export const LOCAL_TTS_LANGUAGE_CODES = LOCAL_TTS_LANGUAGES.map(
  (language) => language.code,
) as [LocalTtsLanguage, ...LocalTtsLanguage[]];
export const DEFAULT_LOCAL_LANGUAGE: LocalTtsLanguage = "en";

export const LOCAL_TTS_SPEED_MIN = 0.5;
export const LOCAL_TTS_SPEED_MAX = 2.0;
export const DEFAULT_LOCAL_SPEED = 1.0;

/** The language codes Parakeet TDT 0.6B v3 detects on its own. */
export const LOCAL_HEAR_LANGUAGES = [
  "bg",
  "hr",
  "cs",
  "da",
  "nl",
  "en",
  "et",
  "fi",
  "fr",
  "de",
  "el",
  "hu",
  "it",
  "lv",
  "lt",
  "mt",
  "pl",
  "pt",
  "ro",
  "sk",
  "sl",
  "es",
  "sv",
  "ru",
  "uk",
] as const;

/** Sizes of the files the model manager downloads, in bytes. */
export const LOCAL_PARAKEET_BYTES = 670_576_784;
export const LOCAL_SUPERTONIC_BYTES = 145_310_775;

export const LOCAL_FOLDERS = {
  parakeet: "local-voice-models/parakeet",
  supertonic: "local-voice-models/supertonic",
} as const;
