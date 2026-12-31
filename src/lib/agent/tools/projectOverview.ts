import { ApiError } from "@/lib/http/errors";
import { formatIsoDate } from "@/lib/format/date";
import { listActiveListSummaries } from "@/lib/lists/summaries";
import { getProject } from "@/lib/projects/projects";
import { recipeLabels } from "@/lib/recipes/labels";
import { expectObject } from "./args";
import type { AgentTool } from "./types";

/** What get_project_overview returns. */
export interface ProjectOverview {
  /** Today in German time. Lives here, not in the system prompt, so the prompt stays cacheable. */
  today: string;
  projectName: string;
  recipes: { enabled: boolean; labelSingular: string; labelPlural: string };
  activeLists: { id: string; name: string; openCount: number }[];
}

/**
 * get_project_overview — the cheap first look at a project (spec §3).
 *
 * Carries today's date on purpose: the model needs it for "last week" questions, and putting it in
 * the system prompt would change the cached prefix every day for every user (spec §6.2). Member
 * data is deliberately absent (spec §1, out of scope).
 */
export const projectOverviewTool: AgentTool<Record<string, never>, ProjectOverview> = {
  definition: {
    name: "get_project_overview",
    description:
      "Returns today's date, the project's name, whether recipes are enabled (and what the project calls them), and its open lists with their number of unchecked entries. Call it first when you need context.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  parseArgs(raw) {
    expectObject(raw);
    return {};
  },
  async run(ctx) {
    const project = await getProject(ctx.db, ctx.projectId);
    // The dispatcher has just checked membership, so a missing project means a concurrent delete.
    if (!project) throw new ApiError(404, "Projekt nicht gefunden");
    const labels = recipeLabels(project);
    const lists = await listActiveListSummaries(ctx.db, ctx.projectId);
    return {
      today: formatIsoDate(ctx.now),
      projectName: project.name,
      recipes: {
        enabled: project.recipesEnabled,
        labelSingular: labels.singular,
        labelPlural: labels.plural,
      },
      activeLists: lists.map((list) => ({ id: list.id, name: list.name, openCount: list.openCount })),
    };
  },
  marker() {
    return "Projektübersicht gelesen";
  },
};
