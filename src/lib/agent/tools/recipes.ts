import { ApiError } from "@/lib/http/errors";
import { getRecipeWithItems, listRecipes } from "@/lib/recipes/recipes";
import { expectObject, requiredUuid } from "./args";
import type { AgentTool } from "./types";

/**
 * get_recipes — the project's recipes with their line counts.
 *
 * `requiresRecipes`: recipes are opt-in per project (Slice 18). While they are off, the tool is not
 * offered to the model and the dispatcher treats it as unknown — the same gate as the nav entry.
 */
export const getRecipesTool: AgentTool<Record<string, never>, { recipes: { id: string; name: string; lineCount: number }[] }> = {
  definition: {
    name: "get_recipes",
    description:
      "Returns the project's recipes (the project may call them differently, see get_project_overview) with their number of lines.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  requiresRecipes: true,
  parseArgs(raw) {
    expectObject(raw);
    return {};
  },
  async run(ctx) {
    const recipes = await listRecipes(ctx.db, ctx.projectId);
    return { recipes: recipes.map((r) => ({ id: r.id, name: r.name, lineCount: r.itemCount })) };
  },
  marker(result) {
    // Fixed wording, not the project's own label: markers are read by the model, not the user.
    return `${result.recipes.length} Rezepte gelesen`;
  },
};

/** What get_recipe returns. A recipe is "a set of articles" (recipes design): no steps, no image. */
export interface ToolRecipe {
  id: string;
  name: string;
  lines: { name: string; quantity: number | null; unit: string | null }[];
}

/**
 * get_recipe — one recipe's lines.
 *
 * getRecipeWithItems scopes the lookup to ctx.projectId inside its `where`, so a recipe id from
 * another project is simply "not found" — no separate comparison needed, unlike get_list.
 */
export const getRecipeTool: AgentTool<{ recipeId: string }, ToolRecipe> = {
  definition: {
    name: "get_recipe",
    description: "Returns one recipe of this project with its lines (article name, quantity, unit). The recipeId comes from get_recipes.",
    parameters: {
      type: "object",
      properties: { recipeId: { type: "string", description: "The recipe's id (a UUID)." } },
      required: ["recipeId"],
      additionalProperties: false,
    },
  },
  requiresRecipes: true,
  parseArgs(raw) {
    return { recipeId: requiredUuid(expectObject(raw), "recipeId") };
  },
  async run(ctx, { recipeId }) {
    const recipe = await getRecipeWithItems(ctx.db, ctx.projectId, recipeId);
    if (!recipe) throw new ApiError(404, "Rezept nicht gefunden");
    return {
      id: recipe.id,
      name: recipe.name,
      lines: recipe.items.map((item) => ({ name: item.catalogItem.name, quantity: item.quantity, unit: item.unit })),
    };
  },
  marker(result) {
    return `Rezept „${result.name}“ gelesen`;
  },
};
