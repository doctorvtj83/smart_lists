import type { PrismaClient } from "@prisma/client";
import { ApiError } from "@/lib/http/errors";
import { requireMembership } from "@/lib/projects/guard";
import { MAX_REQUEST_BYTES } from "./config";
import { parseTurnRequest } from "./history/validate";
import { LlmUnavailableError, type ChatMessage, type Llm } from "./llm/types";
import { formatCardEventsNote, parseCardEvents } from "./proposals/events";
import type { Proposal } from "./proposals/types";
import { emptyTurnUsage, runTurn } from "./loop";
import { logTurnUsage } from "./usageLog";

/** The banner text when the provider is down or timed out (spec §7, error cases). */
export const AGENT_UNAVAILABLE_MESSAGE = "Assistent gerade nicht erreichbar";

/** What the route injects: the db, the model, and the caller from the SESSION. */
export interface AgentTurnDeps {
  db: PrismaClient;
  llm: Llm;
  /** Always from the session (requireUserId), never from the body. */
  userId: string;
  now?: () => Date;
  log?: (line: string) => void;
}

/**
 * One chat turn for `POST /api/projects/[projectId]/agent` — the route's whole logic, kept out of
 * the route file so it is testable with FakeLlm and the test DB (the route stays a thin adapter).
 *
 * Order matters: the cheap checks of the untrusted body (size, JSON, shape) run before the DB read,
 * and membership is checked before the model is called, so a non-member costs no tokens.
 */
export async function handleAgentTurn(
  deps: AgentTurnDeps,
  projectId: string,
  rawBody: string,
): Promise<{ reply: string; proposals: Proposal[]; history: ChatMessage[] }> {
  // Bytes, not characters: the limit protects the server's memory, and „ä" is two bytes.
  if (Buffer.byteLength(rawBody) > MAX_REQUEST_BYTES) throw new ApiError(413, "Nachricht zu groß");

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new ApiError(400, "Ungültige Anfrage");
  }
  const { history, text, image } = parseTurnRequest(body);
  // Card outcomes the device reports (validate.ts stays untouched; same 400 for malformed input).
  const cardEvents = parseCardEvents(body);

  await requireMembership(deps.db, projectId, deps.userId);
  // Narrow select: the turn needs one flag (recipe tools on/off), read live on every turn so a
  // settings change applies to the very next message.
  const project = await deps.db.project.findUnique({ where: { id: projectId }, select: { recipesEnabled: true } });
  if (!project) throw new ApiError(404, "Projekt nicht gefunden");

  const now = deps.now ?? (() => new Date());
  const started = now();
  // Shared fields of both log lines below.
  const logBase = { projectId };

  // Caller-owned accumulator: a rejected loop cannot return its partial counts, but can update these.
  const usage = emptyTurnUsage();
  try {
    const result = await runTurn({
      llm: deps.llm,
      ctx: { db: deps.db, projectId, userId: deps.userId, recipesEnabled: project.recipesEnabled, now: started },
      history,
      text,
      note: formatCardEventsNote(cardEvents),
      // The photo (Slice 25) goes to the model for this turn only; the log lines carry counts, never content.
      image,
      usage,
    });
    logTurnUsage(
      {
        ...logBase,
        outcome: result.hitRoundLimit ? "round_limit" : result.truncated ? "truncated" : "ok",
        rounds: result.usage.rounds,
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        cachedTokens: result.usage.cachedTokens,
        durationMs: now().getTime() - started.getTime(),
      },
      deps.log,
    );
    return { reply: result.reply, proposals: result.proposals, history: result.history };
  } catch (error) {
    // Successful rounds were already charged even when a later provider call or tool fails.
    // Log those partial counts once for every loop failure; validation before the loop stays unlogged.
    logTurnUsage(
      {
        ...logBase,
        outcome: error instanceof LlmUnavailableError ? "unavailable" : "error",
        rounds: usage.rounds,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        cachedTokens: usage.cachedTokens,
        durationMs: now().getTime() - started.getTime(),
      },
      deps.log,
    );
    if (error instanceof LlmUnavailableError) throw new ApiError(502, AGENT_UNAVAILABLE_MESSAGE);
    throw error;
  }
}
