import type { ChatMessage } from "../llm/types";

/**
 * History shaping between turns (spec §6.2, §6.3): the two levers that keep a long conversation
 * cheap without breaking the provider's prompt cache.
 *
 * All functions are pure and return new arrays, so the loop's in-turn messages (which the model has
 * already seen in full) are never changed behind its back.
 */

/**
 * Splits a history into turns. A turn starts at each user message and runs up to the next one, so
 * a turn always contains its tool calls TOGETHER with their results — the unit that trimming may
 * drop without ever breaking the call/result pairing.
 */
export function splitTurns(history: ChatMessage[]): ChatMessage[][] {
  const turns: ChatMessage[][] = [];
  for (const message of history) {
    if (message.role === "user" || turns.length === 0) turns.push([]);
    turns[turns.length - 1].push(message);
  }
  return turns;
}

/**
 * The text that replaces a large tool result: what was read, plus the instruction that explains the
 * marker to the model. If a later question needs the data, the model calls the tool again — a cheap
 * DB read that also returns FRESHER data than the stored copy would have.
 */
export function formatMarker(toolName: string, summary: string): string {
  return `[${toolName}: ${summary} — bei Bedarf erneut abrufen]`;
}

/**
 * Replaces large tool results by their markers (spec §6.2 lever 2).
 *
 * Only results above `threshold` characters are replaced: small ones stay verbatim, because they
 * cost little and keep the history cacheable as it was sent. The loop applies this at the END of a
 * turn, so within the turn the model always worked with the full data.
 */
export function applyMarkers(messages: ChatMessage[], markers: Map<string, string>, threshold: number): ChatMessage[] {
  return messages.map((message) => {
    if (message.role !== "tool") return message;
    const marker = markers.get(message.toolCallId);
    return marker !== undefined && message.content.length > threshold ? { ...message, content: marker } : message;
  });
}

/**
 * Keeps the history within the token budget (spec §6.3).
 *
 * Measured, not estimated: the decision uses the provider's own `promptTokens` of the turn's last
 * call. Dropping happens in a CHUNK — the oldest half of the turns at once — instead of one turn per
 * call: every drop changes the start of the request and so invalidates the cached prefix, and doing
 * that once per budget overflow is far cheaper than doing it on every turn.
 *
 * Under budget the input array itself is returned, so the next request's prefix is byte-identical.
 */
export function trimHistory(history: ChatMessage[], lastPromptTokens: number, budget: number): ChatMessage[] {
  if (lastPromptTokens <= budget) return history;
  const turns = splitTurns(history);
  // At least one turn goes, never the newest: the user must still see what they just asked about.
  const drop = Math.min(Math.max(1, Math.floor(turns.length / 2)), turns.length - 1);
  return turns.slice(drop).flat();
}
