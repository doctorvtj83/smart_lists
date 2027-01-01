import type { CatalogItem, PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/http/errors";
import {
  DEFAULT_RECIPE_LABEL_PLURAL,
  DEFAULT_RECIPE_LABEL_SINGULAR,
  recipeLabels,
} from "@/lib/recipes/labels";
import { round3 } from "@/lib/lists/merge";
import { scaleFactor } from "@/lib/units/scale";
import { isUuid } from "@/lib/validate";
import {
  combineRecipeLines,
  freezeDuplicateUnit,
  planListMerge,
  type MergeRow,
} from "./mergePlan";

/**
 * Catalog MERGE (Slice 22): folds a duplicate article („Quack") into the surviving one („Quark").
 *
 * Why it exists: the catalog is the project's memory, and typos or synonyms create duplicates that
 * deleteCatalogArticle cannot remove once they are in use. Merging is the way out — list entries,
 * recipe lines, the favourite and empty defaults move to the survivor, and the duplicate goes.
 *
 * The decisions (what combines, what merely moves, when to refuse) are pure and live in
 * mergePlan.ts; this module only loads, executes the plan and guards. Permission (membership) is
 * the caller's job, like every other core in this codebase.
 */

export interface MergeCatalogArticlesInput {
  projectId: string;
  /** The duplicate. It is deleted. */
  fromId: string;
  /** The survivor. */
  intoId: string;
}

/** The row shape the planner needs, plus the grouping key. */
type ListRow = MergeRow & { listId: string };

/**
 * Merges `fromId` into `intoId` in ONE Serializable transaction and returns the updated survivor.
 *
 * Why Serializable (same pattern as deleteCatalogArticle): a concurrent add_item for the duplicate
 * must not be lost. If one commits after this transaction's snapshot, the final DELETE's FK cascade
 * (or a write to a row the add changed) makes Postgres abort one side with a serialization failure
 * (P2034), which we turn into a retryable 409. An add that lands after the delete fails on the FK
 * instead. Either way no ACCEPTED add disappears silently (Review Focus 5).
 */
export async function mergeCatalogArticles(
  db: PrismaClient,
  input: MergeCatalogArticlesInput,
): Promise<CatalogItem> {
  const { projectId, fromId, intoId } = input;
  // Shape checks need no DB round trip, so they run before the transaction. A malformed id can
  // never match a uuid column and Prisma would answer P2023 (a fake 500); 404 = "not yours".
  if (!isUuid(fromId) || !isUuid(intoId)) throw new ApiError(404, "Artikel nicht gefunden");
  if (fromId === intoId) {
    throw new ApiError(400, "Ein Artikel kann nicht mit sich selbst zusammengeführt werden.");
  }

  try {
    return await db.$transaction(
      async (tx) => {
        // Project-scoped loads are the enforcement point: a foreign id looks like a missing one.
        const from = await tx.catalogItem.findFirst({ where: { id: fromId, projectId } });
        const into = await tx.catalogItem.findFirst({ where: { id: intoId, projectId } });
        if (!from || !into) throw new ApiError(404, "Artikel nicht gefunden");

        // The survivor keeps its own defaults; only a null one is filled from the duplicate.
        const finalCategory = into.defaultCategory ?? from.defaultCategory;
        const finalUnit = into.defaultUnit ?? from.defaultUnit;

        await mergeListEntries(tx, projectId, fromId, intoId);
        await mergeRecipeLines(tx, projectId, from, into, finalUnit);

        // Favourite: the duplicate's own row goes with the delete cascade; the survivor must hold
        // one if the duplicate had one. upsert keeps "one row per project and article" (the unique).
        const wasFavorite = await tx.favorite.findFirst({
          where: { projectId, catalogItemId: fromId },
          select: { id: true },
        });
        if (wasFavorite) {
          await tx.favorite.upsert({
            where: { projectId_catalogItemId: { projectId, catalogItemId: intoId } },
            create: { projectId, catalogItemId: intoId },
            update: {},
          });
        }

        const survivor = await tx.catalogItem.update({
          where: { id: intoId },
          data: { defaultCategory: finalCategory, defaultUnit: finalUnit },
        });

        // Guard: everything must have moved by now. Anything left would be cascade-deleted with the
        // duplicate — silent data loss — so a non-zero count is a bug here, not a user error.
        const leftovers =
          (await tx.listItem.count({ where: { catalogItemId: fromId } })) +
          (await tx.recipeItem.count({ where: { catalogItemId: fromId } }));
        if (leftovers > 0) {
          throw new Error(`mergeCatalogArticles: ${leftovers} rows still reference the duplicate`);
        }

        await tx.catalogItem.delete({ where: { id: fromId } });
        return survivor;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        // One write per affected row on Neon can exceed Prisma's 5 s default for a busy article.
        timeout: 20_000,
      },
    );
  } catch (error) {
    // P2034 (serialization failure) / P2028 (transaction API error, e.g. timeout) are the DB telling
    // us a concurrent write beat us — not a bug. Left unmapped, the Server Action's error mapper
    // would re-throw them as a crash instead of the retryable German message.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === "P2034" || error.code === "P2028")
    ) {
      throw new ApiError(409, "Zusammenführen gerade nicht möglich — bitte erneut versuchen.");
    }
    throw error;
  }
}

