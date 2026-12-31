import {
  findMergeTarget,
  round3,
  unitsMatch,
  type MergeCandidate,
} from "@/lib/lists/merge";

/**
 * The DECISIONS of a catalog merge (Slice 22), as pure functions.
 *
 * Why a separate module from mergeArticles.ts: merging a duplicate article into its survivor is
 * mostly a matter of "which rows combine, which merely move, and when does a refusal apply". Those
 * rules are subtle (Review Focus 1–4 of the plan), and keeping them free of Prisma turns them into
 * literal test tables. It also lets Slice 24's proposal card preview a merge's effect later
 * without a database. Nothing here may import Prisma.
 */

/** A list entry as the planner sees it — a structural subset of Prisma's `ListItem`. */
export interface MergeRow {
  id: string;
  quantity: number | null;
  unit: string | null;
  checked: boolean;
  sortIndex: number;
}

/** What to do to ONE list so that the duplicate's rows end up on the survivor. */
export interface ListMergePlan {
  /** Duplicate rows that stay as rows, now pointing at the survivor. */
  repointIds: string[];
  /** Duplicate rows that were combined into another row and are to be deleted. contribution 0 = presence. */
  absorbed: { duplicateId: string; targetId: string; contribution: number }[];
  /** Rows whose quantity/checked changed because something was combined into them. */
  updates: { id: string; quantity: number | null; checked: boolean }[];
}

/**
 * One shared article id given to every candidate and every incoming row below.
 *
 * `findMergeTarget` re-checks `candidate.catalogItemId === incoming.catalogItemId`. In a merge
 * both articles are about to become ONE article, so we hand the matcher a single sentinel on both
 * sides instead of teaching it a second notion of "same article". That keeps "combine as if just
 * added" literally the same rule as Slice 17/20's add, not a copy of it.
 */
const SAME_ARTICLE = "merged-article";

/**
 * Plans the merge for ONE list (the caller groups rows by list).
 *
 * Algorithm: keep a "pool" of rows that will exist after the merge, starting with the survivor's
 * rows. Walk the duplicate's rows in ascending sortIndex, as if they were added one after another
 * (Review Focus 4). Each one either combines into a pool row (absorbed) or joins the pool as its own
 * row (repointed) — so a later duplicate can combine with an earlier repointed one.
 */
export function planListMerge(survivorRows: MergeRow[], duplicateRows: MergeRow[]): ListMergePlan {
  // Pool entries keep the ORIGINAL values next to the working ones, so `updates` can list only the
  // rows that really changed.
  const pool = survivorRows.map((r) => ({ ...r, original: { quantity: r.quantity, checked: r.checked } }));
  const repointIds: string[] = [];
  const absorbed: ListMergePlan["absorbed"] = [];

  // Copy before sorting: never mutate the caller's array.
  for (const dup of [...duplicateRows].sort((a, b) => a.sortIndex - b.sortIndex)) {
    // Candidates are forced to `checked: false`: unlike an add (D2: a settled row never absorbs),
    // a merge lets checked rows take part. Their checked state is decided below ("unchecked if
    // either was unchecked"), not by findMergeTarget.
    const candidates: MergeCandidate[] = pool.map((p) => ({
      id: p.id,
      catalogItemId: SAME_ARTICLE,
      quantity: p.quantity,
      unit: p.unit,
      checked: false,
      sortIndex: p.sortIndex,
    }));
    const target = findMergeTarget(candidates, {
      catalogItemId: SAME_ARTICLE,
      quantity: dup.quantity,
      unit: dup.unit,
    });

    if (!target) {
      // Miss: the row survives as its own row and may absorb a later duplicate.
      repointIds.push(dup.id);
      pool.push({ ...dup, original: { quantity: dup.quantity, checked: dup.checked } });
      continue;
    }

    const poolRow = pool.find((p) => p.id === target.id)!;
    // contribution is null for a presence merge: no number to add, the quantity stays null.
    if (target.contribution !== null && poolRow.quantity !== null) {
      poolRow.quantity = round3(poolRow.quantity + target.contribution);
    }
    // A combined row is only checked when BOTH were — a half-bought sum is still to be bought.
    poolRow.checked = poolRow.checked && dup.checked;
    // 0 is the ledger's presence discriminator (see AbsorbedEntry.quantity).
    absorbed.push({ duplicateId: dup.id, targetId: target.id, contribution: target.contribution ?? 0 });
  }

  const updates = pool
    .filter((p) => p.quantity !== p.original.quantity || p.checked !== p.original.checked)
    .map((p) => ({ id: p.id, quantity: p.quantity, checked: p.checked }));

  return { repointIds, absorbed, updates };
}

