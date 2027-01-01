# Slice 22a — A unit only with a quantity

## 1. What was achieved

List entries and recipe lines now carry a unit only when they carry a quantity. A bare „Butter"
whose article knows „g" used to come out as „Butter · g". It is now plain „Butter", and the catalog
keeps its default „g" for when an amount is typed. Every write path enforces the rule: `add_item`,
`update_item`, the recipe writers, and the Slice 22 merge helpers. Both sheets disable EINHEIT while
MENGE is empty. The entry sheet pre-fills the catalog default when a MENGE is typed. A data
migration cleared the unit from existing rows without a quantity.

Part A of the plan is fully met. **Part B (the CHECK constraints) is not part of this slice's PR.**
It follows as a separate PR once this one is live in production (spec §6, plan Task 10).

**Migration gate (Definition of Done):** this slice adds
`prisma/migrations/20261231100310_unit_requires_quantity_cleanup`. Production must run it
**before** the merge. It is data-only and safe ahead of the code: the old code tolerates rows
without a unit. On the dev branch it changed 36 `list_items` rows and 0 `recipe_items` rows.

## 2. Steps taken

1. **The rule and the label:** `unitForQuantity` holds the invariant in one place.
   `formatQuantityLabel` no longer prints a unit without a number.
2. **`add_item`:** after resolving and scaling the unit (step 5 / U3), a quantity-less add drops it.
   An explicitly typed unit still flows back to the catalog (Q3). As a result, bare wishes always
   presence-merge, and recipe apply and the pre-fill inherit no unit for bare entries.
3. **`update_item`:** clearing the quantity clears the unit in the same update (Q4). A unit sent onto
   a quantity-less row is stored as null but still teaches the catalog (Q5). A quantity never infers
   a unit (Q6). After the final review, the Q5 decision is made at write time: a conditional
   `updateMany` (`WHERE quantity IS NOT NULL`) replaces a check on the row as loaded, so a concurrent
   "clear quantity" cannot leave a stale unit behind.
4. **Recipe writers:** `toStoredUnit(quantity, unit)` covers `addRecipeItem` (both upsert branches),
   `updateRecipeItem`, and therefore `addRecipeItemFromRow` and derive.
5. **Catalog merge helpers:** `freezeDuplicateUnit` never freezes a unit onto a quantity-less line,
   and two bare lines combine to a unit-less line.
6. **Entry sheet:** EINHEIT is disabled without MENGE and emptied when MENGE is cleared. It
   pre-fills a unit when MENGE goes from empty to a number, and the U9 conversion anchors on the
   pre-filled unit. The pre-filled unit is the one that clearing MENGE took away; the catalog default
   (`ListEntry.defaultUnit`) is the fallback.
   - Why the remembered unit: the final review found that backspacing „2" in „2 Becher" to type „3"
     passed through an empty MENGE and swapped „Becher" for the default.
   - Review Focus 2 therefore now expects the user's „Becher" back, not „g".
7. **Recipe-line sheet:** the same disabling, without pre-fill (a unit-less quantified line already
   inherits at apply time).
8. **Migration:** two `UPDATE` statements, a test that runs the committed SQL against seeded rows,
   and comments in `schema.prisma`. Applied to dev.
9. **Verification:** full suite, lint and build. UAT on dev as `uat-owner`:
   - „250 g Butter" shows „250 g";
   - a bare „Butter" shows no unit;
   - its sheet shows EINHEIT disabled; typing „100" pre-filled „g" and saving showed „100 g";
   - clearing MENGE emptied and disabled EINHEIT, and after saving the row was bare again;
   - a bare recipe line shows „—" with EINHEIT disabled. Recipes were switched on in the UAT project
     for this check and switched off again afterwards.

## 3. Core components built

- `src/lib/units/requireQuantity.ts`: `unitForQuantity`, the single definition of the invariant.
- `src/lib/lists/operations.ts`: the Slice 22a line in `add_item` step 5, and the three-way `data`
  choice in `update_item`.
- `src/lib/recipes/recipes.ts`: `toStoredUnit(quantity, unit)`.
- `src/lib/catalog/mergePlan.ts`: the quantity guard in `freezeDuplicateUnit`, and the bare branch
  of `combineRecipeLines`.
- `src/app/lists/[listId]/EntrySheet.tsx`: `unitTouched`, the reworked `changeQuantity`, and the
  disabled EINHEIT.
- `src/app/lists/[listId]/EntryRow.tsx` / `page.tsx`: `ListEntry.defaultUnit` and its mapping.
- `src/app/projects/[projectId]/rezepte/[recipeId]/RecipeItemSheet.tsx`: `changeQuantity` and the
  disabled EINHEIT.
- `prisma/migrations/20261231100310_unit_requires_quantity_cleanup/migration.sql` and
  `src/test/migrations/unit-requires-quantity-cleanup.test.ts`.

## 4. Most important lines of code

```ts
export function unitForQuantity(quantity: number | null, unit: string | null): string | null {
  return quantity === null ? null : unit;
}
```
The whole slice in one line. Every write path calls it (directly or through `toStoredUnit`), so the
rule cannot drift between lists and recipes.

```ts
effectiveUnit = unitForQuantity(quantity, effectiveUnit);
```
(`add_item`, right after U3 scaling, before `findMergeTarget`.) The position matters. After U3, a
same-group spelling swap on a bare add is dropped too. Before matching, every bare wish lands in the
null bucket, so D1's presence merge works no matter which unit the catalog or the caller named.
`flowBackUnit` is computed from `operation.unit`, not from this value, so the catalog still learns.