/**
 * Moves the duplicate's list entries onto the survivor, list by list (active AND completed).
 *
 * Helpers take Prisma.TransactionClient, not PrismaClient (the Slice 5 typing note).
 */
async function mergeListEntries(
  tx: Prisma.TransactionClient,
  projectId: string,
  fromId: string,
  intoId: string,
): Promise<void> {
  // `list: { projectId }` keeps the read project-scoped even if an id from elsewhere got this far.
  const duplicateRows: ListRow[] = await tx.listItem.findMany({
    where: { catalogItemId: fromId, list: { projectId } },
    select: { id: true, listId: true, quantity: true, unit: true, checked: true, sortIndex: true },
  });
  if (duplicateRows.length === 0) return;

  // Lookup for the ledger conversion below: the removed row's own unit is the conversion's source.
  const duplicateById = new Map(duplicateRows.map((r) => [r.id, r]));
  const listIds = [...new Set(duplicateRows.map((r) => r.listId))];
  // The survivor's rows on exactly those lists — the only ones that can absorb something.
  const survivorRows: ListRow[] = await tx.listItem.findMany({
    where: { catalogItemId: intoId, listId: { in: listIds } },
    select: { id: true, listId: true, quantity: true, unit: true, checked: true, sortIndex: true },
  });

  // Every row that can be an absorption target (survivor rows or earlier-repointed duplicates), so
  // the ledger conversion can look up the TARGET's unit as well.
  const rowById = new Map([...survivorRows, ...duplicateRows].map((r) => [r.id, r]));

  for (const listId of listIds) {
    const plan = planListMerge(
      survivorRows.filter((r) => r.listId === listId),
      duplicateRows.filter((r) => r.listId === listId),
    );

    // 1. Rows that stay as rows now point at the survivor (the id is unchanged, so clients and the
    //    ledger keep recognising it; updateMany bumps updatedAt so the poll picks it up).
    if (plan.repointIds.length > 0) {
      await tx.listItem.updateMany({
        where: { id: { in: plan.repointIds } },
        data: { catalogItemId: intoId },
      });
    }

    // 2. Rows that absorbed something get their new quantity/checked. Only these two fields change:
    //    the surviving row keeps its unit spelling, category and sortIndex.
    for (const update of plan.updates) {
      await tx.listItem.update({
        where: { id: update.id },
        data: { quantity: update.quantity, checked: update.checked },
      });
    }

    // 3. Rows that were combined are removed. Their identity must not evaporate: ledger rows that
    //    already pointed at them are re-aimed, and the removed id itself gets a ledger row
    //    (Review Focus 1) so a retried add_item for it resolves to the survivor row instead of
    //    re-creating the entry AND the „Quack" catalog article.
    for (const gone of plan.absorbed) {
      await tx.listItem.delete({ where: { id: gone.duplicateId } });
      // Ledger quantities are expressed in the unit of the row they point at. When the removed row
      // is absorbed into a row in another unit, every earlier contribution recorded against it must
      // be converted too, or a replay's „row total minus contribution" mixes units. The factor
      // comes from the unit DEFINITIONS (scaleFactor), never from the rounded row quantities: a
      // ratio of two rounded numbers drifts (a row edited to 1,1 ml would turn 100 ml into 0,091 l).
      const removed = duplicateById.get(gone.duplicateId)!;
      const target = rowById.get(gone.targetId)!;
      const factor = scaleFactor(removed.unit, target.unit) ?? 1;
      if (factor !== 1) {
        const earlier = await tx.absorbedEntry.findMany({ where: { targetItemId: gone.duplicateId } });
        for (const entry of earlier) {
          // 0 is the presence discriminator (replay treats it as „no number") — unit-free, untouched.
          if (entry.quantity === 0) continue;
          // A QUANTIFIED contribution must never collapse to 0, or replay would misread it as a
          // presence add: clamp to the smallest representable amount (round3's resolution).
          const converted = Math.max(round3(entry.quantity * factor), 0.001);
          await tx.absorbedEntry.update({ where: { id: entry.id }, data: { quantity: converted } });
        }
      }
      await tx.absorbedEntry.updateMany({
        where: { targetItemId: gone.duplicateId },
        data: { targetItemId: gone.targetId },
      });
      // upsert, not create: the id could already be in the ledger from an earlier remove/replay.
      await tx.absorbedEntry.upsert({
        where: { id: gone.duplicateId },
        create: {
          id: gone.duplicateId,
          listId,
          targetItemId: gone.targetId,
          quantity: gone.contribution,
        },
        update: { listId, targetItemId: gone.targetId, quantity: gone.contribution },
      });
    }
  }
}

