import { afterEach, describe, expect, it, vi } from "vitest";
import { parseConfigPatch } from "../config.ts";
import * as local from "./local.ts";

function setUp(env: Record<string, string> = {}) {
  process.env.KNOWALY_LOCAL_VOICE_URL = "http://127.0.0.1:5555/";
  process.env.KNOWALY_LOCAL_VOICE_TOKEN = "test-token";
  Object.assign(process.env, env);
}

afterEach(() => {
  delete process.env.KNOWALY_LOCAL_VOICE_URL;
  delete process.env.KNOWALY_LOCAL_VOICE_TOKEN;
  vi.unstubAllGlobals();
});

describe("local voice bridge client", () => {
  it("is configured only when the desktop app gave an address and token", () => {
    delete process.env.KNOWALY_LOCAL_VOICE_URL;
    delete process.env.KNOWALY_LOCAL_VOICE_TOKEN;
    expect(local.configured()).toBe(false);
    setUp();
    expect(local.configured()).toBe(true);
  });

  it("sends Supertonic text with the chosen language, voice and speed", async () => {
    setUp();
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(
          JSON.stringify({
            audioBase64: Buffer.from("wav").toString("base64"),
            mimeType: "audio/wav",
          }),
          { status: 200 },
        );
      }),
    );
    const audio = await local.synthesize("Hello", {
      language: "nl",
      voice: "M2",
      speed: 1.25,
    });
    expect(calls[0]!.url).toBe("http://127.0.0.1:5555/speak");
    expect(new Headers(calls[0]!.init.headers).get("authorization")).toBe(
      "Bearer test-token",
    );
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      text: "Hello",
      language: "nl",
      voice: "M2",
      speed: 1.25,
    });
    expect(Buffer.from(audio.bytes).toString()).toBe("wav");
    expect(audio.mime).toBe("audio/wav");
  });

  it("uses the defaults for an unsupported language or voice and clamps speed", async () => {
    setUp();
    let body: unknown;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        body = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ audioBase64: "d2F2" }), {
          status: 200,
        });
      }),
    );
    await local.synthesize("Hello", { language: "xx", voice: "Z9", speed: 9 });
    expect(body).toEqual({
      text: "Hello",
      language: "en",
      voice: "F1",
      speed: 2,
    });
  });

  it("surfaces the bridge's plain error when the model is missing", async () => {
    setUp();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: "Supertonic is not downloaded yet." }),
            { status: 400 },
          ),
      ),
    );
    await expect(local.synthesize("Hello")).rejects.toThrow(
      "Supertonic is not downloaded yet.",
    );
  });

  it("uploads a WAV clip to Parakeet and returns its words", async () => {
    setUp();
    let sent: Uint8Array | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        sent = init.body as Uint8Array;
        return new Response(JSON.stringify({ text: " Hello there. " }), {
          status: 200,
        });
      }),
    );
    const clip = new Uint8Array([1, 2, 3]);
    expect(await local.transcribe(clip, "audio/wav")).toBe("Hello there.");
    expect(Array.from(sent ?? [])).toEqual([1, 2, 3]);
  });

  it("explains when the desktop bridge is not connected", async () => {
    delete process.env.KNOWALY_LOCAL_VOICE_URL;
    await expect(
      local.transcribe(new Uint8Array([1]), "audio/wav"),
    ).rejects.toThrow("Local voice is not connected.");
  });
});

describe("local voice config", () => {
  it("accepts Supertonic language and speed and local hearing", () => {
    expect(
      parseConfigPatch({
        tts: { provider: "supertonic", localLanguage: " NL ", localSpeed: 1.4 },
      }).tts,
    ).toEqual({
      provider: "supertonic",
      localLanguage: "nl",
      localSpeed: 1.4,
    });
    expect(parseConfigPatch({ tts: { hearWith: "local" } }).tts).toEqual({
      hearWith: "local",
    });
    expect(() =>
      parseConfigPatch({ tts: { localLanguage: "english" } }),
    ).toThrow();
    expect(() => parseConfigPatch({ tts: { localSpeed: 3 } })).toThrow();
  });
});
