/**
 * The voice-input port (Slice 26): the contract between the composer UI and whatever turns speech
 * into text.
 *
 * Why a port (hexagonal architecture): the UI must not know whether the audio is recorded and sent
 * to our transcription route (path B) or recognised by the browser. The UI only talks to
 * `VoiceInput`; tests inject `FakeVoiceInput` (fake.ts), so `npm test` never needs a microphone or
 * the network.
 */

/**
 * What the mic button shows. "transcribing" exists only for path B (server transcription): the
 * recording has ended and we wait for the text.
 */
export type VoiceState = "idle" | "listening" | "transcribing";

/**
 * Why a session failed, reduced to what the user can act on. Backends map every raw failure
 * (browser error names, HTTP status, provider errors) onto one of these three.
 */
export type VoiceErrorCode = "not-allowed" | "no-speech" | "unavailable";

/**
 * The German user-facing copy per error code (verbatim from the slice's Global Constraints).
 * A lookup table, so the UI cannot forget a code: `Record` makes the compiler demand all three.
 */
export const VOICE_ERROR_MESSAGES: Record<VoiceErrorCode, string> = {
  "not-allowed": "Kein Zugriff aufs Mikrofon — bitte in den Einstellungen erlauben.",
  "no-speech": "Nichts verstanden — bitte noch einmal.",
  unavailable: "Spracheingabe gerade nicht verfügbar.",
};

/** The callbacks a backend uses to report progress; the UI supplies them on `start`. */
export interface VoiceHandlers {
  /** The session moved to a new state. */
  onState(state: VoiceState): void;
  /** The recognised text: trimmed and non-empty. */
  onTranscript(text: string): void;
  /** The session failed; see VoiceErrorCode. */
  onError(code: VoiceErrorCode): void;
}

/**
 * One dictation, from mic-on to mic-off.
 *
 * The session contract every backend honours: `start` reports `onState("listening")`. A session
 * ends exactly once. Either exactly one of `onTranscript` / `onError` fires and then
 * `onState("idle")`, or, after `cancel()`, only `onState("idle")` fires with no transcript and no
 * error. `stop()` finishes normally (the text is still delivered). Calls after the end are no-ops.
 * This is what lets the UI release the microphone on send/unmount simply by calling `cancel()`.
 */
export interface VoiceSession {
  /** Stop recording and deliver what was said. */
  stop(): void;
  /** Abort: release the microphone and deliver nothing. */
  cancel(): void;
}

/** A speech-to-text backend. */
export interface VoiceInput {
  /** Pure feature detection; safe to call repeatedly; false on the server. */
  isSupported(): boolean;
  /** Begins a session and reports progress through `handlers`. */
  start(handlers: VoiceHandlers): VoiceSession;
}