/**
 * Moves the duplicate's recipe lines onto the survivor, combining where both have a line
 * (`@@unique([recipeId, catalogItemId])` allows only one) and refusing incompatible units.
 */
async function mergeRecipeLines(
  tx: Prisma.TransactionClient,
  projectId: string,
  from: CatalogItem,
  into: CatalogItem,
  survivorFinalDefault: string | null,
): Promise<void> {
  const duplicateLines = await tx.recipeItem.findMany({
    where: { catalogItemId: from.id, recipe: { projectId } },
    include: { recipe: { select: { name: true } } },
  });
  if (duplicateLines.length === 0) return;

  const survivorLines = await tx.recipeItem.findMany({
    where: { catalogItemId: into.id, recipeId: { in: duplicateLines.map((l) => l.recipeId) } },
  });
  const survivorByRecipe = new Map(survivorLines.map((l) => [l.recipeId, l]));

  for (const line of duplicateLines) {
    // A unit-less line inherits the article's default at apply time. Freeze the duplicate's
    // default onto it when the survivor's would differ, so „2 Becher" never turns into „2 g".
    // The quantity goes first: a quantity-less line gets no unit at all (Slice 22a, spec Q10).
    const frozenUnit = freezeDuplicateUnit(
      line.quantity,
      line.unit,
      from.defaultUnit,
      survivorFinalDefault,
    );
    const survivorLine = survivorByRecipe.get(line.recipeId);

    if (!survivorLine) {
      await tx.recipeItem.update({
        where: { id: line.id },
        data: { catalogItemId: into.id, unit: frozenUnit },
      });
      continue;
    }

    const combined = combineRecipeLines(
      {
        quantity: survivorLine.quantity,
        storedUnit: survivorLine.unit,
        effectiveUnit: survivorLine.unit ?? into.defaultUnit,
      },
      {
        quantity: line.quantity,
        storedUnit: frozenUnit,
        effectiveUnit: line.unit ?? from.defaultUnit,
      },
    );
    if (!combined) {
      // Name the feature the way THIS project names it (read like deleteCatalogArticle does). Throwing
      // inside the transaction rolls back every write above: a refused merge writes nothing.
      const project = await tx.project.findUnique({
        where: { id: projectId },
        select: { recipeLabelSingular: true, recipeLabelPlural: true },
      });
      const labels = recipeLabels(
        project ?? {
          recipeLabelSingular: DEFAULT_RECIPE_LABEL_SINGULAR,
          recipeLabelPlural: DEFAULT_RECIPE_LABEL_PLURAL,
        },
      );
      throw new ApiError(
        409,
        `${labels.singular} „${line.recipe.name}“ enthält beide Artikel mit unvereinbaren Einheiten — bitte erst anpassen.`,
      );
    }
    await tx.recipeItem.update({
      where: { id: survivorLine.id },
      data: { quantity: combined.quantity, unit: combined.unit },
    });
    await tx.recipeItem.delete({ where: { id: line.id } });
  }
}
