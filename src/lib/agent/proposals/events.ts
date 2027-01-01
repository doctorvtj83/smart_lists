import { ApiError } from "@/lib/http/errors";
import { isUuid } from "@/lib/validate";
import { MAX_CARD_EVENTS, MAX_CARD_EVENT_TITLE_CHARS } from "../config";
import { INVALID_HISTORY_MESSAGE } from "../history/validate";
import type { CardEvent, CardEventOutcome } from "./types";

/**
 * Card events: what the user did with earlier proposal cards (plan decision 2).
 *
 * Why they exist: the model never sees the apply route, so without a report it would not know that
 * a card was applied or discarded and could propose the same discarded correction again. The
 * device attaches the outcomes to its NEXT turn request (`cardEvents`), and the server folds them
 * into a one-line note at the start of the user message.
 *
 * Why this lives in its own module and not in history/validate.ts: that file is the validator of the
 * history, and stays untouched by this slice. The body is untrusted either way, so the same 400
 * (INVALID_HISTORY_MESSAGE) answers a malformed field.
 */

/** A single event is valid only with a uuid, a known status and a string title. */
function parseOne(item: unknown): CardEvent {
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    throw new ApiError(400, INVALID_HISTORY_MESSAGE);
  }
  const { proposalId, status, title, outcome } = item as Record<string, unknown>;
  if (typeof proposalId !== "string" || !isUuid(proposalId)) throw new ApiError(400, INVALID_HISTORY_MESSAGE);
  if (status !== "applied" && status !== "discarded") throw new ApiError(400, INVALID_HISTORY_MESSAGE);
  if (typeof title !== "string") throw new ApiError(400, INVALID_HISTORY_MESSAGE);
  const event: CardEvent = { proposalId, status, title: sanitizeTitle(title) };
  // Optional and lenient: old clients omit it, and a malformed one is dropped rather than failing
  // the whole turn (the note is then just the older, shorter form).
  const parsed = status === "applied" ? parseOutcome(outcome) : null;
  if (parsed) event.outcome = parsed;
  return event;
}

/** Reads the optional `outcome` of an applied card; null when absent or not well-formed. */
function parseOutcome(raw: unknown): CardEventOutcome | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { phrase, name, id } = raw as Record<string, unknown>;
  if (typeof phrase !== "string" || typeof name !== "string" || typeof id !== "string" || !isUuid(id)) return null;
  // Same sanitising as the title: all three land inside the bracketed note the model reads.
  const cleanName = sanitizeTitle(name);
  const cleanPhrase = sanitizeTitle(phrase);
  if (!cleanName || !cleanPhrase) return null;
  return { phrase: cleanPhrase, name: cleanName, id };
}

/**
 * Makes a client-supplied title safe to embed in the bracketed note.
 *
 * Why: the title lands INSIDE the user message the model reads. A newline or a `]` would let it
 * break out of the `[Karten: …]` note and imitate other text, so both are removed; the cap bounds
 * the size (a card title is short by construction).
 */
function sanitizeTitle(title: string): string {
  return title
    // Every run of Unicode whitespace (incl. NEL, NBSP), control characters and the line/paragraph
    // separators U+2028/U+2029 becomes ONE space: \r\n alone misses those, and many renderers and
    // tokenisers treat them as line breaks, which would split the one-line note.
    .replace(/[\p{White_Space}\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/[[\]]/g, "")
    .trim()
    .slice(0, MAX_CARD_EVENT_TITLE_CHARS);
}

/**
 * Reads `body.cardEvents`. Absent → `[]` (first turns, old clients). Anything malformed → 400.
 * Separate from parseTurnRequest so that the history validator stays untouched.
 */
export function parseCardEvents(body: unknown): CardEvent[] {
  const raw = typeof body === "object" && body !== null ? (body as Record<string, unknown>).cardEvents : undefined;
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_CARD_EVENTS) throw new ApiError(400, INVALID_HISTORY_MESSAGE);
  return raw.map(parseOne);
}

/**
 * Renders the events as the note prepended to the user message, or null when there are none.
 * Format: `[Karten: „{title}" ({proposalId}) übernommen als Liste „{name}" ({listId}); „{title}" ({proposalId}) verworfen]`
 * (the „als Liste …“ part only when the applied card's outcome is known).
 */
export function formatCardEventsNote(events: CardEvent[]): string | null {
  if (events.length === 0) return null;
  const parts = events.map((event) => {
    const head = `„${event.title}" (${event.proposalId}) ${event.status === "applied" ? "übernommen" : "verworfen"}`;
    // The historical title stays; the persisted outcome is appended as the authoritative part.
    return event.outcome ? `${head} ${event.outcome.phrase} „${event.outcome.name}" (${event.outcome.id})` : head;
  });
  return `[Karten: ${parts.join("; ")}]`;
}
