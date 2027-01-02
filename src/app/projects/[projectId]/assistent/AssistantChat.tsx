"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DrawerTrigger } from "@/components/nav/DrawerTrigger";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { ConfirmSheet } from "@/components/ui/ConfirmSheet";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  agentStorageKey,
  clearConversation,
  getDeviceStorage,
  loadConversation,
  saveConversation,
  type DisplayMessage,
  type StoredConversation,
} from "@/lib/agent/history/deviceStore";
import { MAX_CARD_EVENTS } from "@/lib/agent/config";
import type { ChatMessage } from "@/lib/agent/llm/types";
import { photoDisplayText, usePhotoAttachment } from "@/lib/agent/photo/usePhotoAttachment";
import {
  applyReplacements,
  cardsForTurn,
  markReported,
  toApplyRequest,
  unreportedEvents,
  type CardState,
  type StoredCard,
} from "@/lib/agent/proposals/cardState";
import type { ApplyResult, Proposal } from "@/lib/agent/proposals/types";
import { createVoiceInput } from "@/lib/agent/voice/createVoiceInput";
import { appendTranscript } from "@/lib/agent/voice/text";
import { Composer } from "./Composer";
import type { MicButtonVoice } from "./MicButton";
import { PhotoThumbnail } from "./PhotoButton";
import { ProposalCard } from "./ProposalCard";
import styles from "./AssistantChat.module.css";

type AssistantChatProps = {
  projectId: string;
  /** Part of the storage key, so two people sharing a device never see each other's chat. */
  userId: string;
};

/** The banner shown after a failed turn, with the one action that helps. */
type Failure = { message: string; action: "resend" | "newChat" };

/** A lost answer: network error, timeout, or an app reload while the request was in flight. */
const LOST_ANSWER: Failure = { message: "Antwort nicht angekommen", action: "resend" };

/**
 * The session ran out (401, or the proxy redirected the request to /login). The chat stays on the
 * device: after signing in again the pending text is restored and can be resent.
 */
const SESSION_EXPIRED: Failure = { message: "Sitzung abgelaufen — bitte neu anmelden.", action: "resend" };

/**
 * Statuses where resending the same request fails the same way, so only a new chat helps:
 * 400 (history rejected), 404 (assistant gone or no longer a member), 413 (too large).
 * Everything else — 500, 502, a function timeout — is transient and gets *Erneut senden*.
 */
const REJECTED_REQUEST_STATUSES = new Set([400, 404, 413]);

/**
 * Saves the conversation stamped with the current time (the TTL counts from the last activity).
 * Module-level rather than inline in the component, so the clock read stays outside render code —
 * React's purity lint cannot tell an event handler's Date.now() from one during render.
 */
function persist(key: string, conversation: Omit<StoredConversation, "savedAt">) {
  saveConversation(getDeviceStorage(), key, conversation, Date.now());
}

/** Shown on a card when Übernehmen failed without a usable server message (network error, HTML page). */
const APPLY_FALLBACK_ERROR = "Übernehmen fehlgeschlagen — bitte erneut versuchen.";

/**
 * Maps over EVERY bubble's cards (Slice 24, plan Task 11). Bubbles without cards pass through
 * untouched (same object), so a card edit never re-creates unrelated messages. This one helper is
 * used by send() (replacements, reported flags) and by the per-card edits, so the "walk all cards"
 * logic exists exactly once.
 */
function withCards(
  display: DisplayMessage[],
  fn: (cards: StoredCard[], message: DisplayMessage) => StoredCard[],
): DisplayMessage[] {
  return display.map((message) => (message.cards ? { ...message, cards: fn(message.cards, message) } : message));
}

/** Every card of the conversation, flattened — input for unreportedEvents. */
function allCards(display: DisplayMessage[]): StoredCard[] {
  return display.flatMap((message) => message.cards ?? []);
}

/**
 * Loads the stored conversation as of now. Module-level for the same reason as persist(): the purity
 * lint cannot tell that Date.now() inside an effect is not a call during render.
 */
function restore(key: string) {
  return loadConversation(getDeviceStorage(), key, Date.now());
}

/**
 * The assistant's chat screen (spec §8).
 *
 * The conversation lives on the device (decisions A3, A4; deviceStore.ts): it is loaded on mount,
 * sent with every turn, and saved after every change. Before a request goes out, the message is
 * stored as PENDING — so if the answer never arrives (dropped connection, iOS evicting the PWA
 * mid-request) the next visit restores the text with *Erneut senden*. That is safe because no tool
 * writes: resending can never apply anything twice (§6.1).
 */
