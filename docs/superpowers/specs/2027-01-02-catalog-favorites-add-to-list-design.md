# Smart Lists — Favorites from the Catalog and the Assistant; Catalog → Open List — Design

**Date:** 2027-01-02
**Status:** Draft design, awaiting owner review. No implementation plan yet.
**Builds on:** [MVP design](2026-06-02-smart-lists-mvp-design.md) (§3.1 catalog identity, §4.3
favorites and suggestions, §4.5 operations), [agent design](2026-12-30-smart-lists-agent-design.md)
(A2 propose-then-confirm, A9 badges, §4–§5 proposals and apply) and the
[UI handoff](../../design/2026-08-01-ui-handoff/README.md) (screen 8, Katalog).
**Migration:** none. `Favorite` and `CatalogItem` already carry everything needed.

---

## 1. What this adds, and why

Three small additions that close gaps between features that already exist:

1. **Star on a catalog row.** Today an article becomes a favorite only on the *Favoriten* screen.
   The Katalog screen already *shows* `isFavorite` (it drives the delete warning) but cannot change
   it. A star on the row makes an article a favorite (and back) in one tap.
2. **Add a catalog article to an open list.** Today an article reaches a list only by typing its
   name into the entry row. From the Katalog screen the user can pick a list and the article lands
   on it.
3. **The assistant can create favorites.** It can already read favorites (`get_catalog`,
   `get_suggestions`) but cannot change them. A new proposal card lets the user say
   "mach Milch, Brot und Eier zu Favoriten" and confirm once.

All three go through the **existing domain functions** (`addFavorite`/`removeFavorite`,
`applyOperation(add_item)`), so membership checks, idempotency, entry merging and unit scaling
apply unchanged.

### Locked product decisions

| # | Decision |
|---|---|
| F1 | The star toggles **immediately**, without a confirm sheet. Favorites are cheap, reversible and project-shared (MVP §4.3). The star is **optimistic** and rolls back with an inline error if the server refuses. |
| F2 | Star and add button are **separate tap targets** next to the row's main button. They never open the edit panel. A row must not nest buttons (invalid HTML, broken for VoiceOver), so the row becomes a container of three sibling controls. |
| F3 | „Zur Liste hinzufügen" always opens a **list picker sheet**, even with a single open list. One predictable gesture beats a shortcut that sometimes adds silently to the wrong list. |
| F4 | Only **open (active) lists of this project** are offered. Completed lists are not. The server enforces both, not just the picker. |
| F5 | The entry is added **without quantity**; unit and category come from the catalog defaults (what `add_item` does when they are omitted). The user refines it on the list as usual. |
| F6 | Adding an article that is already on the chosen list is **not an error**: the existing merge rules decide (Slice 17), and the confirmation says which happened (§3.4). |
| F7 | The assistant's favorites card follows **A2**: the tool writes nothing, the user applies with *Übernehmen*. Each line has an off-toggle, like an entries card. |
| F8 | The assistant may favorite a name that is **not in the catalog yet**. The line carries the A9 badge **„neu"** (or **„ähnlich: X"**), and applying creates the article and favorites it. |
| F9 | The assistant can **also remove** favorites (`propose_favorites` with `action: "remove"`), on its own card. The marginal cost is near zero and "mach X nicht mehr zum Favorit" is the first thing a user will try. *(Owner may strike this; §8 lists what changes.)* |

### Out of scope

- Bulk actions on the Katalog screen (multi-select → favorite / add to list).
- A „Favoriten" filter chip on the Katalog screen (a possible follow-up).
- Entering a quantity or unit in the picker (F5). Quantity-aware adding is what the entry row and
  the assistant's entries card are for.
- Adding to a **new** list from the Katalog screen; the picker only lists existing open lists.
- Any change to suggestion logic, `Favorite` schema or the operations API.

---

## 2. Star on a catalog row (F1, F2)

### 2.1 UI

`CatalogBrowser` row (`src/app/projects/[projectId]/katalog/CatalogBrowser.tsx`):

```
<li>
  [ main button: name · meta · chevron ]  [ ☆/★ ]  [ + ]
</li>
```

- **Main button** keeps today's behaviour: tap opens `CatalogEditPanel` in place of the row.
- **Star button** (`lucide-react` `Star` via `Icon`): outline when not a favorite, filled in the
  accent colour when it is. `aria-pressed`, German label „Als Favorit markieren" /
  „Favorit entfernen" (the article name goes in the accessible name:
  „Milch als Favorit markieren").
