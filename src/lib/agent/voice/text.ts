import { MAX_USER_MESSAGE_CHARS } from "../config";

/**
 * Appends a dictated transcript to the composer draft.
 *
 * Why it exists: dictation must add to what the user already typed, not replace it, and the
 * result must stay a valid message. The textarea's `maxLength` does NOT limit programmatic values,
 * so this function caps the text itself (`max`, default MAX_USER_MESSAGE_CHARS) and the server
 * never sees an over-long message produced by voice.
 *
 * Rules: the transcript is trimmed and its inner whitespace collapsed to single spaces (speech
 * engines may return newlines); an empty transcript leaves the draft untouched; a separating space
 * is added only when the draft is non-blank and does not already end in whitespace.
 */
export function appendTranscript(
  draft: string,
  transcript: string,
  max: number = MAX_USER_MESSAGE_CHARS,
): string {
  // `\s+` -> one space, then trim: normalises "  zwei\n  Packungen " to "zwei Packungen".
  const clean = transcript.replace(/\s+/g, " ").trim();
  // Nothing was said: return the draft as-is (not even capped, it is the user's own text).
  if (!clean) return draft;
  // A blank draft counts as empty, so dictation into an empty field starts without a leading space.
  const base = draft.trim() === "" ? "" : draft;
  // Only insert a separator when the draft does not already end in whitespace (no double space).
  const separator = base === "" || /\s$/.test(base) ? "" : " ";
  return (base + separator + clean).slice(0, max);
}
