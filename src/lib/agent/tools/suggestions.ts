import { computeSuggestions } from "@/lib/suggestions/suggestions";
import { expectObject } from "./args";
import type { AgentTool } from "./types";

/** What get_suggestions returns. */
export interface ToolSuggestions {
  articles: { catalogItemId: string; name: string; unit: string | null; category: string | null }[];
}

/**
 * get_suggestions — the pre-fill set exactly as the „Neue Liste" sheet shows it: favorites ∪ the
 * N-of-M statistic (MVP design §4.3). Reusing computeSuggestions means the assistant and the sheet
 * can never disagree about what is "usually bought".
 */
export const suggestionsTool: AgentTool<Record<string, never>, ToolSuggestions> = {
  definition: {
    name: "get_suggestions",
    description:
      "Returns the project's suggested articles for a new list: its favorites plus articles that appeared on enough recent completed lists. This is what the app itself pre-fills.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  parseArgs(raw) {
    expectObject(raw);
    return {};
  },
  async run(ctx) {
    const suggestions = await computeSuggestions(ctx.db, ctx.projectId);
    return {
      articles: suggestions.map((s) => ({
        catalogItemId: s.catalogItemId,
        name: s.name,
        unit: s.defaultUnit,
        category: s.defaultCategory,
      })),
    };
  },
  marker(result) {
    return `${result.articles.length} Vorschläge gelesen`;
  },
};