- Hit area ≥ 44 × 44 px though the glyph is smaller. Check the row at 375 px width: if name,
  chevron and two buttons do not fit, the **chevron goes** (the whole name area is the edit
  affordance anyway). Measurements come from the handoff's inline styles, not from this spec.
- While the panel is open for an article, the row is replaced as today; the panel gets the same
  star (a `Favorit` toggle row at the top of the panel) so the state is visible and changeable
  there too. The panel's existing save button does **not** submit the star — it is its own action,
  so editing the name and toggling the star never interfere.

### 2.2 Data flow

A new Server Action in the Katalog `page.tsx` next to `editArticleAction`, for the same reason the
others live there (no REST endpoint for catalog management; the screen is never polled):

```ts
setFavoriteAction(catalogItemId: string, favorite: boolean): Promise<{ ok: boolean; error: string | null }>
```

- Re-derives identity and re-checks membership (`auth()` → `requireMembership`), like every action
  on this page. **Member-level**, as the permission matrix says.
- Calls `addFavorite` / `removeFavorite` from `src/lib/favorites/favorites.ts`. Both are already
  idempotent and project-scoped (a foreign article id is a 404), so **no new domain code** is
  needed.
- `revalidatePath` for `/projects/:id/katalog` **and** `/projects/:id/favoriten`, so both screens
  agree after the next navigation.
- Optimistic UI: `useOptimistic` over the `articles` prop (toggle `isFavorite`), wrapped in
  `startTransition`; on `ok: false` the optimistic value reverts by construction (the transition
  ends with the unchanged prop) and a short inline error appears under the row.
- Concurrency: two members toggling the same star is last-writer-wins on an idempotent pair of
  operations; no conflict handling needed.

### 2.3 Delete-guard interplay

The delete flow already warns that deleting a favorite article also removes the favorite. Nothing
changes; the star simply makes that warning reachable more often.

---

## 3. Add a catalog article to an open list (F3–F6)

### 3.1 UI

The **+** button on the row (`Plus` icon, label „Milch zu einer Liste hinzufügen") opens a
`Sheet` titled „Zu Liste hinzufügen" with the article name as subtitle:

- One `RowLink`-style row per **open list**: list name and „5 offen" (the same
  `ActiveListSummary` the project screen shows), newest first (same order as the project screen).
- Tapping a row adds the entry and closes the sheet; the row shows a brief spinner meanwhile.
- **No open lists:** the sheet shows an `EmptyState` „Noch keine offene Liste" with a button
  *Liste anlegen* linking to the project screen. It does not create a list itself (out of scope).
- Failure (list deleted or completed in the meantime, network): the sheet stays open with an
  inline `FieldError`-style message; the list that failed is removed from the picker if the server
  said it is gone.

The open-list summaries are read **once by the server page** and passed down as a prop
(`openLists: ActiveListSummary[]`), like `articles`. They are as fresh as the page render; a list
created in another tab since then is handled by the server check (§3.2) and shows up after the
next navigation. No polling on this screen.

### 3.2 Data flow

Another Server Action in the Katalog `page.tsx`:

```ts
addArticleToListAction(catalogItemId: string, listId: string): Promise<AddToListResult>
```

