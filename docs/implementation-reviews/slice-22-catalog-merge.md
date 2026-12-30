# Slice 22 — Catalog merge

## 1. What was achieved

A duplicate catalog article („Quack") can now be merged into the surviving one („Quark"). Its list
entries (active and completed), recipe lines, favourite and empty defaults move to the survivor, and
the duplicate is deleted. The domain function is `mergeCatalogArticles`; the user-facing entry point
is *„Zusammenführen mit…"* in the Katalog's edit panel. Fully met. There is no schema change and no
migration, so the migration gate does not apply.

## 2. Steps taken

1. **Pure plan** (`mergePlan.ts`): which list rows are repointed vs. combined, how two recipe lines
   become one, when a duplicate's inherited unit is frozen. Table-tested without a DB.
2. **DB merge** (`mergeArticles.ts`): one Serializable transaction that loads, executes the plan,
   guards and deletes. DB tests cover every §9 case plus the five review-focus inputs.
3. **UI**: `formatMergeEffect`, `MergeArticleSheet` (picker → confirmation), the panel button, the
   browser's `merge` dispatch, and the `merge` intent in `editArticleAction`. The new CSS module
   was added to the iOS-zoom and touch-target guard tests.
4. **UAT on dev** as `owner` (500 ml + 1 l → one „Quark 1,5 l" row; Quack gone from the Katalog) and
   as `member` (merged two fresh articles).

## 3. Core components built

- `src/lib/catalog/mergePlan.ts` — `planListMerge`, `combineRecipeLines`, `freezeDuplicateUnit`.
- `src/lib/catalog/mergeArticles.ts` — `mergeCatalogArticles` plus list/recipe helpers.
- `src/lib/lists/operations.ts` — presence-merge branch now writes its target row (race fix).
- `src/lib/format/plural.ts` — `formatMergeEffect` („3 Listen, 1 Rezept, Favorit").
- `katalog/MergeArticleSheet.tsx` (+ CSS module) — two-step picker/confirmation sheet.
- `katalog/CatalogEditPanel.tsx`, `CatalogBrowser.tsx`, `page.tsx` — wiring of the third intent.

## 4. Most important lines of code

```ts
const candidates = pool.map((p) => ({ ...p, catalogItemId: SAME_ARTICLE, checked: false }));
```
(`planListMerge`) Forcing `checked: false` is what lets checked rows take part, unlike an add (D2).
The combined state is decided afterwards as `poolRow.checked && dup.checked`. The shared
`SAME_ARTICLE` sentinel lets the unchanged `findMergeTarget` be reused, so „combine as if just added"
is one rule, not a copy.

```ts
await tx.absorbedEntry.upsert({ where: { id: gone.duplicateId }, create: {...}, update: {...} });
```
(`mergeListEntries`) The removed row's id gets a ledger entry. Without it a retried `add_item` for
that id would re-create the entry **and** re-create „Quack" in the catalog (Review Focus 1).

```ts
if (lineUnit !== null) return lineUnit;
if (duplicateDefault !== null && !unitsMatch(duplicateDefault, survivorFinalDefault)) return duplicateDefault;
return null;
```
(`freezeDuplicateUnit`) A unit-less recipe line inherits the article's default at apply time. Moving
it must not silently turn „2 Becher" into „2 g", so the duplicate's default is frozen onto the line.

```ts
throw new ApiError(409, `${labels.singular} „${line.recipe.name}“ enthält beide Artikel mit unvereinbaren Einheiten — bitte erst anpassen.`);
```
(`mergeRecipeLines`) Thrown inside the transaction, so a refusal rolls back every earlier write.
The noun is the project's own label.

```ts
db.$transaction(async (tx) => {…}, { isolationLevel: Serializable, timeout: 20_000 })
// catch: P2034 / P2028 → ApiError(409, "Zusammenführen gerade nicht möglich — bitte erneut versuchen.")
```
A concurrent `add_item` either fails on the FK, or makes Postgres abort one side with a
serialization failure that becomes a retryable 409 — an accepted add is never silently lost
(Review Focus 5, tested over five race rounds).

```ts
await db.$transaction(async (tx) => {
  await tx.listItem.update({ where: { id: target.id }, data: { updatedAt: new Date() } });
  await tx.absorbedEntry.create({ data: { id: operation.itemId, …, quantity: 0 } });
});
```
(`operations.ts`, presence-merge branch) Cross-review found that a presence add only INSERTS a
ledger row (no FK on `targetItemId`), so it never conflicted with the merge's delete and the ledger
row could dangle. The add now also writes its target row in the same transaction, giving the
merge's Serializable delete something to conflict with. A deterministic test
(`withMidTransactionHook`) forces the interleaving: a real presence add commits while the merge is
open, and the merge must answer 409.

## 5. Architecture contribution

This slice adds the first operation that rewrites the catalog's identity graph (lists, recipes,
favourites, ledger) in one atomic step, on the same transaction pattern as `deleteCatalogArticle`.
Slice 24's `propose_catalog_changes` `merge` card calls `mergeCatalogArticles` and
`formatMergeEffect` unchanged; `mergePlan.ts` is Prisma-free so a preview can reuse it.

Review fixes: ledger contributions recorded against a removed row are converted with the real unit
factor (`scaleFactor`, from the unit definitions — a ratio of the rounded row quantities drifts, e.g.
a row edited to 1,1 ml would turn 100 ml into 0,091 l). A quantified contribution that would round
to 0 is clamped to 0,001, because replay reads 0 as a presence add. The presence-race tests now also
cover the merge-first order and a fixture where the merge really deletes the target row; the recipe null-unit
limitation below is pinned by a regression test.

Known limits: a survivor recipe line with no unit, whose article has no default, keeps meaning „no
unit" in the data, but would inherit the duplicate's default if the survivor's default is filled from
it (null cannot be frozen explicitly). The effect sentence reads „1 Liste gehen auf …" for a single
use — the copy is fixed by the plan.
