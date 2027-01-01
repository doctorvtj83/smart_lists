import {
  HISTORY_TOKEN_BUDGET,
  HISTORY_TRIM_MESSAGES,
  HISTORY_TRIM_BYTES,
  MAX_OUTPUT_TOKENS,
  MAX_TOOL_ROUNDS,
  TOOL_RESULT_MARKER_THRESHOLD,
  TURN_DEADLINE_MS,
} from "./config";
import { applyMarkers, formatMarker, trimHistory } from "./history/shape";
import type { TurnImage } from "./history/validate";
import type { ChatMessage, Llm, ToolCall } from "./llm/types";
import { photoUserContent, stripPhotoParts } from "./photo/turnPhoto";
import type { Proposal } from "./proposals/types";
import { SYSTEM_PROMPT } from "./prompt";
import { runToolCall, toolDefinitions, type ToolOutcome } from "./tools/registry";
import type { ToolContext } from "./tools/types";

/**
 * The fixed answer when a turn needs more than MAX_TOOL_ROUNDS model calls (spec §2.4 point 3) — or
 * runs past TURN_DEADLINE_MS: to the user both mean "too much at once".
 */
export const ROUND_LIMIT_REPLY = "Das war zu viel auf einmal — versuch es in kleineren Schritten.";
/** The fixed answer when the model returns neither text nor tool calls. */
export const EMPTY_REPLY = "Dazu habe ich gerade keine Antwort — formuliere es bitte anders.";
/**
 * The fixed answer when the model's answer was cut at MAX_OUTPUT_TOKENS before any text (owner UAT
 * 2027-01-01). It names the real cause — size — and offers a smaller step (the first 5 cases), instead of EMPTY_REPLY's
 * „formuliere es bitte anders", which sent the user rewording a question that was fine.
 */
export const TRUNCATED_REPLY = "Das war zu umfangreich für eine Antwort — gehen wir in kleinen Schritten vor: Bitte mich zuerst um die ersten 5 Fälle.";
/** Appended to a partial answer that was cut at MAX_OUTPUT_TOKENS, so a cut-off list is not read as complete. */
export const TRUNCATED_NOTE = "\n\n(Antwort gekürzt — frag gezielter nach, wenn etwas fehlt.)";

/** Token counts of one turn, summed over its model calls (they feed the usage log, spec §7). */
export interface TurnUsage {
  /** Model calls made in this turn. */
  rounds: number;
  /** promptTokens of the LAST call: the measured context size that decides trimming (§6.3). */
  lastPromptTokens: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
}

/** Creates fresh counters so the caller can retain successful rounds even when a later step throws. */
export function emptyTurnUsage(): TurnUsage {
  return { rounds: 0, lastPromptTokens: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0 };
}

/**
 * Builds the user message of a turn — the ONE place where that message is shaped.
 *
 * The optional `note` (the card-event note, see proposals/events.ts) goes in front of the typed
 * text, separated by a blank line, so the model reads what happened to earlier cards before the new
 * request. With an `image` (Slice 25) the content becomes a part array: the combined text (the note
 * stays in the TEXT part) and the image. That array form lives only in this turn's `messages`;
 * stripPhotoParts replaces it by a marker before the history is returned.
 */
export function buildUserMessage(text: string, note: string | null, image?: TurnImage): ChatMessage {
  // `text ? … : note` matters only for a photo-only message with a card-event note: it must not end
  // in a blank line. Without an image `text` is never empty (parseTurnRequest), so this is
  // byte-identical to the old behaviour.
  const combined = note ? (text ? `${note}\n\n${text}` : note) : text;
  return { role: "user", content: image ? photoUserContent(combined, image) : combined };
}

/**
 * Stable JSON: object keys sorted recursively, so two argument objects that differ only in key
 * order serialise identically. Arrays keep their order (a different order is a different request).
 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * The identity of a proposal tool call: canonical tool name + canonical arguments. The generated
 * uuids (card id, list id, line ids) are minted INSIDE the tool, so they are not part of the args
 * and cannot make two identical calls look different. Null for non-proposal tools (reads are
 * cheap and idempotent; they are never deduped). Unparseable args fall back to the raw text.
 */
function proposalKey(call: ToolCall): string | null {
  if (!call.name.startsWith("propose_")) return null;
  let args: string;
  try {
    args = canonicalJson(JSON.parse(call.arguments));
  } catch {
    args = call.arguments;
  }
  return `${call.name}:${args}`;
}

/** What one turn produces. */
export interface TurnResult {
  reply: string;
  /** The shaped history (markers applied, trimmed) for the device to store and send back. */
  history: ChatMessage[];
  usage: TurnUsage;
  hitRoundLimit: boolean;
  /** The cards proposed in this turn, in call order (also on the round-limit/deadline path). */
  proposals: Proposal[];
  /** The final answer was cut at MAX_OUTPUT_TOKENS; logged as its own outcome to calibrate the budget. */
  truncated: boolean;
}

/**
 * Runs one chat turn: the tool-calling loop (spec §2.4).
 *
 * Each round sends the whole conversation, lets the model call tools, runs them, and appends the
 * results — until the model answers in text or MAX_TOOL_ROUNDS model calls have been made. Invalid
 * tool calls are not exceptions: runToolCall returns them as error results, which the model reads in
 * the next round and corrects (they count toward the limit).
 *
 * `runTool` is a dependency-injection seam for tests (parallelism, error feedback); production uses
 * runToolCall. `clock` is the same kind of seam for the turn deadline; production uses Date.now. LlmUnavailableError and ApiError (revoked membership) propagate to the route.
 */
