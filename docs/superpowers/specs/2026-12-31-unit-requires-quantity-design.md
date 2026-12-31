# Smart Lists — A Unit Only With a Quantity (Slice 22a) — Design

**Date:** 2026-12-31
**Status:** Draft design, awaiting owner review. No implementation plan yet.
**Supersedes:** nothing. Changes the inheritance rule of the [MVP design](2026-06-02-smart-lists-mvp-design.md)
§4.4/§4.5 (`add_item` step 5, `update_item`), the recipe-line rules of the
[recipes design](2026-09-13-smart-lists-recipes-design.md) §2/§3, and the two recipe helpers of the
[agent design](2026-12-30-smart-lists-agent-design.md) §9 (catalog merge, shipped in Slice 22).

---

## 1. What this changes, and why

A unit describes an amount. Without an amount it says nothing: „Butter · g" on a list means the
same as „Butter", but reads as if a number were missing. Today the app produces exactly that row.
A bare „Butter" add inherits the catalog's default unit „g" (`add_item` step 5,
`src/lib/lists/operations.ts`), the row prints „g" on its own, and the entry sheet opens with
EINHEIT „G" and an empty MENGE.

It also has a merge cost. Since D1 treats „no unit" as its own bucket, a bare „Butter · g" and a
bare „Butter" are two different wishes to `findMergeTarget` and both stay on the list. The same
applies after a catalog merge (Slice 22): bare „Quack · Becher" next to bare „Quark · g" stays two
rows.

The fix is one invariant, enforced everywhere an entry or a recipe line is written:

> **An entry or a recipe line carries a unit only when it carries a quantity.**
> `unit IS NULL OR quantity IS NOT NULL`

The catalog is not affected. An article keeps its `defaultUnit`; it is simply only *used* when
there is a quantity.

### Locked decisions

| # | Decision |
|---|---|
| Q1 | The invariant applies to `list_items` **and** `recipe_items`. Catalog items keep `defaultUnit` regardless. |
| Q2 | `add_item` inherits the catalog default unit **only when the resulting quantity is non-null**. A quantity-less add stores `unit = null`, even if a unit was supplied. |
| Q3 | An explicitly supplied unit still **flows back** to the catalog default as today (subject to U7), even when the row itself stores `null`. Teaching the catalog and decorating the row are separate things. |
| Q4 | `update_item(quantity → null)` also clears the row's unit, in the **same** UPDATE. This is the one deliberate exception to "an operation writes exactly one field" (MVP §4.5, U10). See §3.2 for why last-writer-wins still holds. |
| Q5 | `update_item(unit → non-null)` on a row whose quantity is null stores `null` (no error, so a stale or replayed op stays idempotent). Flow-back still applies (Q3). |
| Q6 | `update_item(quantity → number)` **never infers** a unit on the server. The entry sheet shows and sends the unit (Q7), so what the user sees is what is saved. |
| Q7 | Entry sheet: EINHEIT is **disabled while MENGE is empty**. Clearing MENGE clears the EINHEIT draft. Typing a MENGE into an entry with an empty, untouched EINHEIT **pre-fills the catalog default**, which the user may change or clear. |
| Q8 | Recipe-line sheet: EINHEIT is disabled while MENGE is empty and cleared with it. **No pre-fill**: a quantified line with no unit still inherits the catalog default at apply time (recipes design §2). |
| Q9 | Recipe lines without a quantity no longer inherit a unit at apply time. This falls out of Q2: apply goes through `add_item`. |
| Q10 | Catalog merge helpers: `freezeDuplicateUnit` never freezes a unit onto a quantity-less line, and `combineRecipeLines` returns `unit: null` when neither line has a quantity. |
| Q11 | `findMergeTarget` and D1 stay **unchanged**. Once every quantity-less row has `unit = null`, bare wishes for one article always share the null bucket and presence-merge. |
| Q12 | `formatQuantityLabel` never prints a unit without a quantity (defense for stale client state). |
| Q13 | Existing data is cleaned by a migration, and the invariant becomes a **database CHECK constraint**, in two phases (§6), because a CHECK that lands before the code would break adds from the still-deployed code. |
| Q14 | Bare duplicates that the cleanup creates on one list (a former „Butter · g" next to „Butter") are **not** merged by the migration. They are rare and harmless, and the user can delete one by hand. |

