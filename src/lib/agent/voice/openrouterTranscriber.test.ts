import { describe, expect, it } from "vitest";
import { TRANSCRIBE_MODEL } from "../config";
import { LlmUnavailableError } from "../llm/types";
import { audioFileName, createOpenRouterTranscriber, toTranscriptionForm } from "./openrouterTranscriber";

const input = { audio: new Uint8Array([1, 2, 3]), mimeType: "audio/mp4" };
const env = { apiKey: "key", model: "unused" };

/** A fetch that answers with a fixed Response and records the request. */
function fetchReturning(response: Response | Error) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    if (response instanceof Error) throw response;
    return response;
  }) as unknown as typeof fetch;
  return { fn, seen };
}

describe("toTranscriptionForm", () => {
  it("builds a multipart form: file audio.m4a typed audio/mp4, model, language de, provider data_collection deny", async () => {
    const form = toTranscriptionForm(input, "m/x");
    const file = form.get("file") as File;
    expect(file.name).toBe("audio.m4a");
    expect(file.type).toBe("audio/mp4");
    expect(file.size).toBe(3);
    expect(form.get("model")).toBe("m/x");
    expect(form.get("language")).toBe("de");
    expect(JSON.parse(form.get("provider") as string)).toEqual({ data_collection: "deny" });
  });
});

describe("audioFileName", () => {
  it("maps the MIME essence to a file name the endpoint accepts", () => {
    expect(audioFileName("audio/mp4")).toBe("audio.m4a");
    expect(audioFileName("audio/x-m4a")).toBe("audio.m4a");
    expect(audioFileName("audio/webm")).toBe("audio.webm");
    expect(audioFileName("audio/wav")).toBe("audio.wav");
  });
});

describe("createOpenRouterTranscriber", () => {
  it("maps a 2xx answer to text and token usage, sending key and the configured model", async () => {
    const { fn, seen } = fetchReturning(
      Response.json({ text: "Milch", usage: { input_tokens: 5, output_tokens: 2 } }),
    );
    const result = await createOpenRouterTranscriber(env, fn).transcribe(input);
    expect(result).toEqual({ text: "Milch", promptTokens: 5, completionTokens: 2 });
    expect(seen[0].url).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
    expect((seen[0].init.headers as Record<string, string>).Authorization).toBe("Bearer key");
    expect((seen[0].init.body as FormData).get("model")).toBe(TRANSCRIBE_MODEL);
  });

  it("keeps an empty text (silence) and defaults missing usage to 0", async () => {
    const { fn } = fetchReturning(Response.json({ text: "" }));
    expect(await createOpenRouterTranscriber(env, fn).transcribe(input)).toEqual({
      text: "",
      promptTokens: 0,
      completionTokens: 0,
    });
  });

  it("maps 5xx, a network error and an abort to LlmUnavailableError", async () => {
    for (const response of [
      new Response("bad", { status: 503 }),
      new TypeError("fetch failed"),
      new DOMException("timed out", "TimeoutError"),
    ]) {
      const { fn } = fetchReturning(response);
      await expect(createOpenRouterTranscriber(env, fn).transcribe(input)).rejects.toBeInstanceOf(
        LlmUnavailableError,
      );
    }
  });

  it("treats a 2xx body without a text string as unavailable", async () => {
    const { fn } = fetchReturning(Response.json({ nope: 1 }));
    await expect(createOpenRouterTranscriber(env, fn).transcribe(input)).rejects.toBeInstanceOf(LlmUnavailableError);
  });
});
