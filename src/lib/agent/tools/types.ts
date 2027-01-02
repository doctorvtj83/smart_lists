import type { PrismaClient } from "@prisma/client";
import type { ToolDefinition } from "../llm/types";
import type { Proposal } from "../proposals/types";

/**
 * What every tool handler gets: the database and the caller's identity.
 *
 * The load-bearing rule (spec §2.4, §7): `projectId` and `userId` come from the SESSION and the
 * URL, never from the model's arguments. A tool argument can name a list or a recipe, but never
 * the project it is read in — that is what makes a manipulated model unable to reach other data.
 */
export interface ToolContext {
  db: PrismaClient;
  projectId: string;
  userId: string;
  /** Whether the recipe tools exist for this project at all (they are hidden when off). */
  recipesEnabled: boolean;
  /** The turn's clock, injectable so "today" in tool results is testable. */
  now: Date;
}

/**
 * The model sent arguments that do not fit the tool's schema.
 *
 * Not an exception in the usual sense: the dispatcher turns it into a tool result, so the model
 * reads the message and corrects itself in the next round (spec §2.4 point 4). The message is
 * therefore written for the model, in English, and names the offending key.
 */
export class ToolArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolArgumentError";
  }
}

/**
 * One read tool: a JSON schema for the model plus a small adapter over existing domain functions.
 *
 * Pattern: adapter. Each tool validates untrusted arguments, calls `src/lib/*` in process (the same
 * functions the server-rendered screens use) and returns a COMPACT result — every byte of it is
 * resent to the model on each later round of the turn (spec §6).
 */
export interface AgentTool<A = unknown, R = unknown> {
  definition: ToolDefinition;
  /** Hidden from the model, and unknown to the dispatcher, while the project has recipes off. */
  requiresRecipes?: boolean;
  /** Validates the JSON-parsed arguments. Throws ToolArgumentError. */
  parseArgs(raw: unknown): A;
  run(ctx: ToolContext, args: A): Promise<R>;
  /** German one-line summary, used when a large result is replaced by a history marker (§6.2). */
  marker(result: R): string;
  /**
   * Proposal tools only (Slice 24): splits the result into what the MODEL reads (`modelResult`, a
   * compact summary without the card's ids) and the card for the CLIENT (`proposal`). Read tools
   * leave it undefined and their whole result goes to the model as before.
   * `proposal` may be null when the tool decided no card is needed (propose_favorites, nothing to do).
   */
  toProposal?(result: R): { modelResult: unknown; proposal: Proposal | null };
}
