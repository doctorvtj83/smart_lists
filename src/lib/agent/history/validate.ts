import { ApiError } from "@/lib/http/errors";
import {
  MAX_HISTORY_CONTENT_CHARS,
  MAX_HISTORY_MESSAGES,
  MAX_USER_MESSAGE_CHARS,
} from "../config";
import type { ChatMessage, ToolCall } from "../llm/types";

/**
 * The one sentence for every history problem. It tells the user the way out, because resending the
 * same broken history would fail the same way forever (plan Review Focus 1).
 */
export const INVALID_HISTORY_MESSAGE = "Verlauf ungültig — bitte einen neuen Chat beginnen.";

/** Internal signal for "this history is malformed"; mapped to the 400 above at the end. */
class InvalidHistory extends Error {}

/** A string of bounded length, or the InvalidHistory signal. */
function boundedString(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_HISTORY_CONTENT_CHARS) throw new InvalidHistory();
  return value;
}

/** Rebuilds one tool call from known fields only. */
function parseToolCall(raw: unknown): ToolCall {
  if (typeof raw !== "object" || raw === null) throw new InvalidHistory();
  const call = raw as Record<string, unknown>;
  return { id: boundedString(call.id), name: boundedString(call.name), arguments: boundedString(call.arguments) };
}

/**
 * Rebuilds one message from known fields only.
 *
 * Rebuilding rather than passing through is the point: the history comes from the DEVICE, so it is
 * untrusted input. Whatever extra keys it carries (a tampered localStorage, an older app version)
 * never reach the provider.
 */
function parseMessage(raw: unknown): ChatMessage {
  if (typeof raw !== "object" || raw === null) throw new InvalidHistory();
  const message = raw as Record<string, unknown>;
  switch (message.role) {
    case "user":
      return { role: "user", content: boundedString(message.content) };
    case "tool":
      return { role: "tool", toolCallId: boundedString(message.toolCallId), content: boundedString(message.content) };
    case "assistant": {
      const toolCalls = message.toolCalls === undefined ? [] : message.toolCalls;
      if (!Array.isArray(toolCalls)) throw new InvalidHistory();
      const calls = toolCalls.map(parseToolCall);
      // Null content is legal only for a message that consists of tool calls.
      const content = message.content === null && calls.length > 0 ? null : boundedString(message.content);
      return calls.length ? { role: "assistant", content, toolCalls: calls } : { role: "assistant", content };
    }
    default:
      throw new InvalidHistory();
  }
}

/**
 * Checks the conversation's STRUCTURE, which providers enforce strictly: every assistant tool call
 * must be answered by exactly one tool message, directly after it, and a tool message may appear
 * nowhere else. A history that breaks this would be rejected by the provider with an opaque error,
 * so it is refused here with a sentence the user can act on.
 */
function assertWellFormed(history: ChatMessage[]): void {
  if (history.length > 0 && history[0].role !== "user") throw new InvalidHistory();
  // The call ids still waiting for their result. Non-empty means only tool messages may follow.
  let open = new Set<string>();
  for (const message of history) {
    if (message.role === "tool") {
      // A result must answer an open call; deleting it also catches the same result sent twice.
      if (!open.delete(message.toolCallId)) throw new InvalidHistory();
      continue;
    }
    if (open.size > 0) throw new InvalidHistory();
    if (message.role === "assistant" && message.toolCalls?.length) {
      open = new Set(message.toolCalls.map((call) => call.id));
      // Duplicate ids within one round would make the pairing ambiguous.
      if (open.size !== message.toolCalls.length) throw new InvalidHistory();
    }
  }
  if (open.size > 0) throw new InvalidHistory();
}

/**
 * Validates one turn's request body: `{ history: ChatMessage[], message: { text: string } }`.
 *
 * Throws ApiError(400) with a German sentence. Returns the trimmed text and a rebuilt history.
 */
export function parseTurnRequest(body: unknown): { history: ChatMessage[]; text: string } {
  const request = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;

  let history: ChatMessage[];
  try {
    if (!request || !Array.isArray(request.history) || request.history.length > MAX_HISTORY_MESSAGES) {
      throw new InvalidHistory();
    }
    history = request.history.map(parseMessage);
    assertWellFormed(history);
  } catch (error) {
    if (error instanceof InvalidHistory) throw new ApiError(400, INVALID_HISTORY_MESSAGE);
    throw error;
  }

  const message = request?.message;
  const rawText = typeof message === "object" && message !== null ? (message as Record<string, unknown>).text : undefined;
  const text = typeof rawText === "string" ? rawText.trim() : "";
  if (!text) throw new ApiError(400, "Nachricht darf nicht leer sein");
  if (text.length > MAX_USER_MESSAGE_CHARS) {
    throw new ApiError(400, `Nachricht darf höchstens ${MAX_USER_MESSAGE_CHARS} Zeichen lang sein`);
  }

  return { history, text };
}
