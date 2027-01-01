import { ApiError } from "@/lib/http/errors";
import { requireListAccess } from "@/lib/lists/access";
import { getListWithItems } from "@/lib/lists/lists";
import { expectObject, requiredUuid } from "./args";
import { toToolEntries, type ToolEntry } from "./recentLists";
import type { AgentTool } from "./types";

/** What get_list returns. */
export interface ToolList {
  id: string;
  name: string;
  status: "active" | "completed";
  entries: ToolEntry[];
}

/** One answer for every "you cannot read this list" case, so none of them leaks existence. */
const LIST_NOT_FOUND = "Liste nicht gefunden";

/**
 * get_list — one list's entries.
 *
 * The listId comes from the MODEL, so it is untrusted: a list name planted in a photo or another
 * article could try to steer the model towards an id from elsewhere (spec §7, prompt injection).
 * requireListAccess proves the caller may read the list at all; the extra projectId comparison
 * proves it belongs to THIS project — the caller may well be a member of several. Every refusal
 * (missing, other project, not a member there) is the same „Liste nicht gefunden".
 */
export const getListTool: AgentTool<{ listId: string }, ToolList> = {
  definition: {
    name: "get_list",
    description:
      "Returns one list of this project with all its entries (name, quantity, unit, category, checked). The listId comes from get_project_overview or get_recent_completed_lists.",
    parameters: {
      type: "object",
      // "not the list's name": the owner UAT saw the model pass a list NAME ("261228") here first,
      // which costs a wasted round before it recovers from the error result.
      properties: {
        listId: {
          type: "string",
          description:
            "The list's id (a UUID) from get_project_overview or get_recent_completed_lists — not the list's name.",
        },
      },
      required: ["listId"],
      additionalProperties: false,
    },
  },
  parseArgs(raw) {
    return { listId: requiredUuid(expectObject(raw), "listId") };
  },
  async run(ctx, { listId }) {
    try {
      const { list } = await requireListAccess(ctx.db, listId, ctx.userId);
      if (list.projectId !== ctx.projectId) throw new ApiError(404, LIST_NOT_FOUND);
    } catch (error) {
      // requireListAccess answers a stranger's list with „Projekt nicht gefunden" — true, but a
      // different sentence from the missing-list case. Normalise every 404 to one answer.
      if (error instanceof ApiError && error.status === 404) throw new ApiError(404, LIST_NOT_FOUND);
      throw error;
    }
    const list = await getListWithItems(ctx.db, listId);
    // Deleted between the access check and the read.
    if (!list) throw new ApiError(404, LIST_NOT_FOUND);
    return { id: list.id, name: list.name, status: list.status, entries: toToolEntries(list.items) };
  },
  marker(result) {
    return `Liste „${result.name}“ gelesen`;
  },
};
