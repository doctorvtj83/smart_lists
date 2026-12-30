# Slice 22 — Catalog Merge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A duplicate catalog article („Quack") can be merged into the surviving one („Quark"):
its list entries, recipe lines, favourite and empty defaults move to the survivor, and the
duplicate is deleted. This is the domain function `mergeCatalogArticles` plus the Katalog screen's
*„Zusammenführen mit…"* action.

**Architecture:** The merge's decisions live in a pure module (`src/lib/catalog/mergePlan.ts`):
which list rows are repointed and which are combined, how two recipe lines become one, and when a
duplicate's inherited unit has to be frozen onto a line. The list part reuses Slice 17/20's
`findMergeTarget`, so "combine as if just added" is the same rule, not a copy of it. A DB module
(`src/lib/catalog/mergeArticles.ts`) runs the plan in **one Serializable transaction**, the same
pattern as `deleteCatalogArticle`. The Katalog screen reaches it through the existing edit Server
Action with a third intent, `merge`. There are no REST endpoints and no migration.

**Tech Stack:** Next.js 16 App Router (Server Actions), TypeScript, Prisma/Neon, Vitest + Testing Library.

**Spec:** [docs/superpowers/specs/2026-12-30-smart-lists-agent-design.md](../specs/2026-12-30-smart-lists-agent-design.md)
§9 (the merge) and the §11 row for Slice 22. It builds on the
[recipes design](../specs/2026-09-13-smart-lists-recipes-design.md) §3 (merge rule D1/D2, the
`AbsorbedEntry` ledger) and the [unit scaling design](../specs/2026-10-12-unit-scaling-design.md)
(scale groups).

## Global Constraints

- Signature convention: `mergeCatalogArticles(db, { projectId, fromId, intoId })`. `from` is the
  duplicate and gets deleted; `into` survives. The spec's `(projectId, fromId, intoId)` maps onto
  the project-wide injected-`db` + input-object form.
- **One Serializable transaction** for the whole merge, like `deleteCatalogArticle`. P2034/P2028
  become `ApiError(409, "Zusammenführen gerade nicht möglich — bitte erneut versuchen.")`.
- Members may merge (same right as delete): the Server Action guards with `requireMembership`, not
  `requireOwner`.