---

## 2. The rule as code

One pure helper, used by every write path so the rule exists in one place:

```ts
// src/lib/units/requireQuantity.ts
/** The unit a row may store: its own unit when it has a quantity, otherwise null (Q1). */
export function unitForQuantity(quantity: number | null, unit: string | null): string | null {
  return quantity === null ? null : unit;
}
```

No Prisma, no React, importable from server and client.

---

## 3. List entries

### 3.1 `add_item` (step 5)

After step 5 has resolved `effectiveUnit` and U3 has scaled it, apply `unitForQuantity(quantity,
effectiveUnit)`. Order matters:

1. Resolve explicit-vs-inherited unit (unchanged).
2. U3 scaling (unchanged; with a null quantity it only swaps the spelling, which step 3 then drops).
3. **New:** `effectiveUnit = unitForQuantity(quantity, effectiveUnit)`.
4. Merge matching with `findMergeTarget` and the create both see the normalized value.

`flowBackUnit` (U7) is computed from `operation.unit` as today and is **not** affected (Q3).

Consequences:
- A bare add („Butter") always lands in the null bucket, so it presence-merges with any bare row of
  the same article.
- Recipe apply (`src/lib/recipes/apply.ts`) passes `unit: planned.unit ?? undefined`. For a
  quantity-less line, step 3 drops the inherited unit (Q9). `apply.ts` needs only a comment update.
- Replays of an existing row id return the stored row as today. A replay through the ledger is
  unaffected, because the ledger stores no unit.

### 3.2 `update_item`

| Op | Row before | Write |
|---|---|---|
| `quantity → null` | any | `{ quantity: null, unit: null }` (Q4) |
| `quantity → n` | any | `{ quantity: n }`, unit untouched (Q6) |
| `unit → u` | quantity non-null | `{ unit: u }` (unchanged) |
| `unit → u` | quantity null | `{ unit: null }`, flow-back of `u` still runs (Q5) |
| `unit → null` | any | `{ unit: null }` (unchanged) |

**Why LWW still holds with Q4.** Per-field last-writer-wins exists so that two people editing
*different* fields of one entry both keep their edit. Here the unit is no longer independent: it
is only meaningful while a quantity exists. Take both orders for A clearing the quantity and B
setting a unit:
- B first, then A: A's clear empties the unit as well. The invariant holds.
- A first, then B: B's unit lands on a quantity-less row and is stored as `null` (Q5), but still
  teaches the catalog. The invariant holds.

Both orders converge on „no quantity, no unit". That is the only state the domain allows, so this
is not a lost update.

The decision for the `unit → u` case is made on the row as loaded by the op's `findFirst`. Two ops
racing on one row are already serialized per field by the existing LWW model. The CHECK (§6) is the
backstop if a future path forgets the rule: it fails loudly instead of storing a bad row.

### 3.3 Entry sheet (`src/app/lists/[listId]/EntrySheet.tsx`)

- EINHEIT is `disabled` while the MENGE draft is empty (after trim). The existing hint line
  („Kategorie und Einheit werden als neuer Standard im Katalog gemerkt.") stays.
- Clearing MENGE sets the EINHEIT draft to `""`. `collectChanges` then sends `quantity: null`. It
  may also send `unit: null`, which is harmless (Q4 already cleared it).
- When MENGE goes from empty to non-empty, and EINHEIT is empty and the user has not typed in it
  during this sheet session, EINHEIT is pre-filled with the article's catalog default (Q7). Unit
  conversion (U9) anchors on the pre-filled value like on any other.
- `updateEntryAction` (`src/app/lists/[listId]/page.tsx`) already applies quantity before unit. A
  comment there now states that this order is **required**: a unit sent before its quantity would
  be dropped by Q5.

**Plumbing for the pre-fill.** `ListEntry` gains `defaultUnit: string | null`, read from the
catalog row that the page load and the delta (`src/lib/lists/delta.ts`) already join for the name.
A catalog default changed elsewhere does not bump this row's `updatedAt`, so the sheet can pre-fill
a slightly stale default. That is acceptable: the value is a suggestion the user sees before saving.

### 3.4 Labels

`formatQuantityLabel(quantity, unit)` returns `""` when `quantity` is null, whatever the unit (Q12).
This covers the entry row, the derive-recipe sheet and the recipe detail (which prints „—").

---

## 4. Recipe lines

All writers in `src/lib/recipes/recipes.ts` go through one normalization. `toStoredUnit` gains the
quantity: `toStoredUnit(quantity, unit)` = trim/blank-to-null, then `unitForQuantity`.

- `addRecipeItem` (create and the update branch of its upsert), `updateRecipeItem`, and
  `addRecipeItemFromRow` (parsed text without a number) store `unit = null` for a quantity-less line.
- `deriveRecipe` (`src/lib/recipes/derive.ts`) copies list rows, which are already normalized. It
  still routes through the same normalization so the rule does not depend on the source being clean.
- `RecipeItemSheet`: EINHEIT disabled while MENGE is empty, cleared with it, no pre-fill (Q8).
- `expandRecipe` is unchanged: a null quantity already stays null, and the unit drop happens in
  `add_item` (Q9).

---

## 5. Catalog merge helpers (`src/lib/catalog/mergePlan.ts`)

Shipped in Slice 22. Two adjustments (Q10):

- `freezeDuplicateUnit(lineQuantity, lineUnit, duplicateDefault, survivorFinalDefault)`: the
  freeze exists so that „2" inheriting „Becher" stays 2 Becher after the move. A line without a
  quantity has no amount to protect, so it returns `null`. The caller in `mergeArticles.ts` passes
  `line.quantity`.
- `combineRecipeLines`: the "neither has a number" branch returns `{ quantity: null, unit: null }`
  instead of the survivor's stored unit. The test row `both unquantified keeps survivor` changes
  its expectation accordingly.

`planListMerge` needs no change. It decides through `findMergeTarget`, and after the migration
every quantity-less row is in the null bucket (Q11).

---

## 6. Migration — two phases

Both migrations are hand-written SQL. Neither changes `schema.prisma`, because Prisma does not model
CHECK constraints. `schema.prisma` gets a comment on `ListItem.unit` and `RecipeItem.unit` naming the
constraint, so nobody "simplifies" it away.

### Why two phases

The runbook's migration gate migrates production **before** the merge, which is safe only for
additive changes. A CHECK constraint is not additive: until Slice 22a's code is deployed,
production still inherits units on bare adds, and every such add would violate the CHECK and fail.
So the constraint can only land once production runs the new code.

### Phase 1 — data cleanup (in the Slice 22a PR)

`prisma/migrations/<ts>_unit_requires_quantity_cleanup/migration.sql`:

```sql
-- A unit describes an amount; rows without a quantity drop it (Slice 22a, Q1).
-- updated_at is bumped so polling clients refetch the row (Prisma's @updatedAt does not fire for raw SQL).
UPDATE "list_items"   SET "unit" = NULL, "updated_at" = now() WHERE "quantity" IS NULL AND "unit" IS NOT NULL;
UPDATE "recipe_items" SET "unit" = NULL                     WHERE "quantity" IS NULL AND "unit" IS NOT NULL;
```

The old code tolerates this. Between the production migration and the deploy, the old code can
create a few new violating rows. Phase 2 sweeps them up.

### Phase 2 — the constraint (follow-up PR, after Slice 22a is Ready in production)

`prisma/migrations/<ts>_unit_requires_quantity_check/migration.sql`:

```sql
-- Sweep rows the old code wrote between phase 1 and the Slice 22a deploy.
UPDATE "list_items"   SET "unit" = NULL, "updated_at" = now() WHERE "quantity" IS NULL AND "unit" IS NOT NULL;
UPDATE "recipe_items" SET "unit" = NULL                     WHERE "quantity" IS NULL AND "unit" IS NOT NULL;
-- The invariant, enforced for every writer, including ones that do not exist yet (Slice 24's agent apply).
ALTER TABLE "list_items"   ADD CONSTRAINT "list_items_unit_requires_quantity"   CHECK ("unit" IS NULL OR "quantity" IS NOT NULL);
ALTER TABLE "recipe_items" ADD CONSTRAINT "recipe_items_unit_requires_quantity" CHECK ("unit" IS NULL OR "quantity" IS NOT NULL);
```

Both tables are small, so validating the constraint inline (rather than `NOT VALID` + `VALIDATE`)
is fine.

### PR obligations (AGENTS.md)

- Each PR lists its migration and quotes the `UPDATE` statements, plus the `ALTER TABLE` statements
  in phase 2 (they are `ADD CONSTRAINT`, not `ALTER … TYPE`, but they can reject writes, so they
  are quoted anyway).
- The owner migrates production before each merge, as the gate requires. Before phase 1, an
  optional read-only count shows what the cleanup will touch:
  ```sql
  SELECT 'list_items', count(*) FROM list_items WHERE quantity IS NULL AND unit IS NOT NULL
  UNION ALL SELECT 'recipe_items', count(*) FROM recipe_items WHERE quantity IS NULL AND unit IS NOT NULL;
  ```
- A Vercel rollback after phase 2 rolls back to code that would violate the CHECK. If a rollback
  past Slice 22a is ever needed, drop the two constraints first.

---

## 7. Testing

Test-first, in the existing seams:

- **Pure:** `unitForQuantity` table. `formatQuantityLabel(null, "g") === ""`. The `freezeDuplicateUnit`
  and `combineRecipeLines` tables gain or change the quantity-less rows (§5).
- **`add_item` (DB):** a bare add of an article with default „g" stores `unit = null`. „250 Butter"
  stores 250 g. A bare add with an explicit unit stores `null` and still flows the unit back. A
  bare add next to an existing bare row presence-merges (it used to stay apart when the default
  differed). Recipe apply of a quantity-less line stores no unit; a quantified line with no unit
  still inherits.
- **`update_item` (DB):** each row of the §3.2 table, including both orders of the
  clear-vs-set-unit race ending in „no quantity, no unit".
- **Recipes (DB):** `addRecipeItem`, `updateRecipeItem`, `addRecipeItemFromRow`, `deriveRecipe` store
  no unit without a quantity.
- **Catalog merge (DB):** a quantity-less duplicate recipe line with a differing default moves
  without a frozen unit.
- **Components (jsdom):** EINHEIT is disabled with empty MENGE, cleared when MENGE is cleared,
  pre-filled with the default on first MENGE input and not overwritten after the user typed in it.
  `RecipeItemSheet` disables without pre-fill.
- **Migration (test branch):** after `migrate deploy` with phase 2, a raw insert of a unit without a
  quantity is rejected by the constraint. Phase 1's cleanup is covered by the same test seeding a
  violating row before the cleanup statement runs.

---

## 8. Delivery

| Part | Content | Gate |
|---|---|---|
| **22a** | §2–§5, phase 1 migration, tests, implementation review | Owner runs phase 1 on production, then merges |
| **22a-2** | Phase 2 migration, its test, a short addendum to the 22a review | Only after 22a is Ready in production; owner runs phase 2, then merges |

Slice 22a has no dependency on the assistant slices (23–26). It should land before Slice 24, whose
agent apply writes entries and recipe lines and should meet the CHECK from day one.

---

## 9. Open points to verify (not decisions)

- Prisma drift detection ignores hand-written CHECK constraints (no spurious drop in a later
  `migrate dev`). Verify on the dev branch before writing phase 2.
- How the delta exposes `defaultUnit` (a field on each entry vs. a per-response map keyed by
  `catalogItemId`), decided by what the existing delta query already selects.
