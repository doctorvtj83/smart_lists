import { ApiError } from "@/lib/http/errors";
import { formatMergeMessage, type MergeOutcome } from "@/lib/lists/merge";
import type {
  AddToListResult,
  FavoriteActionResult,
} from "@/app/projects/[projectId]/katalog/formState";

/** The two list errors addArticleToList throws when the target list cannot take the article. */
const LIST_GONE_MESSAGES = ["Liste nicht gefunden", "Die Liste ist nicht mehr offen"];

/**
 * Maps a thrown error of the favorite action to its result.
 *
 * Why a pure helper: Server Actions inside page.tsx cannot be unit tested, but this mapping
 * (ApiError -> value, anything else -> rethrow) is the part worth pinning. Only ApiError
 * carries user-facing German copy; a real bug must crash, not look like a validation message.
 */
export function favoriteErrorResult(error: unknown): FavoriteActionResult {
  if (error instanceof ApiError) return { ok: false, error: error.message };
  throw error;
}

/**
 * Maps a thrown error of the add-to-list action to its result, flagging the list 404/409 as
 * `listGone` so the sheet can remove that row. Non-ApiErrors are rethrown (see above).
 */
export function addToListErrorResult(error: unknown): AddToListResult {
  if (error instanceof ApiError) {
    return {
      ok: false,
      error: error.message,
      listGone: LIST_GONE_MESSAGES.includes(error.message),
    };
  }
  throw error;
}

/**
 * Builds the success result from addArticleToList's outcome. `mergeMessage` is null when
 * there was no merge or the message is empty (a presence merge changes no number).
 */
export function addToListSuccessResult(
  listId: string,
  done: { listName: string; outcome: "added" | "merged"; merge: MergeOutcome | null },
): AddToListResult {
  const message = done.merge ? formatMergeMessage(done.merge) : "";
  return {
    ok: true,
    listId,
    listName: done.listName,
    outcome: done.outcome,
    mergeMessage: message === "" ? null : message,
  };
}
