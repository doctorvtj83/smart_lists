/**
 * The server-side transcription port (Slice 26, path B): audio bytes in, text out.
 *
 * Why a port (hexagonal architecture): handleTranscribe must not know that the text comes from
 * OpenRouter. Tests inject `FakeTranscriber`, so `npm test` never touches the network.
 */

/** What a transcription returns. Token counts come from the provider's `usage` and feed the log only. */
export interface TranscribeResult {
  /** The recognised text; "" when nothing was said (silence). Untrimmed. */
  text: string;
  /** usage.input_tokens (0 when the provider omits it). */
  promptTokens: number;
  /** usage.output_tokens (0 when the provider omits it). */
  completionTokens: number;
}

/** Turns one recording into text. Throws LlmUnavailableError when the provider cannot be used. */
export interface Transcriber {
  transcribe(input: { audio: Uint8Array; mimeType: string }): Promise<TranscribeResult>;
}

/**
 * A scriptable Transcriber for tests (test double / fake). Each call consumes the next script
 * entry: a string becomes the transcript, an Error is thrown. `calls` records what the code under
 * test sent (sizes only, never the audio) so tests can assert a call did or did not happen.
 */
export class FakeTranscriber implements Transcriber {
  /** One entry per transcribe call, in order. */
  readonly calls: Array<{ bytes: number; mimeType: string }> = [];
  /** Index of the next script entry. */
  private next = 0;

  constructor(private readonly script: Array<string | Error>) {}

  /**
   * Records the call (size and type only), then plays the next script entry: a string is returned
   * as the transcript, an Error is thrown. Why: tests script provider success and failure without a
   * network and can assert that a rejected request never reached the transcriber.
   */
  async transcribe(input: { audio: Uint8Array; mimeType: string }): Promise<TranscribeResult> {
    this.calls.push({ bytes: input.audio.byteLength, mimeType: input.mimeType });
    const step = this.script[this.next++];
    // An exhausted script is a bug in the test, so fail loudly instead of returning something plausible.
    if (step === undefined) throw new Error("FakeTranscriber: script exhausted");
    if (step instanceof Error) throw step;
    return { text: step, promptTokens: 0, completionTokens: 0 };
  }
}
