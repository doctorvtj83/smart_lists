# Catalog Star, Add-to-List and Assistant Favorites — Implementation Plan (Slices 27 + 28)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let members favorite catalog articles with a star and add them to an open list from the Katalog screen (Slice 27), and let the assistant propose favorites via a new confirmable card (Slice 28).

**Architecture:** Slice 27 adds two small, injectable domain cores (`setFavorite`, `addArticleToList`) called from Server Actions in the Katalog `page.tsx`, plus a restructured row (three sibling controls), an optimistic star and a list-picker `Sheet`. Slice 28 adds a fourth proposal kind `favorites` that reuses `ProposalLine`, the A9 badge logic, `resolveLines`-style catalog matching and the existing apply/idempotency model; it needs no schema change.

**Tech Stack:** Next.js App Router (read `node_modules/next/dist/docs/` before writing page/Server-Action code — this Next has breaking changes), TypeScript, Prisma/Neon, Vitest (+ Testing Library, `// @vitest-environment jsdom`), CSS Modules, `lucide-react` via `Icon`.

**Spec:** [docs/superpowers/specs/2027-01-02-catalog-favorites-add-to-list-design.md](../specs/2027-01-02-catalog-favorites-add-to-list-design.md). Background: [agent design](../specs/2026-12-30-smart-lists-agent-design.md) §4–§5.

**Branches / PRs:** two independent branches off current `main`: `feature/slice-27-catalog-star-add` (Tasks 1–5) and `feature/slice-28-assistant-favorites` (Tasks 6–10). One PR each; **never push to `main`, never `gh pr merge`** (owner merges). In a worktree run `devspace-env-files --into "$PWD/.worktrees/<name>"` before `npm test`. Neither slice touches `prisma/migrations/`, so the production migration gate does not apply. The owner starts each implementation personally.

## Global Constraints

- UI strings German; code identifiers, comments, docs English. Follow the repo's **meticulous inline-comment standard** (every function: what and why; name patterns; never thin out existing comments).
- No migration. `Favorite` (`@@unique(projectId, catalogItemId)`) and `CatalogItem` (`@@unique(projectId, normalizedName)`) already suffice.
- Every Server Action re-runs `auth()` → `requireMembership(prisma, projectId, userId)`; member-level, not owner-only.
- Every id from an action or apply body passes `isUuid` before Prisma (malformed id → German 404/400, never P2023/500).
- Article **name is read from the database**, never trusted from the client (`addArticleToList`).
- Only **active** lists of **this project** accept entries; completed list → 409 „Die Liste ist nicht mehr offen".
- Entry added from the catalog has **no quantity**; unit/category come from catalog defaults (spec F5). Do **not** route through `addEntryFromRow` (it parses leading numbers from names).
- Star / add buttons: separate sibling controls next to the row's main button, hit area ≥ 44 × 44 px (`src/test/touch-targets.test.ts` pins CSS; extend it). Accessible names include the article name: „Milch als Favorit markieren" / „Favorit entfernen: Milch" (`aria-pressed` on the star) and „Milch zu einer Liste hinzufügen".
- Assistant: proposal tools write nothing (A2); apply is idempotent and **re-resolves at apply time**; cap lines at `MAX_PROPOSAL_LINES` (100); names bounded by `MAX_ITEM_NAME_LENGTH`; new tool **appended** to `ALL_TOOLS` (cache-prefix stability, agent spec §6.2).
- Card copy: headers „Favoriten hinzufügen" / „Favoriten entfernen"; notes „schon Favorit" / „kein Favorit"; result link „Favoriten öffnen" → `/projects/:id/favoriten`; card-event phrase „als Favoriten".
- Each slice ends with `docs/implementation-reviews/slice-<N>-<slug>.md` (5 sections per AGENTS.md) — it is Task 5 / Task 10.
- Gates before each PR: `npm test`, `npm run lint`, `npm run build` all green.

## Review Focus

Failure modes the spec implies but that are easy to miss (each has a test in the named task):

