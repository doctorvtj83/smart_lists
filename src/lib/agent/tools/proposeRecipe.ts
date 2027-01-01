import { randomUUID } from "node:crypto";
import { normalizeName } from "@/lib/catalog/normalize";
import { recipeLabels } from "@/lib/recipes/labels";
import { MAX_RECIPE_NAME_LENGTH } from "@/lib/recipes/recipes";
import { ApiError } from "@/lib/http/errors";
import { loadCatalogIndex, resolveLines } from "../proposals/resolve";
import type { Proposal } from "../proposals/types";
import { expectObject, requiredString } from "./args";
import { modelSummary, optionalReplaces, parseLineInputs, proposalMarker } from "./proposeArgs";
import type { ProposalToolResult } from "./proposeNewList";
import type { AgentTool } from "./types";

interface RecipeArgs {
  name: string;
  lines: ReturnType<typeof parseLineInputs>;
  replaces: string | null;
}

/**
 * propose_recipe — proposes a NEW recipe (or „Set“, whatever the project calls it) as a card.
 * Writes nothing. Quantities are per ONE unit of the recipe (A8): a list adds them ×count.
 */
export const proposeRecipeTool: AgentTool<RecipeArgs, ProposalToolResult> = {
  definition: {
    name: "propose_recipe",
    description:
      "Proposes a new recipe with lines as a CARD in the chat that the user confirms with „Übernehmen“. Nothing is written by this call. Quantities are per ONE unit of the recipe (e.g. per single portion set); lists multiply them later. A card holds at most 100 lines; if a recipe has more, say so instead of dropping lines silently.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The recipe's name." },
        lines: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              quantity: { type: "number", description: "A number greater than 0, per one unit of the recipe." },
              unit: { type: "string" },
            },
            required: ["name"],
            additionalProperties: false,
          },
        },
        replacesProposalId: {
          type: "string",
          description: "The proposalId of an earlier card this one replaces, if any.",
        },
      },
      required: ["name", "lines"],
      additionalProperties: false,
    },
  },
  requiresRecipes: true,
  parseArgs(raw) {
    const obj = expectObject(raw);
    return {
      name: requiredString(obj, "name", { maxLength: MAX_RECIPE_NAME_LENGTH }),
      // Recipe lines have no category (the recipe item model has none).
      lines: parseLineInputs(obj, "lines", { withCategory: false, min: 1 }),
      replaces: optionalReplaces(obj),
    };
  },
  async run(ctx, args) {
    // Narrow select: only the two label columns are needed.
    const project = await ctx.db.project.findUnique({
      where: { id: ctx.projectId },
      select: { recipeLabelSingular: true, recipeLabelPlural: true },
    });
    if (!project) throw new ApiError(404, "Projekt nicht gefunden");
    const labels = recipeLabels(project);

    // The same normalised-name key the database's unique index uses decides „Name bereits vergeben".
    const existing = await ctx.db.recipe.findFirst({
      where: { projectId: ctx.projectId, normalizedName: normalizeName(args.name) },
      select: { id: true },
    });
    const nameTaken = existing !== null;

    const index = await loadCatalogIndex(ctx.db, ctx.projectId);
    const lines = resolveLines(args.lines, index, { withCategory: false, newId: randomUUID });
    const proposal: Proposal = {
      id: randomUUID(),
      replaces: args.replaces,
      kind: "recipe",
      recipeId: randomUUID(),
      name: args.name,
      label: labels.singular,
      nameTaken,
      lines,
    };
    const notes = nameTaken ? ["Rezeptname existiert bereits"] : [];
    return { proposal, forModel: modelSummary(proposal.id, `${labels.singular} „${args.name}“`, lines, notes) };
  },
  marker: proposalMarker,
  // Splits the card (for the client) from the compact summary (for the model), see AgentTool.toProposal.
  toProposal: (result) => ({ modelResult: result.forModel, proposal: result.proposal }),
};
