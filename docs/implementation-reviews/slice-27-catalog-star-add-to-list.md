# Slice 27 — Catalog star and add-to-list

## 1. What was achieved

In the Katalog (`/projects/<id>/katalog`) every article row now has two direct actions: a **star**
that makes the article a project favorite (or removes it again) and a **+ button** that puts the
article on one of the project's open lists. Tapping + opens a picker sheet of open lists; after the
pick a green banner confirms ("Milch zu Wocheneinkauf hinzugefügt" or, when an existing row absorbed
the add, "Milch war schon auf Wocheneinkauf") with a "Liste öffnen" link. The edit panel got the same
favorite switch. Fully met. There is no schema change and no migration, so the migration gate does
not apply.

Two honest deviations from the spec's optimism:

- **Unit is not applied to the new entry.** Since Slice 22a a unit survives only together with a
  quantity (a DB `CHECK`). The add sends no quantity, so the article's default unit is *not*
  copied onto the entry; the default category still is. Spec F5's wording was optimistic here.
- **The assistant half (favorites card) is Slice 28**, not part of this slice.

## 2. Steps taken

1. **`setFavorite` core** (`favorites.ts`): one function with an explicit target value that
   dispatches to the existing `addFavorite` / `removeFavorite`. Idempotent set-to-value, not a toggle.
2. **`addArticleToList` core** (`catalog/addToList.ts`): validates that article and list belong to
   the project, refuses a completed list, then reuses the normal `add_item` operation so merging,
   idempotency and catalog flow-back behave as when typing an entry.
3. **Server Actions** in `katalog/page.tsx` (`setFavoriteAction`, `addToListAction`), the open-list
   summaries, result types in `formState.ts` and the error/merge wording in `actionResults.ts`.
4. **UI**: row restructure (three sibling buttons), optimistic star, `AddToListSheet`, banner, the
   Favorit switch in the edit panel, touch-target guard entries.
5. **Verification**: full suite, lint and build green; UAT on dev as `uat-owner` and `uat-member`
   (see the task report for exactly what was clicked).

## 3. Core components built

- `src/lib/favorites/favorites.ts` — `setFavorite(db, {…, favorite})`.
- `src/lib/catalog/addToList.ts` — `addArticleToList`, returns `{listName, outcome, merge}`.
- `src/lib/catalog/actionResults.ts` — maps errors to `{ok:false,…}` and formats the merge message.
- `katalog/page.tsx` — the two Server Actions (auth + membership, then core, then `revalidatePath`
  for `/katalog` + `/favoriten`, or `/katalog` + `/lists/<id>`).
- `katalog/CatalogBrowser.tsx` (+ CSS) — row layout, `useOptimistic` star, banner with auto-dismiss.
- `katalog/AddToListSheet.tsx` (+ CSS) — picker of open lists, per-row pending/error state, empty
  state "Noch keine offene Liste".
- `katalog/CatalogEditPanel.tsx` — Favorit `Toggle`, kept outside the `<form>`.
- `src/test/touch-targets.test.ts` — pins the 44px hit areas of the new controls.

## 4. Most important lines of code

```ts
// favorites.ts
const { favorite, ...ref } = input;
if (favorite) { await addFavorite(db, ref); } else { await removeFavorite(db, ref); }
```
The star always sends a *target value*, never "toggle". A quick double tap or a lost response can
therefore never invert the state; the server keeps the last write.

```ts
// CatalogBrowser.tsx
const [shownArticles, setOptimisticFavorite] = useOptimistic(articles, (current, change) =>
  current.map((a) => (a.id === change.id ? { ...a, isFavorite: change.isFavorite } : a)));
```
The optimistic layer runs over the *whole* catalog, not the filtered slice, so a star stays correct
while the search filter changes. When the transition ends React falls back to the prop: the
revalidated server truth on success, the unchanged prop on failure — rollback by construction for
an `{ ok: false }` result; a call that throws is caught and shown as a generic inline error.

```ts
startTransition(async () => {
  setOptimisticFavorite({ id: article.id, isFavorite: next });
  const result = await setFavoriteAction(article.id, next);
```
`useOptimistic` only accepts updates inside a transition; the *async* transition keeps the optimistic
value alive until the action and its `revalidatePath` refresh are done.

```ts
// addToList.ts
const result = await applyOperationDetailed(db, list, { op: "add_item", itemId: input.itemId, name: article.name });
return { listName: list.name, outcome: result.merge !== null ? "merged" : "added", merge: result.merge };
```
The add goes through the normal operation pipeline (merge rule from Slice 17, idempotency by
`itemId`, flow-back). The name comes from the DB row, never from the client. No quantity or unit is
sent, which is exactly why the unit default is not applied (Slice 22a `CHECK`); the category default is.

```ts
// AddToListSheet.tsx
itemId = crypto.randomUUID(); itemIds.current.set(listId, itemId);
```
The entry id is generated **per list row** within one opening of the sheet. A retry of the same row
reuses its id (idempotent), but a lost response on list A followed by a tap on list B cannot reuse
A's id for a different list.

```ts
// CatalogBrowser.tsx
useEffect(() => { if (!banner) return; const t = window.setTimeout(() => setBanner(null), ADDED_BANNER_MS); return () => window.clearTimeout(t); }, [banner]);
```
The banner's timer calls setState only inside the timeout callback (React Compiler lint forbids it
synchronously in an effect) and is cleared on replacement, so a stale timer never closes a fresh banner.

**Chevron decision.** The row keeps its chevron next to the star and add button. At 375px the row is
343px wide (16px content padding); subtracting two 44px buttons, the gaps and the 17px chevron leaves
about 228px for the name. The spec's fallback (drop the chevron) was not needed; UAT measured the
main button at 255px with the two 44px buttons right of it and no horizontal overflow.

## 5. Architecture contribution

This slice connects two existing subsystems from the Katalog, the project's "memory": the favorites
(which feed the suggestion logic) and the list operations. Both go through the existing cores, so
suggestions, merging and polling see a starred or added article exactly like one entered elsewhere —
no parallel write path. The Server Actions follow the established pattern (session and membership
check, thin core call, targeted revalidation). `setFavorite` as an idempotent set-to-value function is
what Slice 28 reuses for the assistant's favorites card, and the `itemId`-per-list-row rule keeps
the client-generated-UUID principle intact for a flow that is retried on flaky mobile networks.
