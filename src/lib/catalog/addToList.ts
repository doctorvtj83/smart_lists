import type { PrismaClient } from "@prisma/client";
import { ApiError } from "@/lib/http/errors";
import { applyOperationDetailed } from "@/lib/lists/operations";
import type { MergeOutcome } from "@/lib/lists/merge";
import { isUuid } from "@/lib/validate";

export interface AddArticleToListInput {
  projectId: string;
  catalogItemId: string;
  listId: string;
  /** Client-generated entry id (stable UUID rule) — makes a retry of this call idempotent. */
  itemId: string;
}

export type AddArticleToListResult = {
  listName: string;
  /** "merged" when an existing row of the list absorbed the add (Slice 17 merge rule). */
  outcome: "added" | "merged";
  merge: MergeOutcome | null;
};

/**
 * Puts one catalog article onto an open list of the same project (catalog star/add-to-list flow).
 *
 * Why it exists: the catalog screen needs a one-tap "add to list" that reuses the normal add_item
 * path — so merging, idempotency and catalog flow-back behave exactly as when typing the entry.
 *
 * The caller (Server Action) has already proven membership of `projectId`; this core only enforces
 * that article and list both belong to that project (defense in depth, no cross-project leaks).
 * The entry name comes from the DB row, never from the client, so a client cannot rename an
 * article through this door. No quantity/unit/category is sent, so the catalog defaults apply.
 */
export async function addArticleToList(
  db: PrismaClient,
  input: AddArticleToListInput,
): Promise<AddArticleToListResult> {
  // Malformed ids must become a clean German 404 before touching a uuid column (else Prisma P2023
  // surfaces as a fake 500). The itemId is validated by applyOperationDetailed (400).
  if (!isUuid(input.catalogItemId)) throw new ApiError(404, "Artikel nicht gefunden");
  if (!isUuid(input.listId)) throw new ApiError(404, "Liste nicht gefunden");

  // Scoped by projectId: a foreign article is indistinguishable from a missing one.
  const article = await db.catalogItem.findFirst({
    where: { id: input.catalogItemId, projectId: input.projectId },
  });
  if (!article) throw new ApiError(404, "Artikel nicht gefunden");

  // Same scoping: foreign and missing lists share one 404 so list ids of other projects don't leak.
  const list = await db.list.findFirst({ where: { id: input.listId, projectId: input.projectId } });
  if (!list) throw new ApiError(404, "Liste nicht gefunden");

  // Completed lists are archived history; adding to them would rewrite the statistics basis.
  if (list.status === "completed") throw new ApiError(409, "Die Liste ist nicht mehr offen");

  // Reuse the standard add_item operation (idempotency ledger + merge live there). applyOperationDetailed
  // needs the full List row because add_item get-or-creates the catalog item via list.projectId.
  const result = await applyOperationDetailed(db, list, {
    op: "add_item",
    itemId: input.itemId,
    name: article.name,
  });

  return {
    listName: list.name,
    // merge is non-null ONLY when the add was absorbed by an existing row.
    outcome: result.merge !== null ? "merged" : "added",
    merge: result.merge,
  };
}
