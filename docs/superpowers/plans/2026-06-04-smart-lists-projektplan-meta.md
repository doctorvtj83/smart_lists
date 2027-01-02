# Smart Lists — Meta Project Plan (MVP, Approach A)

> **For agentic workers:** This is the **umbrella plan** over all 16 vertical slices of the MVP.
> It is **not** executed step-by-step — it coordinates the individual slice plans and tracks progress.
> Each slice has (or will get) its own executable plan under `docs/superpowers/plans/`.
>
> **REQUIRED of every agent:** When you have implemented and verified a slice plan, record the result
> below in the **[Progress Log](#progress-log)** (see the
> [maintenance guide](#maintenance-guide-for-future-agents)). This is part of a slice's "Definition of
> Done" — not optional.

**Goal:** A collaborative list PWA MVP (Approach A) per the
[MVP design](../specs/2026-06-02-smart-lists-mvp-design.md) and
[Vision PRD](../specs/2026-06-02-smart-lists-vision-prd.md).

**Visual target:** the [UI design handoff](../../design/2026-08-01-ui-handoff/README.md) (high-fidelity,
all 11 screens) plus the [UI design brief](../../design/2026-08-01-ui-design-brief.md) it was produced
from. The handoff's HTML files are the **binding source for all measurements and colors**; its README
carries the token table. It is a design reference, not production code — rebuild it in the existing
Next.js codebase, never paste its markup.

**Language:** Per [CLAUDE.md](../../../CLAUDE.md), implementation docs, code, and code comments are written
in **English** (project default as of 2026-06-04). **In-app user-facing strings stay German** (the product
is German). The existing canonical specs/PRDs remain in German. Commit messages: either is fine; keep them
consistent within a slice.

---

## Locked tech stack

This is the binding technology choice that the MVP design (deliberately technology-neutral) left open.
All slice plans build on it.

| Layer | Choice | Rationale |
|---|---|---|
| Frontend + API | **Next.js** (App Router, TypeScript), as an installable PWA | One repo for frontend **and** API (Route Handlers); covers the JS-frontend + polling architecture the vision hints at. |
| Auth | **Auth.js (NextAuth v5)** + Google provider, JWT session | Standard for Next.js; the `signIn` callback is the natural place for the allowlist gate. |
| Database | **Neon** (serverless Postgres) via **Prisma ORM** | Postgres = relational DB, fits the linked domain model. Neon = runs Postgres in the cloud (incl. test branches). Prisma = type-safe, beginner-friendly translator between TypeScript and SQL. |
| Tests | **Vitest** + Testing Library | Fast, TS-native, good for TDD. |
| Hosting | **Vercel** (plugin already active in `.claude/settings.json`) | Native Next.js platform. |

**Important stack-wide conventions** (honor in every slice):

- **Stable UUIDs** for all entities, client-generatable (preparation for offline Phase 2).
- **Entry-level, idempotent operations** as the mutation model (`add_item`, `update_item`,
  `check_item`, `remove_item`) from Slice 3 on — keep API contracts field/entry-granular.
- **Every API operation re-checks membership + role** (never trust the client).
- **Test-first (TDD)**, small vertical slices, frequent commits.
- DB access through an **injectable Prisma instance**, so logic stays testable in isolation
  (see test seams, MVP design §7).

---

## The slices (build order)

Slices 1–8 come from MVP design §9. Slice 9 was added on 2026-07-26, slices 10–12 on 2026-08-01 with
the design brief, slices 13–16 later the same day when the finished UI handoff landed (see the notes
under the table). Each slice is working, tested software on its own.

| # | Slice | Delivers | Plan | Status |
|---|---|---|---|---|
| 1 | **Auth + Allowlist** | Scaffold, Google login, email allowlist, JIT user provisioning, admin seed | [2026-06-04-slice-1-auth-allowlist.md](2026-06-04-slice-1-auth-allowlist.md) | ✅ Done / verified |
| 2 | **Projects + Membership** | Projects CRUD, roles (Owner/Member), invite/remove members, permission guard | [2026-06-28-slice-2-projects-membership.md](2026-06-28-slice-2-projects-membership.md) | ✅ Done / verified |
| 3 | **Lists + Entries (operations)** | Lists CRUD, ListItems, entry-level operations, category/quantity/unit/checked | [2026-07-05-slice-3-lists-entries.md](2026-07-05-slice-3-lists-entries.md) | ✅ Done / verified |
| 4 | **Catalog + Autocomplete** | Per-project CatalogItem, `normalized_name`, autocomplete, category flow-back | [2026-07-08-slice-4-catalog-autocomplete.md](2026-07-08-slice-4-catalog-autocomplete.md) | ✅ Done / verified |
| 5 | **Favorites + Suggestions** | Per-project favorites, pure suggestion read function (favorites ∪ N-of-M statistic), pre-fill | [2026-07-20-slice-5-favorites-suggestions.md](2026-07-20-slice-5-favorites-suggestions.md) | ✅ Done / verified |
| 6 | **Completion + Archive** | Complete a list (manual + auto-suggest when "all checked"), archive view | [2026-07-20-slice-6-completion-archive.md](2026-07-20-slice-6-completion-archive.md) | ✅ Done / verified |
| 7 | **Polling / Sync** | Cursor-based delta endpoint, client polling (1–3 s), last-writer-wins merge | [2026-07-20-slice-7-polling-sync.md](2026-07-20-slice-7-polling-sync.md) | ✅ Done / verified |
| 8 | **PWA polish** | Manifest, service worker, iPhone optimization (safe areas, home screen, touch) | [2026-09-05-slice-8-pwa-polish.md](2026-09-05-slice-8-pwa-polish.md) | ✅ Done / verified (items 4 and 13 SKIPPED in this environment) |
| 9 | **Admin area (allowlist + admin rights)** | `/admin` page: invite/revoke allowlist emails, grant/revoke `is_admin`, remove a revoked person from all projects | [2026-07-26-slice-9-admin-area.md](2026-07-26-slice-9-admin-area.md) | ✅ Done / verified |
| 10 | **Catalog management** | Catalog edit operations (rename with normalized-name collision check, edit default category/unit, delete guarded by list usage, **create an article directly**) + `/projects/[id]/katalog` screen with search and inline edit panel | [2026-08-02-slice-10-catalog-management.md](2026-08-02-slice-10-catalog-management.md) | ✅ Done / verified |
| 11 | **App structure + navigation** | Project drawer + desktop sidebar incl. **project switcher**; split the project screen into `/archiv`, `/favoriten`, `/mitglieder`; inline project rename; **new-list sheet with de-selectable pre-fill preview** | [2026-08-02-slice-11-app-structure-navigation.md](2026-08-02-slice-11-app-structure-navigation.md) | ✅ Done / verified |
| 12 | **List interaction rework** | Trailing empty row instead of the add-entry form; category filter chips with auto-assignment; entry detail sheet for Menge/Einheit/Kategorie; **swipe-to-delete**. Inherits Slice 7's sync unchanged | [2026-08-02-slice-12-list-interaction-rework.md](2026-08-02-slice-12-list-interaction-rework.md) | ✅ Done / verified |
| 13 | **Design foundation** | Design tokens, Figtree, icon set, and the shared primitives every later slice reuses: bottom sheet, chips, cards/rows, empty state, inline edit, destructive confirm, inline error | [2026-08-01-slice-13-design-foundation.md](2026-08-01-slice-13-design-foundation.md) | ✅ Done / verified |
| 14 | **Restyle the built screens** | Login, Zugang verweigert, Home (incl. the new "Weitermachen" card), Projekte, Verwaltung (incl. the two-way revoke sheet) in the new visual language | [2026-08-02-slice-14-restyle-built-screens.md](2026-08-02-slice-14-restyle-built-screens.md) | ✅ Done / verified |
| 15 | **Quantity parsing in the entry row** | Pure parser for "1,5 l Milch" / "3 Joghurt" (leading number + known unit → Menge/Einheit), wired into the trailing row; the catalog only ever receives the article name | [2026-09-02-slice-15-quantity-parsing.md](2026-09-02-slice-15-quantity-parsing.md) | ✅ Done / verified |
| 16 | **Per-row remote-change flash** _(optional)_ | The design's 1.4 s highlight on rows a *remote* member changed. Pure comfort — sync works without it | _to be created_ | ⬜ Open (optional) |
| 17 | **Entry merging** | Adding an entry for an article already on the list **sums the quantities** instead of creating a second row (same article + same unit, both quantified, unchecked target only). Carries the `AbsorbedEntry` idempotency ledger that keeps `add_item` replay-safe now that it no longer always creates a row | [2026-09-13-slice-17-entry-merging.md](2026-09-13-slice-17-entry-merging.md) | ✅ Done / verified |
| 18 | **Recipes: core, management, settings** | `Recipe`/`RecipeItem` per project, `/projects/[id]/rezepte` screen (CRUD reusing the trailing row + entry sheet), owner-only `/projects/[id]/einstellungen` with the **opt-in toggle and the project's own singular/plural label**, catalog-delete guard extended to recipe usage, `suggestionRuleN` default 2 → 3 | [2026-09-13-slice-18-recipes-core.md](2026-09-13-slice-18-recipes-core.md) | ✅ Done / verified |
| 19 | **Recipes: applying + deriving** | `expandRecipe` (count × quantity), „Rezept hinzufügen" into an open list, the **two-step new-list sheet** (name/pre-fill → recipes) with the recipes-first ordering rule, and „Rezept aus Liste anlegen" from a completed list with editable per-portion quantities and a build-another loop | [2026-09-15-slice-19-recipes-apply-derive.md](2026-09-15-slice-19-recipes-apply-derive.md) | ✅ Done / verified (signed-in UAT outstanding; no Server Action tests) |
| 20 | **Unit scaling** | Scale groups (weight g/Pfund/kg, volume ml/cl/dl/l, length mm/cm/m) with pure conversion in `src/lib/units/`; merging across a group („1 l“ + „500 ml“ → „1,5 l“), new rows stored in the catalog default unit, no same-group catalog flow-back, live MENGE conversion in the entry sheet. No migration | [2026-10-12-slice-20-unit-scaling.md](2026-10-12-slice-20-unit-scaling.md) | ✅ Done / verified |
| 21 | **`middleware` → `proxy` migration** _(maintenance)_ | Rename `src/middleware.ts` to the Next 16 `src/proxy.ts` convention (named `proxy` export, matcher unchanged); proxy now runs on Node.js, the `auth.config` split and the bundle guard are kept with a restated rationale. No migration | [2026-11-27-slice-21-middleware-to-proxy.md](2026-11-27-slice-21-middleware-to-proxy.md) | ✅ Done / verified |
| 22 | **Catalog merge** | `mergeCatalogArticles` (one Serializable transaction: list rows repointed or combined by the Slice 17/20 rule, recipe lines combined, favourite and empty defaults carried over, duplicate deleted) and *„Zusammenführen mit…"* on the Katalog screen. No migration | [2026-12-30-slice-22-catalog-merge.md](2026-12-30-slice-22-catalog-merge.md) | ✅ Done / verified |
| 22a | **A unit only with a quantity** | `unitForQuantity` enforced on every write path (`add_item`, `update_item`, recipe writers, the Slice 22 merge helpers); EINHEIT disabled without MENGE in both sheets, pre-filled when a MENGE is typed. **Two migrations:** a data cleanup (phase 1) and the CHECK constraints `list_items_/recipe_items_unit_requires_quantity` (phase 2) | [2026-12-31-slice-22a-unit-requires-quantity.md](2026-12-31-slice-22a-unit-requires-quantity.md) | ✅ Done / verified |
| 23 | **Assistant foundation (text, read-only)** | Per-project chat „Assistent": provider port + OpenRouter adapter (`mistralai/mistral-5-nano`, a code constant), eight read tools, tool loop with round limit, history markers + chunked trimming, device-held conversation (12 h TTL, pending/resend, *Neuer Chat*, cleared on sign-out), content-free usage logging. Hidden without `OPENROUTER_APP_API_KEY`. No migration | [2026-12-31-slice-23-assistant-foundation.md](2026-12-31-slice-23-assistant-foundation.md) | ✅ Done / verified (UAT caveats in the log) |
| 24 | **Assistant: proposals and apply** | Proposal tools, resolution and similarity, cards, `POST /agent/apply`, spelling corrections and merges as catalog cards ([agent design](../specs/2026-12-30-smart-lists-agent-design.md) §4–§5). **Also carries the five Slice 23 carry-overs** listed in the log entry of 2027-01-01 | [2027-01-01-slice-24-assistant-proposals-apply.md](2027-01-01-slice-24-assistant-proposals-apply.md) | ✅ Merged (PR #35); UAT caveats in the log |
| 25 | **Assistant: photo input** | Spike on handwriting legibility, photo button, on-device downscale, IndexedDB pending photo (agent design §11) | [2027-01-01-slice-25-assistant-photo-input.md](2027-01-01-slice-25-assistant-photo-input.md) | ✅ Merged (PR #36); **spike gate (b) failed at 1500 px — owner's follow-up decision open**; iPhone check (g) is the owner's (log entry) |
| 26 | **Assistant: voice input** | Spike Web Speech API vs. server transcription, mic button filling the text field (agent design §11) | [2027-01-01-slice-26-assistant-voice-input.md](2027-01-01-slice-26-assistant-voice-input.md) | 🟡 Implemented, PR open (spike chose path B: server transcription); iPhone UAT pending (owner, on production after the merge) |

**Status legend:** ⬜ Open · 🟨 In progress · ✅ Done / verified unless the row includes an explicit caveat

**Build order for what is left: Slice 26 only (24 and 25 are merged; it builds on both)**, from the
[agent design](../specs/2026-12-30-smart-lists-agent-design.md) §11; Slice 16 (optional) only if real
use asks for it. Slices 17–19 come from the
[Recipes design](../specs/2026-09-13-smart-lists-recipes-design.md) (2026-09-13); see the note
below the build-order notes. Slice 20 comes from the
[Unit scaling design](../specs/2026-10-12-unit-scaling-design.md) (2026-10-12).

> **Build-order note (2026-07-26):** Slice 5 was built LAST of the functional slices, after 6 and 7.
> Its N-of-M statistic reads *completed* lists, which only exist once Slice 6 ships, so the real
> dependency arrow runs 6 → 5, not by slice number; Slice 7 was pulled forward while Slice 5's plan
> was being reconciled. Slices 1–7 are done.

> **Slice 9 note (2026-07-26):** Slice 9 is **not** from MVP design §9 — it was added because no slice
> ever covered the "Allowlist pflegen — nur `is_admin`" row of the permission matrix (MVP design §6).
> Slice 1 shipped only the *read* side of that gate (`isEmailAllowed` + the seed script); there is no way
> to invite or revoke anyone from inside the app, and `is_admin` can only be set by editing the database.
> It is numbered 9 so the §9 numbering of slices 1–8 stays intact, but it is **built before Slice 8**
> (owner's decision, 2026-07-26): letting more people in is worth more right now than PWA polish, and
> Slice 8 has no plan yet, so nothing gets invalidated by going first.
>
> **Slice 9 is done / verified.**

> **Slices 10–12 note (2026-08-01):** These come from the
> [UI design brief](../../design/2026-08-01-ui-design-brief.md) and the structure review held while
> writing it. They are **not** from MVP design §9 — writing the brief forced the question of what the
> app's screens actually are, and the answer changed the structure:
>
> - The project screen stacked six unrelated concerns. Members, favorites, archive and the (previously
>   invisible) catalog become their own screens behind a Todoist-style project drawer (**Slice 11**).
> - The catalog is made **visible and editable** — rename an article, change its default category/unit,
>   delete it. This is the only genuinely new capability in the rework; everything else is existing
>   functionality relocated. Deleting is guarded: an article used by any list (active or archived)
>   cannot be deleted, because the N-of-M suggestion statistic reads past lists per article
>   (**Slice 10**). This supersedes the MVP design's "no catalog screen" decision.
> - The list screen's four-field add form is replaced by a **trailing empty row** (Apple Erinnerungen /
>   Todoist) plus **category filter chips**; typing in a filtered category auto-assigns that category.
>   Menge/Einheit move into an entry detail sheet (**Slice 12**). The "permanent sync indicator goes
>   away" item turned out to be a no-op — there has never been one; see the Slice 16 note.
>   Both the trailing row and the chips need the list body to become a client component — that is the
>   real cost driver of this slice; the chips themselves are nearly free, since `groupByCategory` in
>   `src/app/lists/[listId]/page.tsx` already computes exactly the chip set on every render.
>
> **Deferred at the time:** parsing quantity/unit out of the typed text ("Milch 1,5 l") — now scheduled
> as **Slice 15**, after Slice 12 (see the handoff note below).
>
> **Order within the rework: 10 → 11 → 12.** PWA polish (Slice 8) comes *after* it — polishing screens
> that are about to be split or re-interacted is wasted work, and Slice 8 still has no plan, so nothing
> is invalidated by moving it. Slice 10 goes first because it is backend-heavy and TDD-able (catalog
> operations), which gives Slice 11 a finished screen to hang in the drawer.
>
> ⚠️ The original plan to apply the visual language "per screen as slices 10–12 touch them" was
> **superseded** by the handoff note below: slices 13 + 14 now come first.

> **UI handoff note (2026-08-01):** The finished high-fidelity design landed in
> [docs/design/2026-08-01-ui-handoff/](../../design/2026-08-01-ui-handoff/) (README with the token
> table, two `.dc.html` reference prototypes, 12 screenshots). It covers all 11 screens of the brief —
> including the five that slices 10–12 never touch — and it specifies three things **beyond** the brief.
> Owner decisions, 2026-08-01:
>
> - **Styling gets its own foundation.** Nothing in `src/` is styled today (one `globals.css`, one
>   `page.module.css`). Every later screen needs the same primitives — bottom sheet, chips, cards/rows,
>   empty state, inline edit, destructive confirm, inline error — so they are built **once** in
>   **Slice 13** instead of three times inside slices 10–12. Styling approach: **CSS Modules** (already
>   the established pattern in the codebase and what the handoff README assumes). Icons: the design
>   deliberately ships placeholder squares — pick one set in Slice 13 (Lucide, stroke ~1.75) and use it
>   everywhere. Font: Figtree 400–800.
> - **Slice 14 restyles the already-built screens** the rework never reaches: Login, Zugang verweigert,
>   Home, Projekte, Verwaltung. It goes before 10–12 on purpose: those are the simplest screens, so they
>   prove out the Slice 13 tokens and primitives cheaply — except Verwaltung's two-way revoke sheet,
>   which is the first real customer of the sheet primitive and the most consequence-heavy screen in the
>   app. It also carries the one **new capability** the design added here: the Home **"Weitermachen"
>   card** (the user's most recently touched open list across all projects, with "5 von 8 offen" and a
>   progress bar). That needs a new cross-project read function with its own tests — the design brief
>   only invited it as a proposal ("feel free to propose"); the owner accepted it.
> - **Quantity parsing becomes Slice 15**, after 12. The design specifies it in the trailing row
>   ("1,5 l Milch", "3 Joghurt" → Menge/Einheit), while brief §8 and the note above deferred it. Slice 12
>   therefore builds the trailing row **name-only**, exactly as the brief describes, and the parser
>   follows as a small pure-function-plus-wiring slice. Keeps an uncertain heuristic out of the slice
>   that already carries the server→client conversion of the list body. Rule that must survive: the
>   **catalog only ever receives the article name**, never the parsed quantity.
>
> Two smaller design additions were absorbed into existing slices rather than scheduled separately:
> **Slice 10** gains "Neuen Artikel anlegen…" (creating a catalog article directly, not only as a
> by-product of typing an entry) plus the search field and the inline edit panel; **Slice 11** gains the
> project-switcher dropdown in the drawer, the desktop sidebar (≥ ~900px), and the new-list bottom sheet
> whose pre-fill preview chips can be de-selected individually with a live count
> ("Liste mit 7 Einträgen anlegen"). That sheet is more than Slice 5's boolean `prefill` flag: it reads
> `GET /suggestions` first and then creates the list from the surviving selection.
>
> **Slice 11 (App structure + navigation) is the next open slice** (plan still to be created).

> **Slice 16 note (2026-08-01) — why the flash is optional and last.** The design replaces the permanent
> sync indicator with a **per-row flash** (`#eef2fc → transparent`, 1.4 s) on rows a *remote* member
> changed. Two findings moved it out of Slice 12 into its own optional slice at the very end:
>
> - **The "no permanent indicator" half is already true.** `ListSyncPoller` renders `null` and the list
>   page shows no sync UI at all. Nothing to remove.
> - **Cross-device sync does not need any of this.** Slice 7 shipped it and it was verified in a
>   two-session browser test (2026-07-26): add / check / edit / remove / rename / complete all propagate
>   in ~2 s. That works *because* `changed → router.refresh()` never asks which row changed — it just
>   re-pulls server truth. The flash is the only requirement in the whole product that needs per-row
>   identity **on the client**, and it changes no data, fixes no bug and unblocks nothing. It buys
>   attention routing (40 items re-render silently; the highlight says where to look) — genuinely nice in
>   a shared shopping list, and genuinely optional.
>
> **The implementation question it forces is "who owns a row on the client?"** — not "where does the data
> come from". The data is already on the wire: `delta.items` carries the changed bodies with ids, and the
> id-set diff gives adds/deletes. Two credible answers, to be chosen **after** Slice 12 has settled the
> list screen's client/server split:
>
> - **Path A — client entry store.** Entries move into client state; the poller merges the delta
>   (`mergeDelta(current, delta) → { items, flashedIds }`, a lovely pure function to TDD) instead of
>   calling `router.refresh()`. Flagging a changed row is then trivial. But it introduces a second source
>   of truth next to the DB — this is the "client-side entry store + optimistic UI" the Slice 7 log
>   assigns to **Phase 2**. `DeltaItem.updatedAt` is already exposed for exactly that future.
> - **Path B — flash context, rows stay server-rendered.** A `FlashProvider` (client state) holds the
>   recently-changed ids; each `<li>` gets a thin client wrapper that only sets `className`. This works
>   because `router.refresh()` **preserves client component state**, so the provider survives while the
>   server supplies fresh content. No merge logic, no second source of truth, no Phase 2. Seam: the flash
>   starts a few hundred ms before the refreshed content lands — invisible at 1.4 s.
>
> Path B is the cheaper default; take Path A only if Slice 12 pulls the list body client-side anyway.
> **Two problems appear on either path:** (1) your *own* writes come back in your own next delta, so a
> naive implementation flashes the row you just tapped — the write path has to tell the poller "I caused
> id X"; (2) a CSS animation only replays on a class *transition*, so a row changing twice inside 1.4 s
> needs the class re-applied or the element re-keyed. One thing already handled: the render-time baseline
> cursor means the first poll never reports rows you are already looking at — no flash storm on load.
>
> **Cheap insurance while building Slice 12:** put `data-item-id` on each entry row. Useful for tests
> anyway, and it keeps this door open without building anything speculative.
>
> **Answered after Slice 12 (2026-08-02): Path B.** Slice 12 made the list body a client island over
> **server-supplied entry props** — not a client entry store — so Path A is not cheaper. `data-item-id`
> shipped on every `EntryRow`. Slice 16 should implement the flash via a `FlashProvider` + thin row
> wrappers while rows stay server-rendered.

> **Slices 17–19 note (2026-09-13):** These come from the
> [Recipes design](../specs/2026-09-13-smart-lists-recipes-design.md) — the first feature work since
> the MVP went live, requested by the owner after real use. They are **not** from MVP design §9.
>
> A project can define **recipes**: named sets of catalog articles with a quantity each, describing
> what **one** unit needs. Applying a recipe with a count multiplies every quantity. Recipes can also
> be **derived from a completed list**, turning what a household already bought into something
> reusable. The feature is **opt-in per project** and **named by the project** — "Rezept/Rezepte" is
> only the default wording, stored as a singular/plural pair, so a packing project can call them
> "Sets". Every user-facing string is composed by one `recipeLabels` helper; no German string outside
> it may hardcode "Rezept".
>
> **Why merging is its own slice (17) and goes first.** Applying two recipes that both need milk must
> not produce two milk rows, so entries for the same article merge: same article **and** same unit
> (where "no unit" is its own bucket), **both** sides carrying a quantity, **on add only**, and never
> into a **checked** row (what is already in the basket stays settled). No unit conversion — 1 l and
> 500 ml stay apart. This fixes duplicate rows on today's lists, so it ships alone.
>
> The consequence that makes it delicate: `add_item` **stops guaranteeing that a row with the client's
> id exists afterwards**. Replaying a merged add would otherwise double-count silently, so the slice
> carries an `AbsorbedEntry` ledger keyed by the client's `itemId`, and the two existing callers
> (`addEntryFromRow`'s `needsCategory`, the list screen's `openEntryId`) must read the **returned**
> row. A replay whose target row was since deleted falls through to a normal create — deliberately the
> same behaviour `add_item` already has after a `remove_item`.
>
> **One interaction to watch in Slice 19:** recipes are applied **before** the suggestion pre-fill, and
> the pre-fill then skips articles already on the list. Otherwise a recipe's "3 l Milch" and the
> pre-fill's quantity-less "Milch" sit side by side and never merge. The new-list sheet's button must
> show the **de-duplicated** count, or it promises a number the list will not have.
>
> **Absorbed into these slices rather than scheduled separately:** the `suggestionRuleN` default goes
> **2 → 3** (Slice 18), with a migration that also updates existing projects. Verified during design:
> the rule was never "on all of the last four lists" — it is "in ≥ N of the last M", N=2/M=4, counted
> per **article** with quantity ignored, plus every favourite unconditionally. Per-project tuning of
> N/M stays **out of scope**; the columns exist, no UI.

### Dependencies between slices

```
1 Auth ──> 2 Projects/Membership ──> 3 Lists/Entries ──> 4 Catalog ──> 5 Favorites/Suggestions
  │                                       │                                    ^
  │                                       ├──> 6 Completion/Archive ───────────┘
  │                                       └──> 7 Polling/Sync
  └──> 9 Admin area (allowlist + admin rights)

UI rework + design (2026-08-01):
13 Design foundation ──> 14 Restyle built screens
        │                       (Login, Fehler, Home + Weitermachen, Projekte, Verwaltung)
        ├──> 4 Catalog ──> 10 Catalog management ──┐
        ├──> 2 Projects ───────────────────────────┴──> 11 App structure + navigation
        └──> 3 Lists/Entries + 7 Polling ─────────────> 12 List interaction rework ──> 15 Qty parsing
                                                              └──> 16 Row flash (optional, last)

8 PWA polish: final polish at the end, AFTER 10–15.

Recipes (2026-09-13):
3 Lists/Entries ──> 17 Entry merging ──┐
4 Catalog ──> 18 Recipes core/mgmt ────┴──> 19 Recipes: applying + deriving
                                             (needs 5 pre-fill, 6 completed lists, 11 new-list sheet)

Unit scaling (2026-10-12):
15 Qty parsing + 17 Entry merging + 19 Recipes apply ──> 20 Unit scaling

Build order for what is left: Slice 16 (optional)
```

- Slice 2 needs 1 (auth identity for membership checks).
- Slice 3 needs 2 (lists live in projects; operations check membership).
- Slice 4 needs 3 (catalog hangs off ListItems / input).
- Slice 5 needs 4 (suggestions read the catalog) **and** 6 (the statistic needs completed lists).
- Slices 6 + 7 hang off 3.
- Slice 9 needs only 1 (it writes the allowlist that Slice 1 reads). It has **no** dependency on 2–7 and
  changes **no** shared code path: the design's §4 analysis showed the planned session-guard rewrite was
  unnecessary. `requireUserId` still trusts the JWT; the new `requireAdmin` reads `isAdmin` live from the
  database but is used **only** by `/admin`. Cutting someone off from project content was already
  immediate before this slice, because membership is read fresh on every request (`getRole`, Slice 2).
- Slice 10 needs 4 (it edits the catalog Slice 4 built) and must not break Slice 5's statistic — hence
  the delete guard against list usage.
- Slice 11 needs 2 (membership screen), 5 (favorites screen), 6 (archive screen) and 10 (catalog screen);
  it is the slice that assembles them into one navigation shell.
- Slice 12 needs 3 (entry operations it drives from the trailing row) and 7 (the poller it makes quiet).
  It is independent of 10 and 11 and could be built in parallel.
- Slice 13 needs nothing but the handoff — it is pure presentation (tokens + primitives, no domain
  logic). Slices 10, 11, 12 and 14 all consume it; it is a hard prerequisite for each of them, because
  every one of those screens uses at least the sheet, the chips or the empty-state pattern.
- Slice 14 needs 13, and needs 1 (Login/Fehler), 2 (Projekte) and 9 (Verwaltung) for the screens it
  restyles — all done. Its one new capability, the Home "Weitermachen" card, additionally reads across
  2, 3 and 6 (open lists in the user's projects, with checked/total counts).
- Slice 15 needs 12 (it wires the parser into the trailing row that slice builds). It is the last
  functional slice and can slip past 8 without blocking anything.
- Slice 17 needs 3 (it changes `applyOperation`'s `add_item`). It is independent of recipes and
  independently valuable — it fixes duplicate rows on today's lists — which is exactly why it is cut
  as its own slice: it carries all the subtle replay/idempotency behaviour of the whole feature.
- Slice 18 needs 4 (recipe lines reference catalog articles) and 10 (its delete guard is the one being
  extended). It does not need 17 — recipes can be created and edited before anything can be applied.
- Slice 19 needs 17 **and** 18, plus 5 (the pre-fill it must de-duplicate against), 6 (only a completed
  list can produce a recipe) and 11 (the "Neue Liste" sheet it turns into two steps). This is where the
  feature pays off, which is why it goes last.
- Slice 16 needs 12 **settled**, not merely done: its cost depends entirely on how much of the list body
  Slice 12 moved to the client. It blocks nothing and nothing waits on it — the app is fully
  collaborative without it. Deliberately scheduled after Slice 8 so the decision is "do we still want
  this after using it for a while?" rather than "how much would it cost?".

---

## Maintenance guide (for future agents)

When you have finished a slice, **before** the final commit do the following:

1. **Update the status table above:** set the slice to ✅ (or 🟨 if only partial), and fill in the real
   filename of the slice plan if you created it.
2. **Add a progress log entry** below (template there). Required content:
   - Date, slice, your result (what works now, what is tested).
   - **Deviations** from the slice plan and **why** (important for learning mode).
   - **Follow-up decisions** that affect later slices (e.g. "session now carries `isAdmin`").
   - Open items / debt the next slice inherits.
3. **Prepare the next slice:** if no plan exists yet for the next slice, create it with the
   `superpowers:writing-plans` skill, save it as `docs/superpowers/plans/YYYY-MM-DD-slice-N-<name>.md`,
   and link it in the status table.
4. **Update CLAUDE.md** once real build/test/run commands exist (see the note there: "When code is added,
   update this file with the real build/test/run commands.").

> Keep log entries short and factual. This umbrella plan is the shared source of truth about project
> progress — it must be correct when a fresh agent lands here with no context.

---

## Progress log

> Newest entries on top. Template:
>
> ```
> ### YYYY-MM-DD — Slice N: <name> — <status>
> - **Delivered:** …
> - **Tested:** … (command + result)
> - **Deviations from the plan:** … (or "none")
> - **Follow-up decisions for later slices:** …
> - **Inherited open items:** … (or "none")
> - **Commit(s):** <hash(es)>
> ```

### 2027-01-02 — Slice 26: Assistant, voice input — 🟡 Implemented, PR open (path B; iPhone UAT pending)
- **Delivered:** a mic button (*Spracheingabe*) between the photo button and the text field; tap to record, tap again to stop, the transcript is appended to the draft (one space, functional `setDraft`) and is **never sent** automatically. Path B (spike, `docs/agent/slice-26-spike.md`): `MediaRecorder` on the device, `POST /api/projects/[projectId]/agent/transcribe` (raw audio body; 400/413/415 checks, then membership; content-free `agent_transcribe` log) which forwards a multipart request to OpenRouter's `/api/v1/audio/transcriptions` with `openai/gpt-4o-mini-transcribe`, `language=de`, `provider={"data_collection":"deny"}`. Errors map to fixed German messages; silence and empty recordings give *Nichts verstanden — bitte noch einmal.*. Recording stops on send, unmount, *Neuer Chat*, `disabled` and after 60 s. No migration.
- **Tested:** targeted run after the last fix wave: `src/app/projects/[projectId]/assistent`, `src/lib/agent/voice`, `touch-targets` → 157 passed (15 files); lint 0 errors; `tsc` clean; full suite and build are the controller's final gate (see the PR). Desktop UAT on dev (owner, headless Chromium): mic button renders and sits between the photo button and the field; recording itself not performed (no real microphone). Not performed: the whole iPhone checklist (a)–(i), which needs the real device and the OpenRouter key (production after the merge).
- **Deviations from the plan:** (1) `TRANSCRIBE_MODEL` is a code constant, not an env var (spec §2.2 deviation, open decision 2). (2) The transcription call is a multipart request to the dedicated endpoint, not a chat completion with `input_audio` (spike: Gemini lost the first article in 7 of 7 runs; the endpoint models were exact). (3) `useMemo` deps are `[projectId, voiceEpoch]`-style (the final fix added a `voiceEpoch` bump) plus `setDraft`, because the React Compiler lint rule rejects the plan's `[projectId]`. (4) Final review fix: *Neuer Chat* ends a running dictation (`voiceEpoch`); an empty recording maps to `no-speech` without a request. (5) Task 3A (Web Speech) skipped by the spike decision.
- **Follow-up decisions for later slices:** a transcript is silently cut when the draft is already near the 4 000-char cap (`appendTranscript` slices); measured calibration (10 s of audio: 237 938 B, 834 ms, ≈ $0.000245 → ≈ $0.0015/min; 2 MiB cap ≈ 1.4 MB/min × 60 s + headroom) to be checked against the production `agent_transcribe` lines; deferred minors are listed in the review doc.
- **Inherited open items:** owner iPhone checklist (a)–(i) on production after the merge (path B needs `OPENROUTER_APP_API_KEY`, which previews lack); the Slice 25 spike-gate follow-up; Slices 27/28 also append to `touch-targets.test.ts` (keep all lines).
- **Commit(s):** `0a2ec72..16d9da3` plus the docs commit; see the PR.

### 2027-01-02 — Slices 24 and 25 merged; Slice 26 plan rebased
- **Delivered:** Slice 24 (PR #35) and Slice 25 (PR #36) are on `main` @ 375dda0. The Slice 26 plan was written for base 7a91099 and the order 24 → 26 → 25; it now targets current `main` with 26 last. Changes are in its "Rebase note" section: the mic goes after the photo button, `canSend` is untouched, the `config.ts` block follows Slice 25's, the `touch-targets` line follows Slice 24's, path B reuses `contentLengthExceeds`, and the mic has no negative margin. Spike and path decision unchanged.
- **Tested:** documentation only; nothing run.
- **Deviations from the plan:** none to Slice 26's scope.
- **Follow-up decisions for later slices:** the Slice 25 spike-gate follow-up (stronger photo model / „nochmal lesen" / more samples) is still the owner's call. Slices 27/28 (catalog favorites, separate plan) also append to `touch-targets.test.ts`; keep both lines.
- **Inherited open items:** Slice 26 needs the owner's iPhone for its spike and the owner starts its implementation; Slice 25 check (g) after the merge.
- **Commit(s):** see the docs PR.

### 2027-01-01 — Slice 25: Assistant, photo input — 🟡 Implemented, PR open (spike gate (b) failed at 1500 px)
- **Delivered:** one photo per message: photo button in the composer, on-device downscale (longest edge 1500 px, JPEG quality ladder 0.8/0.65/0.5, cap 1 500 000 chars), pending photo in IndexedDB until the turn is answered (bounded save, 12 h TTL, orphan deletion, cleared on sign-out), image part on every model call of the turn, fixed history marker afterwards (history stays string-only, device store stays `v1`), server validation (`Foto ungültig` 400 / `Foto zu groß` 413, images in `history` refused), photo-only messages, prompt rules. `MAX_REQUEST_BYTES` 512 KiB → 2 MiB (calculation in `config.ts`); `MAX_APPLY_REQUEST_BYTES` decoupled and pinned at 512 KiB. No migration.
- **Spike gate:** (a) image input PASS, (d) image + tools over two rounds PASS, **(b) legibility at 1500 px FAIL** (mean recall 0.79, min 0.57 on the two handwritten samples; 1024 px 0.71, 2048 px 0.64 — the edge is not the limiting factor, the model is non-deterministic on `handwritten-2`). Per owner decision `IMAGE_MAX_EDGE_PX` stays 1500; the owner decides the next step (`docs/agent/slice-25-spike.md`). Cost of a photo turn: 1 400–2 300 image tokens, ≈ $0.0001 for a short answer, ≈ $0.0005 when the model reasons long.
- **Tested:** `flock /tmp/smart-lists-test-db.lock npm test` → **153 files / 1634 tests passed**; `npm run lint` 0 errors; `npx tsc --noEmit` exit 0; `npm run build` exit 0. Local signed-in UAT on dev with the real model (a–f, h, plus a fake-HEIC file; details in the PR). Not performed: (g) iPhone/PWA check (owner, post-merge), a real HEIC upload, mobile viewport.
- **Deviations from the plan:** `bodyLimit.test.ts` (agent-route early 413) needed `content-length` 2 200 000 instead of 600 000 because the cap rose; the photo error message is anchored above the composer bar (the bar cannot wrap); photos were copied into the git-ignored `.playwright-mcp/` for the browser upload (Playwright only reads the worktree) and deleted afterwards; the commit trailer names Sonnet 5.5, the model that did the work.
- **Follow-up decisions for later slices:** the photo exists for one turn only, so a clarifying question from the model loses it (consider keeping it one more turn, or a prompt rule to make the card first and ask afterwards); model-written marker caption; optional `photo: true` in the usage log for image-token calibration; `fake-indexeddb` to test the IndexedDB adapter; photo-specific banner action instead of *Neuer Chat* for 400/413; the spike gate follow-up (stronger model for photo turns, a „nochmal lesen" affordance, or more handwriting samples).
- **Inherited open items:** Slice 26 rebases onto this slice (see the plan's notes); owner check (g) after the merge.
- **Commit(s):** see the PR.

### 2027-01-01 — Slice 24: Assistant, proposals and apply — 🟡 Implemented, PRs open
- **Delivered:** four proposal tools (new list, entries, recipe, catalog corrections/merges) that write nothing; catalog resolution with `ähnlich: X` (shorter-name edit-distance rule); cards in the chat with switches, rename, „ersetzt"; `POST /api/projects/[projectId]/agent/apply` through the existing domain functions; card outcomes reported to the model as a `[Karten: …]` note (`cardEvents`, at most 20 per request); the five Slice 23 carry-overs. Built as stacked PRs (#28 carry-overs, #26 proposal core merged separately; #27 cards, #29 apply, #30 tool wiring, #31 chat, #33 renamed-list note + duplicate cards + German vocabulary, #34 max 5 catalog changes per card + friendlier truncation reply), then consolidated into ONE PR, #35, which replaces #27 and #29–#34. Final review found and fixed: empty recipe card enabled Übernehmen; no recipe cap on propose_new_list. Owner decision: up to 100 items per card (more via follow-up add-entries cards), apply request limit 512 KiB, apply route maxDuration 120 s.
- **Tested:** on the consolidated branch (PR #35): `npm test` → **142 files / 1554 tests passed**; lint 0 errors; `tsc --noEmit` exit 0; `npm run build` exit 0. Signed-in UAT on dev with the real model as `uat-owner` and `uat-member` (new list, entries + replay, recipe, catalog discard/apply, „ersetzt", failed-apply retry, key-missing 404). Not performed: member-run new-list/recipe/catalog cards, a non-member user, the tappable „ähnlich" switch in the browser, phone/Safari, key-missing as owner.
- **Deviations from the plan:** PR #28 also fixes inherited test-typing errors; rename onto an existing name becomes a merge at apply time; an empty `new_list` may be applied (the spec does not forbid it); the apply retry rule accepts a bogus source id whose destination exists as a no-op replay (no tombstone to tell it apart; nothing is written).
- **Follow-up decisions for later slices:** Slice 25 adds an `image` argument to `buildUserMessage`/`runTurn` and raises `MAX_REQUEST_BYTES`; a stored record per merge would close the retry limit; per-portion recipe quantities need a prompt tightening (`prompt.ts`); an applied new-list card could mark switched-off lines. Device store stays `v1`.
- **Inherited open items:** the comment at `apply.ts:328` still says foreign ids always 404; the assistant reuses tool results within one chat. No migration in this slice.
- **Commit(s):** see PRs #26–#31.

### 2027-01-01 — Slice 23 in production; carry-overs into Slice 24
- **Delivered:** after the owner's own test chats, two fixes landed in PR #23 before the merge:
  - Whole-catalog questions came back empty ("formuliere es bitte anders"): the model's mandatory
    reasoning used up all 4 000 output tokens (`finish_reason: "length"` in 7 of 8 replays). Now a
    short-reasoning prompt rule, `MAX_OUTPUT_TOKENS` 10 000 with `LLM_TIMEOUT_MS` 50 s and
    `TURN_DEADLINE_MS` 60 s, and an honest cut reply plus log outcome `truncated`.
  - The prompt names the in-app merge „Zusammenführen mit…" with its direction (tap the article that
    should disappear, pick the one to keep); `get_list` asks for the id, not the list's name.
- **Tested:** `npm test` → **131 files / 1282 tests passed** after rebasing onto Slice 22a phase 2;
  lint 0 errors; build exit 0. An automated run of 12 prompts as the owner against the dev project,
  each answer checked against the database: all consistent, none cut.
- **Deployed:** PR #23 merged 2027-01-01 12:57 UTC; production deployment Ready; the owner set
  `OPENROUTER_APP_API_KEY` for Production and confirmed the nav entry and a working chat.
- **Carry-overs into Slice 24 (final-review minors of Slice 23, deliberately deferred; the Slice 24
  plan must include them):**
  1. `trimHistory` (`src/lib/agent/history/shape.ts`) trims by `promptTokens` only. Also trim when the
     history nears `MAX_HISTORY_MESSAGES` (300) or `MAX_REQUEST_BYTES`, or when the provider reports
     no usage — otherwise the server can return a history that `parseTurnRequest` later rejects as
     „Verlauf ungültig".
  2. `handleAgentTurn` (`src/lib/agent/turn.ts`) writes no usage line for an `ApiError` (membership
     revoked mid-turn) or an unexpected error, and logs zeros on `LlmUnavailableError` although rounds
     were billed. Log `outcome: "error"` with the partial usage (let `runTurn` fill a caller-owned
     `TurnUsage`).
  3. The route (`src/app/api/projects/[projectId]/agent/route.ts`) reads the whole body before the
     512 KB check. Reject early on `content-length > MAX_REQUEST_BYTES`. Matters more once Slice 25
     sends photos.
  4. In `src/lib/format/date.ts` the `isoDateFormatter` block sits between the
     "maximumFractionDigits…/useGrouping" comment and `numberFormatter`; move it above that comment.
  5. Two tool calls with the same id in one model round are stored as-is, and the next turn fails as
     „Verlauf ungültig". Re-id duplicates in `fromOpenAiCompletion` (`src/lib/agent/llm/openrouter.ts`).
- **Inherited open items:** UAT for Slice 24 should set up completed lists in the UAT project (check
  (d) of Slice 23 could only be half-done); calibrate `cachedTokens` from production logs.
- **Commit(s):** `d4146ec`, `005a5c1` (merge `379ac2a`) plus this docs commit.

### 2027-01-01 — Slice 22a: A unit only with a quantity — ✅ Done / verified
- **Delivered:** per the [design](../specs/2026-12-31-unit-requires-quantity-design.md): list entries and
  recipe lines carry a unit only with a quantity. `unitForQuantity` (`src/lib/units/requireQuantity.ts`)
  is applied in `add_item`, `update_item`, the recipe writers (`toStoredUnit`) and the Slice 22 merge
  helpers; a bare „Butter" no longer shows „· g", while the catalog keeps its default unit. Both sheets
  disable EINHEIT without MENGE and pre-fill it when a MENGE is typed. Review:
  [`docs/implementation-reviews/slice-22a-unit-requires-quantity.md`](../../implementation-reviews/slice-22a-unit-requires-quantity.md).
- **Migrations:** phase 1 `20261231100310_unit_requires_quantity_cleanup` (data only; 36 `list_items`
  rows on dev) shipped in PR #21; phase 2 `20270101100000_unit_requires_quantity_check` (a second sweep,
  then the CHECK constraints `list_items_unit_requires_quantity` and `recipe_items_unit_requires_quantity`)
  shipped in PR #22, opened only once phase 1 was live in production. The migration gate applied to
  both PRs; this log does not record the production runs themselves.
- **Tested:** full suite, lint and build per the review; UAT on dev as `uat-owner` (bare vs. quantified
  entries, EINHEIT disabled/pre-filled, a bare recipe line). Prisma drift detection leaves the
  hand-written CHECKs alone (verified with an empty `--create-only` probe).
- **Follow-up decisions for later slices:** any writer that stores a unit without a quantity now fails
  with SQLSTATE `23514` — Slice 24's apply path must go through `unitForQuantity`. A Vercel rollback past
  phase 2 would bring back code that the constraints reject.
- **Inherited open items:** none new.
- **Commit(s):** PR #21 (merge `791dd18`), PR #22 (merge `f4e2155`).

### 2026-12-31 — Slice 23: Assistant foundation (text, read-only) — ✅ Done / verified
- **Delivered:** The project assistant per the [agent design](../specs/2026-12-30-smart-lists-agent-design.md)
  §2–§8: `src/lib/agent/` (config, `llm/` port + OpenRouter adapter + FakeLlm, eight read tools, history
  validation/markers/trimming/device store, prompt, loop, turn handler, usage log), the route
  `POST /api/projects/[projectId]/agent` and the screen `/projects/[projectId]/assistent`. Spike
  findings: `docs/agent/slice-23-spike.md`. Review:
  [`docs/implementation-reviews/slice-23-assistant-foundation.md`](../../implementation-reviews/slice-23-assistant-foundation.md).
- **Tested:** `npm test` → **128 files / 1227 tests passed**; `npm run lint` → 0 errors / 14 inherited
  warnings; `npm run build` → exit 0 (both new routes listed). Signed-in UAT on dev as `uat-owner`
  (browser, checks a–j) and `uat-member` (one turn over HTTP).
- **Deviations from the plan:** the model became a code constant and the key the only switch (owner,
  before execution); caching check retries (best-effort cache); dates in Berlin time via a new
  `formatIsoDate`; `get_list` normalises every 404 to „Liste nicht gefunden"; composer bar `sticky`,
  not `fixed`. All rulings are in the PR description.
- **Follow-up decisions for later slices:** Slice 24 adds proposal tools to `ALL_TOOLS` (fixed order,
  append only) and a `proposals` field; the device history must then store card states. Any new tool
  needs `marker()` and must return no member data.
- **Migration gate:** not applicable — no changes under `prisma/`.
- **Inherited open items:** UAT (d) could not show list-count reasoning (the UAT project has no
  completed lists); `cachedTokens` was 0 in all five UAT turns — calibrate from production logs.
  Owner: set `OPENROUTER_APP_API_KEY` in Vercel production. The Neon test branch is shared by
  concurrent sessions: run vitest under `flock /tmp/smart-lists-test-db.lock` (agreed between sessions
  on 2026-12-31). Earlier items unchanged.
- **Commit(s):** `ed5a0c7`…`4b67dcc` plus the docs commit carrying this entry.

### 2026-11-27 — Slice 21: `middleware` → `proxy` migration — ✅ Done / verified
- **Delivered:** `src/middleware.ts` is now `src/proxy.ts` with a named `proxy` export; the matcher is
  byte-identical. Tests renamed (`src/proxy.test.ts`, `src/test/proxy-bundle.test.ts`) plus one new
  test for the export. Every comment that named the middleware was updated; the Edge/1 MB incident
  stays as history. No migration. The runtime is now Node.js (not configurable in Next 16).
- **Tested:** `npm test` 108 files / 1002 tests passed; `npm run lint` 0 errors / 14 inherited
  warnings; `npm run build` shows a `Proxy` row and no deprecation warning. Signed-out curl and
  signed-in browser UAT as `uat-owner` passed (see the implementation review).
- **Inherited open items:** Human UAT for Slices 18/19; member-path smoke; no automated tests for the
  three Slice 19 Server Actions; no CI; Slice 8's skipped live offline and physical-iPhone checks.
  **Closed:** `middleware` → `proxy`.

### 2026-11-27 — Housekeeping: Slice 20 recorded; Preview `DATABASE_URL` gap closed
- **Delivered:** (docs only) Slice 20 was merged on 2026-10-12 (PR #12, `166d023`) but never logged
  here; this entry and the status-table row catch the meta plan up. The Preview-build `DATABASE_URL`
  gap (found 2026-09-08) is **closed**: the owner configured a `DATABASE_URL` for the Vercel Preview
  environment, and PR #12's `Vercel` preview check passed („Deployment has completed“). The deploy
  runbook's *Known limitations* now say so.
- **Inherited open items:** Human UAT for Slice 18 (11 checks) and Slice 19 (12 checks) — now
  agent-executable via `scripts/dev-session.ts` (see CLAUDE.md, *Signed-in UAT*); member-path smoke,
  likewise runnable with `dev-session.ts member`; no automated tests for the three Slice 19 Server
  Actions; Next.js `middleware` → `proxy`; no CI; Slice 8's skipped live offline-navigation and
  physical-iPhone checks.
- **Next open slice:** **Slice 16 (per-row remote-change flash, optional)**, only if real use asks
  for it. Beyond that the roadmap is Phase 2 (offline) and Phase 3 from the Vision PRD §8.

### 2026-10-12 — Slice 20: Unit scaling — ✅ Done / verified
- **Delivered:** A pure unit domain in `src/lib/units/` (shared alias table, `sameScaleGroup`,
  `convertQuantity`, `scaleToDefault`); merging across a scale group with the contribution converted
  into the target row's unit; `add_item` scales a new row to the catalog default and withholds
  same-group units from catalog flow-back; the entry sheet converts MENGE live when EINHEIT changes
  within a group. Packaging/count/cooking units stay outside every group. Implementation review:
  [`docs/implementation-reviews/slice-20-unit-scaling.md`](../../implementation-reviews/slice-20-unit-scaling.md).
- **Tested:** `npm test` → **108 files / 1001 tests passed**; `npm run lint` → 0 errors / 14
  inherited warnings; `npm run build` → exit 0. Signed-in UAT as `uat-owner@example.test` (minted
  cookie, dev branch): all five checks passed. Not performed: member user, polling with a second
  browser, mobile viewport.
- **Deviations from the plan:** UAT check (d) ran on a 2 l row instead of 1,5 l (same logic, expected
  2000 instead of 1500).
- **Follow-up decisions for later slices:** Any new surface that adds entries must go through
  `applyOperationDetailed` to inherit scaling. `update_item` deliberately never converts and still
  teaches the catalog its unit. New units (mg, Dutzend, packaging/cooking) are one table row plus an
  alias. `RecipeItemSheet` and the catalog screen do not convert (out of scope by design).
- **Migration gate:** not applicable — no changes under `prisma/`.
- **Inherited open items:** Unchanged from Slice 19.
- **Commit(s):** `1bd061f` (spec), `9c63fdd` (plan), `98faf16`…`3860b59` (implementation + review),
  merged via `166d023` (PR #12).

### 2026-09-18 — Slice 19: Recipes applying + deriving — ✅ Done / verified (signed-in UAT outstanding; no Server Action tests)
- **Delivered:** Applying a recipe to an open list (count × quantity through `add_item`, retry-safe
  derived operation ids), the two-step new-list sheet (recipes first, pre-fill de-duplicated by
  normalized name, article count on the button), and deriving a recipe from a completed list with
  editable per-portion amounts and a build-another loop. Recipes stay out of delta sync; applying
  produces ordinary entry operations. Implementation review:
  [`docs/implementation-reviews/slice-19-recipes-apply-derive.md`](../../implementation-reviews/slice-19-recipes-apply-derive.md).
- **Tested:** **Verified:** domain + component tests — `npm test` → **105 files / 918 tests passed**;
  `npm run lint` → exit 0, **0 errors / 14 inherited `_prev`/`_formData` warnings** in
  `ListBody.test.tsx`; `npm run build` → exit 0. Wording audit (`grep -rn "Rezept" src/` excluding
  tests and `labels.ts`) produced no output after comment-only English rewording. Domain/component
  coverage proves multiplication (including D4), derived ids, merge-aware apply/retry, new-list
  ordering and de-duplication, the duplicate-article refusal, compensating cleanup, label
  composition, and menu gating. **Outstanding:** signed-in UAT (all twelve authenticated browser
  checks — login is Google OAuth gated by the email allowlist; no signed-in session was available
  and no credentials were invented); the three new Server Actions have no automated tests.
- **Deviations from the plan:** (1) Built on `slice-18-recipes-core`, which had already merged
  `main` (Slice 17) at `358bec2`; branch `slice-19-recipes-apply-derive` was cut from that merged
  state, not a fresh merge of 17+18. (2) Ruling R3 kept: the compensating-delete duplication versus
  `createListWithArticles` is intentional so the non-recipe path stays unchanged. (3) The overlap
  note's dative plural uses `labels.plural` plus the same `-n`/`-s` heuristic as
  `formatUsedInRecipes` (Task 6). (4) One DeriveRecipeSheet test assertion uses `combobox` rather
  than `textbox` because a unit `<input list>` maps to the combobox role. (5) The twelve UAT checks
  remain outstanding.
- **Follow-up decisions for later slices:** Ruling R1 (derived operation ids) is inherited — anything
  that ever applies a recipe from another surface must send an apply token and must not invent a
  second write path around `applyOperationDetailed`. `createListWithArticles` was deliberately left
  untouched, so a project that never enables recipes still runs today's create path.
- **Build-order fact:** This was the first slice that needed Slice 17 **and** Slice 18. The
  prerequisite was already satisfied on the Slice 18 branch after it merged `main` at `358bec2`;
  Slice 19 did not re-merge the two sides.
- **Inherited open items:** Human UAT for all twelve Slice 19 browser checks (and Slice 18's eleven);
  no automated tests for the three new Server Actions; Preview `DATABASE_URL`; Next.js
  `middleware` → `proxy`; no CI; and member-path smoke requiring a second Google account.
- **Next open slice:** **Slice 16 (per-row remote-change flash, optional)** — the recipes feature is
  complete, and Slice 16 is the only thing left, still only if real use asks for it.
- **Commit(s):** `e6de936`…`19ed6fb` (implementation) plus `ea0d8a8` (plan refresh against the merged
  branch) plus `6aedcd5` (implementation review and this meta-plan update).

### 2026-09-13 — Slice 18: Recipes core, management, settings — ✅ Done / verified
- **Delivered:** Per-project opt-in recipes with project-owned singular/plural wording; owner-only
  `/einstellungen`; member-level recipe index/detail CRUD with parsed trailing-row input and a
  quantity/unit-only line sheet; `Recipe`/`RecipeItem` persistence; recipe-aware catalog-delete
  protection; and `suggestionRuleN` raised from 2 to 3 for new and existing projects. Applying or
  deriving recipes remains Slice 19. Implementation review:
  [`docs/implementation-reviews/slice-18-recipes-core.md`](../../implementation-reviews/slice-18-recipes-core.md).
- **Tested:** `npm test` → **95 files / 751 tests passed**; `npm run lint` → exit 0,
  **0 errors / 14 inherited `ListBody.test.tsx` warnings**; `npm run build` → exit 0, including the
  new `/einstellungen`, `/rezepte`, and `/rezepte/[recipeId]` routes. The eleven-item authenticated
  browser checklist remains unobserved: the Cursor browser stayed on `about:blank`, and Playwright
  could not start because Chrome is absent. Domain/component coverage proves the permission and flag
  guards, custom wording, duplicate errors, parse/upsert behavior, sheet fields, and delete guard, but
  this is not claimed as manual UAT.
- **Deviations from the plan:** The branch was cut before Slice 17 landed. Prisma initially generated
  Slice 17's `absorbed_entries` migration into this worktree; it was removed in `39dc127` because the
  slices are independent and Slice 18 must not own Slice 17's schema. The label helper's internal
  `useLabel` name was changed to `resolveLabel` in `044294e` because ESLint interpreted the original
  spelling as a React Hook. No browser-observed product deviations are recorded because authenticated
  UAT could not run.
- **Follow-up decisions for later slices:** `suggestionRuleN` is now 3 for both new and existing
  projects, so Slice 19's new-list sheet inherits the deliberately sparser pre-fill. Ruling R5 (recipe
  lines never flow quantity/unit back into catalog defaults) and ruling R1 (`RecipeItemSheet` remains
  its own component) are settled constraints, not Slice 19 design questions. The wording audit is a
  **standing Slice 19 review gate**: search `src/` for `Rezept` and require all production wording to
  originate in `src/lib/recipes/labels.ts` (literal matches in tests are expected).
- **Build-order fact:** Slice 17 had **not landed when this slice was built**; the branch therefore
  contains no `AbsorbedEntry` work. Slice 17 has since landed independently on `main`, consistent with
  the dependency graph: only Slice 19 requires both.
- **Inherited open items:** Human UAT for all eleven Slice 18 browser checks; Preview
  `DATABASE_URL`; Next.js `middleware` → `proxy`; no CI; and member-path smoke requiring a second
  Google account.
- **Next open slice:** **Slice 19 (Recipes: applying + deriving)**. Its plan was written after this
  entry and arrived with this merge:
  [2026-09-15-slice-19-recipes-apply-derive.md](2026-09-15-slice-19-recipes-apply-derive.md).
- **Commit(s):** `9fa3e79`…`8920a08` (implementation, including `39dc127` and `044294e`) plus this
  documentation commit.

### 2026-09-13 — Slice 17: Entry merging — ✅ Done / verified
- **Delivered:** Quantified `add_item` operations now merge into the lowest matching unchecked row
  for the same catalog article and unit bucket. The new `AbsorbedEntry` ledger keeps merged adds
  replay-safe; deleted targets fall through to normal recreation; merge outcomes drive an accessible
  German banner and a repeatable 1.4 s target-row flash. Full review:
  [`docs/implementation-reviews/slice-17-entry-merging.md`](../../implementation-reviews/slice-17-entry-merging.md).
- **Tested:** `npm test` → exit 0, **89 files / 722 tests passed**. `npm run lint` → exit 0,
  **0 errors / 14 warnings**, all unused typed mock parameters in `ListBody.test.tsx`.
  `npx tsc --noEmit` → exit 2 with **5 inherited test-only diagnostics** in
  `RevokeSheet.test.tsx`, `CatalogBrowser.test.tsx`, and `InviteForm.test.tsx`; no Slice 17 file
  appears in the compiler output.
- **Deviations from the plan:** Approved Task 3 correction: the merge writes
  `quantity: { increment: contribution }` atomically instead of an absolute total computed from a
  stale read, then derives `MergeOutcome` from the written row (`summed - contribution`). This avoids
  silently losing one amount when concurrent adds merge into the same existing target. The remaining
  known MVP race is unchanged and documented: two parallel first adds can both miss a target and
  create two visible rows; there is no concurrency test.
- **Follow-up decisions for later slices:** Ruling R1: `applyOperationDetailed` is the opt-in seam
  that reports `{ item, merge }`, while `applyOperation` remains the row-only compatibility wrapper.
  Ruling R4: replaying an `AbsorbedEntry` ledger id against a different list returns 409
  “Eintrags-ID wird bereits verwendet”. Slice 19 must rely on both when recipe lines enter the same
  operation funnel.
- **Inherited open items:** The five inherited test-mock diagnostics in `RevokeSheet.test.tsx`,
  `CatalogBrowser.test.tsx`, and `InviteForm.test.tsx` remain. Also carried forward: Preview-build
  `DATABASE_URL` gap, `middleware` → `proxy` migration, no CI, and member-path browser smoke
  requiring a second Google account.
- **Next open slice:** **Slice 18 (Recipes: core, management, settings)**.
- **Commit(s):** `f3b0613`, `ddcf243`, `e149ffa`, `426d492`, `9d12d2c`, `1b56355`, `7d1d217`,
  `455371a`, `661051f`, `3b28a04`, plus this documentation commit.

### 2026-09-13 — Recipes designed → slices 17–19 added
- **Delivered:** Design session (brainstorming) for the owner's first post-MVP feature request:
  per-project **recipes**, plus the **entry merging** it depends on. Spec written and committed to
  [`docs/superpowers/specs/2026-09-13-smart-lists-recipes-design.md`](../specs/2026-09-13-smart-lists-recipes-design.md)
  (commit `5ef8256`), with eight locked product decisions (D1–D8), the data model, the funnel change,
  both apply surfaces, the derive-from-list flow, error handling and the test seams. Cut into three
  slices — **17 Entry merging**, **18 Recipes core/management/settings**, **19 Applying + deriving** —
  and added to the table, the dependency graph and the notes above.
- **Tested:** Nothing built; no code touched. Two claims were **verified against the source** during
  the session and corrected the owner's assumption: `computeSuggestions` qualifies an article at
  **≥ N of the last M** completed lists (N=2, M=4 — not "all four"), and it counts **distinct lists per
  article with quantity ignored**, so an article bought in different amounts already counts. The
  crowded pre-fill is the low threshold plus the unconditional favourites, not a quantity effect.
- **Deviations from the plan:** None — this was design work, not a scheduled slice.
- **Follow-up decisions for later slices:** (1) `suggestionRuleN` default 2 → 3 rides along in Slice 18
  with a migration for existing projects; per-project N/M tuning stays out of scope. (2) Slice 16's
  1.4 s row flash gains a second, cheaper customer in Slice 17 (highlighting a row that just absorbed a
  quantity) — the server names the changed row, so none of Slice 16's poller problems apply.
- **Inherited open items:** Unchanged — Preview-build `DATABASE_URL` gap, `middleware` → `proxy`
  migration, no CI, member-path browser smoke needing a second Google account.
- **Commit(s):** `5ef8256` (spec); this documentation commit.

### 2026-09-08 — Post-deploy UAT session 1: two nav/rename gaps fixed; Preview-build env gap found
- **Delivered:** First live UAT pass on production, continuing
  from Phase G of the [deploy runbook](../../deployment/2026-09-06-production-deploy-runbook.md).
  Three findings: **F1** (project rename "broken") was a false report — the feature already works,
  dismissed after a code check. **F2** — the project drawer/switcher had no way back to Home (`/`),
  only an indirect two-hop path via `/projects`; fixed by adding a "Startseite" entry to
  `ProjectNavPanel`'s switcher dropdown. **F3** — list rename was fully built server-side
  (`renameList`, `PATCH /api/lists/[listId]`, both already tested) but never wired into the UI; fixed
  with a new `ListTitle` component mirroring `ProjectTitle`'s `InlineEdit` pattern, member-level per
  the MVP design's permission matrix (unlike the project's own owner-only rename).
- **Tested:** F2/F3 built test-first in an isolated worktree (`worktree-uat-nav-rename-fixes`,
  commit `584d738`) — 2 new tests, both watched RED before GREEN. Full suite: **88 files / 668 tests**
  passed. `npm run lint` — no new errors. `npm run build` — succeeds. Merged as
  [PR #7](https://github.com/doctorvtj83/smart_lists/pull/7); production redeploy confirmed **Ready**
  (`vercel ls` / `vercel inspect`, alias `smart-lists-jade.vercel.app` serving the merge commit).
- **Deviations from the plan:** None — this was UAT + reactive fixes, not a scheduled slice.
- **Follow-up decisions for later slices:** None beyond the open item below.
- **New open action found during this session's deployment check:** while verifying the production
  deploy, the automatic **Preview** build for the PR branch (triggered on push, before merge) failed
  outright — not the known "Preview can't log in" OAuth limitation the deploy runbook already
  documents, but a hard build failure: `PrismaConfigEnvError: Missing required environment variable:
  DATABASE_URL`. No `DATABASE_URL` is configured for the Vercel **Preview** environment, so
  `prisma generate` (which now runs through `prisma.config.ts`) fails during `next build` before the
  app code is even reached. This means Preview deployments currently cannot verify a PR's build health
  at all, contradicting the runbook's "Previews are still useful for build checks" note. **Fix:** add a
  `DATABASE_URL` for the Preview environment in Vercel (likely pointed at the Neon `dev` branch, same
  as local `.env` — never the `production` branch), then confirm a Preview build succeeds. Not yet
  scheduled to a slice; do before the next PR if avoidable.
- **Inherited open items:** Unchanged from Slice 8: Next.js `middleware` → `proxy` migration; no CI;
  member-path browser smoke requiring a second Google account. **Plus the new Preview-build
  `DATABASE_URL` gap above.** Slice 16 (optional) is still the only unbuilt slice.
- **Commit(s):** `584d738` (F2/F3 fix, worktree branch), merged via `7c6f4a6`; this documentation
  commit.

### 2026-09-05 — Slice 8: PWA polish — ✅ Done / verified
- **Delivered:** Installable PWA metadata and generated standard/maskable/Apple icons; a production-only root service worker with versioned shell precaching and a static German navigation fallback; repository-wide ≥44px touch targets with wrapped-row spacing; lean category/unit vocabulary reads; and shared, abortable fetch-on-keystroke autocomplete on list and Favoriten screens. The full architectural review is in `docs/implementation-reviews/slice-8-pwa-polish.md`.
- **Tested:** `npm test` → after one transient Prisma advisory-lock timeout, clean retry **84 files / 659 tests passed**. `npm run lint` → exit 1 with **374 errors / 4,536 warnings**, from generated `.worktrees/slice-15-quantity-parsing/.next/**`; targeted ESLint over every changed Slice 8 `src/` file → exit 0, **0 errors / 14 inherited `ListBody.test.tsx` warnings**. `npx tsc --noEmit` → exit 2 from the five inherited test-mock typing errors in `RevokeSheet.test.tsx`, `CatalogBrowser.test.tsx`, and `InviteForm.test.tsx`; no Slice 8 file reported. `npm run build` → exit 0 under Next.js 16.2.9, with the inherited `middleware` deprecation warning. Authenticated production browser checklist on `:3000` → **11 PASS / 2 SKIPPED**. **Item 4, the live offline navigation plus “Erneut versuchen” browser E2E, was not observed:** Cursor/Electron cannot apply page-level CDP Offline to the service-worker target and paints its own interstitial when localhost is unreachable. An activated/controlling worker, populated `smart-lists-v1` with the correct German `/offline` HTML, and the real-worker rejected-navigation test cover its prerequisites and branch but do not count as that manual pass. **Item 13, iPhone home-screen installation, was also not observed** because no iPhone/iOS Simulator was available. Manifest/icons, online network-only APIs, six 375px layouts, touch targets, wrapped-chip removal, one-request debounce, quantity completion, substring search, and Favoriten suggestions all passed.
- **Deviations from the plan:** The worker stays intentionally shell-only: no API response cache and no offline mutation queue (Phase 2). Local authenticated `next start` verification required `trustHost: true` in `src/auth.ts`, which was not in the original Slice 8 plan; Auth.js otherwise rejects localhost as `UntrustedHost` in production. The plan-mandated live offline-navigation/retry check and physical iPhone installation check were **SKIPPED in this environment, not passed**; the `✅ Done / verified` row therefore means implementation plus automated/precondition verification with these two explicit live-verification caveats. Minor leftover: `search.test.ts` still describes the search as “starts with” although behavior is now substring matching.
- **Follow-up decisions for later slices:** `public/sw.js` remains a navigation-shell worker; real offline writes must replay stable-ID entry operations rather than cache APIs. Run the live offline-navigation and retry check in real Chrome DevTools when that environment is available; this is a verification follow-up, not reopened Slice 8 product debt. `getCatalogVocabulary` is the category/unit read seam, while `useCatalogSearch` + `searchCatalog` own remote suggestions. Autocomplete arrow-key navigation remains a deliberate design cut. Slice 16's remote-change flash remains optional and last.
- **Inherited open items:** **Closed in Slice 8:** Toggle <44px debt; the native-datalist / `CATALOG_DATALIST_LIMIT` debt; and the `PageHeader` hydration overlay, confirmed as an external Cursor `data-cursor-ref` artefact by clean-profile development and authenticated production controls. **Carried forward:** Slice 7's remaining minor review notes; Autocomplete arrow-key navigation (deliberate cut); Next.js `middleware` → `proxy` migration; and member-path browser smoke requiring a second Google account.
- **Next open slice:** **Slice 16 (per-row remote-change flash, optional)**, only if real use asks for it.
- **Commit(s):** `6d4a179`, `33273c8`, `eaf5de9`, `3539b86`, `1b80157`, `a74a757`, `fb8b362`, `9d372ed`, `7949d3e`, `d7e9e5a`, `7d1c391`, `e80d03e`, `94d0494`, `001f128`, `60cb763`, `ec8504d`, `300349b`, `bfa2007`, `ca622da`, `468de5b`, `1eb12a5`, plus this documentation commit.

### 2026-09-02 — Slice 15: Quantity parsing in the entry row — ✅ Done / verified
- **Delivered:** A pure, catalog-blind `parseEntryInput` with a fixed German base-unit vocabulary plus project `defaultUnit` values; server-side integration in `addEntryFromRow`; quantity-aware autocomplete and text-prefix re-attachment in `ListBody`; conservative refusals and the existing-article escape hatch. The catalog receives only the effective article name, while quantity/unit travel through the unchanged ordinary `add_item` operation. Implementation review: `docs/implementation-reviews/slice-15-quantity-parsing.md`.
- **Tested:** `npm test` → **74 files / 594 tests passed**. `npm run lint` → exit 0 with **0 errors / 14 warnings** (unused typed mock parameters in `ListBody.test.tsx`). `npx tsc --noEmit` → exit 2 from inherited test-mock typing errors in `RevokeSheet.test.tsx`, `CatalogBrowser.test.tsx`, and `InviteForm.test.tsx`; no Slice 15 production file was reported. `npm run dev` reached the local Google login screen, but the six signed-in list/catalog/pre-fill checks were blocked by OAuth and were not claimed as passed.
- **Decisions and deviations from the plan:** The owner locked four rulings on 2026-09-02: (1) parse on the server in `addEntryFromRow`, with client reuse only for autocomplete presentation; (2) known units are the fixed German base list union the project's catalog defaults; (3) parsed units flow back like any explicit unit; (4) ambiguity is conservative, and an existing raw catalog article beats parsing. Ruling 3 was initially “suppress flow-back” and reversed by the owner the same day: emitted units are curated/project-known rather than guessed free text; suppression required an `unitIsGuess` wire flag that serialized replay could not preserve; it conflicted with existing active-chip flow-back; and it prevented favourite pre-fill from learning useful default units. The operation contract was therefore deliberately left untouched. During execution, the controller replaced the plan's invalid project-unit example `Kiste/Kisten` with `Palette` because `Kiste` is already a base alias, and required `usedParsedSearch` after review so tapping a raw numeric article suggestion cannot duplicate its leading number.
- **Deliberate cuts:** Plurals are recognized only when explicitly listed in `BASE_UNIT_ALIASES`; final review tightened glued-suffix handling so only known units such as `500g` parse, while `1,5% Milch`, `6er Pack Bier`, and the unsupported multiplier form `2x Milch` are refused in full; and the escape hatch for `7 Zwerge Bier` applies only after that exact catalog article exists, so the first-ever entry may still parse as quantity `7` plus article `Zwerge Bier`. The raw-plus-parseable create-row label for a partial input such as `7 Zwe` remains a deferred minor.
- **Inherited open items:** Carried forward unchanged: PageHeader/navigation hydration overlay; Toggle tap target below 44 px; Next.js `middleware` → `proxy` migration; member-path browser smoke requiring a second Google account.
- **Next open slice:** **Slice 8 (PWA polish)**. Slice 16 remains optional and follows only if real use asks for the remote-change flash.
- **Commit(s):** `9f82733`, `3b2ab83`, `76a8aa7`, `f66f450`, `8e4f0de`, plus this documentation commit.

### 2026-09-01 — Debt paydown — ✅ Done / verified
- **Delivered:** Four independently-scoped fixes from the Slice 12 debt inventory, executed via `superpowers:subagent-driven-development` in an isolated worktree (`.worktrees/debt-paydown`, branch `debt-paydown-2026-08-24`): (1) `parseSince` pure helper (`src/lib/lists/delta.ts`) so an empty `?since=` is a baseline pull (`undefined`), not cursor `0` — closes the "re-serializes every body on every poll" bug; (2) `inFlightRef` guard in `ListSyncPoller` so a slow poll on a phone can't be lapped by the next 2s interval tick and stack a second overlapping request; (3) `deleteCatalogArticle` (`src/lib/catalog/manage.ts`) now wraps its guard-read and delete in one `Serializable` transaction, closing the count→delete TOCTOU where a concurrent `add_item` could slip an article onto a list between the count and the cascade-delete; (4) `eslint.config.mjs` `globalIgnores` now excludes `docs/design/**` and `.remember/**`, so `npm run lint` reflects only real `src/` problems. Plan file `docs/superpowers/plans/2026-08-24-debt-paydown.md`.
- **Tested:** `npx vitest run` → **73 files / 561 tests** passed (up from the 555-test baseline: +4 `parseSince` cases, +1 poller overlap test, +1 catalog-delete regression). `npm run lint` → exits 0, no problems. `npm run build` → succeeds. Each task additionally passed a dedicated task-scoped review (spec compliance + code quality); all four came back "Approved" with only Minor findings (see below), no fix loops needed.
- **Deviations from the plan / rulings:** None load-bearing. Task 3's brief example test snippet named helpers (`createList`/`applyOperation`) that don't match `manage.test.ts`'s actual fixtures; the implementer correctly fell back to the file's real fixtures (`makeArticle`/`makeList`/`addEntry`) per the brief's own explicit fallback instruction. The brief's "6 existing `deleteCatalogArticle` cases" was stale (actually 7); harmless.
- **Follow-up decisions for later slices:**
  - **Minor findings parked, not fixed** (all reviewer-rated low-risk, none load-bearing): `parseSince("-0")` returns `-0` instead of `undefined` (cosmetic, behaves identically to `0` downstream); `parseSince` accepts non-integer numeric strings like `"1e3"` (untested, tolerated fine by the one comparison that consumes `since`); `ListSyncPoller` has no test proving the guard *releases* and permits a subsequent poll once the in-flight request resolves (release-and-resume path untested; `finally`-block logic judged straightforward enough to trust by inspection); the new catalog-delete regression test is structurally near-identical to an existing "used-by-active" test (intentional characterization test, has an explanatory comment).
  - **Repo-wide observation (not this task's scope):** `countListsUsingArticle` (`src/lib/catalog/manage.ts`) appears to have **zero live callers** anywhere in `src/` after this change — `listCatalog` (the actual feed for the edit/catalog panel) computes `usedInListCount` inline rather than calling it. The brief's rationale for keeping it exported ("the edit panel's read model depends on it") doesn't currently hold. Worth a look before the next slice that touches catalog code — likely dead code, but confirm before deleting.
- **Inherited open items (unchanged, deliberately deferred — see plan's Debt inventory table for reasons):** PageHeader/nav hydration overlay (needs `systematic-debugging` session); Toggle <44px tap target (belongs with Slice 8 PWA/touch polish); Autocomplete arrow-key nav (deliberate design cut, not debt); `middleware` → `proxy` migration (Next 16 deprecation, needs its own maintenance slice); member-path browser smoke (needs a second Google account, not agentically executable).
- **Commit(s):** `1a27144` (Task 1: parseSince) … `04c09b7` (Task 4: ESLint ignores), on branch `debt-paydown-2026-08-24`.

### 2026-08-02 — Slice 12: List interaction rework — ✅ Done / verified
- **Delivered:** `/lists/[listId]` rebuilt around trailing empty row + category chips + entry detail sheet + swipe-to-delete; pure helpers (`categories`, `swipe`, `quantity`, `autocomplete`); `addEntryFromRow` (chip category + `needsCategory`); `Autocomplete` primitive reused on Favoriten; `ListBody` client island over server props; `ListMenu` (complete + ConfirmSheet list delete); `data-item-id` on every row. Plan file `2026-08-02-slice-12-list-interaction-rework.md`. Implementation review: `docs/implementation-reviews/slice-12-list-interaction-rework.md`.
- **Tested:** `npx vitest run --exclude '**/node_modules/**' --exclude '**/dist/**'` → **72 files / 554 tests** passed (same count via `npm test` from the worktree cwd); `npm run lint` → 2 errors + 8 warnings, all pre-existing in handoff `support.js` (`src/` clean; Autocomplete Escape-dismiss uses `dismissedFor === value`, no effect); `npm run build` succeeds.
- **Deviations from the plan / rulings:** ConfirmSheet constrained to irreversible/cascading only; never nest ConfirmSheet in Sheet; entry delete has no second confirm; Undo-banner parked for Slice 16. Option A restored `add_item` null vs undefined on category/unit (Untouched list exempted for that contract fix). Design conflict 5c/5d `☰` vs §10 `←` → `←` shipped (list outside project layout).
- **Follow-up decisions for later slices:**
  - **Slice 16 Path B** (flash context; rows stay server-rendered) — Path A not warranted; `data-item-id` already on rows.
  - **Slice 15 seam:** parser between `Autocomplete.onSubmit` and add FormData; `name` stays article-only.
  - Active category chip flows into catalog default on add (accepted product consequence).
  - Autocomplete: no arrow-key nav (known gap).
- **Inherited open items:** Slice 7 minors; PageHeader/nav hydration overlay; Toggle <44px; member-path browser smoke. Slice 11 Favoriten-datalist item **closed**. **Slice 15 (Quantity parsing in the entry row) is the next open slice**.
- **Commit(s):** `2bd9077`…`50ba607` (implementation Tasks 1–12) + this docs commit.

### 2026-08-02 — Slice 11: App structure + navigation — ✅ Done / verified
- **Delivered:** Project layout + `ProjectShell` (mobile overlay drawer, desktop sidebar ≥900px) with shared `ProjectNavPanel` (project switcher, Listen/Archiv/Favoriten/Katalog/Mitglieder counts, admin Verwaltung); `getProjectNav` single nav read; `Toggle` + `NewListSheet` (de-selectable pre-fill via exclusion set + `createListWithArticles`); Listen page reduced to active lists; new `/archiv`, `/favoriten`, `/mitglieder` screens; inline `ProjectTitle` rename + `DeleteProjectButton`; Katalog header uses ☰. Plan file `2026-08-02-slice-11-app-structure-navigation.md` committed with the slice. Implementation review: `docs/implementation-reviews/slice-11-app-structure-navigation.md`.
- **Tested:** `npx vitest run` → **61 files / 444 tests** passed; `npm run lint` → 2 errors + 8 warnings, all pre-existing in `docs/design/2026-08-01-ui-handoff/support.js` (`src/` clean; exit non-zero); `npm run build` succeeds (all five project routes dynamic). Manual 14-item checklist on **`http://localhost:3000`** as owner: **PASS** on items 1–7, 9–14 and owner half of 8; member-as-second-account half of 8/11 **SKIPPED** (no second session). Hydration overlay on project screens noted as inherited debt (not a product-rule fail).
- **Deviations from the plan:** Sheet suggestions arrive as **server props** (`computeSuggestions` on the Listen page) rather than a client `GET /suggestions` fetch — same behaviour, Slice-10 transport rule. Task 10 **PageHeader `title=""` + `ProjectTitle` in `leading`** to avoid duplicating the project name (handoff 3e). Task 3 Toggle tap target <44px parked (brief/handoff mandate). Several a11y/CSS minors deferred in the SDD ledger (switcher Escape/outside dismiss; Chip `selected` vs struck; empty h1 spacer; etc.).
- **Follow-up decisions for later slices:**
  - Project screens live under a layout with a `ProjectShell`; **any new project screen must put `<DrawerTrigger />` in its `PageHeader` `leading` slot** and guard itself with `getProjectNav`.
  - `getProjectNav` is the single membership+nav read for project screens; `null` means redirect to `/projects`.
  - `createListWithArticles` is the explicit create path; `createPrefilledList` is now a wrapper and stays the REST `prefill: true` entry point.
  - The Favoriten autocomplete is still a native `<datalist>`; **Slice 12's trailing-row autocomplete should be built as a reusable component and adopted here.**
  - The list screen keeps its `← Zum Projekt` link and gets no drawer until Slice 12.
  - `revalidatePath(path, "layout")` is required when mutations change drawer name/counts.
- **Inherited open items:** Slice 7 minors unchanged. PageHeader/nav hydration overlay still appears in the Next.js issues badge. Toggle <44px parked. Member-path browser smoke still open. **Slice 12 (List interaction rework) is the next open slice** (plan still to be created).
- **Commit(s):** `d882c5b`…`a89864e` (implementation Tasks 1–13) + this docs/gallery commit.

### 2026-08-02 — Slice 10: Catalog management — Manual browser verification complete
- **Delivered:** (no product-code changes) Closed the open signed-in 17-item checklist that Task 9 had skipped on `:3010`.
- **Tested:** Dev server on **`http://localhost:3000`** (Google redirect URI matches; existing session `volkertjaden@gmail.com`). Checklist against project **Einkauf** + new empty project **Katalog Empty Test**: **16 PASS / 1 FAIL**.
  - PASS: project „Katalog" link; header „Katalog" + „N Artikel" + back to project; German sort (Äpfel first) + defaults sub-lines; live search (MIL→Milch, substring, no-hits); row→panel; save defaults; rename collision „Artikel existiert bereits" + `aria-invalid`; clear Kategorie; Abbrechen; delete guard on active list (Milch) and **completed** list (Nudeln / Archiv „Leer Check"); unused delete via ConfirmSheet (Escape dismisses; confirm removes); favourite Kerzen note + cascade off Favoriten; create opens panel; duplicate create error; empty state without search + first create → list; unknown project id → `/projects`; 375px no horizontal scroll, panel fits.
  - FAIL (item 17): Next.js hydration warning on `/katalog` (overlay cites `katalog/page.tsx` PageHeader leading `Link`). Same overlay class also appears on home / project pages via `PageHeader` — not Katalog-only; follow-up outside this slice’s product rules.
- **Deviations from the plan:** None for the verification itself. Temporary test data left in the shared Neon DB (deleted Broth/Kerzen; Milch defaults → unit `l`; project „Katalog Empty Test" with Salz) — safe to clean up manually.
- **Follow-up decisions for later slices:** Fix shared `PageHeader` / leading-slot hydration if the overlay is still present after Slice 11 drawer work.
- **Inherited open items:** Unchanged (Slice 11 next; Slice 7 minors; delete TOCTOU follow-up).
- **Commit(s):** (documentation-only update; no new product commits)

### 2026-08-02 — Slice 10: Catalog management — ✅ Done / verified
- **Delivered:** Explicit catalog write path (`src/lib/catalog/manage.ts`: `listCatalog`,
  `createCatalogArticle`, `updateCatalogArticle`, `deleteCatalogArticle` /
  `countListsUsingArticle`) beside Slice 4's implicit get-or-create/flow-back;
  German meta helpers (`formatArticleCount` / `formatUsedInLists` /
  `formatArticleDefaults`); `/projects/[projectId]/katalog` with `CatalogBrowser` +
  `CatalogEditPanel` (live substring search, inline edit, guarded delete, direct
  create); member-level Server Actions + one „Katalog" link on the project page.
  Plan file `2026-08-02-slice-10-catalog-management.md` committed with the slice.
- **Tested:** `npx vitest run --exclude '**/node_modules/**' --exclude '**/dist/**'
  --exclude '**/.worktrees/**'` (from the slice-10 worktree cwd) → **49 files /
  382 tests** at Task 9 (**383** after final-review fix); `npm run lint` → 2 errors + 8 warnings, all pre-existing in
  `docs/design/2026-08-01-ui-handoff/support.js` (`src/` clean after Task-9
  CatalogBrowser lint fix; process exit 1); `npm run build` succeeds
  (`/projects/[projectId]/katalog` dynamic). Manual 17-item checklist: completed
  later on `:3000` — see entry above (16 PASS / 1 hydration FAIL).
- **Deviations from the plan:** Task 5 — delete count→delete TOCTOU without a
  transaction (deferred minor). Task 9 — CatalogBrowser panel open/close moved from
  `useEffect`+`setState` into action wrappers to satisfy `react-hooks/set-state-in-effect`
  (behaviour unchanged; create-opens-panel test passed at Task 9). Final review
  fix wave: ConfirmSheet now closes after danger `onSelect` (Gallery pattern);
  save-closes-panel jsdom coverage added (was missing despite the wrapper).
  Initial Task-9 manual pass deferred on `:3010` OAuth mismatch; finished on `:3000`.
- **Follow-up decisions for later slices:**
  - `src/lib/catalog/manage.ts` is the **explicit** catalog path (duplicate = error,
    empty field = clear, delete is guarded); `src/lib/catalog/catalog.ts` stays the
    **implicit** one (get-or-create, sparse flow-back). Do not merge them.
  - Deleting a catalog article is guarded by **distinct list usage across active AND
    completed lists**, because `ListItem.catalogItemId` cascades and completed lists
    feed the suggestion statistic. Any future bulk-delete or project-cleanup feature
    must re-use `countListsUsingArticle`.
  - The Katalog screen is the app's first **client component holding view state while
    the data stays server-owned** (`articles` as props + `revalidatePath`). Slices 11
    and 12 should follow this split rather than fetching on the client.
  - `PageHeader`'s `leading` slot on this screen currently holds a back link —
    **Slice 11 replaces it with the ☰ drawer trigger** and removes the „Katalog"
    link from the project page.
  - Catalog management ships **no REST endpoints** (Slice 9 precedent).
    `src/lib/catalog/manage.ts` is the seam if one is ever needed.
  - `formatUsedInLists` is the single source of the „wird in N Listen verwendet"
    wording, shared by the panel note and the delete guard's `ApiError`.
- **Inherited open items:** Slice 7's minor non-blocking review notes (empty
  `?since=` → cursor 0; overlapping polls; cancelled-before-JSON race) remain open.
  Deferred minors from this slice: delete TOCTOU without transaction; ConfirmSheet
  auto-close after `onSelect`. **Slice 11 (App structure + navigation) is next**
  (plan still to be created).
- **Commit(s):** `44f3faa`…`02568b3` (implementation Tasks 1–8) +
  `50bf5cc` (CatalogBrowser lint fix) + `8ecf33a` (this docs commit); plan file
  `2026-08-02-slice-10-catalog-management.md` landed with the slice.

### 2026-08-02 — Slice 14: Restyle the built screens — ✅ Done / verified
- **Delivered:** Deterministic German date/number formatting (`src/lib/format/date.ts`) clearing the
  Slice 13 hydration overlay root cause; German plural helpers; `PageHeader` + `ProgressBar`;
  restyled Login / Zugang verweigert / Home / Projekte / Verwaltung in the Slice 13 visual language;
  `listProjectSummaries` read model; `getContinueList` + `ContinueCard` (Weitermachen); `GoogleLogo`;
  `RevokeSheet` with URL-driven open state and both revoke Server Actions as props. Plan file
  `2026-08-02-slice-14-restyle-built-screens.md` already committed with the slice.
- **Tested:** `npx vitest run --exclude '**/node_modules/**' --exclude '**/dist/**' --exclude
  '**/.worktrees/**'` → **46 files / 328 tests** passed; `npm run lint` → 2 errors + 8 warnings, all
  pre-existing in `docs/design/2026-08-01-ui-handoff/support.js` (`src/` clean; process exit 0);
  `npm run build` succeeds. Manual 14-item checklist (dev server on `:3014`): **PASS** —
  (1) `/login` accent tile + real Google G + copy; (2) `/auth/error` neutral lock, no red, back link;
  (13) `/dev/ui` includes `PageHeader` + `ProgressBar`; (14) no horizontal scroll at 375px on those
  three routes. **DEFERRED (Google OAuth unavailable in this environment)** — (3)–(11) signed-in
  Home / Projekte / Verwaltung behaviours; (12) hydration console on `/projects/[projectId]` and
  `/lists/[listId]` (format fix unit-tested; automation `data-cursor-ref` overlay on `/auth/error`
  is a known false positive per Task 5). Domain/component tests cover Weitermachen ranking, summaries,
  ContinueCard, and RevokeSheet close/actions.
- **Deviations from the plan:** Task 2 — 7 vitest cases vs brief’s “8” (one `it` asserts two plural
  values). Task 3 — `ProgressBar` JSDoc vs unclamped `aria-valuenow` (visual fill clamps; a11y reports
  raw). Task 10 — empty-state flex centering may be soft. Task 11 — self-row shows Admin twice
  (brief-verbatim). Task 12 — JWT honesty sentence dropped (handoff-aligned); `next/navigation` mock
  localized in setup for jsdom. Tasks 9–12 browser smoke partly deferred (OAuth).
- **Follow-up decisions for later slices:**
  - `PageHeader`'s `leading` slot is where Slice 11 mounts the ☰ drawer trigger.
  - `src/lib/format/date.ts` is now the only sanctioned way to render a date or a decimal —
    `toLocaleDateString` / `toLocaleString` must not reappear (Task 1 Step 6 grep is the guard).
  - "Last touched" is derived from `ListItem.updatedAt`, not stored on `List`. If a later slice ever
    needs list-level recency for renames too, that is the moment to add `List.updatedAt` — not before.
  - `listProjectSummaries` is the read model Slice 11's project switcher should reuse.
  - The revoke sheet keeps the URL (`?revoke=`) as its open/closed state; any future sheet on a
    server-rendered screen should follow that pattern rather than lifting data fetching to the client.
- **Inherited open items:** Slice 7's minor non-blocking review notes (empty `?since=` → cursor 0;
  overlapping polls; cancelled-before-JSON race) remain open. Locale-date hydration overlay from the
  Slice 13 log is **closed** by Task 1 (signed-in project/list browser re-check still deferred on OAuth).
  **Slice 10 (Katalog-Verwaltung) is next** (plan still to be created).
- **Commit(s):** `1ee0781`…`5f6dd7b` (implementation Tasks 1–12) + this docs commit; plan file
  `2026-08-02-slice-14-restyle-built-screens.md` landed earlier as `66cc325`.

### 2026-08-02 — Slice 13: Design foundation — ✅ Done / verified
- **Delivered:** Design tokens + Figtree in `src/app/globals.css` / `layout.tsx`; the 14 primitives in
  `src/components/ui/` (Button, TextField/FieldError, Card, RowLink, Avatar, Badge, SectionLabel, Chip,
  ChipTabs, EmptyState, Sheet, ConfirmSheet, InlineEdit, Banner) plus `Icon`; development gallery at
  `/dev/ui` (404 in production; middleware excludes `dev` so the gallery is reachable unauthenticated
  in development).
- **Tested:** `npx vitest run --exclude '**/node_modules/**' --exclude '**/dist/**'` → **37 files /
  274 tests** passed; `npm run lint` → only pre-existing errors in
  `docs/design/2026-08-01-ui-handoff/support.js` (gallery/`src` clean); `npm run build` succeeds;
  Task 14 manual browser checklist — all **12** items PASS (Figtree, background, button weights,
  invalid TextField, RowLink cards, ChipTabs underline, removable Chip, Sheet open/Escape/overlay/
  scroll lock, ConfirmSheet options, InlineEdit Enter/Escape, EmptyState).
- **Deviations from the plan:** Task 5 — human overruled plan text: TextField spreads `{...rest}`
  **before** aria attrs so error wiring always wins (`391a658`). Task 14 — middleware `dev` exclusion
  was required (not in the original file list) so Auth.js does not redirect `/dev/ui` → `/login`.
- **Follow-up decisions for later slices:**
  - Component tests opt into a DOM with `// @vitest-environment jsdom`; `src/test/setup.ts` registers
    Testing Library cleanup and jest-dom only in that environment.
  - `src/app/globals.css` is the single token source; `src/test/design-tokens.test.ts` pins the
    palette, so changing a colour means changing the test too — on purpose.
  - Only components with hooks carry `"use client"` (`Sheet`, `ConfirmSheet`, `TextField`,
    `InlineEdit`). The rest stay server-renderable.
  - `Chip`'s `onClick` and `onRemove` are mutually exclusive by design.
  - `RowLink` is a whole-card `<a>`, so its slots must not contain interactive elements.
  - `Sheet` has no focus trap and no focus restore — a deliberate MVP cut, worth revisiting when a
    sheet grows a multi-step flow.
  - CSS custom properties cannot be used in `@media`; the desktop breakpoint stays the literal `900px`.
- **Inherited open items:** Slice 7's minor non-blocking review notes (empty `?since=` → cursor 0;
  overlapping polls; cancelled-before-JSON race) remain open. The locale-date hydration overlay on
  project/list pages is still open — **Slice 14** touches those pages and should fix the overlay while
  it is there. **Slice 14 is next** (plan still to be created).
- **Commit(s):** `4d11b2f`…`1758371` (implementation) + this docs commit; plan file
  `2026-08-01-slice-13-design-foundation.md` added alongside.

### 2026-08-01 (later) — Per-row flash split out of Slice 12 into optional Slice 16
- **Delivered:** Roadmap correction only. The per-row remote-change flash left Slice 12 and became
  **Slice 16**, optional and scheduled *after* Slice 8. Supersedes the "swipe-to-delete and the per-row
  remote flash → Slice 12" line in the entry below, and the "Watch out in Slice 12" note it produced.
- **Tested:** n/a (documentation only).
- **Why (owner decision, after walking through `ListSyncPoller` and `getListDelta`):** cross-device sync
  is finished and verified — `changed → router.refresh()` propagates everything in ~2 s precisely
  *because* it never asks which row changed. The flash is the only requirement in the product that needs
  per-row identity on the client, it changes no data and unblocks nothing, and the app is fully
  collaborative without it. Its cost is also unknowable until Slice 12 settles the list screen's
  client/server split. So it waits until the app is installable (Slice 8) and real two-person use can
  answer whether the signal is actually missed.
- **Correction carried into the plan:** the earlier note claimed the flash "means the list body holds
  client state". That overstated it — **Path B** (a flash context plus thin per-row client wrappers,
  relying on `router.refresh()` preserving client state) delivers it with the rows still server-rendered.
  Path A (client entry store) is Phase 2 and only justified if Slice 12 moves the body client-side anyway.
  Both paths are now written up in the Slice 16 note, along with the two traps either one hits
  (own-writes flashing your own row; CSS animations not replaying without a class transition).
- **Follow-up decisions for later slices:** Slice 12 should put `data-item-id` on each entry row — cheap,
  useful for tests, and it keeps Slice 16 open without speculative work. Slice 12's own scope is now
  purely the interaction rework; it inherits Slice 7's sync untouched.
- **Inherited open items:** unchanged from the entry below; Slice 13 is still next.
- **Commit(s):** `712d552`

### 2026-08-01 — UI design handoff landed → slices 13–15 added, build order reshuffled
- **Delivered:** The finished high-fidelity design bundle, committed to
  [docs/design/2026-08-01-ui-handoff/](../../design/2026-08-01-ui-handoff/): `README.md` (token table,
  all 11 screens, navigation, motion values, empty-state pattern, PWA notes), `Smart Lists
  Prototyp.dc.html` (interactive — binding for behavior and motion), `Smart Lists Optionen.dc.html`
  (static — all screens, desktop 4a/4b, empty states 5a–5g), `support.js` (the prototypes' runtime) and
  `screenshots/` (12 PNGs). Meta plan updated: slices **13 (design foundation)**, **14 (restyle the
  built screens)** and **15 (quantity parsing)** added; scope of 10–12 extended with the design's
  additions; dependency graph and build order rewritten.
- **Tested:** n/a (documentation + design assets only; no code touched).
- **Decisions taken (owner, 2026-08-01):**
  - **Build order for the remainder is 13 → 14 → 10 → 11 → 12 → 15 → 8.** Styling stops being a
    per-slice afterthought: the primitives are built once in Slice 13 and proven on the simple existing
    screens in Slice 14 before the structural slices consume them.
  - **CSS Modules** stays the styling approach; **Figtree** the font; **one icon set** chosen in Slice
    13 (the design ships deliberate placeholder squares) and used everywhere after that.
  - **Home gets the "Weitermachen" card** (most recently touched open list across all the user's
    projects + "5 von 8 offen" + progress bar) — a new cross-project read function, built with tests in
    Slice 14.
  - **Quantity parsing is scheduled, not cancelled**, as Slice 15 after 12. Slice 12 builds the trailing
    row name-only per brief §8; the parser lands separately so an uncertain heuristic never sits inside
    the slice that converts the list body to a client component.
  - Absorbed without new slices: catalog article **creation** + search + inline edit panel → Slice 10;
    project switcher, desktop sidebar, and the **de-selectable pre-fill preview sheet** → Slice 11;
    swipe-to-delete and the per-row remote flash → Slice 12.
- **Follow-up decisions for later slices:** The handoff's inline styles are the binding source for
  measurements and colors — the README table is a summary, not the authority. The HTML is a reference
  prototype: rebuild it in React, never paste it. The per-row flash in Slice 12 requires the poller to
  know *which* entries changed (`ListSyncPoller` only calls `router.refresh()` today) — the delta
  endpoint already carries changed bodies and the full id set, but consuming it moves the list body to
  client state. The pre-fill sheet needs `GET /suggestions` *before* list creation, which Slice 5's
  boolean `prefill` flag does not cover.
- **Inherited open items:** Plans for slices 13, 14, 10, 11, 12, 15 and 8 all still to be created —
  **Slice 13 is next**. Slice 7's minor non-blocking review notes (empty `?since=` → cursor 0;
  overlapping polls; cancelled-before-JSON race) remain open, as does the hydration overlay from
  locale-sensitive date formatting on the project/list pages — the latter is worth fixing while Slice 14
  and 12 touch those screens anyway.
- **Commit(s):** `e6718d9`

### 2026-08-01 — UI design brief + structure review → slices 10–12 added
- **Delivered:** [docs/design/2026-08-01-ui-design-brief.md](../../design/2026-08-01-ui-design-brief.md) — the input document for generating UI mockups. Reviewing it with the owner turned into a structure decision, so the brief now describes the app *after* a rework and marks every screen `[gebaut]` or `[neu]`. Screen count 7 → 11.
- **Tested:** n/a (documentation only; no code touched).
- **Decisions taken (owner, 2026-08-01):**
  - **Catalog becomes visible and editable** — rename (with `normalizedName` collision check), edit default category/unit, delete **only** when the article appears in no list, active or archived. Supersedes the MVP design's "catalog has no screen" decision and removes "catalog management screen" from the brief's out-of-scope list.
  - **Project screen is split** — archive, favorites, members and catalog become their own routes behind a Todoist-style project drawer. Renaming a project becomes inline on the project screen; the rename form disappears.
  - **List entry model changes** — the four-field add form is replaced by a trailing empty row (name only). Menge/Einheit/Kategorie move to an entry detail sheet, which keeps the existing catalog flow-back.
  - **Categories become filter chips**, not navigation: derived from the entries, alphabetical with "Ohne Kategorie" last, the active chip survives becoming empty, and typing in a filtered category auto-assigns it.
  - **No permanent sync indicator** — only a brief signal at the moment content actually changed.
  - **Quantity/unit text parsing ("Milch 1,5 l") deferred** — deliberately kept out of Slice 12 so an uncertain heuristic cannot block the entry model. Candidate follow-up, not scheduled.
- **Follow-up decisions for later slices:** Recommended build order **10 → 11 → 12 → 8**; Slice 8 (PWA polish) moves behind the rework because polishing screens about to be split is wasted work, and it has no plan yet, so nothing is invalidated. Slices 11 and 12 both need client components — the list body in particular, which is server-rendered today. The chips themselves are cheap: `groupByCategory` in `src/app/lists/[listId]/page.tsx` already builds exactly that set on every render, including every ~2 s poll re-render.
- **Inherited open items:** Plans for slices 10, 11, 12 and 8 all still to be created. Slice 7's minor non-blocking review notes (empty `?since=` → cursor 0; overlapping polls; cancelled-before-JSON race) remain open, as does the hydration overlay from locale-sensitive date formatting on the project/list pages.
- **Commit(s):** `9e681e6` (brief + meta plan)

### 2026-07-26 — Slice 9: Admin area (allowlist + admin rights) — Done
- **Delivered:** `src/lib/admin/admin.ts` (`listAccessEntries`, `inviteEmail`, `revokeEmail`, `setAdmin`, `listProjectAccess`, `excludeFromAllProjects`) with the lockout invariants (no self-revoke, no self-demotion, never the last admin); `requireAdmin(db)` in `src/lib/auth/session.ts` reading `isAdmin` live from the DB; the `/admin` Server Component (access table, invite form, two-step revoke with two explicit intents, owned-projects notice); "Verwaltung" link on the home page replacing the dead `Admin: ja/nein` line.
- **Tested:** `npm test` passed (20 files, 203 tests — 35 new in Slice 9 vs plan estimate of ~30); `npm run lint` + `npm run build` clean (pre-existing `.remember/` lint warning and middleware-deprecation notice unchanged). Manual browser pass per plan Task 5 Step 4: largely passed (invite, revoke, setAdmin, exclude member, owned-projects Hinweis, non-admin redirect). Home "Verwaltung" link visibility needs a fresh OAuth JWT after seeding `isAdmin` in DB (expected: home uses session flag for visibility; `/admin` is guarded live). Checklist item 8 verified via DB demotion rather than a second private-window account.
- **Deviations from the plan:** Plan expected ~30 new tests / 198 total; actual is 203 in 20 files (`admin.test.ts` 30 + `session.test.ts` 5; Task 1 added a duplicate-email lockout regression beyond the brief's 12, and brief arithmetic was slightly low). `revokeEmail` lockouts were hardened beyond the plan's `findFirst`-only approach (human chose reviewer fix): self-revoke compares the caller's email; last-admin counts all admins bound to the email.
- **Follow-up decisions for later slices:**
  - NO REST endpoints for the allowlist (never polled, never merged offline). The domain layer is the seam if an API is ever needed.
  - `requireUserId` still trusts the JWT — deliberately. Only `/admin` pays for a live DB check. A plain revoke does not end a running session; *ausschließen* ends project access on the next request because membership is read live. Break-glass for the urgent case: rotate `AUTH_SECRET` and redeploy.
  - Owner memberships are never removed (`Project.ownerId` is a required FK). Ownership handover does not exist in the product; if it is ever needed it is its own capability with its own rules.
  - `session.test.ts` introduces the project's first `vi.mock` (of `@/auth`), scoped to that file only.
- **Inherited open items:** Slice 8 (PWA polish) plan to be created per maintenance guide step 3.
- **Commit(s):** fdaa7e7, fe1636a, 4f49ae6, d341521, 5200336, 317636e, b8b7468

### 2026-07-26 — Slice 5: Review fixes — Done
- **Delivered:** All seven findings from the Slice 5 code review, fixed on the same branch (plan: [2026-07-26-slice-5-review-fixes.md](2026-07-26-slice-5-review-fixes.md)). (1) Characterization tests pinning `NULLS LAST`, the configurable `M` window, the German locale sort, the favorites 404 message and `removeFavorite`'s malformed-id no-op. (2) New `compareArticleNames` (`src/lib/catalog/sort.ts`) shared by `listFavorites` and `computeSuggestions`. (3) `listFavorites` returns the lean `FavoriteArticle` instead of the raw Prisma row. (4) `suggestionRuleM` clamped to `Math.max(0, …)`. (5) `createPrefilledList` deletes its list if an entry fails. (6) The §4.3-vs-§3.1 "Menge" wording gap documented. (7) The Slice 5 SDD ledger committed.
- **Tested:** `npm test` passed (18 files, 168 tests — 9 new); `npm run lint` + `npm run build` passed (with the two pre-existing warnings noted in the Slice 7 entry). No manual browser pass needed: the only UI change is the favorites `<ul>` reading `f.name`/`f.catalogItemId` from the lean shape, covered by build + the core tests behind it.
- **Deviations from the plan:** none.
- **Follow-up decisions for later slices:**
  - `compareArticleNames` (`src/lib/catalog/sort.ts`) is THE article-ordering rule — any new article list must use it. `searchCatalog` is the deliberate exception: it truncates with `take` in the query, so a JS sort would reorder an already-cut page and could change which articles survive. Fix that when Slice 8 replaces the `<datalist>` with a fetch-on-keystroke dropdown.
  - `listFavorites` and `computeSuggestions` now return the same four-field article shape (`FavoriteArticle` / `SuggestedArticle`). They stay separate types so the favorites core does not import the suggestions core — suggestions read favorites, never the reverse.
  - `createPrefilledList` compensates (delete-on-failure) rather than transacts, because the Slice 3/4 cores type their first parameter as `PrismaClient` and an interactive transaction client is not assignable to it. Revisit only if a second multi-write orchestrator appears.
  - `suggestionRuleN`/`suggestionRuleM` are still not settable through any endpoint or UI. `M` is clamped at the read; if per-project tuning is ever exposed, validate both at the write instead.
  - MVP design §4.3 step 3 lists *Menge* among the catalog defaults a pre-filled entry inherits, but §3.1's `CatalogItem` has only `default_category`/`default_unit`. The entity list wins; `quantity: null` is correct. Do not add a `defaultQuantity` column on the strength of §4.3 alone.
- **Inherited open items:** Slice 8 (PWA polish) plan still to be created — it is the only remaining slice. Slice 7's minor non-blocking review notes (empty `?since=` → cursor 0; overlapping polls; cancelled-before-JSON race) stay open and are untouched. The pre-existing Next.js hydration overlay from locale-sensitive date formatting on the project/list pages is also still open.
- **Commit(s):** 633fe25, 03b0bac, 0197e1f, 1246c66, 6e23629, b8d241b, 9eb57c3, 27b0f03

### 2026-07-26 — Slice 5: Favorites + Suggestions — Done
- **Delivered:** `Favorite` model + `add_favorites` migration (project-shared, unique per project+article); favorites core (`addFavorite`/`removeFavorite`/`listFavorites`, idempotent, project-scoped); `computeSuggestions` pure read (favorites ∪ articles in ≥ N of the last M completed lists, deduped, sorted, `completedAt DESC NULLS LAST` window); `createPrefilledList` (creates a list, seeds it via `applyOperation`); member-level REST endpoints (`GET`/`POST /favorites`, `DELETE /favorites/:catalogItemId`, `GET /suggestions`, `prefill` flag on lists POST); "Vorbefüllte Liste anlegen" form + Favoriten section on the project page.
- **Tested:** `npm test` passed (18 files, 159 tests — 24 new in Slice 5); `npm run lint` + `npm run build` passed (with the two pre-existing warnings noted in the Slice 7 entry). Manual browser check: all 8 Step 7 checks passed. In project Einkauf, Bananen/Milch were favorited; a pre-filled list got the favorites while a plain list stayed empty; completing 2 lists with Nudeln made the next pre-fill include Nudeln plus the favorites once each; reopening one completed list made Nudeln drop from the next pre-fill.
- **Deviations from the plan:** Task 4's sortIndex assertion used `[1, 2]`, not the plan's `[0, 1]`, because `applyOperation` starts at 1 (matching the existing operations contract). Minor earlier review notes remain non-blocking: a 404 message assertion gap and focused `NULLS LAST`, configurable-M, and German-locale-sort test gaps. A pre-existing Next.js hydration overlay from locale date formatting appeared on project/list pages but did not block Slice 5 flows and is unrelated to favorites.
- **Follow-up decisions for later slices:**
  - The statistic is live (Slice 6 shipped first). `completeList` never re-stamps `completedAt` and `reopenList` clears it, so the "last M completed" window is stable and reversible — do not change that guard without revisiting `computeSuggestions`.
  - Pre-fill goes through `applyOperation` (single mutation path) and inherits catalog category/unit — Slice 7's delta sees pre-fill entries as ordinary `add_item` results with a normal `updatedAt`, no special case needed. Never replace that loop with a bulk `createMany`.
  - The project page is NOT polled (`ListSyncPoller` is list-page only), so favorites do not live-update between members. Deliberate: if Phase 2 wants project-level sync, extend the delta seam rather than special-casing favorites.
  - Favorites are project-shared and keyed by `(projectId, catalogItemId)`; `addFavorite` blocks cross-project ids (404).
  - `computeSuggestions` (`src/lib/suggestions/suggestions.ts`) and the `/suggestions` endpoint are the read seam the future PWA client consumes.
- **Inherited open items:** Slice 8 (PWA polish) plan to be created per maintenance guide step 3 — it is the only remaining slice. Slice 7's minor non-blocking review notes (empty `?since=` → cursor 0; overlapping polls; cancelled-before-JSON race) stay open and are untouched by this slice.
- **Commit(s):** cc4ebd2, 9b869b8, a993cb6, 47064f0, 8971c10, 7169c42, plus the docs commit carrying this entry

### 2026-07-26 — Slice 7: Polling / Sync — Manual browser verification complete
- **Delivered:** (no code changes) Closed the open Task 4 Step 5 two-session browser verification from 2026-07-20.
- **Tested:** Manual E2E with two allowlisted members on the same open list (Session A mutates, Session B observes). Verified within ~2s without a manual reload in B: (1) add entry → appears in B; (2) check entry → checkbox/strike-through updates in B; (3) edit field (re-add / category or `/ops`) → change appears in B; (4) remove entry → disappears in B (id-set deletion detection); (5) rename or complete list → B reflects new name / status; (6) B tab backgrounded, change in A, return to B → change shows on the next visible poll (`document.hidden` skip does not lose updates).
- **Deviations from the plan:** None for the verification itself.
- **Follow-up decisions for later slices:** Unchanged from the Slice 7 Done entry.
- **Inherited open items:** None for Slice 7 manual verification. Slice 8 (PWA polish) plan still to be created per maintenance guide step 3. Slice 5 remains next to build (after its plan reconciliation against Slice 6 project-page edits).
- **Commit(s):** (documentation-only update; no new code commits)

### 2026-07-24 — Slice 6: Completion + Archive — Manual browser verification complete
- **Delivered:** (no code changes) Closed the open Task 4 Step 7 browser verification from 2026-07-20.
- **Tested:** Manual E2E while logged in as an allowlisted member. Verified: (1) open list → "Liste abschließen" visible, no auto-suggest while unchecked; (2) check every entry → auto-suggest prompt appears; (3) complete → "✓ Abgeschlossen am <date>" + "Wieder öffnen", entries still render; (4) project page → list under "Archiv" with date, gone from "Listen"; (5) reopen → active again under "Listen", out of "Archiv".
- **Deviations from the plan:** None for the verification itself.
- **Follow-up decisions for later slices:** Unchanged from the Slice 6 Done entry.
- **Inherited open items:** None for Slice 6 manual verification. Slice 5 plan reconciliation against this slice's project-page edits still applies when executing Slice 5.
- **Commit(s):** (documentation-only update; no new code commits)

### 2026-07-20 — Slice 7: Polling / Sync — Done
- **Delivered:** `getListDelta` + `computeCursor` (cursor = max ListItem.updatedAt in epoch-ms; changed bodies via strict `> since`; full id set for tombstone-less deletion detection; always-full list metadata); `GET /api/lists/:id/delta?since=` member-level endpoint; `ListSyncPoller` client component (~2s interval, `document.hidden` skip, `router.refresh()` on change); mounted on the list page with a render-time baseline.
- **Tested:** `npm test` passed (16 files, 135 tests — 9 new in Slice 7); `npm run lint` + `npm run build` passed. The build retained the known multiple-lockfile/Turbopack-root and `middleware` deprecation warnings. Manual two-session browser check (add/check/edit/remove/rename propagate within ~2s): completed 2026-07-26 (see entry above).
- **Deviations from the plan:** none (manual verification was deferred from the agent run and closed later).
- **Follow-up decisions for later slices:**
  - Last-writer-wins is enforced SERVER-SIDE in applyOperation; the poller only makes remote writes visible. A client-side entry store + optimistic UI + offline queue is Phase 2 and would consume this same delta endpoint (Slice 8 may start it).
  - The cursor is millisecond-precision with a strict `>` filter (never switch to `>=` — refresh loop). Rare same-ms field updates may defer until the next change; adds/deletes are always caught by the id-set diff (accepted MVP limitation, §8).
  - `ListSyncPoller` is the project's first client component; further client-side interactivity builds on this pattern.
- **Inherited open items:** Slice 8 (PWA polish) plan to be created per maintenance guide step 3. Manual two-session browser verification closed 2026-07-26. Minor non-blocking review notes: empty `?since=` becomes cursor `0`; overlapping polls and the cancelled-before-JSON race remain possible.
- **Commit(s):** 1996bd5, cc74c57, 21b1415, b99ee4a, plus the docs commit carrying this entry


### 2026-07-20 — Slice 6: Completion + Archive — Done
- **Delivered:** `completeList` (idempotent, stamps completedAt), `reopenList` (undo, clears it), `allItemsChecked` predicate; `listLists` optional status filter (active by createdAt, archive by completedAt); `POST /api/lists/:id/complete` + `/reopen` endpoints; `?status=` filter on the lists GET; list-page completion UI (manual + auto-suggest prompt + undo) and project-page "Archiv" section.
- **Tested:** `npm test` passed (15 files, 126 tests — 8 new in Slice 6); `npm run lint` + `npm run build` passed cleanly. Manual browser check of complete → archive → reopen: completed 2026-07-24 (see entry above).
- **Deviations from the plan:** none.
- **Follow-up decisions for later slices:**
  - Completion is idempotent and never re-stamps completedAt — Slice 5 may rely on a stable "last M completed" ordering.
  - List lifecycle changes (complete/reopen) are list-level mutations, NOT entry operations; Slice 7's delta must surface `status`/`completedAt` changes separately from the entry ops.
  - Completed lists remain editable (read-only archive was intentionally out of scope) — revisit if needed.
- **Inherited open items:** Slice 5 plan (`docs/superpowers/plans/2026-07-20-slice-5-favorites-suggestions.md`) is written and ready; its statistic is now live because completed lists exist. Reconcile Slice 5's project-page edits against this slice's changes to the same file (see that plan's header note). Manual browser verification completed 2026-07-24.
- **Commit(s):** 14da449, ed32905, 03cc6dc, 61026a6, plus the docs commit carrying this entry

### 2026-07-20 — Slice 4 follow-up: `CATALOG_DATALIST_LIMIT` for datalist browse
- **Delivered:** Separate browse cap `CATALOG_DATALIST_LIMIT` (1000) in `search.ts`; list detail page seeds `<datalist>` with that limit instead of `CATALOG_SEARCH_LIMIT` (20). Native datalist filters only over pre-rendered options, so the API's short cap was silently hiding later articles.
- **Tested:** Lint/compile only for the follow-up (behavior change is the numeric limit passed to already-tested `searchCatalog`); full Slice 4 manual browser verification already recorded in the entry below.
- **Deviations from the plan:** Intentional post-slice fix; plan Task 5 used the default search limit for browse.
- **Follow-up decisions for later slices:** When Slice 8 replaces the datalist with fetch-on-keystroke (`?q=` at `CATALOG_SEARCH_LIMIT`), remove `CATALOG_DATALIST_LIMIT`.
- **Inherited open items:** Unchanged (Slice 5 plan still open).
- **Commit(s):** bfffcd0, plus the docs commit carrying this entry

### 2026-07-20 — Slice 4: Catalog + Autocomplete — Manual browser verification complete
- **Delivered:** (no code changes) Closed the open Task 5 browser verification from 2026-07-09.
- **Tested:** Manual E2E on list detail page ("Rewe") while logged in as an allowlisted member. Verified: (1) add "Bananen" with category "Obst" → entry under Obst; (2) typing "Ban" suggests "Bananen" from `<datalist>`; (3) re-add "Bananen" with blank category → inherits Obst; (4) re-add "Bananen" with a new explicit category → catalog default updates; subsequent blank-category add inherits the newest category. Note: no entry-edit UI yet — Check 4 used re-add with explicit category (plan alternative); `update_item` remains API/core-only.
- **Deviations from the plan:** None for the verification itself. Entry edit UI was never in Slice 3/4 scope.
- **Follow-up decisions for later slices:** Unchanged from 2026-07-09 entry.
- **Inherited open items:** None for Slice 4. Slice 5 plan still to be created.
- **Commit(s):** (documentation-only update; no new code commits)

### 2026-07-09 — Slice 4: Catalog + Autocomplete — Done
- **Delivered:** `searchCatalog` (prefix match on `normalizedName`, blank=browse, lean `CatalogSuggestion` shape; API default `CATALOG_SEARCH_LIMIT` = 20); `flowBackCatalogDefaults` (non-null category/unit → catalog default); flow-back wired into `applyOperation` for `add_item` (explicit values) and `update_item` (category/unit); `GET /api/projects/:id/catalog?q=` member-level autocomplete endpoint; server-rendered `<datalist>` autocomplete on the list detail page (category/unit inherit at add time — no input prefill; datalist browse uses `CATALOG_DATALIST_LIMIT` = 1000, not the API's 20).
- **Tested:** `npm test` passed (15 files, 118 tests — 12 new in Slice 4 + 106 from Slices 1–3); `npm run lint` passed; `npm run build` passed cleanly. Manual browser check of datalist autocomplete + category inheritance: completed 2026-07-20 (see entry above).
- **Deviations from the plan:** None for the six planned tasks. Post-slice follow-up: `CATALOG_DATALIST_LIMIT` (see 2026-07-20 follow-up entry) so the native datalist is not silently capped at 20.
- **Follow-up decisions for later slices:**
  - `searchCatalog` (`src/lib/catalog/search.ts`) is the catalog read seam — Slice 5 suggestions and the future PWA client build on it.
  - `flowBackCatalogDefaults` runs INSIDE `applyOperation` only — the catalog default is only ever mutated through the operations funnel (keeps the single mutation path intact for Slice 7 sync).
  - Flow-back is non-null only: clearing an entry's category/unit never erases the catalog default (deliberate — shared project memory).
  - Autocomplete UI is a native `<datalist>` (no client component yet); datalist browse uses `CATALOG_DATALIST_LIMIT` (1000) because options are filtered client-side only. A fetch-based dropdown with live category/unit prefill remains a possible PWA-polish upgrade (Slice 8), consuming the GET endpoint at `CATALOG_SEARCH_LIMIT` — at which point `CATALOG_DATALIST_LIMIT` can be removed.
- **Inherited open items:** Slice 5 plan (`docs/superpowers/plans/YYYY-MM-DD-slice-5-favorites-suggestions.md`) to be created per maintenance guide step 3. Manual browser verification completed 2026-07-20.
- **Commit(s):** e5ebf30, ed51baa, 1692a81, 7919524, 4c9ad64, 92158a8, plus the docs commit carrying this entry

### 2026-07-05 — Slice 3: Lists + Entries (operations) — Done
- **Delivered:** Lists CRUD inside projects (`createList`, `listLists`, `getListWithItems`, `renameList`, `deleteList`); minimal catalog identity (`normalizeName`, `getOrCreateCatalogItem` with per-project `normalized_name` uniqueness); list-scoped access guard (`requireListAccess`); entry-level operations model (`parseOperation`, `applyOperation` for `add_item`, `update_item`, `check_item`, `remove_item` with idempotency semantics); REST routes (`/api/projects/:id/lists`, `/api/lists/:id`, `/api/lists/:id/ops`); server-rendered UI (project detail "Listen" section + list detail page with entries grouped by category, quantity/unit, check/remove). Prisma schema adds `ListStatus`, `CatalogItem`, `List`, `ListItem` with client-generatable UUIDs and `@updatedAt` on entries.
- **Tested:** `npm test` passed (14 files, 106 tests — 50 new in Slice 3 + 56 from Slices 1+2); `npm run lint` passed; `npm run build` passed cleanly.
- **Deviations from the plan:** None. All 9 tasks completed as specified.
- **Follow-up decisions for later slices:**
  - `requireListAccess` (`src/lib/lists/access.ts`) is the list-scoped guard — Slices 6 + 7 MUST use it for every list-scoped operation (it composes `requireMembership` and hides existence with 404).
  - `applyOperation` (`src/lib/lists/operations.ts`) is the ONLY mutation path for entries — the Slice 7 sync endpoint and any future transport must funnel through it, never ad-hoc writes.
  - Idempotency semantics: replayed `add_item` (same id, same list) is a no-op returning the existing entry; `remove_item` on a missing entry is a silent no-op; `update_item`/`check_item` on a missing entry are 404 — Slice 7's merge design must account for the 404 case (stale clients operating on removed entries).
  - `remove_item` deletes the row (no tombstones). Slice 7's delta endpoint must therefore make deletions observable to pollers (e.g. include the list's current item ids in the delta response).
  - `CatalogItem` exists with get-or-create identity (`getOrCreateCatalogItem`); the first-typed display name wins and defaults stay null until Slice 4 adds autocomplete + flow-back.
  - `ListItem.updatedAt` is maintained via Prisma `@updatedAt` on every operation — the Slice 7 cursor/LWW basis.
- **Inherited open items:** Slice 4 plan (`docs/superpowers/plans/YYYY-MM-DD-slice-4-catalog-autocomplete.md`) still to be created per maintenance guide step 3. Browser end-to-end verification for Slice 3 (Task 8 manual checks) not recorded in agent context — recommended before starting Slice 4.
- **Commit(s):** b26555c, 20cd0ab, 92fa235, cab6e29, a271b87, 39ef205, 7388bd5, 0dd5ae0, plus the docs commit carrying this entry

### 2026-07-05 — Slice 2: post-review security/robustness fixes
- **Delivered:** Fixes from the Slice 2 code review, implemented test-first (13 new tests):
  `listMembers` no longer exposes `googleSub`/`isAdmin` (selects only `id`/`email`/`displayName`;
  new `MemberUser` type); malformed (non-UUID) URL ids now yield 404 instead of a Prisma-P2023 500
  (new `isUuid` in `src/lib/validate.ts`, applied in `getRole` and `removeMember`); input length
  limits (`MAX_PROJECT_NAME_LENGTH` = 200 enforced in create **and** rename, `MAX_EMAIL_LENGTH` =
  254 in `addMember`); deterministic oldest-account pick for duplicate emails in `addMember`
  (`orderBy createdAt asc`); corrected a factually wrong comment in the PATCH route; project detail
  page fetches project + members via `Promise.all`. Details in the implementation review, section 6.
- **Tested:** `npm test` passed (9 files, 56 tests — 43 from the slice + 13 new); `npm run lint`
  passed; `npm run build` passed cleanly.
- **Deviations from the plan:** n/a (post-plan review fixes).
- **Follow-up decisions for later slices:**
  - `isUuid` (`src/lib/validate.ts`) is the standard shape check before passing URL-derived ids to
    uuid DB columns; the guard applies it automatically for all project-scoped operations.
  - Length limits for user input belong in the core functions (not only the routes), so server
    actions and future transports inherit them automatically.
- **Inherited open items:** none.
- **Commit(s):** ed6b87c (code + tests), plus the docs commit carrying this entry

### 2026-07-05 — Slice 2: Projects + Membership — Manual browser verification complete
- **Delivered:** (no code changes) Closed the open Task 8 browser verification from 2026-06-29.
- **Tested:** Manual E2E in Safari with two allowlisted Google accounts (`volkertjaden@gmail.com` as Owner, `luise.enda.tjaden@gmail.com` as Member). Verified: login/logout, home → `/projects`, project create/rename/delete, owner detail page and controls, invite existing user, reject unknown email (`Nutzer nicht gefunden …`), member view without owner controls, non-member redirect to `/projects`. Re-ran `npm test` (43/43), `npm run lint`, `npm run build` — all green.
- **Deviations from the plan:** None. Member removal (`Entfernen`) was not exercised manually; covered by unit tests.
- **Follow-up decisions for later slices:** Unchanged from 2026-06-29 entry (guard, ApiError, addMember login requirement, 404 for non-members).
- **Inherited open items:** None for Slice 2. Slice 1 manual OAuth also verified in the same session.
- **Commit(s):** (documentation-only update; no new code commits)

### 2026-06-29 — Slice 2: Projects + Membership — Done (browser verification pending)
- **Delivered:** Projects CRUD (create/list/get/rename/delete), Owner/Member role model, invite/remove members (idempotent upsert, owner-removal guard), reusable permission guard (`getRole` / `requireMembership` / `requireOwner`), REST API (7 route handlers), server-rendered UI (project list + detail pages with server actions), HTTP error convention (`ApiError` + `toErrorResponse`), and `requireUserId` session helper.
- **Tested:** `npm test` passed (8 files, 43 tests — 20 new in Slice 2 + 23 from Slice 1); `npm run lint` passed; `npm run build` passed cleanly.
- **Deviations from the plan:** None. All 8 tasks completed as specified.
- **Follow-up decisions for later slices:**
  - The permission guard `src/lib/projects/guard.ts` (`getRole` / `requireMembership` / `requireOwner`) is the reusable authorization primitive — Slices 3–6 MUST call it for every project-scoped operation.
  - `ApiError` + `toErrorResponse` (`src/lib/http/errors.ts`) is the standard HTTP error convention; `requireUserId` (`src/lib/auth/session.ts`) is the standard way route handlers resolve the caller.
  - `addMember` requires the invitee to have logged in once (a `User` row must exist). Pending email-only invitations are deferred to Phase 2 (would need a model change).
  - Non-members receive `404` (not `403`) for project access, to avoid leaking project existence.
- **Inherited open items:** Browser end-to-end verification (Task 8) was skipped in agent context — must be completed manually before considering Slice 2 fully done. Also inherits the Slice 1 open item: complete a manual Google sign-in pass.
- **Commit(s):** c8e7d0d, 97690a5, c649bfc, d673a19, f16cba8, c89bc50, 407f888, fa28986

### 2026-06-27 — Slice 1: Auth + Allowlist — Done
- **Delivered:** Next.js/App Router scaffold, Prisma auth schema and migration, Google Auth.js wiring, closed-access allowlist gate, just-in-time user provisioning, admin/allowlist seed, protected home page, login/error pages, middleware protection, and test infrastructure.
- **Tested:** `npm test` passed (3 files, 8 tests); `npm run lint` passed; `npm run build` passed. Browser automation reached the Google OAuth manual sign-in step, so full enabled-user login/logout/admin-refresh verification still requires manual Google completion. Local checks and unauthenticated redirect/login/error page smoke checks passed.
- **Deviations from the plan:** Prisma seed configuration lives in `prisma.config.ts` instead of deprecated `package.json#prisma`, removing the seed deprecation warning. Next 16 warns that `middleware` is deprecated in favor of `proxy`; the slice keeps `src/middleware.ts` because the plan requested it and the build succeeds.
- **Follow-up decisions for later slices:** Session carries `user.id` (UUID) and `user.isAdmin`; JWT strategy, so DB permission changes only take effect on next login. Membership checks (Slice 2) build on `session.user.id`.
- **Inherited open items:** Complete a manual Google sign-in pass for enabled-user login/logout/admin flag refresh once browser interaction can finish OAuth. Revisit `middleware` -> `proxy` migration in a later Next.js maintenance slice.
- **Commit(s):** 2b117aaefc22d19ad863a02b88062b2b8428b6eb, 61b1cce1aa0787a3f25d522d4eb83a14be7dc838, a3ce3bd7675e96cf11c065717d5d001d605a129c. This line records the finalized Slice 1 / Task 9 documentation commits through the prior metadata consistency update; later commits may be metadata-only tracking fixes.