/** One side of a recipe-line collision: the number, the stored unit, and the unit it MEANS. */
export interface RecipeLineSide {
  quantity: number | null;
  /** What the column holds; null = "inherit the article's default at apply time". */
  storedUnit: string | null;
  /** storedUnit, or the article's default when that is null — what the line actually means. */
  effectiveUnit: string | null;
}

/**
 * Decides two recipe lines for the same recipe that cannot both survive
 * (`@@unique([recipeId, catalogItemId])`). Returns the surviving line's values, or `null` = refuse.
 */
export function combineRecipeLines(
  survivor: RecipeLineSide,
  duplicate: RecipeLineSide,
): { quantity: number | null; unit: string | null } | null {
  // Neither has a number: one bare line survives, and since Slice 22a (spec Q10) it carries NO
  // unit — a recipe line keeps a unit only next to a quantity (Q1), so the survivor's stored unit
  // (possibly from before the migration) is not carried over.
  if (survivor.quantity === null && duplicate.quantity === null) {
    return { quantity: null, unit: null };
  }
  // Exactly one has a number: the quantified side wins with ITS stored unit (Review Focus 3). A bare
  // wish („Salz") is covered by an amount („5 g Salz"), and a line without a number has no amount
  // that could conflict, so units are not compared.
  if (survivor.quantity === null) return { quantity: duplicate.quantity, unit: duplicate.storedUnit };
  if (duplicate.quantity === null) return { quantity: survivor.quantity, unit: survivor.storedUnit };

  // Both quantified: the same rule as a list add. The survivor is the only candidate, compared by
  // the units the lines MEAN.
  const target = findMergeTarget(
    [
      {
        id: "survivor",
        catalogItemId: SAME_ARTICLE,
        quantity: survivor.quantity,
        unit: survivor.effectiveUnit,
        checked: false,
        sortIndex: 0,
      },
    ],
    { catalogItemId: SAME_ARTICLE, quantity: duplicate.quantity, unit: duplicate.effectiveUnit },
  );
  if (!target || target.contribution === null) return null; // incompatible units → refuse
  // The survivor keeps its STORED unit spelling (possibly null = still inherited).
  return { quantity: round3(survivor.quantity + target.contribution), unit: survivor.storedUnit };
}

/**
 * The unit a duplicate's recipe line must carry after it moves onto the survivor.
 *
 * A line with no unit inherits the article's default at apply time. After the move it would inherit
 * the SURVIVOR's default, silently turning „2 Becher" into „2 g" (Review Focus 2). So when the
 * duplicate's default differs from what the line will inherit afterwards, it is frozen onto the
 * line. An explicit unit never changes.
 *
 * Slice 22a (spec Q10): a line WITHOUT a quantity gets nothing frozen onto it. The freeze protects
 * an amount („2" meaning 2 Becher); a bare line has no amount, and the invariant „a unit only with a
 * quantity" (Q1) forbids storing one there anyway. Checked first, so it wins over every rule below.
 */
export function freezeDuplicateUnit(
  lineQuantity: number | null,
  lineUnit: string | null,
  duplicateDefault: string | null,
  survivorFinalDefault: string | null,
): string | null {
  if (lineQuantity === null) return null;
  if (lineUnit !== null) return lineUnit;
  if (duplicateDefault !== null && !unitsMatch(duplicateDefault, survivorFinalDefault)) {
    return duplicateDefault;
  }
  return null;
}
