# Slice 22a — A Unit Only With a Quantity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** List entries and recipe lines carry a unit only when they carry a quantity. Every write
path enforces this, existing rows are cleaned by a data migration, and a later follow-up (Part B)
adds a CHECK constraint.

**Architecture:** One pure helper, `unitForQuantity`, holds the rule. Each write path calls it:
`add_item` step 5, `update_item`, and the recipe writers' `toStoredUnit`. The Slice 22
recipe-merge helpers get a matching quantity guard. The two sheets disable EINHEIT without MENGE,
and the entry sheet pre-fills the catalog default (`ListEntry.defaultUnit`). Part A ships a
data-only migration. Part B is a separate PR, opened once Part A runs in production, that adds the
CHECK constraints.

**Tech Stack:** Next.js 16 App Router (Server Actions), TypeScript, Prisma/Neon, Vitest + Testing Library.

**Spec:** [docs/superpowers/specs/2026-12-31-unit-requires-quantity-design.md](../specs/2026-12-31-unit-requires-quantity-design.md)
(decisions Q1–Q14; §6 for the migration).

## Global Constraints

- The invariant: `unit IS NULL OR quantity IS NOT NULL`, for `list_items` and `recipe_items`.
  Catalog `defaultUnit` is untouched (Q1).
- `findMergeTarget`, D1 and U3/U7 are **unchanged** (Q11). Do not edit `src/lib/lists/merge.ts`.
- An explicitly supplied unit still flows back to the catalog (Q3, Q5), even when the row stores
  `null`. U7 (same-group units skip flow-back on add) still applies.
- `update_item(quantity → null)` writes `{ quantity: null, unit: null }` in **one** `update` (Q4).
  `update_item(quantity → n)` never infers a unit (Q6).
- No new user-facing strings. The existing hint „Kategorie und Einheit werden als neuer Standard im
  Katalog gemerkt." stays.
- The delta endpoint is a refresh trigger only (`ListSyncPoller` calls `router.refresh()`), so
  `defaultUnit` goes on `ListEntry` through the page mapping. `DeltaItem` is **not** changed. This
  settles spec §9's second open point.
- Part A's migration is data-only: no `schema.prisma` model change, no CHECK. Part B is a separate
  PR and must not start before Part A is Ready in production.
- AGENTS.md documentation standard: what + why comment on every function, reasoning comments on
  non-obvious lines, named patterns named, existing comments never thinned. Code and comments in
  English.
- Component tests: `// @vitest-environment jsdom`, Testing Library, roles and text, never CSS-Module
  class names. DB tests run on the Neon `test` branch (`.env.test`). Never reuse `.env`'s URL.
- Deploying is a PR. Never push to `main`, never run `gh pr merge`. The PR lists the migration and
  quotes its `UPDATE` statements. The owner runs it on production before merging.

## Review Focus

1. **A pre-filled unit converts like a typed one.** Type „1500" into a bare „Butter" (default „g"),
   EINHEIT pre-fills „g", then change it to „kg": MENGE shows „1,5". The pre-fill must move the
   U9 anchor. → Task 6.
2. **Clear MENGE and retype it.** Type „2" (pre-fills „g"), change EINHEIT to „Becher", clear
   MENGE (EINHEIT empties and disables), type „3": EINHEIT pre-fills „g" again. Clearing resets the
   "user typed a unit" flag. → Task 6.
3. **An article with no catalog default.** Typing MENGE leaves EINHEIT empty and enabled. No
   pre-fill of `""` or `"null"`. → Task 6.
4. **A bare same-group add** („Milch", unit „ml", no quantity) next to a bare „Milch" row of an „l"
   article. It presence-merges, the row's unit stays `null`, and the catalog default stays „l"
   (U7). This replaces the existing test that expected `unit "l"`. → Task 2.
5. **A unit op that arrives before its quantity op** (a stale client or an out-of-order replay on
   a quantity-less row). The row stores `null`, the unit still becomes the catalog default, and a
   later `quantity → 2` leaves the unit `null`. → Task 3.

---

## Part A — Slice 22a PR

### Task 1: The rule and the label

