import type { PrismaClient } from "@prisma/client";
import { ApiError } from "@/lib/http/errors";
import { requireMembership } from "@/lib/projects/guard";
import { MAX_REQUEST_BYTES } from "./config";
import { parseTurnRequest } from "./history/validate";
import { LlmUnavailableError, type ChatMessage, type Llm } from "./llm/types";
import { runTurn } from "./loop";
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
): Promise<{ reply: string; history: ChatMessage[] }> {
  // Bytes, not characters: the limit protects the server's memory, and „ä" is two bytes.
  if (Buffer.byteLength(rawBody) > MAX_REQUEST_BYTES) throw new ApiError(413, "Nachricht zu groß");

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new ApiError(400, "Ungültige Anfrage");
  }
  const { history, text } = parseTurnRequest(body);

  await requireMembership(deps.db, projectId, deps.userId);
  // Narrow select: the turn needs one flag (recipe tools on/off), read live on every turn so a
  // settings change applies to the very next message.
  const project = await deps.db.project.findUnique({ where: { id: projectId }, select: { recipesEnabled: true } });
  if (!project) throw new ApiError(404, "Projekt nicht gefunden");

  const now = deps.now ?? (() => new Date());
  const started = now();
  // Shared fields of both log lines below.
  const logBase = { projectId };

  try {
    const result = await runTurn({
      llm: deps.llm,
      ctx: { db: deps.db, projectId, userId: deps.userId, recipesEnabled: project.recipesEnabled, now: started },
      history,
      text,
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
    return { reply: result.reply, history: result.history };
  } catch (error) {
    if (error instanceof LlmUnavailableError) {
      // The usage of rounds that did succeed is lost with the exception; zeros keep the line honest
      // about what we know, and the outcome alone is what an outage investigation needs.
      logTurnUsage(
        { ...logBase, outcome: "unavailable", rounds: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, durationMs: now().getTime() - started.getTime() },
        deps.log,
      );
      throw new ApiError(502, AGENT_UNAVAILABLE_MESSAGE);
    }
    throw error;
  }
}