1. An article whose **name starts with a number** („2 Eier", „7up") added from the catalog stays one name with no parsed quantity — Task 2.
2. The article was **deleted or merged by another member** after the page rendered → clean German error in the sheet/banner, no 500, no entry — Task 2, Task 4.
3. **Double tap / retry** on a list row adds exactly one entry (same client `itemId`; controls disabled while pending) — Task 2, Task 4.
4. Assistant names differing only by **case/whitespace** („ milch ") resolve to the existing article, never a second catalog row — Task 6, Task 9.
5. **Duplicate names in one call** („Milch", „milch") collapse to one line, and a card whose lines are all no-ops produces no card — Task 6.

## File Structure

**Slice 27 — create**
- `src/lib/catalog/addToList.ts` (+ `.test.ts`) — `addArticleToList` core.
- `src/app/projects/[projectId]/katalog/AddToListSheet.tsx` (+ `.module.css`, `.test.tsx`) — picker sheet.

**Slice 27 — modify**
- `src/lib/favorites/favorites.ts` (+ `favorites.test.ts`) — add `setFavorite`.
- `src/app/projects/[projectId]/katalog/page.tsx` — two Server Actions, `openLists` read.
- `.../katalog/CatalogBrowser.tsx` / `.module.css` / `.test.tsx` — row restructure, star, add button, banner.
- `.../katalog/CatalogEditPanel.tsx` (+ test) — star toggle row.
- `src/test/touch-targets.test.ts` — new controls.

**Slice 28 — create**
- `src/lib/agent/tools/proposeFavorites.ts` — the tool.

**Slice 28 — modify**
- `src/lib/agent/proposals/types.ts` — `FavoriteLine`, `favorites` Proposal/ApplyRequest kinds.
- `.../proposals/resolve.ts` — `resolveFavoriteLines`.
- `.../proposals/cardState.ts` — initial state, `hasSomethingToApply`, `toApplyRequest`, `outcomeOf`, `isProposal`.
- `.../proposals/describe.ts` — `cardTitle`.
- `.../proposals/parseApply.ts`, `.../proposals/apply.ts` — apply branch.
- `src/lib/agent/tools/registry.ts` (+ `registry.test.ts`), `src/lib/agent/prompt.ts` (+ `prompt.test.ts`).
- `src/app/projects/[projectId]/assistent/ProposalCard.tsx` (+ test) — render the kind.
- Tests next to each module (`resolve.test.ts`, `cardState.test.ts`, `describe.test.ts`, `parseApply.test.ts`, `apply.test.ts`, `proposeTools.test.ts`).

---

# Part A — Slice 27: Catalog star and add-to-list

### Task 1: `setFavorite` core

**Files:** Modify `src/lib/favorites/favorites.ts`, `src/lib/favorites/favorites.test.ts`.

**Interfaces:**
- Consumes: `addFavorite`, `removeFavorite`, `FavoriteRef` (same file).
- Produces: `export async function setFavorite(db: PrismaClient, input: FavoriteRef & { favorite: boolean }): Promise<void>` — the single entry point the Server Action and (in Slice 28) apply call.

- [ ] **Step 1: Write failing tests** in `favorites.test.ts` (`describe("setFavorite")`), using the file's existing `db`/`projectId` setup:
  - `favorite: true` creates one row; calling it twice keeps one row.
  - `favorite: false` removes it; calling it on a non-favorite resolves without error.
  - `favorite: true` with an article id from **another project** rejects with `ApiError` status 404; a malformed id rejects with 404 (true) / resolves (false), mirroring `addFavorite`/`removeFavorite`.
- [ ] **Step 2:** `npx vitest run src/lib/favorites/favorites.test.ts` → FAIL (`setFavorite` not exported).
- [ ] **Step 3: Implement `setFavorite`** as a two-line dispatch to `addFavorite` / `removeFavorite` (no new queries). Comment why it exists: one intention-revealing seam for "make it so", idempotent both ways.
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5: Commit** `feat(favorites): setFavorite core`.

### Task 2: `addArticleToList` core

**Files:** Create `src/lib/catalog/addToList.ts`, `src/lib/catalog/addToList.test.ts`.

**Interfaces:**
- Consumes: `applyOperationDetailed(db, list, op)` and `OperationResult` from `src/lib/lists/operations.ts`; `MergeOutcome` from `src/lib/lists/merge.ts`; `isUuid`; `ApiError`.
- Produces:
  ```ts
  export interface AddArticleToListInput { projectId: string; catalogItemId: string; listId: string; itemId: string }
  export type AddArticleToListResult = { listName: string; outcome: "added" | "merged"; merge: MergeOutcome | null }
  export async function addArticleToList(db: PrismaClient, input: AddArticleToListInput): Promise<AddArticleToListResult>
  ```
  Caller has already proven membership of `projectId` (the Server Action does).

- [ ] **Step 1: Write failing tests** (`// DB test`, same setup style as `favorites.test.ts`; create a project, user, lists via `db.list.create`, articles via `getOrCreateCatalogItem`):
  - adds an entry named exactly as the catalog article, with the article's default unit/category and `quantity` null → `outcome: "added"`, `listName` = list name.
  - **Review Focus 1:** article „2 Eier" → entry name is „2 Eier", quantity stays null.
  - adding the same article again with a **new** `itemId` → `outcome: "merged"` and a single entry row remains.
  - **Review Focus 3:** same `itemId` twice → still one entry (second call does not throw).
  - list of **another project** → `ApiError` 404; **completed** list → 409 „Die Liste ist nicht mehr offen"; article of another project / missing / malformed id → 404 „Artikel nicht gefunden"; malformed `listId` → 404.
  - **Review Focus 2:** article deleted after load simulated by passing a deleted article's id → 404 and no `ListItem` created.
- [ ] **Step 2:** `npx vitest run src/lib/catalog/addToList.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement `addArticleToList`:** validate `isUuid` for article, list and item ids; `findFirst` the article scoped by `projectId`; `findFirst` the list scoped by `projectId` (foreign and missing list share one 404 „Liste nicht gefunden"); reject `status === "completed"` with 409; call `applyOperationDetailed(db, list, { op: "add_item", itemId, name: article.name })` (omit quantity/unit/category so catalog defaults apply); map `result.merge !== null` → `"merged"`.
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5: Commit** `feat(catalog): addArticleToList core`.

### Task 3: Server Actions and data wiring in the Katalog page

**Files:** Modify `src/app/projects/[projectId]/katalog/page.tsx`; create `.../katalog/formState.ts` additions if the result types belong there.

**Interfaces:**
- Consumes: `setFavorite` (Task 1), `addArticleToList` (Task 2), `listActiveListSummaries(db, projectId): Promise<ActiveListSummary[]>`.
- Produces (passed to `CatalogBrowser` as props):
  ```ts
  type FavoriteActionResult = { ok: true } | { ok: false; error: string }
  type AddToListResult = { ok: true; listId: string; listName: string; outcome: "added" | "merged"; mergeMessage: string | null } | { ok: false; error: string; listGone: boolean }
  setFavoriteAction(catalogItemId: string, favorite: boolean): Promise<FavoriteActionResult>
  addToListAction(catalogItemId: string, listId: string, itemId: string): Promise<AddToListResult>
  openLists: ActiveListSummary[]
  ```
  `mergeMessage` = `formatMergeMessage(merge)` or `null` when empty. `listGone` is true for the 404/409 list errors so the sheet can drop that row.

- [ ] **Step 1:** Read the Next docs on Server Actions in `node_modules/next/dist/docs/` (per AGENTS.md) and confirm the action-with-arguments pattern used by the existing actions in this file.
- [ ] **Step 2:** Add both actions next to `editArticleAction` (`"use server"`, `auth()` + `requireMembership`, try/catch that turns `ApiError` into `{ ok: false, error: error.message }` and **rethrows anything else**, as `toFormState` does). `setFavoriteAction` ends with `revalidatePath` for `/projects/${projectId}/katalog` and `/favoriten`; `addToListAction` revalidates `/lists/${listId}` too.
- [ ] **Step 3:** Read `openLists` with `listActiveListSummaries(prisma, projectId)` alongside `listCatalog`; pass all three to `CatalogBrowser`.
- [ ] **Step 4:** `npm run lint && npx tsc --noEmit` → clean (browser props land in Task 4; do this task and Task 4 as consecutive commits on the same branch, type errors between them are expected only if Task 4 is not yet done — otherwise stub the new optional props first).
- [ ] **Step 5: Commit** `feat(katalog): favorite and add-to-list server actions`.

### Task 4: Row restructure, star, add button, picker sheet, banner

**Files:** Modify `CatalogBrowser.tsx`, `CatalogBrowser.module.css`, `CatalogBrowser.test.tsx`, `CatalogEditPanel.tsx`, `CatalogEditPanel.test.tsx`, `src/test/touch-targets.test.ts`; create `AddToListSheet.tsx`, `AddToListSheet.module.css`, `AddToListSheet.test.tsx`.

**Interfaces:**
- Consumes: Task 3 props/types; `Sheet`, `Banner`, `EmptyState`, `Button`, `Icon`, `Toggle` primitives.
- Produces:
  - `CatalogBrowser` props gain `setFavoriteAction`, `addToListAction`, `openLists`.
  - `AddToListSheet({ open, article, openLists, projectId, onClose, onAdd }: …)` where `onAdd(listId: string): Promise<AddToListResult>`; it owns the pending/error state and the per-tap `itemId` (`crypto.randomUUID()` generated once per open, reused on retry of the same row).
  - `CatalogEditPanel` gets `onToggleFavorite(): void` and shows a „Favorit" `Toggle` row at its top, independent of the panel's save form.

- [ ] **Step 1: Write failing tests** (jsdom; reuse the `milch`/`nudeln` fixtures and `idle` action in `CatalogBrowser.test.tsx`):
  - Star: a button named „Milch als Favorit markieren" exists with `aria-pressed="false"`; clicking it flips to `true` **before** the action resolves and calls `setFavoriteAction("<milch id>", true)`; clicking it does **not** open the edit panel.
  - Rollback: action resolves `{ ok: false, error: "…" }` → `aria-pressed` returns to `false` and the error text is shown under the row.
  - Star stays correct while the search filter is active (filter „mil", toggle, clear filter).
  - Add button: clicking „Milch zu einer Liste hinzufügen" opens a sheet titled „Zu Liste hinzufügen" listing each open list with „N offen"; the row's main button still opens the panel.
  - Sheet: clicking a list calls `addToListAction(milchId, listId, <uuid>)` once even on a double click (**Review Focus 3**); success closes the sheet and shows a banner „Milch zu Wocheneinkauf hinzugefügt" with a „Liste öffnen" link to `/lists/<id>`; a `merged` result shows „Milch war schon auf Wocheneinkauf" (plus `mergeMessage` when non-null).
  - Failure `{ ok:false, listGone:true }` (**Review Focus 2**): sheet stays open, shows the error, and that list's row disappears; other lists remain usable.
  - Empty `openLists`: `EmptyState` „Noch keine offene Liste" with a „Liste anlegen" link to `/projects/<id>`.
  - Edit panel: „Favorit" toggle calls `onToggleFavorite`, and saving the panel form does not include it.
  - `touch-targets.test.ts`: the new star/add classes satisfy the ≥44px rule the file already checks for other controls.
- [ ] **Step 2:** `npx vitest run "src/app/projects/[projectId]/katalog" src/test/touch-targets.test.ts` → FAIL.
- [ ] **Step 3: Restructure the row** in `CatalogBrowser.tsx` into `<li>` → `[main <button> (name, meta, chevron)] [star button] [add button]` as siblings (no nested buttons). Star via `useOptimistic` over `articles` wrapped in `startTransition` (pattern from the file's `deleteArticle`); error kept in component state keyed by article id. Banner is component state with an auto-dismiss timer (clean up in the effect). Take measurements from the handoff screen-8 inline styles; if name + chevron + two buttons overflow at 375 px, drop the chevron (spec §8.2) and note it in the review.
- [ ] **Step 4: Implement `AddToListSheet`** on the `Sheet` primitive: rows are `<button>`s (not `RowLink`: the row performs an action, not navigation); disable all rows while one is pending.
- [ ] **Step 5: Add the „Favorit" toggle row** to `CatalogEditPanel`, wired to a new `onToggleFavorite` prop passed by `CatalogBrowser`.
- [ ] **Step 6:** rerun Step 2's command → PASS; then `npm test` (whole suite) and `npm run lint`.
- [ ] **Step 7: Commit** `feat(katalog): star, add-to-list sheet and banner`.

### Task 5: Slice 27 verification, review doc, PR

**Files:** Create `docs/implementation-reviews/slice-27-catalog-star-add-to-list.md`.

- [ ] **Step 1:** `npm test && npm run lint && npm run build` → all green.
- [ ] **Step 2: Local UAT** per AGENTS.md "Signed-in UAT" (`uat-owner`): star an article and confirm it appears on `/favoriten` and in the „Neue Liste" sheet; add an article to an open list, open the list, confirm the entry; add it again and read the banner; star it as `uat-member` and see it as owner after reload. Report exactly what was done in the browser and what was not.
- [ ] **Step 3:** Write the implementation review (five sections of AGENTS.md; note the chevron decision).
- [ ] **Step 4: Commit** `docs: Slice 27 implementation review`; push the branch and open a PR (no migrations to list). Do not merge.

---

# Part B — Slice 28: Assistant favorites card

### Task 6: Types and resolution

**Files:** Modify `src/lib/agent/proposals/types.ts`, `resolve.ts`, `resolve.test.ts`.

**Interfaces:**
- Consumes: `CatalogIndex`, `loadCatalogIndex`, `bestSimilar`, `normalizeName`.
- Produces:
  ```ts
  // types.ts
  export type FavoriteNote = "already_favorite" | "not_favorite" | null
  export type FavoriteLine = ProposalLine & { note: FavoriteNote }   // quantity/unit/category always null
  // Proposal gains:  ProposalBase & { kind: "favorites"; action: "add" | "remove"; lines: FavoriteLine[] }
  // ApplyRequest gains: { kind: "favorites"; proposalId: string; action: "add" | "remove"; entries: { name: string; catalogItemId: string | null }[] }
  // resolve.ts
  export function resolveFavoriteLines(
    names: string[], action: "add" | "remove", index: CatalogIndex,
    favoriteIds: ReadonlySet<string>, opts: { newId: () => string },
  ): { lines: FavoriteLine[]; dropped: string[] }
  ```
  `dropped` = names removed with a reason for the model (remove-action names not in the catalog).

- [ ] **Step 1: Write failing tests** in `resolve.test.ts` (pure, no DB; build a `CatalogIndex` by hand):
  - add, existing & not favorite → badge `existing`, `note: null`, catalog name/id.
  - add, existing & already favorite → `note: "already_favorite"`.
  - add, unknown → badge `new`, `catalogItemId: null`; unknown close to existing → badge `similar` (same threshold as `resolveLines`).
  - **Review Focus 4:** „  milch " resolves to existing „Milch".
  - **Review Focus 5:** „Milch" and „milch" in one call → one line.
  - remove, existing non-favorite → `note: "not_favorite"`; remove, unknown → in `dropped`, no line; remove never yields `new`/`similar`.
- [ ] **Step 2:** `npx vitest run src/lib/agent/proposals/resolve.test.ts` → FAIL.
- [ ] **Step 3:** Add the types; implement `resolveFavoriteLines` by normalising, de-duplicating on normalised name (first wins), then the table in spec §4.2. Comment why `favorites` is a separate kind from `catalog` (5-change cap, per-line toggles/badges).
- [ ] **Step 4:** same command → PASS. **Step 5: Commit** `feat(agent): favorites proposal types and resolution`.

### Task 7: Card state and titles

**Files:** Modify `cardState.ts`, `cardState.test.ts`, `describe.ts`, `describe.test.ts`.

**Interfaces:** consumes Task 6 types; produces nothing new by name — extends `initialCardState`, `hasSomethingToApply`, `toApplyRequest`, `outcomeOf`, `isProposal` and `cardTitle` for `kind: "favorites"`.

- [ ] **Step 1: Write failing tests:**
  - `initialCardState` pre-disables every line whose `note` is non-null (uses the hook the existing comment reserves).
  - `hasSomethingToApply` is false when all lines are disabled, true otherwise.
  - `toApplyRequest` → `{ kind: "favorites", proposalId, action, entries }` dropping disabled lines; a `switched` similar line sends the similar article's name and catalog id (reuse `lineToEntry`).
  - applied card with `result.name`/`entityId` → outcome `{ phrase: "als Favoriten", name, id }`.
  - `sanitizeCards` keeps a well-formed favorites card and drops one with `lines: [null]` or an unknown `action`.
  - `cardTitle`: add → „Favoriten hinzufügen", remove → „Favoriten entfernen".
- [ ] **Step 2:** `npx vitest run src/lib/agent/proposals/cardState.test.ts src/lib/agent/proposals/describe.test.ts` → FAIL.
- [ ] **Step 3:** Implement the switch branches; `isProposal` requires `action ∈ {"add","remove"}`, `lines` valid via `isLine`, and each line's `note` ∈ the three values. Every exhaustive `switch` on `Proposal["kind"]` in the repo must compile (`npx tsc --noEmit`).
- [ ] **Step 4:** both test files → PASS. **Step 5: Commit** `feat(agent): favorites card state`.

### Task 8: Apply request parsing and the apply branch

**Files:** Modify `parseApply.ts`, `parseApply.test.ts`, `apply.ts`, `apply.test.ts`.

**Interfaces:**
- Consumes: `setFavorite` (Task 1), `getOrCreateCatalogItem`, `ApplyRequest` favorites variant.
- Produces: `applyProposal` handles `kind: "favorites"` returning `{ href: "/projects/<projectId>/favoriten", linkLabel: "Favoriten öffnen", name: <names joined ", ">, entityId: request.proposalId }`. Define one private `applyFavorites(db, ctx, request)` in `apply.ts`.

- [ ] **Step 1: Write failing tests:**
  - `parseApplyRequest`: accepts a valid favorites body; rejects unknown `action`, non-uuid `catalogItemId`, >100 entries (`MAX_PROPOSAL_LINES`), over-long name; accepts `entries: []` (apply answers „Nichts zu übernehmen").
  - `apply.test.ts` (DB, existing harness): `add` with an existing article favorites it; `add` with `catalogItemId: null` and a new name **creates the article and favorites it**; **Review Focus 4:** name „ milch " with an existing „Milch" creates no second catalog row; article created by another member between proposal and apply is reused; applying the same request twice leaves one favorite; `remove` removes, ignores an unknown/foreign id without error; empty entries → 400 „Nichts zu übernehmen"; non-member → refused by `handleApply`.
- [ ] **Step 2:** `npx vitest run src/lib/agent/proposals/parseApply.test.ts src/lib/agent/proposals/apply.test.ts` → FAIL.
- [ ] **Step 3: Implement** the parser branch (reuse `uuidField`, `boundedName`, `asObject`) and `applyFavorites`: for `add`, per entry resolve the article (`catalogItemId` scoped to project, else `getOrCreateCatalogItem` by name) then `setFavorite(..., favorite: true)`; for `remove`, resolve by id (project-scoped) else by normalised name, skipping misses, then `setFavorite(..., favorite: false)`. Sequential, idempotent per entry.
- [ ] **Step 4:** both files → PASS. **Step 5: Commit** `feat(agent): apply favorites cards`.

### Task 9: `propose_favorites` tool, registry and prompt

**Files:** Create `src/lib/agent/tools/proposeFavorites.ts`; modify `registry.ts`, `registry.test.ts`, `prompt.ts`, `prompt.test.ts`, `proposeTools.test.ts`.

**Interfaces:**
- Consumes: `resolveFavoriteLines`, `loadCatalogIndex`, `modelSummary`/`proposalMarker`/`optionalReplaces` from `proposeArgs.ts`, `ProposalToolResult` from `proposeNewList.ts`.
- Produces: `export const proposeFavoritesTool: AgentTool<{ action: "add"|"remove"; names: string[]; replaces: string | null }, ProposalToolResult>` with definition name `propose_favorites`, parameters `{ action?: "add"|"remove", names: string[], replacesProposalId?: string }`; appended last in `ALL_TOOLS`.

- [ ] **Step 1: Write failing tests** (`proposeTools.test.ts`, DB style of the file):
  - returns a `favorites` proposal with server-assigned uuids and **writes nothing** (`db.favorite.count()` unchanged).
  - existing favorite → line with note; **all lines no-op → no proposal**, result tells the model "nothing to do" (**Review Focus 5**).
  - `remove` on a non-catalog name is reported to the model and produces no line.
  - rejects empty `names`, >100 names, and a non-array with a `ToolArgumentError` message the model can act on.
  - `forModel` carries no member emails/names (mirror the existing `forModel` test).
  - `registry.test.ts`: the tool list pinned in the file gains `propose_favorites` **last**; it is available with recipes on and off.
  - `prompt.test.ts`: the prompt mentions `propose_favorites`.
- [ ] **Step 2:** `npx vitest run src/lib/agent/tools src/lib/agent/prompt.test.ts` → FAIL.
- [ ] **Step 3: Implement the tool** following `proposeAddEntries.ts` (parseArgs → run → marker). `run` loads the index and the project's favorite ids (one `db.favorite.findMany({ where: { projectId }, select: { catalogItemId: true } })`), calls `resolveFavoriteLines`, and returns no proposal when every line has a note.
- [ ] **Step 4: Update `prompt.ts`** (English, in the style of the existing bullets): the assistant may propose favorites for existing or new articles via `propose_favorites`, looks names up first, proposes **only what the user asked for** (pattern-based "you buy X a lot" stays chat text), and that it cannot write favorites itself. Re-check the tool-definition token overhead against `HISTORY_TOKEN_BUDGET` (agent spec §6.3) and record the number in the review.
- [ ] **Step 5:** same command → PASS; run `npx vitest run src/lib/agent`. **Step 6: Commit** `feat(agent): propose_favorites tool`.

### Task 10: Card UI, Slice 28 verification, review doc, PR

**Files:** Modify `ProposalCard.tsx`, `ProposalCard.test.tsx`; create `docs/implementation-reviews/slice-28-assistant-favorites.md`.

- [ ] **Step 1: Write failing tests** in `ProposalCard.test.tsx`: a favorites card shows header „Favoriten hinzufügen", one toggle row per line, badge „neu" for a new name, tappable „ähnlich: X" that switches the line, pre-disabled lines show their note („schon Favorit"), *Übernehmen* posts the edited request (disabled lines omitted) and is disabled when nothing is left; after apply the result link „Favoriten öffnen" points to `/projects/<id>/favoriten`.
- [ ] **Step 2:** `npx vitest run "src/app/projects/[projectId]/assistent/ProposalCard.test.tsx"` → FAIL.
- [ ] **Step 3: Extend `ProposalCard`:** `headerText` returns `cardTitle(p)` for `favorites` (already the default branch — verify); render lines through the existing `renderLine` (quantity is null so no amount shows) and append the line's note as muted text when present. No editable name.
- [ ] **Step 4:** test → PASS; then `npm test && npm run lint && npm run build` → green.
- [ ] **Step 5: Local UAT** with `FakeLlm` unit coverage done, plus a real-model check in the owner's dev projects „Einkaufen" / „Packlisten" via the temporary `uat-owner` *member* membership (removed afterwards; requires `OPENROUTER_APP_API_KEY`): „mach Milch und Brot zu Favoriten", an unknown name, an already-favorite name, and „Milch nicht mehr als Favorit". Report what was and was not performed.
- [ ] **Step 6:** Write `docs/implementation-reviews/slice-28-assistant-favorites.md`; commit `docs: Slice 28 implementation review`; push and open the PR (no migrations to list). Do not merge. If Slice 26 merged first, rebase and rerun `npm test` (shared files: `prompt.ts`, `registry.ts` test pins).

---

## Self-review notes

- **Spec coverage:** F1/F2 → Task 4; F3–F6, §3 → Tasks 2–4; F7–F9, §4 → Tasks 6–10; §5 permissions → Tasks 2, 3, 8; §6 testing spread across tasks; §7 slices = Parts A/B; §8 open points: chevron (Task 4 Step 3), F9 removal included (striking it means dropping `action`, `not_favorite`, the `remove` branches in Tasks 6–9).
- **Type consistency:** `setFavorite` (Task 1) is used by Tasks 3 and 8; `AddToListResult` defined in Task 3 and consumed in Task 4; `FavoriteLine`/`resolveFavoriteLines` (Task 6) used in Tasks 7 and 9; `ApplyRequest` favorites variant (Task 6) used in Tasks 7–8.
- **Known judgement calls for the implementer:** the spec's `FavoriteLine.noop` became `note` (same meaning, reusable `ProposalLine` validation); `addArticleToList` returns `merge` so the action can build `mergeMessage`.