export async function runTurn(input: {
  llm: Llm;
  ctx: ToolContext;
  history: ChatMessage[];
  text: string;
  /** Card-event note for the user message (null/absent: none). */
  note?: string | null;
  /** The turn's photo (Slice 25); sent on every round of THIS turn only. */
  image?: TurnImage;
  runTool?: (ctx: ToolContext, call: ToolCall) => Promise<ToolOutcome>;
  clock?: () => number;
  /** Caller-owned accumulator: updated in place so partial usage survives thrown errors. */
  usage?: TurnUsage;
}): Promise<TurnResult> {
  const { llm, ctx, text } = input;
  const runTool = input.runTool ?? runToolCall;
  const clock = input.clock ?? Date.now;
  // Read once at the start; every later round compares against it (TURN_DEADLINE_MS).
  const startedAt = clock();
  // Append-only: the history from the device goes first, unchanged, so the request prefix matches
  // the previous turn's and the provider can serve it from its cache (spec §6.2).
  const messages: ChatMessage[] = [...input.history, buildUserMessage(text, input.note ?? null, input.image)];
  // Computed once per turn: the definitions are identical for every round anyway.
  const tools = toolDefinitions(ctx);
  // Marker text per tool-call id, collected along the way and applied after the turn.
  const markers = new Map<string, string>();
  const usage = input.usage ?? emptyTurnUsage();
  // Cards produced by proposal tools, collected in call order across all rounds.
  const proposals: Proposal[] = [];
  // Proposal calls already started in THIS turn, by proposalKey. The PROMISE is stored (not the
  // outcome) so that identical calls of one parallel round share a single execution.
  //
  // Why dedupe at all (owner UAT): the model sometimes issues the same propose_add_entries twice for
  // one message. Each execution mints its own card, and applying BOTH would write the entries twice:
  // operations.ts merges compatible quantified entries (same article and unit), so the second apply
  // ADDS its quantities to the first's rows and "2 l Milch" silently becomes "4 l Milch".
  const started = new Map<string, Promise<ToolOutcome>>();
  /** Runs a tool call; a repeated proposal call reuses the first one's outcome and emits no card. */
  const runOnce = async (call: ToolCall): Promise<ToolOutcome> => {
    const key = proposalKey(call);
    if (key === null) return runTool(ctx, call);
    const first = started.get(key);
    if (first === undefined) {
      const run = runTool(ctx, call);
      started.set(key, run);
      return run;
    }
    // Answer THIS call id (the history needs every call answered) with the first result's content,
    // but without the proposal: the card already exists.
    const outcome = await first;
    return { ...outcome, toolCallId: call.id, proposal: null };
  };

  let reply: string | null = null;
  let truncated = false;
  while (usage.rounds < MAX_TOOL_ROUNDS) {
    const response = await llm.complete({ system: SYSTEM_PROMPT, messages, tools, maxTokens: MAX_OUTPUT_TOKENS });
    usage.rounds += 1;
    usage.lastPromptTokens = response.usage.promptTokens;
    usage.promptTokens += response.usage.promptTokens;
    usage.completionTokens += response.usage.completionTokens;
    usage.cachedTokens += response.usage.cachedTokens;

    if (response.toolCalls.length === 0) {
      if (response.truncated) {
        // Cut at max_tokens: keep what was written (marked as shortened), or say it was too much.
        truncated = true;
        reply = response.text ? `${response.text}${TRUNCATED_NOTE}` : TRUNCATED_REPLY;
      } else {
        reply = response.text ?? EMPTY_REPLY;
      }
      break;
    }
    // A cut that lands inside a tool call leaves its arguments as broken JSON: runToolCall turns that
    // into an error result like any other invalid call, and the model retries in the next round.

    messages.push({ role: "assistant", content: response.text, toolCalls: response.toolCalls });
    // All calls of one round run in parallel (spec §2.4 point 2): they are independent reads, and
    // the user waits for the slowest one instead of the sum. Promise.all keeps the results in CALL
    // order, which is the order the tool messages must follow.
    const outcomes = await Promise.all(response.toolCalls.map(runOnce));
    for (const outcome of outcomes) {
      messages.push({ role: "tool", toolCallId: outcome.toolCallId, content: outcome.content });
      if (outcome.proposal) proposals.push(outcome.proposal);
      if (outcome.summary !== null) markers.set(outcome.toolCallId, formatMarker(outcome.name, outcome.summary));
    }
    // Checked only between rounds, after the tool results are in: the history stays well-formed
    // (every call answered), and the fixed reply below closes the turn like the round limit does.
    if (clock() - startedAt >= TURN_DEADLINE_MS) break;
  }

  const hitRoundLimit = reply === null;
  const finalReply = reply ?? ROUND_LIMIT_REPLY;
  // The fixed reply goes into the history too, so the stored conversation ends with an answer and
  // passes parseTurnRequest on the next turn.
  messages.push({ role: "assistant", content: finalReply });

  // Shape AFTER the turn: the photo becomes its text marker FIRST (stripPhotoParts), so both the
  // marker pass and trimHistory's byte measure see the string-only history and the returned history
  // never carries an image (Slice 25). Then markers (they shrink this turn's large results), then
  // trimming by the measured size of the last call.
  const history = trimHistory(
    applyMarkers(stripPhotoParts(messages), markers, TOOL_RESULT_MARKER_THRESHOLD),
    usage.lastPromptTokens,
    { tokenBudget: HISTORY_TOKEN_BUDGET, maxMessages: HISTORY_TRIM_MESSAGES, maxBytes: HISTORY_TRIM_BYTES },
  );
  return { reply: finalReply, history, usage, hitRoundLimit, truncated, proposals };
}
