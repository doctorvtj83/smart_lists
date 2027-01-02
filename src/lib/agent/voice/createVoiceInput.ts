import { createRecorderInput } from "./recorder";
import { postTranscription } from "./transcribeClient";
import type { VoiceInput } from "./types";

/**
 * Factory the UI calls to get the speech-to-text backend for a project (Slice 26).
 *
 * Why a factory: the UI depends only on the VoiceInput port; this is the one place that decides
 * the concrete backend (path B: record in the browser, transcribe on our server). Nothing here
 * touches `window` at import or construction time, so it is safe in server-rendered components;
 * `isSupported()` reads the browser globals lazily and is false on the server and in jsdom.
 */
export function createVoiceInput(options: { projectId: string }): VoiceInput {
  return createRecorderInput({
    transcribe: (audio) => postTranscription(options.projectId, audio),
  });
}