- The combine rule for list rows is `findMergeTarget` from `src/lib/lists/merge.ts`: same unit or
  scale group, both quantified (sum, converted into the target's unit) or both unquantified
  (presence). Mixed pairs and incompatible units → **both rows stay**, both now pointing at the
  survivor. Unlike an add (D2), **checked rows take part**. A combined row is
  `checked = target.checked && duplicate.checked` ("unchecked if either was unchecked").
- The survivor row keeps its unit spelling, category and sortIndex. Only `quantity` and `checked`
  change. Quantities are rounded with `round3`.
- Survivor defaults: keep its own. Fill **only a null** default from the duplicate.
- Recipe refusal copy, verbatim from §9 with the project's label in place of „Rezept":
  `` `${labels.singular} „${recipe.name}“ enthält beide Artikel mit unvereinbaren Einheiten — bitte erst anpassen.` ``
  (status 409). The whole merge then writes nothing.
- Other errors: a malformed or foreign id → `404 "Artikel nicht gefunden"`; `fromId === intoId` →
  `400 "Ein Artikel kann nicht mit sich selbst zusammengeführt werden."`
- No schema change and no migration (spec §11), so the migration gate does not apply.
- CLAUDE.md documentation standard: every function gets a what + why comment, non-obvious lines
  get reasoning comments, named patterns are named, and existing comments are never thinned out.
  Code and comments are in English, user-facing strings in German.
- Component tests: `// @vitest-environment jsdom`, Testing Library, assert roles and text, never
  CSS-Module class names. DB tests run against the Neon `test` branch (`.env.test`). Never reuse
  `.env`'s URL.
- Deploying is a PR. Never push to `main` and never run `gh pr merge`.

## Review Focus

These are the inputs §9 implies but does not test. Each one has a test in the task that owns it.

1. **A replay of the duplicate row's own `add_item` after the merge removed that row.** Without
   care, the ledger knows nothing about the removed id, so a retry re-creates the entry *and*
   re-creates „Quack" in the catalog. Expected: the replay resolves to the survivor row. The merge
   therefore writes an `AbsorbedEntry` for every removed duplicate row (`upsert` by id, with
   contribution = converted quantity or `0` for presence). → Task 2.
2. **A recipe line with no unit of its own** („2" inheriting Quack's default „Becher") moved onto
   „Quark" with default „g". Expected: the recipe still means 2 Becher, not 2 g. The duplicate's
   default is frozen onto the line whenever it differs from the survivor's final default. → Task 1
   (pure rule), Task 2 (DB).
3. **Recipe lines where only one side has a quantity** („Salz" + „5 g Salz"). §9 refuses only
   incompatible *units*. Expected: no refusal. The quantified side wins, because a bare wish is
   covered by an amount. → Task 1.
4. **Several duplicate rows on one list** (Quack 1 l *and* Quack 2 Stk next to Quark 0,5 l).
   Expected: each duplicate row is handled in sortIndex order as if added one after another, so
   1 l is summed into Quark and the 2 Stk row is repointed. → Task 1.
5. **An `add_item` for the duplicate that runs concurrently with the merge.** Expected: no added
   entry is lost silently. Either the merge answers 409, or every successful add's id still
   resolves (as a row or through the ledger). → Task 2.

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `src/lib/catalog/mergePlan.ts` | Create | Pure decisions: `planListMerge`, `combineRecipeLines`, `freezeDuplicateUnit` |
| `src/lib/catalog/mergePlan.test.ts` | Create | Table tests, no DB |
| `src/lib/catalog/mergeArticles.ts` | Create | `mergeCatalogArticles` — the transaction that executes the plan |
| `src/lib/catalog/mergeArticles.test.ts` | Create | DB tests for every §9 case |
| `src/lib/format/plural.ts` | Modify | `formatMergeEffect` („3 Listen, 1 Rezept, Favorit"), reused by Slice 24's catalog card |
| `src/lib/format/plural.test.ts` | Modify | Its tests |
| `src/app/projects/[projectId]/katalog/MergeArticleSheet.tsx` (+ `.module.css`) | Create | Picker sheet → confirmation sheet |
| `src/app/projects/[projectId]/katalog/MergeArticleSheet.test.tsx` | Create | jsdom tests |
| `src/app/projects/[projectId]/katalog/CatalogEditPanel.tsx` (+ test) | Modify | *„Zusammenführen mit…"* button, hosts the sheet |
| `src/app/projects/[projectId]/katalog/CatalogBrowser.tsx` (+ test) | Modify | Passes candidates in, dispatches the `merge` intent |
| `src/app/projects/[projectId]/katalog/page.tsx` | Modify | `intent === "merge"` branch in `editArticleAction` |
| `docs/implementation-reviews/slice-22-catalog-merge.md` | Create | Slice review (Definition of Done) |

Unchanged on purpose: `manage.ts` (already ~400 lines; the merge is a separate contract),
`operations.ts`, `merge.ts` (consumed as is), and the schema.

---

### Task 1: Pure merge decisions — `src/lib/catalog/mergePlan.ts`

**Files:**
- Create: `src/lib/catalog/mergePlan.ts`
- Test: `src/lib/catalog/mergePlan.test.ts`

**Interfaces:**
- Consumes: `findMergeTarget`, `unitsMatch`, `round3`, `MergeCandidate` from `@/lib/lists/merge`.
- Produces:
  ```ts
  export interface MergeRow { id: string; quantity: number | null; unit: string | null; checked: boolean; sortIndex: number }
  export interface ListMergePlan {
    repointIds: string[];                                   // duplicate rows that stay as rows, now pointing at the survivor
    absorbed: { duplicateId: string; targetId: string; contribution: number }[]; // removed rows; contribution 0 = presence
    updates: { id: string; quantity: number | null; checked: boolean }[];        // rows whose quantity/checked changed
  }
  export function planListMerge(survivorRows: MergeRow[], duplicateRows: MergeRow[]): ListMergePlan
  export interface RecipeLineSide { quantity: number | null; storedUnit: string | null; effectiveUnit: string | null }
  export function combineRecipeLines(survivor: RecipeLineSide, duplicate: RecipeLineSide): { quantity: number | null; unit: string | null } | null
  export function freezeDuplicateUnit(lineUnit: string | null, duplicateDefault: string | null, survivorFinalDefault: string | null): string | null
  ```

`planListMerge` covers one list. Walk the duplicate rows in ascending sortIndex. Keep a pool that
starts with copies of the survivor rows. For each duplicate, call `findMergeTarget` over the pool
with every candidate's `checked` forced to `false` and `catalogItemId` set to one shared sentinel.
Checked state is decided by the merge rule above, not by D2. A hit absorbs the duplicate into the
pool row (`round3` sum, or unchanged for presence) and ANDs `checked`. A miss repoints the
duplicate and adds it to the pool, so a later duplicate can combine with it. `updates` lists only
pool rows whose `quantity` or `checked` actually changed.

`combineRecipeLines` decides two lines that cannot both survive (`@@unique([recipeId, catalogItemId])`):
- Both quantities are null: keep the survivor's line as it is (`{ null, survivor.storedUnit }`).
- Exactly one quantity is null: the quantified side wins with *its* stored unit (Review Focus 3).
  Units are not compared, because a line without a number has no amount that could conflict.
- Both are quantified: run `findMergeTarget` with the survivor as the only candidate, using
  effective units. A hit gives `{ round3(s + contribution), survivor.storedUnit }`. A miss gives
  `null`, which means refuse.

`freezeDuplicateUnit` returns `lineUnit` when it is non-null. Otherwise it returns
`duplicateDefault` if that is non-null and `!unitsMatch(duplicateDefault, survivorFinalDefault)`,
and null in every other case (Review Focus 2).

- [x] **Step 1: Write the failing tests** (`describe.each`/`it.each` tables)

```ts
const row = (id: string, quantity: number | null, unit: string | null, checked = false, sortIndex = 1): MergeRow =>
  ({ id, quantity, unit, checked, sortIndex });

describe("planListMerge", () => {
  it("repoints a duplicate on a list without the survivor", () => {
    expect(planListMerge([], [row("d", 1, "l")])).toEqual({ repointIds: ["d"], absorbed: [], updates: [] });
  });
  it("sums a same-unit duplicate into the survivor row", () => {
    expect(planListMerge([row("s", 1, "l")], [row("d", 2, "l")])).toEqual({
      repointIds: [], absorbed: [{ duplicateId: "d", targetId: "s", contribution: 2 }],
      updates: [{ id: "s", quantity: 3, checked: false }],
    });
  });
  it("converts within a scale group into the survivor's unit", () => {
    const plan = planListMerge([row("s", 1, "l")], [row("d", 500, "ml")]);
    expect(plan.absorbed).toEqual([{ duplicateId: "d", targetId: "s", contribution: 0.5 }]);
    expect(plan.updates).toEqual([{ id: "s", quantity: 1.5, checked: false }]);
  });
  it("presence-merges two unquantified rows with contribution 0 and no quantity change", () => {
    expect(planListMerge([row("s", null, null)], [row("d", null, null)]).absorbed)
      .toEqual([{ duplicateId: "d", targetId: "s", contribution: 0 }]);
  });
  it("keeps both rows for incompatible units", () => {
    expect(planListMerge([row("s", 1, "l")], [row("d", 2, "Stk")]).repointIds).toEqual(["d"]);
  });
  it("keeps both rows when only one side has a quantity", () => {
    expect(planListMerge([row("s", 1, "l")], [row("d", null, "l")]).repointIds).toEqual(["d"]);
  });
  it.each([
    [true, true, true], [true, false, false], [false, true, false], [false, false, false],
  ])("combined row: survivor checked=%s + duplicate checked=%s → checked=%s", (s, d, expected) => {
    const plan = planListMerge([row("s", 1, "l", s)], [row("d", 1, "l", d)]);
    expect(plan.updates).toEqual([{ id: "s", quantity: 2, checked: expected }]);
  });
  it("handles several duplicates in sortIndex order (Review Focus 4)", () => {
    const plan = planListMerge([row("s", 0.5, "l", false, 1)], [row("d2", 2, "Stk", false, 3), row("d1", 1, "l", false, 2)]);
    expect(plan.absorbed).toEqual([{ duplicateId: "d1", targetId: "s", contribution: 1 }]);
    expect(plan.repointIds).toEqual(["d2"]);
    expect(plan.updates).toEqual([{ id: "s", quantity: 1.5, checked: false }]);
  });
  it("lets a later duplicate combine with an earlier repointed one", () => {
    const plan = planListMerge([], [row("d1", 1, "Stk", false, 1), row("d2", 2, "Stk", false, 2)]);
    expect(plan.repointIds).toEqual(["d1"]);
    expect(plan.absorbed).toEqual([{ duplicateId: "d2", targetId: "d1", contribution: 2 }]);
    expect(plan.updates).toEqual([{ id: "d1", quantity: 3, checked: false }]);
  });
  it("prefers the lowest sortIndex survivor row", () => {
    expect(planListMerge([row("s9", 1, "l", false, 9), row("s2", 1, "l", false, 2)], [row("d", 1, "l")]).absorbed[0].targetId).toBe("s2");
  });
});

describe("combineRecipeLines", () => {
  const side = (quantity: number | null, storedUnit: string | null, effectiveUnit = storedUnit) => ({ quantity, storedUnit, effectiveUnit });
  it.each([
    ["same unit sums",               side(200, "g"),        side(300, "g"),        { quantity: 500, unit: "g" }],
    ["scale group converts",          side(1, "kg"),         side(500, "g"),        { quantity: 1.5, unit: "kg" }],
    ["inherited unit kept inherited", side(1, null, "kg"),   side(500, "g"),        { quantity: 1.5, unit: null }],
    ["both unquantified keeps survivor", side(null, "Prise"), side(null, "TL"),     { quantity: null, unit: "Prise" }],
    ["quantified duplicate wins",     side(null, null),      side(5, "g"),          { quantity: 5, unit: "g" }],
    ["quantified survivor wins",      side(5, "g"),          side(null, "Prise"),   { quantity: 5, unit: "g" }],
  ])("%s", (_label, survivor, duplicate, expected) => {
    expect(combineRecipeLines(survivor, duplicate)).toEqual(expected);
  });
  it("refuses incompatible units (null)", () => {
    expect(combineRecipeLines(side(2, "Becher"), side(200, "g"))).toBeNull();
  });
});

describe("freezeDuplicateUnit", () => {
  it.each([
    ["explicit unit stays",                   "g",  "Becher", "g",      "g"],
    ["inherits survivor default when equal",  null, "Becher", "becher", null],
    ["freezes a differing duplicate default", null, "Becher", "g",      "Becher"],
    ["nothing to freeze",                     null, null,     "g",      null],
  ])("%s", (_l, lineUnit, dupDefault, finalDefault, expected) => {
    expect(freezeDuplicateUnit(lineUnit, dupDefault, finalDefault)).toBe(expected);
  });
});
```

- [x] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/catalog/mergePlan.test.ts`
Expected: FAIL. The module `./mergePlan` cannot be resolved.

- [x] **Step 3: Implement the three functions in `src/lib/catalog/mergePlan.ts`** as described
  above. The module stays free of Prisma imports, because the Slice 24 proposal card can preview
  an effect with it later.

- [x] **Step 4: Run and see them pass**

Run: `npx vitest run src/lib/catalog/mergePlan.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/lib/catalog/mergePlan.ts src/lib/catalog/mergePlan.test.ts
git commit -m "feat(catalog): pure merge plan for list rows and recipe lines"
```

---

### Task 2: `mergeCatalogArticles` — `src/lib/catalog/mergeArticles.ts`

**Files:**
- Create: `src/lib/catalog/mergeArticles.ts`
- Test: `src/lib/catalog/mergeArticles.test.ts`

**Interfaces:**
- Consumes: Task 1's `planListMerge`, `combineRecipeLines`, `freezeDuplicateUnit`;
  `recipeLabels` and the `DEFAULT_RECIPE_LABEL_*` constants (`@/lib/recipes/labels`); `isUuid`;
  `ApiError`.
- Produces:
  ```ts
  export interface MergeCatalogArticlesInput { projectId: string; fromId: string; intoId: string }
  export async function mergeCatalogArticles(db: PrismaClient, input: MergeCatalogArticlesInput): Promise<CatalogItem> // the updated survivor
  ```

Order inside `db.$transaction(async (tx) => …, { isolationLevel: Serializable, timeout: 20_000 })`.
The timeout is raised from Prisma's 5 s default because one write per affected row on Neon can
exceed 5 s for an article that is on many lists. P2028 still maps to 409.
1. Validate outside the transaction: `isUuid` on both ids (404), then the self-merge check (400).
   Inside: load both articles scoped by `projectId` (404 if either is missing).
2. Lists: load the duplicate's rows (`list: { projectId }`) and the survivor's rows on the same
   lists, group them by `listId`, and run `planListMerge` per list. Then write, in this order:
   repoint (`updateMany` → `catalogItemId: intoId`), apply `updates`, and for each absorbed row:
   delete it, repoint the ledger rows that targeted it (`absorbedEntry.updateMany({ where: { targetItemId: duplicateId } … })`),
   and `absorbedEntry.upsert` a ledger row for the removed id itself (Review Focus 1).
3. Recipes: load the duplicate's lines with `recipe.name` and the survivor's lines in the same
   recipes. `survivorFinalDefault = into.defaultUnit ?? from.defaultUnit`. With a survivor line,
   call `combineRecipeLines`. A `null` result throws the 409 refusal (the label comes from the
   project row, read the way `deleteCatalogArticle` reads it). Otherwise update the survivor line
   and delete the duplicate's. Without a survivor line, repoint the line and set
   `unit: freezeDuplicateUnit(...)`. The duplicate side's `storedUnit` passed to
   `combineRecipeLines` is also frozen.
4. Favourites: if the duplicate is favourited, `upsert` the survivor's favourite
   (`projectId_catalogItemId`). The duplicate's favourite goes with the delete cascade.
5. Defaults: update the survivor with `defaultCategory: into.defaultCategory ?? from.defaultCategory`
   and the same for `defaultUnit`.
6. Guard, then delete. Count list items and recipe items still pointing at `fromId`. A count above
   zero is a bug, so throw a plain `Error` there, not an ApiError. Then delete `fromId` and return
   the updated survivor.

- [x] **Step 1: Write the failing DB tests.** Fixture helpers follow `manage.test.ts`
  (`makeArticle`, `makeList`, `addEntry` with quantity/unit/checked, `makeRecipe`, `addLine`).
  One `it` per line below, with these assertions:

  - `repoints an entry on a list that only has the duplicate` — the row id is unchanged,
    `catalogItemId === quark.id`, and `updatedAt` is later than before.
  - `sums the duplicate into the survivor row on a list with both (500 ml → 1 l = 1,5 l)` — one
    Quark row with `quantity 1.5`, unit „l". The duplicate row is gone.
  - `keeps both rows for incompatible units` — two rows, both `catalogItemId === quark.id`.
  - `unchecks a combined row when either was unchecked`, and `keeps it checked when both were`.
  - `also merges on completed lists`.
  - `repoints ledger rows that pointed at a removed row` — an existing `AbsorbedEntry` with
    `targetItemId = quackRow.id` now targets the Quark row.
  - `resolves a replay of the removed row's add to the survivor row (Review Focus 1)` — fixture:
    Quark 1 l and Quack 0,5 l on one list. After the merge, `applyOperationDetailed(db, list, { op: "add_item", itemId: quackRow.id, name: "Quack", quantity: 0.5, unit: "l" })`
    returns the Quark row with an unchanged quantity, and the catalog still has no „Quack".
  - `combines recipe lines by the same rule (200 g + 300 g = 500 g, one line)`.
  - `refuses incompatible recipe units with the project's wording and writes nothing` — with
    labels „Set"/„Sets": rejects `{ status: 409, message: "Set „Lasagne“ enthält beide Artikel mit unvereinbaren Einheiten — bitte erst anpassen." }`.
    Afterwards Quack still exists, and its list rows still point at Quack. This proves the rollback.
  - `freezes the duplicate's default unit onto a moved recipe line (Review Focus 2)` — Quack
    (default „Becher") line `{ 2, unit null }`, Quark default „g" → the moved line has
    `unit === "Becher"`.
  - `makes the survivor a favourite when the duplicate was one`, and `leaves exactly one favourite when both were`.
  - `fills only empty survivor defaults` — Quark `{ category null, unit "g" }` + Quack
    `{ "Molkerei", "Becher" }` → Quark `{ "Molkerei", "g" }`.
  - `deletes the duplicate` — `catalogItem.findUnique(quack.id)` is null.
  - `shows the merged name in the list delta and drops the removed id` — `getListDelta(db, list.id)`:
    the repointed row's `name === "Quark"`, and the absorbed id is not in `itemIds`.
  - `counts the two articles as one in the suggestion statistic` — default N=3/M=4: two completed
    lists with Quack and one with Quark → before the merge, `computeSuggestions` has no Quark;
    after it, Quark is in the result.
  - `answers 404 for a malformed id, a foreign-project id, and a missing id`.
  - `answers 400 when merging an article into itself`.
  - `never silently loses a concurrent add (Review Focus 5)` — `Promise.allSettled([mergeCatalogArticles(...), applyOperationDetailed(db, list, { op: "add_item", itemId: randomUUID(), name: "Quack", quantity: 1, unit: "l" })])`.
    If the merge was fulfilled, the add's id resolves to an existing row, either directly
    (`listItem.findUnique`) or through `absorbedEntry` → target. If the merge was rejected, it was
    rejected with `status: 409`. A rejected add is acceptable, a vanished one is not. The test runs
    the race 5 times, which is enough to exercise both orders without being slow.

- [x] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/catalog/mergeArticles.test.ts`
Expected: FAIL. `./mergeArticles` cannot be resolved.

- [x] **Step 3: Implement `mergeCatalogArticles`** as ordered above. Helpers take
  `Prisma.TransactionClient`, not `PrismaClient` (the Slice 5 typing note). The P2034/P2028 → 409
  mapping mirrors `deleteCatalogArticle`'s catch block.

- [x] **Step 4: Run the file and then the whole suite**

Run: `npx vitest run src/lib/catalog/mergeArticles.test.ts && npm test`
Expected: PASS, and all existing tests stay green.

- [x] **Step 5: Commit**

```bash
git add src/lib/catalog/mergeArticles.ts src/lib/catalog/mergeArticles.test.ts
git commit -m "feat(catalog): merge a duplicate article into its survivor"
```

---

### Task 3: *„Zusammenführen mit…"* on the Katalog screen

**Files:**
- Modify: `src/lib/format/plural.ts`, `src/lib/format/plural.test.ts`
- Create: `src/app/projects/[projectId]/katalog/MergeArticleSheet.tsx`, `MergeArticleSheet.module.css`, `MergeArticleSheet.test.tsx`
- Modify: `CatalogEditPanel.tsx`, `CatalogEditPanel.test.tsx`, `CatalogBrowser.tsx`, `CatalogBrowser.test.tsx`, `page.tsx` (all in the same folder)

**Interfaces:**
- Consumes: `mergeCatalogArticles` (Task 2); the `CatalogArticle` read model; `Sheet`,
  `ConfirmSheet`, `Icon`; `normalizeName`.
- Produces:
  ```ts
  // plural.ts
  export function formatMergeEffect(article: Pick<CatalogArticle, "usedInListCount" | "usedInRecipeCount" | "isFavorite">, labels: RecipeLabels): string
  // MergeArticleSheet.tsx
  type MergeArticleSheetProps = { open: boolean; onClose: () => void; source: CatalogArticle; candidates: CatalogArticle[]; labels: RecipeLabels; onConfirm: (intoId: string) => void };
  // CatalogEditPanel gains props: mergeCandidates: CatalogArticle[]; onConfirmMerge: (intoId: string) => void
  // editArticleAction: formData intent "merge" + field "intoId"
  ```

UI behaviour. There is no handoff for this action, so it is built from the primitives:
- The panel shows a `Button variant="text"` *„Zusammenführen mit…"* in its actions row. It is
  rendered only when `mergeCandidates.length > 0`, following the handoff's "absent, not disabled"
  rule.
- `MergeArticleSheet` opens a `Sheet` titled `„Quack“ zusammenführen mit…`. It holds a search
  input (`aria-label="Artikel suchen"`, 16 px font, filtered with `normalizeName` substring as
  `CatalogBrowser` does) and a list of candidate buttons (name plus the
  `formatArticleDefaults` sub line). `candidates` never contains the source.
- Tapping a candidate swaps the picker for a `ConfirmSheet`. The title is
  `In „Quark“ zusammenführen`, and the only option is a `danger` option labelled
  `Zusammenführen`. Its description is
  `„Quack“ verschwindet aus dem Katalog; ${effect} gehen auf „Quark“ über. Das lässt sich nicht rückgängig machen.`
  When the effect is empty, the description is
  `„Quack“ verschwindet aus dem Katalog. Das lässt sich nicht rückgängig machen.`
  Confirming calls `onConfirm(intoId)` and closes the sheet. Cancelling returns to the panel.
- `CatalogBrowser` passes `articles.filter(a => a.id !== article.id)` as candidates. Its
  `mergeArticle(article, intoId)` builds FormData (`catalogItemId`, `intent=merge`, `intoId`)
  and dispatches `editFormAction` inside `startTransition`, the same way as `deleteArticle`.
- `page.tsx` `editArticleAction`: `intent === "merge"` → `mergeCatalogArticles(prisma, { projectId, fromId: catalogItemId, intoId: String(formData.get("intoId") ?? "") })`.
  Errors use the existing path: `toFormState` puts the message into the panel's error slot, like
  a delete refusal. On success the panel closes and revalidation drops „Quack" from the list.

`formatMergeEffect`: parts joined by `", "`. First `formatListCount(n)` if `n > 0`, then
`` `${n} ${n === 1 ? labels.singular : labels.plural}` `` if `n > 0`, then `"Favorit"` if
`isFavorite`. Nothing applies → `""`.

- [x] **Step 1: Write the failing tests**

```ts
// plural.test.ts
describe("formatMergeEffect", () => {
  const labels = recipeLabels({ recipeLabelSingular: "Rezept", recipeLabelPlural: "Rezepte" });
  it.each([
    [{ usedInListCount: 3, usedInRecipeCount: 1, isFavorite: true }, "3 Listen, 1 Rezept, Favorit"],
    [{ usedInListCount: 1, usedInRecipeCount: 2, isFavorite: false }, "1 Liste, 2 Rezepte"],
    [{ usedInListCount: 0, usedInRecipeCount: 0, isFavorite: true }, "Favorit"],
    [{ usedInListCount: 0, usedInRecipeCount: 0, isFavorite: false }, ""],
  ])("%o → %s", (article, expected) => expect(formatMergeEffect(article, labels)).toBe(expected));
});
```

`MergeArticleSheet.test.tsx` (source „Quack" `{ 3 lists, 1 recipe, favourite }`, candidates
„Quark", „Milch"):
- `lists every candidate and filters them as the user types` — typing „qua" leaves only the
  „Quark" button.
- `asks for confirmation with the effect spelled out` — after tapping „Quark", the
  `Zusammenführen` button's accessible name contains
  `„Quack“ verschwindet aus dem Katalog; 3 Listen, 1 Rezept, Favorit gehen auf „Quark“ über.`
- `calls onConfirm with the chosen article's id`, and `does not call it when cancelled`
  (`Abbrechen`).

`CatalogEditPanel.test.tsx`:
- `offers Zusammenführen mit… when another article exists`.
- `hides it when the catalog has no other article`.
- `offers it even when the article is in use` — `usedInListCount: 3` together with the delete
  note. Merging is exactly the way out for a duplicate that cannot be deleted.

`CatalogBrowser.test.tsx`:
- `dispatches the edit action with the merge intent and the target id` — open „Milch", tap
  *Zusammenführen mit…*, pick „Nudeln", confirm. The `editAction` mock receives FormData with
  `intent === "merge"`, `catalogItemId === milch.id` and `intoId === nudeln.id`.

- [x] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/format/plural.test.ts "src/app/projects/[projectId]/katalog"`
Expected: FAIL. `formatMergeEffect` and `./MergeArticleSheet` are missing, and the button is not
found.

- [x] **Step 3: Implement** `formatMergeEffect`, `MergeArticleSheet`, the panel and browser wiring,
  and the `merge` branch in `page.tsx`. The search input needs `font-size: 16px` in its CSS
  Module (the iOS zoom rule that `src/test/ios-input-zoom.test.ts` guards), and the candidate
  buttons need the touch-target minimum that `touch-targets.test.ts` checks.

- [x] **Step 4: Run the tests, the lint and the build**

Run: `npm test && npm run lint && npm run build`
Expected: all pass, with no lint errors (the React Compiler rule included: no setState in an
effect).

- [x] **Step 5: Signed-in UAT on dev** (AGENTS.md § Signed-in UAT, as `owner`). In „UAT-Projekt":
  put „Quack 500 ml" and „Quark 1 l" on one list. Katalog → „Quack" → *Zusammenführen mit…* →
  „Quark" → confirm. Check that the list shows one „Quark 1,5 l" row and that the Katalog no
  longer lists „Quack". Then sign in as `member` and repeat with two fresh articles: members may
  merge. Report exactly what was and was not performed in the browser.

- [x] **Step 6: Commit**

```bash
git add src/lib/format/plural.ts src/lib/format/plural.test.ts "src/app/projects/[projectId]/katalog"
git commit -m "feat(katalog): Zusammenführen mit… merges a duplicate article"
```

---

### Task 4: Implementation review

**Files:**
- Create: `docs/implementation-reviews/slice-22-catalog-merge.md`

- [x] **Step 1: Write the review** with the five AGENTS.md sections. The most important lines to
  quote: the forced `checked: false` in `planListMerge`, the ledger `upsert` for removed rows, the
  `freezeDuplicateUnit` rule, the recipe refusal throw, and the Serializable transaction and its
  409 mapping. Under *Architecture contribution*, say that Slice 24's
  `propose_catalog_changes` `merge` card calls `mergeCatalogArticles` and `formatMergeEffect`
  unchanged.

- [x] **Step 2: Commit, push the branch and open a PR** (no migration, so the PR needs no
  migration section)

```bash
git add docs/implementation-reviews/slice-22-catalog-merge.md
git commit -m "docs: slice 22 implementation review"
```
