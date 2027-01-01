import { randomUUID } from "node:crypto";
import { MAX_LIST_NAME_LENGTH } from "@/lib/lists/lists";
import { MAX_RECIPE_COUNT } from "@/lib/recipes/expand";
import { getRecipeWithItems } from "@/lib/recipes/recipes";
import { isUuid } from "@/lib/validate";
import { MAX_PROPOSAL_RECIPES } from "../config";
import { loadCatalogIndex, resolveLines } from "../proposals/resolve";
import type { Proposal } from "../proposals/types";
import { expectObject, requiredString } from "./args";
import { modelSummary, optionalReplaces, parseLineInputs, proposalMarker } from "./proposeArgs";
import { ToolArgumentError, type AgentTool } from "./types";


/** What every proposal tool returns: the card for the client and a compact text for the model. */
export interface ProposalToolResult {
  proposal: Proposal;
  forModel: ReturnType<typeof modelSummary>;
}

interface NewListArgs {
  name: string;
  entries: ReturnType<typeof parseLineInputs>;
  recipes: { recipeId: string; count: number }[];
  replaces: string | null;
}

/**
 * propose_new_list — proposes a NEW list as a card (A2: writes nothing).
 *
 * Ids (list, proposal, lines) are assigned here so that applying the card twice is a no-op.
 */
export const proposeNewListTool: AgentTool<NewListArgs, ProposalToolResult> = {
  definition: {
    name: "propose_new_list",
    description:
      "Proposes a new list with entries (and optionally recipes to add) as a CARD in the chat that the user confirms with „Übernehmen“. Nothing is written by this call. Entries are matched against the project's catalog; use the catalog's names where possible. A card holds at most 100 entries; for more, put the first 100 on this card and propose the rest with propose_add_entries once the card was übernommen (its list id is in the [Karten: …] note). Never drop entries silently.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The new list's name." },
        entries: {
          type: "array",
          description: "The entries. May be empty only when recipes is given.",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              quantity: { type: "number", description: "A number greater than 0." },
              unit: { type: "string" },
              category: { type: "string" },
            },
            required: ["name"],
            additionalProperties: false,
          },
        },
        recipes: {
          type: "array",
          description: "Recipes whose articles are added, by id from get_recipes.",
          items: {
            type: "object",
            properties: {
              recipeId: { type: "string", description: "A recipe's id (UUID)." },
              count: { type: "integer", description: `How many times, 1 to ${MAX_RECIPE_COUNT}.` },
            },
            required: ["recipeId", "count"],
            additionalProperties: false,
          },
        },
        replacesProposalId: {
          type: "string",
          description: "The proposalId of an earlier card this one replaces, if any.",
        },
      },
      required: ["name", "entries"],
      additionalProperties: false,
    },
  },
  parseArgs(raw) {
    const obj = expectObject(raw);
    const name = requiredString(obj, "name", { maxLength: MAX_LIST_NAME_LENGTH });
    // Entries may be empty here; the "recipes required then" rule is checked below.
    const entries = parseLineInputs(obj, "entries", { withCategory: true, min: 0 });

    let recipes: NewListArgs["recipes"] = [];
    if (obj.recipes !== undefined && obj.recipes !== null) {
      if (!Array.isArray(obj.recipes)) throw new ToolArgumentError("recipes must be an array");
      // Same cap as the apply-body parser (shared constant): a card the server would refuse must
      // never be created. The German message lets the model correct itself and retry.
      if (obj.recipes.length > MAX_PROPOSAL_RECIPES) {
        throw new ToolArgumentError(`Zu viele Rezepte: höchstens ${MAX_PROPOSAL_RECIPES} pro Karte.`);
      }
      recipes = obj.recipes.map((item, i) => {
        const r = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
        if (typeof r.recipeId !== "string" || !isUuid(r.recipeId)) {
          throw new ToolArgumentError(`recipes[${i}].recipeId must be a uuid`);
        }
        if (typeof r.count !== "number" || !Number.isInteger(r.count) || r.count < 1 || r.count > MAX_RECIPE_COUNT) {
          throw new ToolArgumentError(`recipes[${i}].count must be an integer between 1 and ${MAX_RECIPE_COUNT}`);
        }
        return { recipeId: r.recipeId, count: r.count };
      });
    }
    if (entries.length === 0 && recipes.length === 0) {
      throw new ToolArgumentError("entries may be empty only when recipes is given");
    }
    return { name, entries, recipes, replaces: optionalReplaces(obj) };
  },
  async run(ctx, args) {
    // Recipe tools are hidden while recipes are off; the argument must not smuggle them back in.
    if (args.recipes.length > 0 && !ctx.recipesEnabled) {
      throw new ToolArgumentError("recipes are off in this project");
    }
    const resolvedRecipes: { recipeId: string; name: string; count: number }[] = [];
    for (const { recipeId, count } of args.recipes) {
      // Project-scoped read: a foreign recipe id is answered exactly like a missing one.
      const recipe = await getRecipeWithItems(ctx.db, ctx.projectId, recipeId);
      if (!recipe) throw new ToolArgumentError(`recipe not found: ${recipeId}`);
      resolvedRecipes.push({ recipeId: recipe.id, name: recipe.name, count });
    }
    const index = await loadCatalogIndex(ctx.db, ctx.projectId);
    const lines = resolveLines(args.entries, index, { withCategory: true, newId: randomUUID });
    const proposal: Proposal = {
      id: randomUUID(),
      replaces: args.replaces,
      kind: "new_list",
      listId: randomUUID(),
      name: args.name,
      lines,
      recipes: resolvedRecipes,
    };
    const notes = resolvedRecipes.map((r) => `Rezept „${r.name}“ ×${r.count}`);
    return { proposal, forModel: modelSummary(proposal.id, `Neue Liste „${args.name}“`, lines, notes) };
  },
  marker: proposalMarker,
  // Splits the card (for the client) from the compact summary (for the model), see AgentTool.toProposal.
  toProposal: (result) => ({ modelResult: result.forModel, proposal: result.proposal }),
};