**Files:**
- Create: `src/lib/units/requireQuantity.ts`
- Create: `src/lib/units/requireQuantity.test.ts`
- Modify: `src/lib/format/quantity.ts` (`formatQuantityLabel`)
- Modify: `src/lib/format/quantity.test.ts:44-46`

**Interfaces:**
- Produces: `unitForQuantity(quantity: number | null, unit: string | null): string | null`. It
  returns `null` when `quantity === null`, and otherwise `unit` unchanged (no trimming, since callers
  already normalize).

- [ ] **Step 1: Write the failing tests**

```ts
// requireQuantity.test.ts
it.each([
  [null, "g", null],
  [null, null, null],
  [250, "g", "g"],
  [2, null, null],
])("unitForQuantity(%s, %s) → %s", (q, u, expected) => {
  expect(unitForQuantity(q, u)).toBe(expected);
});
```

In `quantity.test.ts`, replace „prints the unit alone when there is no quantity" with:

```ts
it("never prints a unit without a quantity (Slice 22a, Q12)", () => {
  expect(formatQuantityLabel(null, "Packung")).toBe("");
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/units/requireQuantity.test.ts src/lib/format/quantity.test.ts`.
  Expected: FAIL (module missing; label returns „Packung").

- [ ] **Step 3: Implement** `unitForQuantity`. Make `formatQuantityLabel` return `""` when
  `quantity === null`, and update its doc comment ("both halves optional" no longer holds for the
  unit).

- [ ] **Step 4: Run the same command.** Expected: PASS.

- [ ] **Step 5: Commit** `feat(units): a unit only with a quantity — rule and label`.

### Task 2: `add_item` inherits a unit only with a quantity

**Files:**
- Modify: `src/lib/lists/operations.ts` (step 5 / U3 block, around lines 314–338)
- Modify: `src/lib/recipes/apply.ts:112-117` (comment only)
- Test: `src/lib/lists/operations.test.ts`, `src/lib/recipes/apply.test.ts`

**Interfaces:**
- Consumes: `unitForQuantity` (Task 1).

- [ ] **Step 1: Update and add tests in `operations.test.ts`**

  - In „inherits category/unit from the catalog defaults when not supplied" (line 95), give the add
    `quantity: 1` so it still proves unit inheritance (`unit "Stück"`).
  - Add a test after it:
    ```ts
    it("does not inherit the default unit without a quantity (Slice 22a, Q2)", async () => {
      await catalog("Butter", "g");
      const { item } = await add({ name: "Butter" });
      expect(item!.unit).toBeNull();
    });
    it("stores no unit for a bare add with an explicit unit, but still flows it back (Q3)", async () => {
      const butter = await catalog("Butter", null);
      const { item } = await add({ name: "Butter", unit: "Packung" });
      expect(item!.unit).toBeNull();
      expect(await defaultUnitOf(butter.id)).toBe("Packung");
    });
    it("presence-merges two bare adds even when one named a unit", async () => {
      await catalog("Butter", "g");
      const first = await add({ name: "Butter" });
      const { item, merge } = await add({ name: "Butter", unit: "Becher" });
      expect(item!.id).toBe(first.item!.id);
      expect(merge).not.toBeNull();
    });
    ```
    `catalog` and `defaultUnitOf` (line 746) are hoisted function declarations, so they can be used
    here as they are.
  - Review Focus 4: change „presence-merges a bare same-group add" (line 829) so it expects
    `item!.unit` `toBeNull()`, and add `expect(await defaultUnitOf(milch.id)).toBe("l")` (capture
    `const milch = await catalog("Milch", "l")`).

- [ ] **Step 2: Add a test in `apply.test.ts`:** applying a recipe whose quantity-less line points
  at an article with a default unit creates an entry with `quantity: null, unit: null`. A
  quantified line with `unit: null` still produces the default unit. Use the file's existing
  fixture helpers.

- [ ] **Step 3: Run** `npx vitest run src/lib/lists/operations.test.ts src/lib/recipes/apply.test.ts`.
  Expected: the new and changed tests FAIL.

- [ ] **Step 4: Implement.** In step 5, directly after the `scaleToDefault` block, add
  `effectiveUnit = unitForQuantity(quantity, effectiveUnit);` with a comment citing Q2. Do not
  change `flowBackUnit`. Rewrite the step-5 comment that says two inheriting adds share a bucket,
  so it says "only quantified adds inherit". In `apply.ts`, extend the comment at line 114: a
  quantity-less line inherits nothing, because `add_item` drops the unit (Q9).

- [ ] **Step 5: Run the same command.** Expected: PASS.

- [ ] **Step 6: Commit** `feat(lists): add_item inherits a unit only with a quantity`.

### Task 3: `update_item` keeps the invariant

**Files:**
- Modify: `src/lib/lists/operations.ts` (`case "update_item"`, around line 524)
- Modify: `src/app/lists/[listId]/page.tsx` (`updateEntryAction`, comment only)
- Test: `src/lib/lists/operations.test.ts` (`describe("update_item")`)

**Interfaces:**
- Consumes: none. The rule here is the §3.2 table, not `unitForQuantity`'s signature.

- [ ] **Step 1: Write the failing tests** (one `it` per row of spec §3.2, using `addMilk()` →
  1 l):

```ts
it("clearing the quantity also clears the unit (Q4)", async () => {
  const milk = await addMilk();
  const row = await applyOperation(db, list, { op: "update_item", itemId: milk.id, field: "quantity", value: null });
  expect(row).toMatchObject({ quantity: null, unit: null });
});
it("setting a quantity never infers a unit (Q6)", async () => { /* bare Milch row (catalog default "l") → quantity 2 → unit null */ });
it("a unit on a quantity-less row is stored as null but flows back (Q5, Review Focus 5)", async () => {
  // bare row; update unit "Flasche" → row.unit null, catalog defaultUnit "Flasche";
  // then update quantity 2 → row.unit still null
});
it("a unit on a quantified row is stored as before", async () => { /* 1 l → unit "ml" → "ml" */ });
```

Both orders of the clear-vs-set race are covered by the first and third tests.

- [ ] **Step 2: Run** `npx vitest run src/lib/lists/operations.test.ts -t update_item`. Expected: the
  new tests FAIL.

- [ ] **Step 3: Implement.** Build the `data` object before the single `listItem.update`:
  - `field === "quantity" && value === null` → `{ quantity: null, unit: null }`
  - `field === "unit" && item.quantity === null` → `{ unit: null }`
  - otherwise → `{ [field]: value }` as today.

  Flow-back keeps using `operation.value`. Comment the exception to "one field per op" with the
  convergence argument from spec §3.2.

  In `updateEntryAction`, add a comment above the `pending.push` sequence: quantity **must** be
  applied before unit, because a unit sent first onto a quantity-less row is dropped (Q5).

- [ ] **Step 4: Run the same command.** Expected: PASS.

- [ ] **Step 5: Commit** `feat(lists): update_item keeps a unit only with a quantity`.

### Task 4: Recipe lines store no unit without a quantity

**Files:**
- Modify: `src/lib/recipes/recipes.ts` (`toStoredUnit` at line 350, its calls at lines 411 and 465)
- Test: `src/lib/recipes/recipes.test.ts`, `src/lib/recipes/derive.test.ts`

**Interfaces:**
- Consumes: `unitForQuantity` (Task 1).
- Produces: `toStoredUnit(quantity: number | null, unit: string | null | undefined): string | null`
  (module-private). It trims blanks to null, then applies `unitForQuantity`.

`deriveRecipe` and `addRecipeItemFromRow` both write through `addRecipeItem`, so they need no
code change, only tests.

- [ ] **Step 1: Write the failing tests**
  - `addRecipeItem` with `quantity: null, unit: "Prise"` → line `unit: null`. Upserting an existing
    line to `quantity: null, unit: "g"` → `unit: null`.
  - `updateRecipeItem` with `quantity: null, unit: "g"` → `unit: null`. With `quantity: 2,
    unit: null` → `unit: null` (inherit at apply, unchanged).
  - `addRecipeItemFromRow` with text „Salz" for an article whose default is „Prise" → `quantity:
    null, unit: null`.
  - `derive.test.ts`: deriving from a list row `{ quantity: null, unit: "g" }` (inserted raw) → line
    `unit: null`.

- [ ] **Step 2: Run** `npx vitest run src/lib/recipes`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement** the new `toStoredUnit` signature and pass `quantity` at both call sites.
  Update the doc comments on `UpdateRecipeItemInput.unit` and `AddRecipeItemInput.unit`: null means
  inherit only for a quantified line.

- [ ] **Step 4: Run the same command.** Expected: PASS.

- [ ] **Step 5: Commit** `feat(recipes): a recipe line carries a unit only with a quantity`.

### Task 5: Catalog merge helpers

**Files:**
- Modify: `src/lib/catalog/mergePlan.ts` (`freezeDuplicateUnit`, `combineRecipeLines`)
- Modify: `src/lib/catalog/mergeArticles.ts:253` (call site)
- Test: `src/lib/catalog/mergePlan.test.ts:89-112`, `src/lib/catalog/mergeArticles.test.ts`

**Interfaces:**
- Produces: `freezeDuplicateUnit(lineQuantity: number | null, lineUnit: string | null, duplicateDefault: string | null, survivorFinalDefault: string | null): string | null`.
  `combineRecipeLines` keeps its signature.

- [ ] **Step 1: Update the tables in `mergePlan.test.ts`**
  - `combineRecipeLines`: rename „both unquantified keeps survivor" to „both unquantified carry no
    unit", expecting `{ quantity: null, unit: null }`.
  - `freezeDuplicateUnit`: prepend a quantity argument (`2`) to the four existing rows, and add
    `["no quantity, nothing to freeze", null, null, "Becher", "g", null]`.
  - `mergeArticles.test.ts`: add „moves a quantity-less duplicate recipe line without freezing a
    unit". Quack (default „Becher") has line `(null, null)`; merge into Quark (default „g"); the line
    is `{ quantity: null, unit: null }`.

- [ ] **Step 2: Run** `npx vitest run src/lib/catalog`. Expected: the changed rows FAIL.

- [ ] **Step 3: Implement.** `freezeDuplicateUnit` returns `null` when `lineQuantity === null`, before
  its existing logic. The "neither has a number" branch of `combineRecipeLines` returns
  `{ quantity: null, unit: null }`. `mergeArticles.ts` passes `line.quantity` first. Update both doc
  comments (Q10).

- [ ] **Step 4: Run the same command.** Expected: PASS.

- [ ] **Step 5: Commit** `feat(catalog): merge helpers keep a unit only with a quantity`.

### Task 6: Entry sheet — EINHEIT follows MENGE

**Files:**
- Modify: `src/app/lists/[listId]/EntryRow.tsx` (`ListEntry`)
- Modify: `src/app/lists/[listId]/page.tsx:135-142` (mapping)
- Modify: `src/app/lists/[listId]/EntrySheet.tsx`
- Test: `src/app/lists/[listId]/EntrySheet.test.tsx`. Fixtures in `EntryRow.test.tsx` and
  `ListBody.test.tsx` also gain the new field.

**Interfaces:**
- Produces: `ListEntry.defaultUnit: string | null`, the article's catalog default, mapped from
  `item.catalogItem.defaultUnit`. Required, not optional, so a forgotten mapping fails `npm run build`.

- [ ] **Step 1: Write the failing tests** (fixture `butter = { …, quantity: null, unit: null,
  defaultUnit: "g" }`; add `defaultUnit: "l"` to `milch`):

```ts
it("disables EINHEIT while MENGE is empty", () => {
  renderSheet({ entry: butter });
  expect(screen.getByLabelText("Einheit")).toBeDisabled();
});
it("pre-fills the catalog default when MENGE is typed", async () => {
  renderSheet({ entry: butter });
  await userEvent.type(screen.getByLabelText("Menge"), "250");
  expect(screen.getByLabelText("Einheit")).toBeEnabled();
  expect(screen.getByLabelText("Einheit")).toHaveValue("g");
});
it("converts from a pre-filled unit (Review Focus 1)", async () => {
  // butter: type "1500", then clear Einheit and type "kg" → Menge "1,5"
});
it("clears EINHEIT with MENGE and pre-fills again on retype (Review Focus 2)", async () => {
  // type "2" → change Einheit to "Becher" → clear Menge → Einheit "" and disabled → type "3" → Einheit "g"
});
it("leaves EINHEIT empty for an article without a default (Review Focus 3)", async () => {
  // butter with defaultUnit null: type "2" → Einheit "" and enabled
});
it("saves a cleared MENGE as quantity null and unit null", async () => {
  // milch: clear Menge, Fertig → onSave({ quantity: null, unit: null })
});
it("does not pre-fill when editing an existing quantity", async () => {
  // { ...milch, unit: null }: change Menge 1,5 → 2 → Einheit stays ""
});
```

- [ ] **Step 2: Run** `npx vitest run "src/app/lists/[listId]/EntrySheet.test.tsx"`. Expected: the new
  tests FAIL.

- [ ] **Step 3: Implement**
  - Add `defaultUnit` to `ListEntry` and to the page mapping. Update every fixture until
    `npm run lint` and `npx tsc --noEmit` are clean.
  - `EntrySheet`: add `unitTouched` state (false at mount). `changeUnit` sets it to true.
    `changeQuantity(text)`:
    - empty after trim → set the unit draft to `""`, `unitTouched` to false, anchor
      `{ quantity: text, unit: "" }`;
    - previous MENGE empty, unit draft empty, `!unitTouched` and `entry.defaultUnit` non-null → set
      the unit draft and the anchor's unit to `entry.defaultUnit`;
    - otherwise → as today.
  - EINHEIT `<TextField disabled={quantity.trim() === ""} …>`. `collectChanges` is unchanged: an
    empty draft already yields `unit: null`.

- [ ] **Step 4: Run** `npx vitest run "src/app/lists/[listId]"`. Expected: PASS.

- [ ] **Step 5: Commit** `feat(lists): entry sheet ties EINHEIT to MENGE`.

### Task 7: Recipe-line sheet — EINHEIT follows MENGE

**Files:**
- Modify: `src/app/projects/[projectId]/rezepte/[recipeId]/RecipeItemSheet.tsx`
- Test: `src/app/projects/[projectId]/rezepte/[recipeId]/RecipeItemSheet.test.tsx`

A disabled input is left out of the submitted `FormData`. The page action already maps a missing
`unit` to `null` (`page.tsx:125`), so no server change is needed. Add a comment at that line saying
the sheet relies on this.

- [ ] **Step 1: Write the failing tests:** EINHEIT is disabled for `{ quantity: null, unit: null }`.
  Clearing MENGE on `milch` empties EINHEIT and disables it. Typing MENGE into an empty line enables
  EINHEIT and leaves it empty (no pre-fill, Q8).

- [ ] **Step 2: Run** the test file. Expected: FAIL.

- [ ] **Step 3: Implement.** Use a `changeQuantity` that clears the unit draft when MENGE becomes
  empty, and `disabled={quantity.trim() === ""}` on EINHEIT. Comment why there is no pre-fill (null
  inherits at apply).

- [ ] **Step 4: Run** the test file. Expected: PASS.

- [ ] **Step 5: Commit** `feat(recipes): recipe-line sheet ties EINHEIT to MENGE`.

### Task 8: Phase 1 data migration

**Files:**
- Create: `prisma/migrations/<timestamp>_unit_requires_quantity_cleanup/migration.sql`
- Modify: `prisma/schema.prisma` (comments on `ListItem.unit` and `RecipeItem.unit` only)
- Create: `src/test/migrations/unit-requires-quantity-cleanup.test.ts`

- [ ] **Step 1: Create the empty migration:** `npx prisma migrate dev --create-only --name unit_requires_quantity_cleanup`.
  Expected: a new folder with an empty `migration.sql` and no schema diff. If Prisma reports a diff,
  stop and report it.

- [ ] **Step 2: Fill `migration.sql`** with the two `UPDATE` statements from spec §6 "Phase 1",
  verbatim, comments included.

- [ ] **Step 3: Write the test.** Seed one violating `list_items` row (`quantity: null, unit: "g"`,
  with an old `updatedAt`), one compliant row (`2, "g"`), and one violating `recipe_items` row.
  Read the migration file (find the folder by its `_unit_requires_quantity_cleanup` suffix), split
  it on `;`, and run each non-empty statement with `db.$executeRawUnsafe`. Assert that:
  - the violating list row has `unit: null` and a newer `updatedAt`;
  - the compliant row is unchanged;
  - the recipe row has `unit: null`.

- [ ] **Step 4: Run** `npx vitest run src/test/migrations`. Expected: PASS. The test branch also gets
  the migration through `global-setup.ts`.

- [ ] **Step 5: Apply to dev:** `npx prisma migrate dev`. Expected: "Applied migration … unit_requires_quantity_cleanup".
  Record how many rows it changed, using the read-only count query from spec §6 before applying.

- [ ] **Step 6: Add the schema comments** on `unit` in both models: "null whenever quantity is null
  (Slice 22a, spec Q1). Enforced in code today; a CHECK constraint will enforce it in the database
  (spec §6 phase 2)."

- [ ] **Step 7: Commit** `feat(db): clear units on rows without a quantity (Slice 22a phase 1)`.

### Task 9: Verification, review, PR

- [ ] **Step 1:** `npm test`, `npm run lint`, `npm run build`. Expected: all green. Any failing
  pre-existing test that encodes the old rule (a unit without a quantity) gets updated with a comment
  citing Q2/Q12. Any other failure is a finding to fix or report, not something to update.
- [ ] **Step 2: Signed-in UAT** (AGENTS.md) as `uat-owner`:
  - add a bare article with a default unit → the row shows no unit;
  - open it → EINHEIT is disabled;
  - type MENGE → EINHEIT pre-fills;
  - save → the row shows „250 g";
  - clear MENGE and save → the row shows nothing;
  - a recipe line without MENGE shows „—" and EINHEIT is disabled.

  Report what was performed and what was not.
- [ ] **Step 3:** Write `docs/implementation-reviews/slice-22a-unit-requires-quantity.md` (the five
  AGENTS.md sections). The migration gate is part of the Definition of Done: note that production
  must run phase 1 before the merge, and that Part B follows.
- [ ] **Step 4:** Commit, push, and open the PR. The description lists the migration, quotes both
  `UPDATE` statements, gives the read-only count query for the owner, and states that the CHECK
  constraint follows in a separate PR after this one is Ready in production.

---

## Part B — follow-up PR (only after Part A is Ready in production)

### Task 10: Phase 2 — the CHECK constraints

**Files:**
- Create: `prisma/migrations/<timestamp>_unit_requires_quantity_check/migration.sql`
- Modify: `prisma/schema.prisma` (comment wording: "enforced by `list_items_unit_requires_quantity`" / `recipe_items_unit_requires_quantity`)
- Create: `src/test/migrations/unit-requires-quantity-check.test.ts`
- Modify: `docs/implementation-reviews/slice-22a-unit-requires-quantity.md` (addendum)

- [ ] **Step 1: Confirm the precondition:** `vercel ls --prod` shows the Slice 22a deployment as
  Ready, and no worktree or dev server running against dev is on pre-22a code. If either check
  fails, stop.
- [ ] **Step 2:** `npx prisma migrate dev --create-only --name unit_requires_quantity_check`, then
  fill it with spec §6 "Phase 2", verbatim (two sweeps, two `ADD CONSTRAINT`).
- [ ] **Step 3: Write the test:** a raw insert of a `list_items` row with `quantity NULL, unit 'g'`
  is rejected (error code `23514`, check_violation). The same holds for `recipe_items`. A row with
  `quantity 2, unit 'g'` inserts fine.
- [ ] **Step 4:** `npx prisma migrate dev` on dev. Then verify spec §9's first open point: run
  `npx prisma migrate dev --create-only --name drift_probe` once more. Expected: "Already in sync"
  or an empty migration. Delete the probe folder if one was created. If Prisma generates a
  `DROP CONSTRAINT`, stop and report.
- [ ] **Step 5:** `npm test`, `npm run lint`, `npm run build`. Expected: green.
- [ ] **Step 6:** Add the review addendum (what the constraint guards, and the rollback note from spec
  §6). Commit, push, and open the PR. The description quotes both `UPDATE`s and both `ALTER TABLE …
  ADD CONSTRAINT` statements, and says the owner migrates production before merging.
