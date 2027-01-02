/**
 * The OpenRouter adapter of the Transcriber port (Slice 26, path B).
 *
 * It lives here and not in llm/openrouter.ts because that file is a chat-message adapter with a
 * tool loop, shared with other slices; this one is audio in, text out. It talks to OpenRouter's
 * multipart `/audio/transcriptions` endpoint (docs/agent/slice-26-spike.md) with plain `fetch`:
 * the `openai` SDK's `audio.transcriptions.create` cannot send OpenRouter's `provider` field, which
 * is how we demand `data_collection: "deny"`.
 */

import { TRANSCRIBE_MODEL, TRANSCRIBE_TIMEOUT_MS, VOICE_LANG, type AgentEnv } from "../config";
import { LlmUnavailableError } from "../llm/types";
import type { TranscribeResult, Transcriber } from "./transcriber";

// Duplicated on purpose from the private constant of the same name in llm/openrouter.ts (that file
// is shared with other slices, so it is not edited here).
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/** The MIME essences we accept, mapped to the extension the endpoint's backend recognises. */
const EXTENSIONS: Record<string, string> = {
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/webm": "webm",
  "audio/wav": "wav",
};

/**
 * The file name to give the uploaded part. Why it matters: the OpenAI backend infers the audio
 * container from the extension, not from the part's Content-Type. Unknown types fall back to
 * "audio.webm" (the route only lets allowed types through, so this is just a safe default).
 */
export function audioFileName(mimeType: string): string {
  return `audio.${EXTENSIONS[mimeType.split(";")[0].trim().toLowerCase()] ?? "webm"}`;
}

/**
 * Builds the multipart body the spike proved works. Pure, so the exact field set is unit-tested.
 * `language` uses the two-letter code the endpoint wants (VOICE_LANG is the BCP-47 "de-DE").
 * `provider` is a JSON string inside a form field: that is how multipart carries an object.
 */
export function toTranscriptionForm(input: { audio: Uint8Array; mimeType: string }, model: string): FormData {
  const essence = input.mimeType.split(";")[0].trim().toLowerCase();
  const form = new FormData();
  // Copy into a fresh ArrayBuffer-backed view so the Blob typing accepts it and the caller's buffer is not shared.
  form.append("file", new Blob([new Uint8Array(input.audio)], { type: essence }), audioFileName(essence));
  form.append("model", model);
  form.append("language", VOICE_LANG.split("-")[0]);
  form.append("provider", JSON.stringify({ data_collection: "deny" }));
  return form;
}

/**
 * Creates the production Transcriber.
 *
 * `fetchImpl` is injectable (dependency injection) so the tests cover 2xx / silence / 5xx / abort
 * without a network. Every failure mode (timeout, network error, non-2xx, unreadable body) becomes
 * LlmUnavailableError, the one error the route maps to 502.
 */
export function createOpenRouterTranscriber(env: AgentEnv, fetchImpl: typeof fetch = fetch): Transcriber {
  return {
    async transcribe(input) {
      let response: Response;
      try {
        response = await fetchImpl(`${OPENROUTER_BASE_URL}/audio/transcriptions`, {
          method: "POST",
          // No content-type: fetch derives it from the FormData, including the multipart boundary.
          headers: { Authorization: `Bearer ${env.apiKey}` },
          body: toTranscriptionForm(input, TRANSCRIBE_MODEL),
          signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
        });
      } catch (cause) {
        throw new LlmUnavailableError("Transcription request failed", { cause });
      }
      if (!response.ok) {
        // Status only: the body could echo provider details we do not want in logs.
        throw new LlmUnavailableError(`Transcription provider answered ${response.status}`);
      }
      let data: { text?: unknown; usage?: { input_tokens?: unknown; output_tokens?: unknown } };
      try {
        data = await response.json();
      } catch (cause) {
        throw new LlmUnavailableError("Transcription answer was not JSON", { cause });
      }
      // "" is valid (silence); a missing or non-string text means the answer is not what we expect.
      if (typeof data?.text !== "string") throw new LlmUnavailableError("Transcription answer had no text");
      // Coerces a provider usage field to a number: the provider may omit `usage` (or a field), so
      // anything that is not a number becomes 0. Why: token counts feed the log only, and a missing
      // count must never fail an otherwise successful transcription.
      const num = (v: unknown) => (typeof v === "number" ? v : 0);
      const result: TranscribeResult = {
        text: data.text,
        promptTokens: num(data.usage?.input_tokens),
        completionTokens: num(data.usage?.output_tokens),
      };
      return result;
    },
  };
}
