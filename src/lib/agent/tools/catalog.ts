import { listCatalog } from "@/lib/catalog/manage";
import { CATALOG_SEARCH_LIMIT, searchCatalog } from "@/lib/catalog/search";
import { expectObject, requiredString } from "./args";
import type { AgentTool } from "./types";

/** One article as search_catalog returns it. */
export interface ToolArticle {
  id: string;
  name: string;
  unit: string | null;
  category: string | null;
}

/** Longest search query the model may send — far longer than any article name. */
const MAX_QUERY_LENGTH = 100;

/**
 * search_catalog — "does this article already exist, and under which name?"
 *
 * The system prompt tells the model to look names up before suggesting them (spec §3), so it reuses
 * „Milch" instead of inventing „Vollmilch 3,5 %". Built on searchCatalog: the same substring match
 * and German ordering as the entry row's autocomplete, capped at CATALOG_SEARCH_LIMIT (20).
 */
export const searchCatalogTool: AgentTool<{ query: string }, { articles: ToolArticle[] }> = {
  definition: {
    name: "search_catalog",
    description: `Searches the project's article catalog by name (substring, case-insensitive) and returns up to ${CATALOG_SEARCH_LIMIT} matches with default unit and category. Use it before suggesting an article, to reuse the existing name.`,
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Part of the article name, e.g. \"milch\"." } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  parseArgs(raw) {
    return { query: requiredString(expectObject(raw), "query", { maxLength: MAX_QUERY_LENGTH }) };
  },
  async run(ctx, { query }) {
    const matches = await searchCatalog(ctx.db, ctx.projectId, query);
    return {
      articles: matches.map((m) => ({ id: m.id, name: m.name, unit: m.defaultUnit, category: m.defaultCategory })),
    };
  },
  marker(result) {
    return `${result.articles.length} Artikel gefunden`;
  },
};

/** One article as get_catalog returns it: with the usage the Katalog screen shows. */
export interface ToolCatalogArticle extends ToolArticle {
  listCount: number;
  recipeCount: number;
  favorite: boolean;
}

/**
 * get_catalog — the whole catalog, for questions like "check my catalog for typos" (spec §3).
 *
 * Uncapped like listCatalog itself (a household catalog is a few hundred rows). A large result is
 * exactly the case the history marker exists for: after the turn it shrinks to one line (§6.2).
 */
export const getCatalogTool: AgentTool<Record<string, never>, { articles: ToolCatalogArticle[] }> = {
  definition: {
    name: "get_catalog",
    description:
      "Returns the project's whole article catalog with default unit and category, how many lists and recipes use each article, and whether it is a favorite. Use it for questions about the catalog as a whole.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  parseArgs(raw) {
    expectObject(raw);
    return {};
  },
  async run(ctx) {
    const articles = await listCatalog(ctx.db, ctx.projectId);
    return {
      articles: articles.map((a) => ({
        id: a.id,
        name: a.name,
        unit: a.defaultUnit,
        category: a.defaultCategory,
        listCount: a.usedInListCount,
        recipeCount: a.usedInRecipeCount,
        favorite: a.isFavorite,
      })),
    };
  },
  marker(result) {
    return `Katalog gelesen (${result.articles.length} Artikel)`;
  },
};