1. `auth()` → `requireMembership(projectId)`.
2. Load the article with `findFirst({ id, projectId })`; absent → 404 „Artikel nicht gefunden".
   **The name comes from the database, never from the client** (normalised identity stays the
   server's business).
3. Load the list; it must belong to **this project** and have status `active`, else a German 404 /
   409 („Die Liste ist nicht mehr offen"). This is the check that keeps a crafted request from
   writing into another project's list (same class of check the assistant's `get_list` needs).
4. Generate a fresh `itemId` (UUID) and call `applyOperationDetailed(db, list,
   { op: "add_item", itemId, name: article.name })` — the same funnel the entry row uses
   (`addEntryFromRow` is a wrapper around it; it is **not** used here because its name parsing
   would re-read a name like „2 Eier" as quantity + name).
   Quantity, unit and category are omitted → catalog defaults apply (F5).
5. Return the outcome and `revalidatePath` for the list screen so it is fresh when opened.

Idempotency: the `itemId` is generated per tap on the client and sent with the action, so a retry
after a dropped connection replays the same operation (the operations funnel already makes
`add_item` idempotent per `itemId`).

### 3.3 Result

```ts
type AddToListResult =
  | { ok: true; listName: string; outcome: "added" | "merged" }
  | { ok: false; error: string };
```

`outcome` is derived from the `MergeOutcome` that `applyOperationDetailed` already returns for the
entry row's merge cue.

### 3.4 Confirmation

After the sheet closes, a non-blocking `Banner` under the search field, auto-dismissing:

- `added`: „Milch zu *Wocheneinkauf* hinzugefügt" with an action *Liste öffnen*.
- `merged`: „Milch war schon auf *Wocheneinkauf*" (plus the merge wording Slice 17 uses, if the
  quantities were combined). Exact copy is fixed during implementation against the Slice 17
  behaviour for an entry without quantity; **the spec only requires that the user can tell the two
  outcomes apart.**

---

## 4. Assistant: favorites card (F7–F9)

### 4.1 Tool

`propose_favorites` in `src/lib/agent/tools/proposeFavorites.ts`, registered next to the other
proposal tools:

```
{ action?: "add" | "remove" (default "add"), names: string[], replaces?: string }
```

- `names` are article names as the model knows them; the system prompt already tells it to look up
  names with `search_catalog` first. Cap: `MAX_PROPOSAL_LINES` (100), validated through
  `proposeArgs.ts` like the entries tool.
- Returns a typed `Proposal` of a **new kind** `favorites`, plus a `forModel` summary, exactly the
  split the other proposal tools use. Writes nothing (A2).

A separate proposal kind (not a new `CatalogChange`) is deliberate: catalog cards cap at
`MAX_CATALOG_CHANGES_PER_CARD = 5`, which is right for renames and merges but far too low for
"make my usual ten items favorites", and a favorites card wants the per-line toggle and A9 badges
that the entries card already has.

### 4.2 Resolution (server, at tool time)

Reuses `resolve.ts`. For each name: normalise → match the catalog.

| Case | Line |
|---|---|
| Existing article, not yet favorite | normal line, no badge |
| Existing article, **already** a favorite | line shown **switched off** with the note „schon Favorit"; a card whose every line is already a favorite is reported to the model as "nothing to do" and **no card is produced** |
| Unknown name | badge **„neu"** (apply creates the article, F8) |
| Unknown name close to an existing one | badge **„ähnlich: X"**, tappable to switch to X (same similarity function as A9) |
| `action: "remove"`, article not a favorite | line switched off, note „kein Favorit" |
| `action: "remove"`, name not in catalog | line dropped and reported to the model |

`remove` never creates articles and never shows „neu".

### 4.3 Types (`proposals/types.ts`)

```ts
// Proposal
| (ProposalBase & { kind: "favorites"; action: "add" | "remove"; lines: FavoriteLine[] })

interface FavoriteLine {
  id: string;                       // server-assigned, stable (idempotent apply)
  name: string;                     // catalog name when existing, else the model's
  catalogItemId: string | null;
  badge: LineBadge;                 // existing | new | similar (A9)
  noop: "already_favorite" | "not_favorite" | null;   // drives the pre-switched-off state
}

// ApplyRequest
| { kind: "favorites"; proposalId: string; action: "add" | "remove";
    entries: { name: string; catalogItemId: string | null }[] }
```

`ApplyResult` for this kind: `href` = `/projects/:id/favoriten`, `linkLabel` = „Favoriten öffnen".
`CardEventOutcome`: phrase „als Favoriten", `name` = the comma-joined names (truncated by the
existing `MAX_CARD_EVENT_TITLE_CHARS`), `id` = the proposal id.

### 4.4 Card and apply

- **Card:** header „Favoriten hinzufügen" / „Favoriten entfernen"; one row per line with the
  off-toggle and the badge; *Übernehmen* / *Verwerfen*; afterwards „Übernommen" with
  *Favoriten öffnen*. The card's `cardState.ts` handling (applied / discarded / „ersetzt") is
  unchanged.
- **Apply** (`apply.ts`, new branch): **resolved again at apply time** like every other kind.
  - `add`: for each entry, get-or-create the article (the same get-or-create `add_item` uses, so
    name normalisation and the unique `(projectId, normalizedName)` constraint decide), then
    `addFavorite`. If a member created the article in the meantime, it is reused, not duplicated.
  - `remove`: `removeFavorite` for each entry whose `catalogItemId` belongs to the project;
    unknown ids are ignored (idempotent, like `removeFavorite` itself).
  - Idempotent by construction: `addFavorite` is an upsert on `(projectId, catalogItemId)`,
    `removeFavorite` a `deleteMany`. A double tap changes nothing.
  - Errors are shown on the card, which stays usable (agent spec §5.2).
