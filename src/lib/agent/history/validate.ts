import { ApiError } from "@/lib/http/errors";
import {
  MAX_HISTORY_CONTENT_CHARS,
  MAX_HISTORY_MESSAGES,
  MAX_USER_MESSAGE_CHARS,
  PHOTO_MAX_DATA_URL_CHARS,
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
      // A history message's content must be a STRING; an array (image parts) is refused, not parsed.
      // The device never stores images (spec §6.1: the marker replaces the photo after its turn), so
      // an image in the history can only be tampering, and accepting it would let one request carry
      // up to MAX_HISTORY_MESSAGES images past the one-photo-per-message rule (decision A6).
      // boundedString throws on any non-string, so this is the explicit, documented refusal.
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

/** The one photo of a turn, as the wire carries it. */
export interface TurnImage {
  dataUrl: string;
}

/** 400: the image is not a JPEG data URL (or is not shaped like one). */
export const INVALID_PHOTO_MESSAGE = "Foto ungültig";
/** 413: the image exceeds PHOTO_MAX_DATA_URL_CHARS. */
export const PHOTO_TOO_LARGE_MESSAGE = "Foto zu groß";

/** The only data-URL form the device ever sends: the downscaler always outputs JPEG. */
const JPEG_DATA_URL_PREFIX = "data:image/jpeg;base64,";
/** Standard base64 alphabet with up to two padding characters; non-empty. */
const BASE64_PAYLOAD = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Reads `message.image` of a turn request (Slice 25).
 *
 * Returns undefined when absent (missing or null), throws ApiError 400/413 when malformed. The
 * check order is deliberate: shape, then prefix, then the LENGTH cap, and only then the regex, so
 * no pattern ever runs over a multi-megabyte attacker-controlled string. Extra keys are dropped
 * (the result is rebuilt from `dataUrl` only), the same rebuild-don't-pass-through rule as
 * parseMessage, because the request body is untrusted.
 */
export function parseTurnImage(raw: unknown): TurnImage | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object") throw new ApiError(400, INVALID_PHOTO_MESSAGE);
  const dataUrl = (raw as Record<string, unknown>).dataUrl;
  if (typeof dataUrl !== "string" || !dataUrl.startsWith(JPEG_DATA_URL_PREFIX)) {
    throw new ApiError(400, INVALID_PHOTO_MESSAGE);
  }
  if (dataUrl.length > PHOTO_MAX_DATA_URL_CHARS) throw new ApiError(413, PHOTO_TOO_LARGE_MESSAGE);
  if (!BASE64_PAYLOAD.test(dataUrl.slice(JPEG_DATA_URL_PREFIX.length))) {
    throw new ApiError(400, INVALID_PHOTO_MESSAGE);
  }
  return { dataUrl };
}

/**
 * Validates one turn's request body:
 * `{ history: ChatMessage[], message: { text: string, image?: { dataUrl } } }`.
 *
 * Throws ApiError(400) with a German sentence. Returns the trimmed text, a rebuilt history and the
 * photo when there is one. A photo alone is a message (the text may be empty then).
 */
export function parseTurnRequest(body: unknown): { history: ChatMessage[]; text: string; image?: TurnImage } {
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
  const fields = typeof message === "object" && message !== null ? (message as Record<string, unknown>) : undefined;
  const rawText = fields?.text;
  const text = typeof rawText === "string" ? rawText.trim() : "";
  const image = parseTurnImage(fields?.image);
  if (!text && !image) throw new ApiError(400, "Nachricht darf nicht leer sein");
  if (text.length > MAX_USER_MESSAGE_CHARS) {
    throw new ApiError(400, `Nachricht darf höchstens ${MAX_USER_MESSAGE_CHARS} Zeichen lang sein`);
  }

  // `image` is spread only when present so a text-only request yields exactly the old shape.
  return image ? { history, text, image } : { history, text };
}
