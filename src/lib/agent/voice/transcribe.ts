/**
 * The core of the transcribe route (Slice 26, path B): validate the upload, check membership, call
 * the Transcriber, log numbers.
 *
 * Pattern: like handleAgentTurn, all logic lives in a plain function with injected dependencies
 * (db, transcriber, log) so it is testable without HTTP; the route is a thin adapter around it.
 */

import type { PrismaClient } from "@prisma/client";
import { ApiError } from "@/lib/http/errors";
import { requireMembership } from "@/lib/projects/guard";
import { MAX_AUDIO_BYTES } from "../config";
import { LlmUnavailableError } from "../llm/types";
import type { Transcriber } from "./transcriber";
import { VOICE_ERROR_MESSAGES } from "./types";

/**
 * The container types we accept. iOS records audio/mp4; Chrome/Firefox record audio/webm. Raw
 * audio/aac is neither recorded by iOS nor a format the endpoint names, so it is not listed.
 */
export const ALLOWED_AUDIO_TYPES: readonly string[] = ["audio/mp4", "audio/x-m4a", "audio/webm", "audio/wav"];

/** Everything handleTranscribe needs; `log` is injectable so tests capture the line. */
export interface TranscribeDeps {
  db: PrismaClient;
  transcriber: Transcriber;
  userId: string;
  log?: (line: string) => void;
}

/** One log line per transcription. Numbers and ids only: never the transcript or the audio (spec §7). */
export function logTranscribeUsage(
  entry: {
    projectId: string;
    outcome: "ok" | "unavailable" | "error";
    bytes: number;
    durationMs: number;
    promptTokens: number;
    completionTokens: number;
  },
  log: (line: string) => void = console.info,
): void {
  // One JSON line, filterable in Vercel's log search by "event":"agent_transcribe".
  log(JSON.stringify({ event: "agent_transcribe", ...entry }));
}

/**
 * Transcribes one recording for a project member.
 *
 * Order matters: the cheap body checks run first (400, 413, 415) so a hostile upload never costs a
 * DB query, then membership (404 for strangers, existence hidden), and only then the paid model call.
 * An empty transcript is a normal 200: silence is not an error, the client shows "Nichts verstanden".
 */
export async function handleTranscribe(
  deps: TranscribeDeps,
  projectId: string,
  audio: Uint8Array,
  contentType: string | null,
): Promise<{ text: string }> {
  if (audio.byteLength === 0) throw new ApiError(400, "Keine Aufnahme");
  if (audio.byteLength > MAX_AUDIO_BYTES) throw new ApiError(413, "Aufnahme zu lang");
  // Strip parameters: MediaRecorder reports e.g. "audio/webm;codecs=opus" or "audio/mp4; codecs=mp4a.40.2".
  const mimeType = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_TYPES.includes(mimeType)) throw new ApiError(415, "Format nicht unterstützt");

  await requireMembership(deps.db, projectId, deps.userId);

  const started = Date.now();
  // Fields shared by every log line of this call.
  const base = () => ({ projectId, bytes: audio.byteLength, durationMs: Date.now() - started });
  try {
    const result = await deps.transcriber.transcribe({ audio, mimeType });
    logTranscribeUsage(
      { ...base(), outcome: "ok", promptTokens: result.promptTokens, completionTokens: result.completionTokens },
      deps.log,
    );
    return { text: result.text.trim() };
  } catch (error) {
    if (error instanceof LlmUnavailableError) {
      logTranscribeUsage({ ...base(), outcome: "unavailable", promptTokens: 0, completionTokens: 0 }, deps.log);
      throw new ApiError(502, VOICE_ERROR_MESSAGES.unavailable);
    }
    logTranscribeUsage({ ...base(), outcome: "error", promptTokens: 0, completionTokens: 0 }, deps.log);
    throw error;
  }
}
