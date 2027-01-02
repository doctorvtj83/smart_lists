import { VOICE_MAX_RECORDING_MS } from "../config";
import type { VoiceHandlers, VoiceInput, VoiceSession } from "./types";

/**
 * Recording formats in order of preference: iOS Safari records AAC in MP4, Chrome/Firefox record
 * Opus in WebM. The transcription route accepts all of them.
 */
export const RECORDING_MIME_CANDIDATES = [
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
] as const;

/**
 * Picks the first candidate the browser can record, or undefined (then the browser chooses its
 * own default). `isTypeSupported` is injected so this stays a pure, testable function.
 */
export function pickRecordingMimeType(
  isTypeSupported: (type: string) => boolean,
): string | undefined {
  return RECORDING_MIME_CANDIDATES.find((type) => isTypeSupported(type));
}

/**
 * The browser APIs the recorder needs, as an injectable bundle (dependency injection): tests pass
 * fakes, production reads the real globals lazily.
 */
export interface RecorderEnv {
  mediaDevices?: Pick<MediaDevices, "getUserMedia">;
  MediaRecorder?: typeof MediaRecorder;
}

/**
 * Reads the real browser globals at CALL time, never at module load, so importing this file on the
 * server (where `navigator` / `MediaRecorder` do not exist) is safe.
 */
function browserEnv(): RecorderEnv {
  return {
    mediaDevices:
      typeof navigator !== "undefined" ? navigator.mediaDevices : undefined,
    MediaRecorder:
      typeof MediaRecorder !== "undefined" ? MediaRecorder : undefined,
  };
}

/**
 * Builds the path-B VoiceInput: records with MediaRecorder, hands the audio to `transcribe`
 * (which posts it to our server) and reports the result through the port's session contract.
 *
 * Core invariant: the microphone is released (every track stopped) whenever a session ends, be it
 * stop, cancel, error, the time cap, or a stream that only arrives after a cancel. The iOS mic
 * indicator must go off.
 */
export function createRecorderInput(options: {
  env?: RecorderEnv;
  transcribe: (audio: Blob) => Promise<string>;
}): VoiceInput {
  // Resolved lazily on every use so a test env or the real globals are read only when needed.
  const getEnv = (): RecorderEnv => options.env ?? browserEnv();

  return {
    isSupported(): boolean {
      const env = getEnv();
      return (
        typeof env.mediaDevices?.getUserMedia === "function" &&
        typeof env.MediaRecorder === "function"
      );
    },

    start(handlers: VoiceHandlers): VoiceSession {
      const env = getEnv();
      // True once the session reported its end; every later event is ignored (session contract).
      let ended = false;
      // True once stop() ran, so a second stop() (or the cap timer) is a no-op.
      let stopping = false;
      let stream: MediaStream | null = null;
      let recorder: MediaRecorder | null = null;
      let chunks: Blob[] = [];
      let capTimer: ReturnType<typeof setTimeout> | null = null;

      /** Releases the microphone: stops every track and the cap timer. Idempotent. */
      const release = () => {
        if (capTimer !== null) {
          clearTimeout(capTimer);
          capTimer = null;
        }
        stream?.getTracks().forEach((track) => track.stop());
      };

      /** Ends the session exactly once: release the mic, then report "idle". */
      const finish = () => {
        if (ended) return;
        ended = true;
        release();
        handlers.onState("idle");
      };

      /** Fails the session: error first, then idle (contract order). */
      const fail = (code: "not-allowed" | "no-speech" | "unavailable") => {
        if (ended) return;
        // Report the error before finish() flips `ended`, but release the mic first so a throwing
        // handler cannot leave it open.
        release();
        handlers.onError(code);
        finish();
      };

      /** Asks the recorder to stop; its `stop` event continues with transcription. */
      const stopRecording = () => {
        if (ended || stopping) return;
        stopping = true;
        if (recorder && recorder.state !== "inactive") {
          recorder.stop();
        } else if (!recorder) {
          // Stopped before the stream arrived: nothing was recorded. The getUserMedia success branch
          // (below) releases the late stream on arrival because `ended` is true by then, so just
          // report "no speech".
          fail("no-speech");
        }
      };

      /** The recorder's stop event: audio is complete, send it for transcription. */
      const onRecorderStopped = () => {
        if (ended) return; // cancelled meanwhile
        release(); // mic off as soon as recording is over, before the network round trip
        const audio = new Blob(chunks, { type: recorder?.mimeType ?? "" });
        chunks = [];
        // An empty recording (no data chunks) would be rejected by the route as a 400 and shown as
        // "unavailable"; it is really silence, so report "no-speech" without a network call.
        if (audio.size === 0) {
          fail("no-speech");
          return;
        }
        handlers.onState("transcribing");
        options.transcribe(audio).then(
          (text) => {
            if (ended) return; // cancelled while transcribing: drop the late text
            const trimmed = text.trim();
            if (trimmed === "") {
              fail("no-speech");
              return;
            }
            handlers.onTranscript(trimmed);
            finish();
          },
          () => fail("unavailable"), // network / 4xx / 5xx / redirect: all "unavailable"
        );
      };

      handlers.onState("listening");

      // No API at all: onError and onState("idle") fire synchronously inside start(), before it
      // returns a session. The UI tolerates this (MicButton's `ended` guard drops the dead session).
      if (!env.mediaDevices || !env.MediaRecorder) {
        fail("unavailable");
        return { stop() {}, cancel() {} };
      }
      const RecorderCtor = env.MediaRecorder;

      env.mediaDevices.getUserMedia({ audio: true }).then(
        (arrived) => {
          stream = arrived;
          if (ended) {
            // Late stream: the session was cancelled (or stopped) before the permission prompt
            // was answered. Release it immediately and fire nothing more.
            release();
            return;
          }
          try {
            const mimeType = pickRecordingMimeType((type) =>
              RecorderCtor.isTypeSupported?.(type) ?? false,
            );
            recorder = mimeType
              ? new RecorderCtor(arrived, { mimeType })
              : new RecorderCtor(arrived);
            recorder.ondataavailable = (event: BlobEvent) => {
              if (event.data && event.data.size > 0) chunks.push(event.data);
            };
            recorder.onstop = onRecorderStopped;
            recorder.onerror = () => fail("unavailable");
            recorder.start();
            // Hard cap: a forgotten mic must not record forever (and must stay under the
            // server's MAX_AUDIO_BYTES).
            capTimer = setTimeout(stopRecording, VOICE_MAX_RECORDING_MS);
          } catch {
            fail("unavailable");
          }
        },
        (error: unknown) => {
          if (ended) return; // rejection after cancel: stay silent
          const name = (error as { name?: string } | null)?.name;
          fail(name === "NotAllowedError" ? "not-allowed" : "unavailable");
        },
      );

      return {
        stop: stopRecording,
        cancel() {
          if (ended) return;
          chunks = []; // discard the audio; transcribe is never called
          if (recorder) {
            recorder.onstop = null; // the stop event must not start a transcription
            if (recorder.state !== "inactive") recorder.stop();
          }
          finish(); // releases tracks, reports only "idle"
        },
      };
    },
  };
}
