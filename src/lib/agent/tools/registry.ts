import { ApiError } from "@/lib/http/errors";
import { requireMembership } from "@/lib/projects/guard";
import type { Proposal } from "../proposals/types";
import type { ToolCall, ToolDefinition } from "../llm/types";
import { getCatalogTool, searchCatalogTool } from "./catalog";
import { getListTool } from "./list";
import { projectOverviewTool } from "./projectOverview";
import { getRecipeTool, getRecipesTool } from "./recipes";
import { recentListsTool } from "./recentLists";
import { proposeAddEntriesTool } from "./proposeAddEntries";
import { proposeCatalogChangesTool } from "./proposeCatalogChanges";
import { proposeFavoritesTool } from "./proposeFavorites";
import { proposeNewListTool } from "./proposeNewList";
import { proposeRecipeTool } from "./proposeRecipe";
import { suggestionsTool } from "./suggestions";
import { ToolArgumentError, type AgentTool, type ToolContext } from "./types";

/**
 * Every read tool, in a FIXED order.
 *
 * The order matters for cost, not correctness: the tool definitions are part of the request prefix
 * that providers cache (spec §6.2), so they must serialise identically on every turn of every user.
 * A Map or an object keyed by name would also be stable, but an explicit array makes the order a
 * visible decision rather than an accident of insertion.
 */
// The `as AgentTool` widening is the one place where each tool's precise argument/result types are
// erased: the dispatcher handles them generically (parse → run → stringify).
export const ALL_TOOLS: AgentTool[] = [
  projectOverviewTool,
  recentListsTool,
  suggestionsTool,
  searchCatalogTool,
  getCatalogTool,
  getListTool,
  getRecipesTool,
  getRecipeTool,
  // Slice 24 proposal tools are APPENDED, never inserted: the eight definitions above keep their
  // byte positions, so the provider's cached request prefix stays valid (spec §6.2). They write
  // nothing (A2) — every write goes through POST /agent/apply.
  proposeNewListTool,
  proposeAddEntriesTool,
  proposeRecipeTool,
  proposeCatalogChangesTool,
  // Slice 28: appended LAST again, so every earlier definition keeps its byte position (cache prefix).
  // Available with recipes on AND off: favorites do not depend on the recipe feature.
  proposeFavoritesTool,
] as AgentTool[];

/** The tools the model may use in this project: the recipe tools only while recipes are on. */
export function availableTools(opts: { recipesEnabled: boolean }): AgentTool[] {
  return ALL_TOOLS.filter((tool) => !tool.requiresRecipes || opts.recipesEnabled);
}

/** The definitions sent to the model, in the fixed order. */
export function toolDefinitions(opts: { recipesEnabled: boolean }): ToolDefinition[] {
  return availableTools(opts).map((tool) => tool.definition);
}

/** One executed tool call, ready to be appended to the conversation as a `tool` message. */
export interface ToolOutcome {
  toolCallId: string;
  name: string;
  /** The JSON result, or `{"error": "…"}` when the call could not be answered. */
  content: string;
  /** The tool's marker summary for a successful result; null for an error (never markered). */
  summary: string | null;
  /** The card a proposal tool produced (client-bound), or null for read tools and errors. */
  proposal: Proposal | null;
}

/** An error the model can read and react to. */
function errorOutcome(call: ToolCall, message: string): ToolOutcome {
  return { toolCallId: call.id, name: call.name, content: JSON.stringify({ error: message }), summary: null, proposal: null };
}

/**
 * Runs one tool call the model asked for — the single gate every call passes.
 *
 * Errors split in two on purpose:
 * - Anything the MODEL got wrong (bad JSON, unknown tool, invalid arguments) or the DOMAIN refused
 *   (an ApiError such as „Liste nicht gefunden") becomes a tool result, so the model can correct
 *   itself (spec §2.4 point 4). These are expected, not bugs.
 * - A revoked membership aborts the whole turn (404 to the client), and a genuinely unexpected error
 *   is rethrown so it surfaces as a 500 and gets logged.
 */
export async function runToolCall(ctx: ToolContext, call: ToolCall): Promise<ToolOutcome> {
  // Membership is re-checked before EVERY call, outside the error mapping: a turn can run for a
  // while, and a member removed meanwhile must not keep reading (spec §3 "a membership check").
  await requireMembership(ctx.db, ctx.projectId, ctx.userId);

  let raw: unknown;
  try {
    // Some models send "" for a tool without parameters.
    raw = call.arguments.trim() ? JSON.parse(call.arguments) : {};
  } catch {
    return errorOutcome(call, "arguments are not valid JSON");
  }

  // Lookup among the AVAILABLE tools only: a recipe tool called while recipes are off is as unknown
  // as an invented one.
  const tool = availableTools(ctx).find((candidate) => candidate.definition.name === call.name);
  if (!tool) return errorOutcome(call, `unknown tool: ${call.name}`);

  try {
    const result = await tool.run(ctx, tool.parseArgs(raw));
    // Proposal tools: the model gets only the compact `modelResult`; the card (with all its ids)
    // travels to the client through `proposal` and never enters the conversation.
    const split = tool.toProposal?.(result);
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify(split ? split.modelResult : result),
      summary: tool.marker(result),
      proposal: split ? split.proposal : null,
    };
  } catch (error) {
    if (error instanceof ToolArgumentError || error instanceof ApiError) {
      return errorOutcome(call, error.message);
    }
    throw error;
  }
}
