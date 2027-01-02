import type {
  VoiceErrorCode,
  VoiceHandlers,
  VoiceInput,
  VoiceSession,
  VoiceState,
} from "./types";

/**
 * A scriptable VoiceInput for tests (test double / fake).
 *
 * Why: the real backends need a microphone and the network. Component tests instead start a
 * session on this fake and drive it with `emitTranscript` / `emitError` / `emitState`, exactly as a
 * real backend would report. Every driver honours the session contract in types.ts (a session ends
 * once; after the end, everything is a no-op), so a UI that passes against the fake is safe against
 * the contract.
 */
export class FakeVoiceInput implements VoiceInput {
  /** How many times `start` was called (including sessions that later ended). */
  started = 0;
  /** Effective `stop()` calls on a live session; calls after the end are not counted. */
  stops = 0;
  /** Effective `cancel()` calls on a live session; calls after the end are not counted. */
  cancels = 0;

  /** Handlers of the current live session, or null when none runs. */
  private handlers: VoiceHandlers | null = null;

  constructor(private readonly supported = true) {}

  /**
   * Reports the support flag given to the constructor. Why: lets a test render the "unsupported"
   * case (mic hidden) without touching any browser API.
   */
  isSupported(): boolean {
    return this.supported;
  }

  /**
   * Starts a fake session: counts it, remembers its handlers for the drivers below and reports
   * "listening" like a real backend. Why: the test drives the session by hand afterwards, and the
   * counters let assertions prove how many sessions started, stopped or were cancelled.
   */
  start(handlers: VoiceHandlers): VoiceSession {
    this.started += 1;
    this.handlers = handlers;
    handlers.onState("listening");
    // A session object is bound to ITS handlers: once a newer session replaced them (or this one
    // ended), its stop/cancel must not touch the newer session.
    const session: VoiceSession = {
      stop: () => {
        if (this.handlers !== handlers) return; // already ended: no-op
        this.stops += 1;
      },
      cancel: () => {
        if (this.handlers !== handlers) return; // already ended: no-op
        this.cancels += 1;
        this.end(handlers); // cancel: only "idle", no transcript, no error
      },
    };
    return session;
  }

  /** Driver: the backend reports an intermediate state (e.g. "transcribing") without ending. */
  emitState(state: VoiceState): void {
    this.handlers?.onState(state);
  }

  /** Driver: the backend delivers a transcript; the session then ends. */
  emitTranscript(text: string): void {
    const h = this.handlers;
    if (!h) return; // no live session: no-op
    h.onTranscript(text);
    this.end(h);
  }

  /** Driver: the backend fails; the session then ends. */
  emitError(code: VoiceErrorCode): void {
    const h = this.handlers;
    if (!h) return; // no live session: no-op
    h.onError(code);
    this.end(h);
  }

  /** Ends the live session exactly once: forget the handlers first, then report "idle". */
  private end(h: VoiceHandlers): void {
    this.handlers = null; // first, so a re-entrant call from onState sees the session as over
    h.onState("idle");
  }
}