```ts
const written = await db.listItem.updateMany({
  where: { id: item.id, quantity: { not: null } },
  data: { unit: operation.value as string },
});
if (written.count === 0) await db.listItem.update({ where: { id: item.id }, data: { unit: null } });
// ...and for quantity → null:  { quantity: null, unit: null }
```
(`update_item`) The one deliberate exception to "one field per op" (Q4), and its mirror (Q5). Per-field
last-writer-wins exists so that edits to independent fields both survive. The unit is no longer
independent: a "clear quantity" and a "set unit" converge on „no quantity, no unit" in either order.
The condition lives in the UPDATE's WHERE (compare-and-set), so Postgres re-checks it on the locked
row. A decision made on the earlier read could be stale and would later trip the CHECK constraint.

```ts
const refill = clearedUnit !== "" ? clearedUnit : entry.defaultUnit;
if (quantity.trim() === "" && unit === "" && !unitTouched && refill !== null) {
  setUnit(refill);
  setAnchor({ quantity: text, unit: refill });
```
(`EntrySheet.changeQuantity`) The pre-fill applies only on the step from „no amount" to „an amount",
only into an untouched EINHEIT, and it moves the conversion anchor, so changing „g" to „kg" afterwards
converts 1500 → 1,5. A unit taken away by clearing MENGE comes back first, so backspace-and-retype
keeps „Becher".

```ts
const unit = toStoredUnit(quantity, input.unit);
```
(`addRecipeItem`) Derive and „Artikel hinzufügen…" both write through here, so this one call covers
four recipe write paths.

```sql
UPDATE "list_items" SET "unit" = NULL, "updated_at" = now() AT TIME ZONE 'UTC'
  WHERE "quantity" IS NULL AND "unit" IS NOT NULL;
```
The cleanup. Bumping `updated_at` moves open lists' sync cursors past the rows, so pollers refetch
them. `AT TIME ZONE 'UTC'` matches Prisma's convention of a timezone-less column holding UTC.

## 5. Architecture contribution

The slice turns an implicit display problem into a **domain invariant** with one definition and
explicit enforcement points. It also simplifies the merge model: with no unit on bare rows, D1's
"no unit" bucket is the single bucket for every bare wish, and `findMergeTarget` stayed untouched.
`ListEntry` gains `defaultUnit`. Since polling only triggers `router.refresh()`, the delta contract
did not change.

What comes next:
- **Part B (follow-up PR):** sweep again, then add `CHECK (unit IS NULL OR quantity IS NOT NULL)` on
  both tables, so that every future writer is held to the rule by the database. This includes
  Slice 24's agent apply. It must wait until this slice runs in production, because a CHECK that
  lands before the code would reject the old code's bare adds. After Part B, a Vercel rollback past
  this slice needs the constraints dropped first.

## Addendum — Part B: the CHECK constraints (phase 2)

**What was achieved.** The rule now also lives in the database. Migration
`20270101100000_unit_requires_quantity_check` sweeps once more, then adds
`list_items_unit_requires_quantity` and `recipe_items_unit_requires_quantity`, both
`CHECK ("unit" IS NULL OR "quantity" IS NOT NULL)`. Any writer that stores a unit without a quantity
now fails with SQLSTATE `23514` (check_violation), whether it's raw SQL, a future agent write
(Slice 24) or a forgotten code path, including an `UPDATE` that clears the quantity but not the unit.
It was opened only after Part A was Ready in production and the Slice 23 worktree had rebased onto
it, because pre-22a code stores units on bare adds and would break against the constraint.

**Steps taken.**
- Wrote the phase 2 SQL verbatim from spec §6, with phase 1's `now() AT TIME ZONE 'UTC'`.
- Changed the comments on both `unit` columns in `schema.prisma` to name the constraints.
  Prisma does not model CHECK constraints, so those comments are their only trace in the schema.
- Tests (`src/test/migrations/unit-requires-quantity-check.test.ts`): raw inserts of a quantity-less
  row with a unit are rejected with `23514` in both tables; valid rows are accepted; an `UPDATE`
  that clears only the quantity is rejected; and the production path works: with the constraints
  dropped and violating rows seeded, the real phase 2 file sweeps them and then adds the constraints.
- The phase 1 test seeds exactly the rows the constraint now rejects. It therefore drops the
  constraints before each test (the state production was in between the phases) and restores them
  afterwards by running the real phase 2 file. The SQL reader moved into a shared helper,
  `src/test/migrations/migrationSql.ts`.
- Applied to dev with `prisma migrate dev`; 0 rows needed sweeping.
- **Spec §9 open point, verified:** a `prisma migrate dev --create-only --name drift_probe` after
  the constraint landed produced an empty migration, with no `DROP CONSTRAINT`. Prisma's drift
  detection leaves hand-written CHECKs alone. The probe folder was deleted.

**Most important lines.**
```sql
ALTER TABLE "list_items"   ADD CONSTRAINT "list_items_unit_requires_quantity"   CHECK ("unit" IS NULL OR "quantity" IS NOT NULL);
```
`unitForQuantity` keeps the app's own writes valid; this line holds every other writer to the same
rule. The constraint is validated inline (not `NOT VALID` + `VALIDATE`) because both tables are
small and were swept by the statements just before it.

**Rollback note (spec §6).** A Vercel rollback to a deployment older than Slice 22a would run code
that inherits units on bare adds, and every such add would fail. Before rolling back that far, drop
both constraints:
```sql
ALTER TABLE "list_items"   DROP CONSTRAINT "list_items_unit_requires_quantity";
ALTER TABLE "recipe_items" DROP CONSTRAINT "recipe_items_unit_requires_quantity";
```
A Vercel rollback never undoes a migration by itself.
