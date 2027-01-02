# Slice 28 — Assistant: Favorites

## 1. What was achieved

The assistant can now **propose favorites**. Asked „Mach Milch und Brot zu Favoriten" it answers with ONE
card („Favoriten hinzufügen") that lists every name as a toggle row. The user can switch lines off, tap a
„ähnlich: X" badge to use a near-miss article instead, and press *Übernehmen*. The reverse works too
(„Favoriten entfernen"). Nothing is written until the user applies, exactly like the other proposal cards
(design decision A2). After applying, the card shows a „Favoriten öffnen" link to `/projects/<id>/favoriten`.

The slice goal is met. It is the assistant half of the combined Slices 27/28 spec; Slice 27 (catalog star and
„add to list", PR #39) lives on its own branch. Slice 28 only cherry-picked that branch's `setFavorite` core
(commit `5cba4b0`) so the two PRs stay independent. No migration is part of this slice.

## 2. Steps taken

1. `setFavorite` (cherry-picked from Slice 27): an idempotent project-scoped favorite on/off switch.
2. Types, resolution and card state: a `favorites` proposal kind, `FavoriteLine` with a `note`, and
   `resolveFavoriteLines`; `initialCardState` pre-disables lines that have a note.
3. Apply: `applyFavorites` plus the request parser (`parseApply.ts`) and result link. The card-event wording (`outcomeOf` in `cardState.ts`) is separate: an add card reports „als Favoriten“, a removal card „als Entfernung aus den Favoriten“, so the model never reads a removed article as a favorite.
4. Tool: `propose_favorites`, registered last, with a prompt bullet.
5. Card UI: the muted note („schon Favorit" / „kein Favorit") on a favorites line; the rest already
   rendered through the generic line path.
6. Verification, local UAT and this document.

## 3. Core components built

- `src/lib/favorites/favorites.ts` — `setFavorite(db, {projectId, catalogItemId, favorite})`.
- `src/lib/agent/proposals/types.ts` — `FavoriteNote`, `FavoriteLine`, the `favorites` kind, the apply request variant.
- `src/lib/agent/proposals/resolve.ts` — `resolveFavoriteLines`: name → existing / „ähnlich" / new, plus the note.
- `src/lib/agent/proposals/cardState.ts` — pre-disabling, `toApplyRequest` branch, the stored-card check (`isProposal`) and the favorites `outcomeOf` phrase (add vs. removal). The apply request parser itself lives in `parseApply.ts`.
- `src/lib/agent/proposals/apply.ts` — `applyFavorites`.
- `src/lib/agent/tools/proposeFavorites.ts` — the tool; may produce „no card". It words each line's model status by what the card will do ("im Katalog, wird Favorit", "neu, wird angelegt und Favorit", "Favorit, wird entfernt", "schon Favorit"/"kein Favorit") instead of the generic „vorhanden“, which read as „already a favorite“.
- `src/app/projects/[projectId]/assistent/ProposalCard.tsx` — `favoriteNote` and the note span.

## 4. Most important lines of code

```ts
| (ProposalBase & { kind: "favorites"; action: "add" | "remove"; lines: FavoriteLine[] });
```
A separate proposal kind, not a `catalog` change. Catalog cards are capped at 5 changes and have no
per-line „ähnlich"/new logic; a favorites card needs per-line toggles and up to the normal line cap.

```ts
const disabled = p.kind === "favorites" ? p.lines.filter((l) => l.note !== null).map((l) => l.id) : [];
```
`note` is pre-disabling: lines with nothing to do start switched off, so the card can be applied as shown, and
`hasSomethingToApply` correctly disables *Übernehmen* if nothing is left.

```ts
proposal: Proposal | null
```
`toProposal` may return null („no card"): if every name is already in the wanted state the tool reports that
to the model instead of showing an empty card.

```ts
article = await getOrCreateCatalogItem(db, { projectId: ctx.projectId, name: entry.name });
```
Apply re-resolves every line (the request body is untrusted): an id counts only inside this project,
otherwise the name decides (get-or-create on the normalised-name unique key, so „ milch " never makes a
second „Milch"). `remove` only looks up and never creates an article.

```ts
const resolved = new Map<string, string>();
```
De-duplication by article id: a switched „ähnlich" line and a plain line can hit the same article. With
`setFavorite` idempotent both ways, a retry after a half-applied card replays finished steps as no-ops.

```tsx
{favoriteNote(line) ? <span className={styles.note}>{favoriteNote(line)}</span> : null}
```
The only UI change: the reason a line is off, in the muted tone of the amount.

## 5. Architecture contribution

The assistant can now mutate a third entity type (project favorites) through the same propose → card →
apply pipeline, reusing the card state, the apply endpoint and the result-link mechanism. Nothing in the
write path changed; the new kind is additive.

**Token overhead** (`propose_favorites`): tool definitions 8008 → 9030 chars with recipes on (+1022 chars,
about +255 tokens, ~2258 tokens total), 6531 → 7553 with recipes off; system prompt 6042 → 6611 chars
(+569, about +142 tokens). The definitions are a fixed, cacheable prefix, about 7.5% of the 30k history budget.

**Tests:** `npm test` 1678 of 1679 passed; the one failure was `src/lib/lists/lists.test.ts` failing inside
`resetDb` (a Prisma/DB error in `beforeEach`), which passes alone (19/19): a DB flake, not a regression.
Lint 0 errors (14 inherited warnings), build green.

**UAT (local, real model, as `uat-owner` in UAT-Projekt, dev DB):**
- „Mach Milch, Brot und Quorkbrötchenxyz zu Favoriten": card „Favoriten hinzufügen", Milch (existing, no
  badge), Brot and Quorkbrötchenxyz badged „neu"; applied; „Favoriten öffnen" led to `/favoriten`, which
  listed all three. The model's prose wrongly said Milch was already a favorite (it was not); the card was right.
- „Mach Milch und Zahnpastaxyz zu Favoriten": Milch now showed „schon Favorit" (pre-disabled), Zahnpastaxyz „neu"; applied.
- „Milch nicht mehr als Favorit, und Gurkenxyz auch nicht": „Favoriten entfernen" card with Milch only (the model
  dropped the unknown name itself and said so); applied, Milch left the favorites page.
- Afterwards all favorites of UAT-Projekt were deleted (it had none before). Catalog articles created by the
  runs (the „…xyz" names, maybe Brot) remain in the dev DB.

**Not covered:** the „kein Favorit" note and the tappable „ähnlich" badge with the real model (the model never
produced those lines; both are covered by component tests); a phone viewport; a member user; the private
projects „Einkaufen"/„Packlisten" (no foreign memberships were added).
