"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LoaderCircle, Mic, Square } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import {
  VOICE_ERROR_MESSAGES,
  type VoiceErrorCode,
  type VoiceInput,
  type VoiceSession,
  type VoiceState,
} from "@/lib/agent/voice/types";
import styles from "./MicButton.module.css";

/** What the composer needs to drive dictation: the backend and where the text goes. */
export type MicButtonVoice = { input: VoiceInput; onTranscript: (text: string) => void };

/**
 * `useSyncExternalStore` subscribe function for a value that never changes after hydration.
 * Why: feature support is constant, so there is nothing to subscribe to; a no-op unsubscribe is all
 * React needs.
 */
function subscribeNever(): () => void {
  return () => {};
}

/**
 * The composer's mic button (Slice 26): starts a dictation session, shows its state and errors.
 *
 * Support detection uses `useSyncExternalStore` with a server snapshot of `false`: the server render
 * and hydration both show nothing, and after hydration the real answer appears, without a set-state
 * effect and without a hydration mismatch.
 *
 * `sessionRef` holds the one running session (a ref, not state, because two taps within one tick
 * must already see it; state would still be stale). Each session also carries a private `cancelled`
 * flag so a transcript or error arriving after `cancel()` is swallowed (no text may land in a sent
 * or discarded draft), and `ended` so a backend that finishes synchronously inside `start()` does not
 * leave a dead session in the ref.
 */
export function MicButton({ voice, disabled }: { voice: MicButtonVoice; disabled: boolean }) {
  const supported = useSyncExternalStore(subscribeNever, () => voice.input.isSupported(), () => false);
  const [state, setState] = useState<VoiceState>("idle");
  const [error, setError] = useState<VoiceErrorCode | null>(null);
  // The running session plus its cancel-guard; null when nothing runs.
  const sessionRef = useRef<{ session: VoiceSession; cancelled: boolean } | null>(null);
  // Always the latest onTranscript, so a session started earlier never calls a stale closure.
  const onTranscriptRef = useRef(voice.onTranscript);
  useEffect(() => {
    onTranscriptRef.current = voice.onTranscript;
  });

  /** Cancels the running session (mic released, nothing delivered) and forgets it. */
  const cancelRunning = () => {
    const running = sessionRef.current;
    if (!running) return;
    running.cancelled = true; // swallow any late transcript/error first
    sessionRef.current = null;
    running.session.cancel(); // the backend reports "idle", which resets the button
  };

  // Cancel when a request goes in flight (`disabled`): sending while listening must not let a
  // transcript land in the sent or restored draft, and the mic must go off.
  useEffect(() => {
    if (disabled) cancelRunning();
  }, [disabled]);

  // A stale error message must not linger while a message goes out: clear it when `disabled` turns
  // true. Done as "adjust state during render" (React's documented pattern for state derived from a
  // prop change) instead of an effect, which the React Compiler lint rejects as a cascading render.
  const [wasDisabled, setWasDisabled] = useState(disabled);
  if (wasDisabled !== disabled) {
    setWasDisabled(disabled);
    if (disabled) setError(null);
  }

  // Cancel on unmount (leaving the screen) AND whenever `voice` is replaced: the effect's cleanup runs
  // in both cases. AssistantChat creates a new voice object on "Neuer Chat" (the composer stays mounted
  // then, so unmount alone would miss it) and on a projectId change. Releases the microphone.
  useEffect(() => cancelRunning, [voice]);

  /** One tap: stop a listening session, or start a new one. */
  const onTap = () => {
    if (sessionRef.current) {
      // Listening: finish normally; the transcript still arrives through the handlers.
      sessionRef.current.session.stop();
      return;
    }
    setError(null); // a new attempt clears the previous message
    // Per-session guard object, created BEFORE start() so handlers fired synchronously can use it.
    const guard = { session: null as VoiceSession | null, cancelled: false, ended: false };
    const session = voice.input.start({
      onState: (next) => {
        if (next === "idle") {
          guard.ended = true;
          // Only clear the ref if it is still THIS session (a newer one may have replaced it).
          if (sessionRef.current === guard) sessionRef.current = null;
        }
        setState(next);
      },
      onTranscript: (text) => {
        if (!guard.cancelled) onTranscriptRef.current(text);
      },
      onError: (code) => {
        if (!guard.cancelled) setError(code);
      },
    });
    // Keep the session only if it has not already ended inside start() (synchronous failure).
    if (!guard.ended) {
      guard.session = session;
      sessionRef.current = guard as { session: VoiceSession; cancelled: boolean };
    }
  };

  if (!supported) return null;

  const listening = state === "listening";
  const transcribing = state === "transcribing";
  const label = transcribing ? "Wird erkannt…" : listening ? "Aufnahme beenden" : "Spracheingabe";

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={listening ? `${styles.mic} ${styles.listening}` : styles.mic}
        aria-label={label}
        aria-pressed={listening ? true : undefined}
        disabled={disabled || transcribing}
        onClick={onTap}
      >
        {transcribing ? (
          <Icon icon={LoaderCircle} size={20} className={styles.spin} />
        ) : listening ? (
          <Icon icon={Square} size={16} />
        ) : (
          <Icon icon={Mic} size={20} />
        )}
      </button>
      {error && (
        <p role="alert" className={styles.alert}>
          {VOICE_ERROR_MESSAGES[error]}
        </p>
      )}
    </div>
  );
}
