"use client";

import { useEffect, useRef, useState } from "react";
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
import type { ChatMessage } from "@/lib/agent/llm/types";
import { Composer } from "./Composer";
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
  const [display, setDisplay] = useState<DisplayMessage[]>([]);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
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

  // Restore on mount. In an effect, not in useState's initialiser: localStorage does not exist
  // during the server render, and reading it there would make server and client HTML disagree.
  useEffect(() => {
    // Cleanup runs on unmount: answers still in flight are now stale and must not be saved.
    const live = generation;
    const cleanup = () => {
      live.current += 1;
    };
    const stored = loadConversation(getDeviceStorage(), key, Date.now());
    if (!stored) return cleanup;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration from storage
    setDisplay(stored.display);
    setHistory(stored.history);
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
    if (!trimmed || inFlight.current) return;
    inFlight.current = true;
    const startedIn = generation.current;

    // Pending FIRST, before the request: this is what survives an eviction mid-request.
    persist(key, { display, history, pending: { text: trimmed } });
    setPendingText(trimmed);
    setFailure(null);
    setDraft("");

    try {
      const response = await fetch(`/api/projects/${projectId}/agent`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ history, message: { text: trimmed } }),
      });
      const body = (await response.json().catch(() => null)) as
        | { reply?: string; history?: ChatMessage[]; error?: string }
        | null;
      // The chat was discarded (or the screen left) while waiting: this answer belongs to nothing.
      if (generation.current !== startedIn) return;

      if (response.ok && typeof body?.reply === "string" && Array.isArray(body.history)) {
        const nextDisplay: DisplayMessage[] = [
          ...display,
          { id: crypto.randomUUID(), role: "user", text: trimmed },
          { id: crypto.randomUUID(), role: "assistant", text: body.reply },
        ];
        setDisplay(nextDisplay);
        setHistory(body.history);
        persist(key, { display: nextDisplay, history: body.history, pending: null });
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

  /** A failed turn: the text goes back into the composer; `pending` stays stored until success. */
  function fail(text: string, reason: Failure) {
    setDraft(text);
    setFailure(reason);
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
    setDraft("");
    setFailure(null);
    setConfirmOpen(false);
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
        {display.map((message) => (
          <p key={message.id} className={message.role === "user" ? styles.user : styles.assistant}>
            {message.text}
          </p>
        ))}
        {pendingText !== null && (
          <>
            <p className={styles.user}>{pendingText}</p>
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
        <Composer value={draft} onChange={setDraft} onSend={() => send(draft)} disabled={pendingText !== null} />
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