- Other members see the result through the normal paths (favorites are read fresh by the
  suggestions and the Favoriten screen).

### 4.5 System prompt and tool budget

- `prompt.ts` gets two sentences: the assistant can propose favorites for existing or new
  articles; it should look names up first and must not propose favoriting things the user did not
  ask for (no "I noticed you buy Milch a lot — want it as favorite?" unprompted; pattern
  suggestions stay in chat text, consistent with the existing statistic-based suggestions).
- The tool count grows by one; re-check the tool-definition token overhead against
  `HISTORY_TOKEN_BUDGET` during the slice (agent spec §6.3).
- "Add these catalog items to my list" needs **no new tool**: that is `propose_add_entries`, which
  already exists.

---

## 5. Permissions and safety

| Action | Who | Enforced where |
|---|---|---|
| Toggle favorite from the catalog | any project member | `requireMembership` in `setFavoriteAction`; project scope in `addFavorite`/`removeFavorite` |
| Add article to list | any project member | `requireMembership`; article and list both re-loaded **scoped to the project**; list must be `active` |
| Assistant favorites card | the signed-in user's rights (A1) | apply route's existing membership check, plus the project-scoped domain functions |

Untrusted inputs: every id from a Server Action or an apply body passes `isUuid` before reaching
Prisma (a malformed id must not become a P2023 500; the domain functions already do this).
Model-supplied names are bounded by `MAX_ITEM_NAME_LENGTH`.

---

## 6. Testing (test-first, per slice)

**Domain / server (Vitest against the Neon test branch):**

- `setFavoriteAction` core: favorite, unfavorite, idempotent repeat, foreign-project article → 404,
  non-member refused.
- `addArticleToList` core (extracted to `src/lib/catalog/` so it is testable without the page):
  adds with catalog defaults; list of another project → refused; completed list → 409; already
  present → `merged`; the name written is the catalog's, not a client value.
- Resolution for `propose_favorites`: existing / already favorite / new / similar / remove of a
  non-favorite; all-noop card is not produced.
- Apply: create-and-favorite a new article; reuse an article created in between; double apply is a
  no-op; `remove` ignores foreign ids.

**Components (jsdom + Testing Library, assert roles and text):**

- Star: `aria-pressed` flips optimistically, reverts and shows the error on a failed action; tapping
  it does **not** open the edit panel.
- Picker: lists open lists only; empty state; success closes the sheet and shows the banner with
  the right outcome; failure keeps the sheet open.
- Favorites card: toggle lines off, „neu" / „ähnlich" badges, *Übernehmen* posts the edited lines.

**Agent tests:** `FakeLlm` scripts for "mach Milch zum Favorit" (existing), an unknown name, and
the all-already-favorite case; prompt/registry tests updated for the new tool.

**Assistant UAT (local, owner's policy):** run in the dev projects „Einkaufen" and „Packlisten"
via the temporary `uat-owner` membership.

---

## 7. Slices

| Slice | Content | Depends on |
|---|---|---|
| **27 — Catalog: star and add-to-list** | §2 and §3: row restructure, `setFavoriteAction`, `addArticleToList` core + action, picker sheet, banner, panel star, tests, implementation review | — |
| **28 — Assistant: favorites card** | §4: `propose_favorites`, resolution, `favorites` proposal kind, card, apply branch, prompt update, tests, implementation review | Slice 24 (merged) |

The two slices are independent and can run in parallel. Slice 28 touches
`proposals/types.ts`, `apply.ts` and `prompt.ts`, which Slice 26 (voice) does not, so the only
ordering constraint is the usual rebase onto whatever has merged. **No migration**, so the
production migration gate does not apply to either slice.

---

## 8. Open points (decisions for the owner, recommendations given)

1. **F9 — remove via the assistant.** Recommended: keep. If struck, drop `action` from the tool,
   the `remove` resolution rows, the `remove` apply branch and their tests; the card becomes
   add-only.
2. **Chevron on the row.** Recommended: drop it only if 375 px does not fit; verify against the
   handoff's screen-8 measurements before deciding.
3. **Picker with exactly one open list (F3).** Recommended: still show the sheet. Alternative:
   add directly and rely on the banner's outcome message; faster, but easier to add to the wrong
   list when the user has not noticed a second list exists.
4. **Quantity in the picker (F5).** Recommended: no. If the owner wants it, it is a follow-up that
   reuses `parseEntryInput`, not a change to this design.
