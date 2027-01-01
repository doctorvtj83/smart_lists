import { HISTORY_TTL_HOURS, MAX_DISPLAY_MESSAGES } from "../config";
import type { ChatMessage } from "../llm/types";
import { sanitizeCards, type StoredCard } from "../proposals/cardState";

/**
 * The conversation's home: the DEVICE, not the server (spec decisions A3, A4; §6.1).
 *
 * No server-side storage means nothing to secure, migrate or delete on the server — the assistant's
 * "memory" is the project data it reads fresh every turn. The device keeps the conversation for
 * HISTORY_TTL_HOURS without activity, so returning after an app switch (even after iOS evicted the
 * PWA) restores the chat.
 *
 * Every function takes the Storage as a parameter (dependency injection) and swallows storage
 * errors: Safari's private mode, a full quota or a disabled storage must cost the user only the
 * persistence, never the chat itself (plan Review Focus 4). The module has no browser globals at
 * import time, so it is safe to import from server code too.
 */

/**
 * Versioned prefix: a future shape change can bump v1 and simply ignore the old entries.
 *
 * Slice 24 added the OPTIONAL `cards` field to a bubble WITHOUT a bump (plan decision 8): entries
 * written by Slice 23 simply have no `cards`, and `loadConversation` cleans malformed cards, so
 * old and new entries coexist and nobody loses a chat to a version change.
 */
export const AGENT_STORAGE_PREFIX = "smartlists.agent.v1.";

/** One chat bubble. */
export interface DisplayMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** Proposal cards the assistant attached to this bubble, with the user's edits and outcome (Slice 24). */
  cards?: StoredCard[];
}

/**
 * What the device stores per user and project.
 *
 * `display` and `history` are separate on purpose: `history` is what the MODEL sees and gets
 * trimmed and markered to save tokens, while the bubbles the user already read must not vanish
 * from the screen when that happens.
 */
export interface StoredConversation {
  /** Last activity, ms since epoch — the TTL counts from here. */
  savedAt: number;
  display: DisplayMessage[];
  history: ChatMessage[];
  /** A message sent but not yet answered (§6.1): restored with „Erneut senden" after a reload. */
  pending: { text: string } | null;
}

/** One key per user AND project: two people sharing a device never see each other's chat. */
export function agentStorageKey(userId: string, projectId: string): string {
  return `${AGENT_STORAGE_PREFIX}${userId}.${projectId}`;
}

/**
 * The browser's localStorage, or null when there is none (server render) or touching it throws
 * (some private modes throw on mere access).
 */
export function getDeviceStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Shape check of a parsed entry. Deliberately shallow: the server validates the history itself. */
function isStoredConversation(value: unknown): value is StoredConversation {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.savedAt === "number" &&
    Array.isArray(v.display) &&
    Array.isArray(v.history) &&
    (v.pending === null || (typeof v.pending === "object" && typeof (v.pending as Record<string, unknown>).text === "string"))
  );
}

/**
 * Reads the conversation, or null. An expired, unparsable or wrongly shaped entry is REMOVED, so
 * it cannot linger on the device past its TTL.
 */
export function loadConversation(storage: Storage | null, key: string, now: number): StoredConversation | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (!isStoredConversation(parsed) || now - parsed.savedAt > HISTORY_TTL_HOURS * 3_600_000) {
      storage.removeItem(key);
      return null;
    }
    // Clean each bubble's cards: the stored JSON is untrusted, and one malformed card must cost
    // only itself — never the bubble, never the conversation (sanitizeCards drops it silently).
    return {
      ...parsed,
      display: parsed.display.map((message: DisplayMessage) => {
        // A non-object entry (damaged write) is passed through untouched rather than thrown on.
        if (typeof message !== "object" || message === null) return message;
        const { cards: rawCards, ...rest } = message;
        const cards = sanitizeCards(rawCards);
        return cards ? { ...rest, cards } : rest;
      }),
    };
  } catch {
    return null;
  }
}

/** Writes the conversation stamped with `now`, keeping only the newest MAX_DISPLAY_MESSAGES bubbles. */
export function saveConversation(
  storage: Storage | null,
  key: string,
  conversation: Omit<StoredConversation, "savedAt">,
  now: number,
): void {
  if (!storage) return;
  const stored: StoredConversation = {
    ...conversation,
    display: conversation.display.slice(-MAX_DISPLAY_MESSAGES),
    savedAt: now,
  };
  try {
    storage.setItem(key, JSON.stringify(stored));
  } catch {
    // Quota exceeded or storage disabled: the chat keeps working in memory (Review Focus 4).
  }
}

/** Discards one conversation (*Neuer Chat*). */
export function clearConversation(storage: Storage | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // Nothing more we can do; the TTL will catch it.
  }
}

/** Discards every conversation of every user on this device (sign-out, decision A4). */
export function clearAllConversations(storage: Storage | null): void {
  if (!storage) return;
  try {
    // Collect first, then remove: removing while iterating by index would skip keys.
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(AGENT_STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Storage unavailable: there is nothing stored to discard.
  }
}