export function AssistantChat({ projectId, userId }: AssistantChatProps) {
  const key = agentStorageKey(userId, projectId);
  // The photo attachment (Slice 25): choose/downscale/attach, and its IndexedDB copy while a turn is in flight.
  const photo = usePhotoAttachment(userId, projectId);
  const [display, setDisplay] = useState<DisplayMessage[]>([]);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  // Bumped by discard() (*Neuer Chat*). The composer stays mounted and enabled across a discard, so
  // neither of MicButton's other cancel paths (disabled turning true, unmount) fires; a new `voice`
  // object (memo dep below) is what tells MicButton to end a running dictation.
  const [voiceEpoch, setVoiceEpoch] = useState(0);
  // Slice 26: voice input for the composer. Memoised so the backend (and MicButton's effects) stay
  // stable across renders. The functional setDraft update means a transcript is appended to the
  // CURRENT text and never overwrites what the user typed while listening. send() needs no change:
  // it sets pendingText, which disables the composer and makes MicButton cancel a running dictation.
  const voice = useMemo<MicButtonVoice>(
    () => ({
      input: createVoiceInput({ projectId }),
      onTranscript: (text) => setDraft((current) => appendTranscript(current, text)),
    }),
    // setDraft is stable (a state setter); listed because the React Compiler lint requires the inferred deps.
    // voiceEpoch is intentionally a dep without being read: bumping it yields a fresh voice object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, setDraft, voiceEpoch],
  );
  // The message in flight, shown as a bubble until its answer arrives. null = idle.
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  // A ref, not state, guards against a double send: two clicks in the same tick both see the OLD
  // state, but they share the ref (plan Review Focus 5).
  const inFlight = useRef(false);
  // Generation counter: bumped by *Neuer Chat* and on unmount (e.g. sign-out navigating away). A
  // request remembers the generation it started in; an answer from an older one is dropped instead
  // of bringing a discarded conversation back to the screen and into storage (final review).
  const generation = useRef(0);
  // Latest conversation, mirrored in a ref (Slice 24). Card handlers run long after the render that
  // created them (an apply request takes a while), so reading `display` from their closure would
  // overwrite edits made in the meantime. The ref is always current; state still drives rendering.
  const latest = useRef<{ display: DisplayMessage[]; history: ChatMessage[]; pending: { text: string } | null }>({
    display: [],
    history: [],
    pending: null,
  });
  // Proposal ids whose apply request is in flight: a double tap finds the id here and is ignored.
  // A ref for the same reason as `inFlight`: two clicks in one tick both see the OLD state.
  const applying = useRef<Set<string>>(new Set());

  /** Writes a new display list to the ref, the screen and storage in one step (cards edits, apply). */
  function commitDisplay(nextDisplay: DisplayMessage[]) {
    latest.current = { ...latest.current, display: nextDisplay };
    setDisplay(nextDisplay);
    persist(key, latest.current);
  }

  /** Changes one card's state and persists it (toggle, rename, switch, applying, applied, discarded…). */
  function updateCard(proposalId: string, change: (state: CardState) => CardState) {
    commitDisplay(
      withCards(latest.current.display, (cards) =>
        cards.map((card) => (card.proposal.id === proposalId ? { ...card, state: change(card.state) } : card)),
      ),
    );
  }

  // Restore on mount. In an effect, not in useState's initialiser: localStorage does not exist
  // during the server render, and reading it there would make server and client HTML disagree.
  useEffect(() => {
    // Cleanup runs on unmount: answers still in flight are now stale and must not be saved.
    const live = generation;
    const cleanup = () => {
      live.current += 1;
    };
    const stored = restore(key);
    if (!stored) return cleanup;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration from storage
    setDisplay(stored.display);
    setHistory(stored.history);
    latest.current = { display: stored.display, history: stored.history, pending: stored.pending ?? null };
    if (stored.pending) {
      // The previous visit sent this and never got an answer.
      setDraft(stored.pending.text);
      setFailure(LOST_ANSWER);
    }
    return cleanup;
  }, [key]);

  // Keep the newest message in view: after a restore, a reply, or while „denkt nach…" shows.
  // Optional call: jsdom (and very old browsers) have no scrollIntoView.
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [display, pendingText]);

  /**
   * Sends one message and handles every outcome (spec §6.1): success stores the new turn; a failure
   * puts the text back with the banner that fits it. Used by Senden and by *Erneut senden*.
   */
  async function send(text: string) {
    const trimmed = text.trim();
    // A photo alone is a message (Slice 25): an empty text is fine when one is attached.
    if ((!trimmed && !photo.attached) || inFlight.current) return;
    inFlight.current = true;
    const startedIn = generation.current;

    // Pending FIRST, before the request: this is what survives an eviction mid-request.
    persist(key, { display, history, pending: { text: trimmed } });
    latest.current = { display, history, pending: { text: trimmed } };
    // Card outcomes the model has not heard about yet travel with this message (plan decision 2).
    // Capped at MAX_CARD_EVENTS, oldest first: the server rejects a longer list with 400, so an
    // uncapped backlog (21+ outcomes) would make EVERY send fail. The rest goes out on later turns.
    const events = unreportedEvents(allCards(display)).slice(0, MAX_CARD_EVENTS);
    setPendingText(trimmed);
    setFailure(null);
    setDraft("");

    try {
      // Moves the attached photo into "pending" and saves it to IndexedDB (bounded, never hangs).
      const image = await photo.beginSend();
      // *Neuer Chat* during that save: the send is dropped (the finally below leaves the new chat alone).
      if (generation.current !== startedIn) return;
      const response = await fetch(`/api/projects/${projectId}/agent`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // `cardEvents` is omitted when empty, so a server without the feature sees the old shape.
        body: JSON.stringify({
          history,
          message: { text: trimmed, ...(image ? { image } : {}) },
          ...(events.length > 0 ? { cardEvents: events } : {}),
        }),
      });
      const body = (await response.json().catch(() => null)) as
        | { reply?: string; history?: ChatMessage[]; proposals?: Proposal[]; error?: string }
        | null;
      // The chat was discarded (or the screen left) while waiting: this answer belongs to nothing.
      if (generation.current !== startedIn) return;

      if (response.ok && typeof body?.reply === "string" && Array.isArray(body.history)) {
        // A missing `proposals` (older server) means no cards.
        const proposals = Array.isArray(body.proposals) ? body.proposals : [];
        const reportedIds = events.map((event) => event.proposalId);
        // Base on the LATEST display, not the one captured when the request started: the user may
        // have toggled or applied a card while the answer was on its way.
        const settled = withCards(latest.current.display, (cards) =>
          markReported(applyReplacements(cards, proposals), reportedIds),
        );
        const nextDisplay: DisplayMessage[] = [
          ...settled,
          // The bubble shows [Foto] instead of the image: the image is never stored on the device.
          { id: crypto.randomUUID(), role: "user", text: image ? photoDisplayText(trimmed) : trimmed },
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: body.reply,
            ...(proposals.length > 0
              ? { cards: cardsForTurn(proposals) }
              : {}),
          },
        ];
        setDisplay(nextDisplay);
        setHistory(body.history);
        latest.current = { display: nextDisplay, history: body.history, pending: null };
        persist(key, latest.current);
        // The turn is answered: its photo no longer needs to survive a reload.
        photo.settle();
      } else if (response.status === 401 || response.redirected) {
        // fetch follows the proxy's redirect to /login silently; `redirected` is how we notice.
        fail(trimmed, SESSION_EXPIRED);
      } else if (REJECTED_REQUEST_STATUSES.has(response.status)) {
        // Resending the same thing fails the same way. A new chat is the way out.
        fail(trimmed, { message: body?.error ?? "Etwas ist schiefgelaufen", action: "newChat" });
      } else if (body?.error) {
        // 500/502…: the server said what went wrong, and trying again can help.
        fail(trimmed, { message: body.error, action: "resend" });
      } else {
        // No usable body (function timeout, an HTML error page, a 200 without a reply): lost answer.
        fail(trimmed, LOST_ANSWER);
      }
    } catch {
      if (generation.current === startedIn) fail(trimmed, LOST_ANSWER);
    } finally {
      // Only the request's own generation may touch the screen state or the lock: discard() already
      // released the lock for the new chat, which may have a request of its own in flight by now.
      if (generation.current === startedIn) {
        setPendingText(null);
        inFlight.current = false;
      }
    }
  }

  /**
   * Übernehmen: sends the card (with the user's edits) to the apply route.
   *
   * Idempotent on the server (ids are fixed when the proposal is made), and guarded here as well:
   * the in-flight set swallows a double tap, and only an OPEN card can be applied.
   */
  async function applyCard(proposalId: string) {
    if (applying.current.has(proposalId)) return;
    const card = allCards(latest.current.display).find((c) => c.proposal.id === proposalId);
    if (!card || card.state.status !== "open") return;
    applying.current.add(proposalId);
    const startedIn = generation.current;
    updateCard(proposalId, (state) => ({ ...state, status: "applying", error: null }));

    // Either an ApplyResult (success) or an error text for the card.
    let result: ApplyResult | null = null;
    let error: string | null = null;
    try {
      const response = await fetch(`/api/projects/${projectId}/agent/apply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(toApplyRequest(card.proposal, card.state)),
      });
      const body = (await response.json().catch(() => null)) as (Partial<ApplyResult> & { error?: string }) | null;
      if (response.ok) {
        result = {
          href: body?.href ?? null,
          linkLabel: body?.linkLabel ?? null,
          // The persisted name and id travel to the model with the next card event (Slice 24 fix).
          ...(typeof body?.name === "string" ? { name: body.name } : {}),
          ...(typeof body?.entityId === "string" ? { entityId: body.entityId } : {}),
        };
      } else {
        error = body?.error ?? APPLY_FALLBACK_ERROR;
      }
    } catch {
      error = APPLY_FALLBACK_ERROR;
    } finally {
      applying.current.delete(proposalId);
    }
    // *Neuer Chat* happened meanwhile: the card no longer exists on screen or in storage.
    if (generation.current !== startedIn) return;
    // A failed apply reopens the card with the message; the user can fix it and try again.
    updateCard(proposalId, (state) =>
      result ? { ...state, status: "applied", result, error: null } : { ...state, status: "open", error },
    );
  }

  /** Verwerfen: the card is closed; the model hears about it with the next message. */
  function discardCard(proposalId: string) {
    updateCard(proposalId, (state) => ({ ...state, status: "discarded" }));
  }

  /** A failed turn: the text goes back into the composer; `pending` stays stored until success. */
  function fail(text: string, reason: Failure) {
    setDraft(text);
    setFailure(reason);
    // The photo goes back into the composer too (and stays stored, so a reload can restore it).
    photo.restoreAfterFailure();
  }

  /** *Neuer Chat* confirmed: discard everything on this device. */
  function discard() {
    // Bump first: an answer still in flight is now stale (see `generation`).
    generation.current += 1;
    // The old request no longer blocks sending: its answer will be dropped anyway.
    inFlight.current = false;
    clearConversation(getDeviceStorage(), key);
    setPendingText(null);
    setDisplay([]);
    setHistory([]);
    latest.current = { display: [], history: [], pending: null };
    applying.current.clear();
    setDraft("");
    // End a running dictation: a late transcript must not land in the fresh draft (see voiceEpoch).
    setVoiceEpoch((epoch) => epoch + 1);
    setFailure(null);
    setConfirmOpen(false);
    photo.discard();
  }

  const hasConversation = display.length > 0 || pendingText !== null || failure !== null;

  return (
    <div className={styles.screen}>
      <PageHeader
        title="Assistent"
        leading={<DrawerTrigger />}
        trailing={
          hasConversation ? (
            <Button variant="text" onClick={() => setConfirmOpen(true)}>
              Neuer Chat
            </Button>
          ) : null
        }
      />

      <main className={styles.messages}>
        {display.map((message) =>
          message.cards && message.cards.length > 0 ? (
            // Cards live INSIDE the assistant's container, below its text (plan Task 11).
            <div key={message.id} className={styles.assistantGroup}>
              <p className={styles.assistant}>{message.text}</p>
              {message.cards.map((card) => (
                <ProposalCard
                  key={card.proposal.id}
                  card={card}
                  onChange={(next) => {
                    // The card's own Verwerfen arrives as a state change to "discarded".
                    if (next.status === "discarded" && card.state.status !== "discarded") {
                      discardCard(card.proposal.id);
                    } else {
                      updateCard(card.proposal.id, () => next);
                    }
                  }}
                  onApply={() => applyCard(card.proposal.id)}
                />
              ))}
            </div>
          ) : (
            <p key={message.id} className={message.role === "user" ? styles.user : styles.assistant}>
              {message.text}
            </p>
          ),
        )}
        {pendingText !== null && (
          <>
            {photo.pendingThumbnail && <PhotoThumbnail src={photo.pendingThumbnail} />}
            {/* A photo-only message has an empty text: no empty bubble. */}
            {pendingText && <p className={styles.user}>{pendingText}</p>}
            <p role="status" className={styles.thinking}>
              denkt nach…
            </p>
          </>
        )}
        {failure && (
          <div className={styles.banner}>
            <Banner
              tone="info"
              action={
                <button
                  type="button"
                  className={styles.bannerAction}
                  onClick={() => (failure.action === "resend" ? send(draft) : setConfirmOpen(true))}
                >
                  {failure.action === "resend" ? "Erneut senden" : "Neuer Chat"}
                </button>
              }
            >
              {failure.message}
            </Banner>
          </div>
        )}
        <div ref={endRef} />
      </main>

      <div className={styles.composerBar}>
        <Composer value={draft} onChange={setDraft} onSend={() => send(draft)} disabled={pendingText !== null} photo={photo.slot} voice={voice} />
      </div>

      <ConfirmSheet
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Neuer Chat"
        options={[
          {
            label: "Chat verwerfen",
            description: "Der bisherige Verlauf wird von diesem Gerät gelöscht.",
            tone: "danger",
            onSelect: discard,
          },
        ]}
      />
    </div>
  );
}
