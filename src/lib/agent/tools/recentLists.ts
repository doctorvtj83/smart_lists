import { RECENT_LISTS_DEFAULT, RECENT_LISTS_MAX } from "../config";
import { formatIsoDate } from "@/lib/format/date";
import { getListWithItems, listLists } from "@/lib/lists/lists";
import { expectObject, optionalInt } from "./args";
import type { AgentTool } from "./types";

/** One entry as the model reads it: the article's name plus the entry's own fields. */
export interface ToolEntry {
  name: string;
  quantity: number | null;
  unit: string | null;
  category: string | null;
  checked: boolean;
}

/** What get_recent_completed_lists returns. */
export interface RecentLists {
  lists: { id: string; name: string; completedAt: string | null; entries: ToolEntry[] }[];
}

/**
 * Maps a list's items to the compact entry shape shared by the list tools. The display NAME lives
 * on the catalog item (article identity, MVP design §3.1); quantity/unit/category are the entry's.
 */
export function toToolEntries(
  items: { quantity: number | null; unit: string | null; category: string | null; checked: boolean; catalogItem: { name: string } }[],
): ToolEntry[] {
  return items.map((item) => ({
    name: item.catalogItem.name,
    quantity: item.quantity,
    unit: item.unit,
    category: item.category,
    checked: item.checked,
  }));
}

/**
 * get_recent_completed_lists — the data behind "what do I usually buy?" (spec §1, §3).
 *
 * Pattern analysis is NOT a subsystem: this tool hands the recent completed lists to the model and
 * the model reasons over them (and can explain itself: „Milch war auf 4 deiner letzten 4 Listen").
 * Built on listLists("completed"), whose newest-completed-first order is the archive's order.
 */
export const recentListsTool: AgentTool<{ limit: number }, RecentLists> = {
  definition: {
    name: "get_recent_completed_lists",
    description:
      "Returns the most recently completed lists, newest first, with completion date and all entries. Use it to find out what the user usually buys or packs.",
    parameters: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: RECENT_LISTS_MAX,
          description: `How many lists to return (default ${RECENT_LISTS_DEFAULT}).`,
        },
      },
      additionalProperties: false,
    },
  },
  parseArgs(raw) {
    const args = expectObject(raw);
    return { limit: optionalInt(args, "limit", { min: 1, max: RECENT_LISTS_MAX }) ?? RECENT_LISTS_DEFAULT };
  },
  async run(ctx, { limit }) {
    const lists = (await listLists(ctx.db, ctx.projectId, "completed")).slice(0, limit);
    // One read per list (≤ 10): reuses getListWithItems, the read the list screen itself renders,
    // instead of a second hand-written query with its own idea of item order.
    const withItems = await Promise.all(lists.map((list) => getListWithItems(ctx.db, list.id)));
    return {
      lists: withItems.flatMap((list) =>
        // A list deleted between the two reads simply drops out.
        list
          ? [{
              id: list.id,
              name: list.name,
              completedAt: list.completedAt ? formatIsoDate(list.completedAt) : null,
              entries: toToolEntries(list.items),
            }]
          : [],
      ),
    };
  },
  marker(result) {
    const n = result.lists.length;
    return n === 1 ? "1 Liste gelesen" : `${n} Listen gelesen`;
  },
};
