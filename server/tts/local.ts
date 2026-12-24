// Client for Knowaly's loopback local-voice bridge. The desktop app starts the
// bridge and passes its address and token to this engine in the environment; no
// address is shown to the page and nothing leaves the computer.
import {
  DEFAULT_LOCAL_LANGUAGE,
  DEFAULT_LOCAL_SPEED,
  DEFAULT_LOCAL_VOICE,
  LOCAL_TTS_LANGUAGE_CODES,
  LOCAL_TTS_VOICES,
} from "../../shared/local-voice.ts";

export interface Audio {
  bytes: Uint8Array;
  mime: string;
}

export interface LocalSpeakOptions {
  language?: string;
  voice?: string;
  speed?: number;
}

function bridge(
  env: NodeJS.ProcessEnv = process.env,
): { url: string; token: string } | null {
  const url = env.KNOWALY_LOCAL_VOICE_URL?.trim().replace(/\/+$/, "");
  const token = env.KNOWALY_LOCAL_VOICE_TOKEN?.trim();
  return url && token ? { url, token } : null;
}

/** Whether the desktop app gave this engine a local voice bridge. */
export function configured(env: NodeJS.ProcessEnv = process.env): boolean {
  return bridge(env) !== null;
}

function endpoint(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
): { url: string; token: string } {
  const found = bridge(env);
  if (!found) {
    throw new Error(
      "Local voice is not connected. Open Knowaly desktop to use the models on this computer.",
    );
  }
  return { url: `${found.url}${path}`, token: found.token };
}

async function detail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim())
      return body.error.trim();
  } catch {
    // Fall through to the status line.
  }
  return `The local voice failed (${response.status}).`;
}

function unreachable(error: unknown): Error {
  if (error instanceof Error && error.name === "AbortError") return error;
  return new Error(
    "Local voice is not reachable. Restart Knowaly and try again.",
  );
}

export async function health(
  signal?: AbortSignal,
): Promise<{ parakeet: boolean; supertonic: boolean }> {
  const { url } = endpoint("/health");
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) return { parakeet: false, supertonic: false };
    const body = (await response.json()) as {
      parakeet?: unknown;
      supertonic?: unknown;
    };
    return {
      parakeet: body.parakeet === true,
      supertonic: body.supertonic === true,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    return { parakeet: false, supertonic: false };
  }
}

export async function synthesize(
  text: string,
  options: LocalSpeakOptions = {},
  signal?: AbortSignal,
): Promise<Audio> {
  const { url, token } = endpoint("/speak");
  const language =
    options.language &&
    (LOCAL_TTS_LANGUAGE_CODES as readonly string[]).includes(options.language)
      ? options.language
      : DEFAULT_LOCAL_LANGUAGE;
  const voice =
    options.voice && LOCAL_TTS_VOICES.some((item) => item.id === options.voice)
      ? options.voice
      : DEFAULT_LOCAL_VOICE;
  const speed =
    typeof options.speed === "number" && Number.isFinite(options.speed)
      ? Math.min(2, Math.max(0.5, options.speed))
      : DEFAULT_LOCAL_SPEED;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text, language, voice, speed }),
      signal,
    });
  } catch (error) {
    throw unreachable(error);
  }
  if (!response.ok) throw new Error(await detail(response));
  const body = (await response.json()) as {
    audioBase64?: unknown;
    mimeType?: unknown;
  };
  if (typeof body.audioBase64 !== "string" || !body.audioBase64) {
    throw new Error("The local voice returned no audio.");
  }
  return {
    bytes: new Uint8Array(Buffer.from(body.audioBase64, "base64")),
    mime:
      typeof body.mimeType === "string" && body.mimeType
        ? body.mimeType
        : "audio/wav",
  };
}

export async function transcribe(
  audio: Uint8Array,
  _mime: string,
  signal?: AbortSignal,
): Promise<string> {
  const { url, token } = endpoint("/transcribe");
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "audio/wav",
      },
      body: audio as unknown as RequestInit["body"],
      signal,
    });
  } catch (error) {
    throw unreachable(error);
  }
  if (!response.ok) throw new Error(await detail(response));
  const body = (await response.json()) as { text?: unknown };
  return typeof body.text === "string" ? body.text.trim() : "";
}
