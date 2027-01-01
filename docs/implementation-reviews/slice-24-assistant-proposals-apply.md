# Slice 24 — Assistant: Proposals and Apply

## 1. What was achieved

The assistant can now **propose** changes, and the user can **apply** them. Four proposal tools (new list,
entries for a list, a recipe, catalog corrections and merges) turn a chat request into a *card* in the
conversation. Nothing is written when the model proposes. The user reviews the card, switches single
lines off, corrects a name, or taps a „ähnlich: X" chip, and then presses *Übernehmen*. Only then does
`POST /api/projects/[projectId]/agent/apply` write, and it does so through the existing domain functions
(`createList`, `applyOperation(add_item)`, `applyRecipesToList`, `createRecipe`/`addRecipeItem`,
`updateCatalogArticle`, `mergeCatalogArticles`). The slice also closes the five Slice 23 carry-overs.

The slice goal is met. It was built as stacked PRs (#26–#31, plus follow-up fixes #33 and #34 found in manual testing; #26 and #28 were merged separately) and then consolidated into ONE PR, #35, which replaces #27 and #29–#34. Three caveats are stated honestly:

- **A known, accepted limit in the apply retry rule.** A merge leaves no tombstone, so the server cannot
  tell "this article was merged away by my own earlier attempt" from "this id never existed". A source id
  that is not in this project, whose destination name exists, is treated as an already-applied replay. It
  writes nothing. Closing this would need the request to carry proof that the article existed, or a stored
  record per merge.
- **UAT did not reach every branch** (section 2).
- **Recipe quantities are per batch, not per portion**, because the prompt says "one portion or one batch,
  whichever the recipe defines".

Test state on the consolidated branch (PR #35, final commit): `npm test` 142 files / 1554 tests pass (the UAT below ran earlier, on `polly/s24-chat`, before #33, #34 and the consolidation review fixes);
lint 0 errors (14 inherited warnings in `ListBody.test.tsx`); `tsc --noEmit` exit 0; `npm run build` exit 0.
No migration is part of this slice.

### UAT (signed in, dev database, real model)

Performed in the browser as `uat-owner` and checked against the database: a new-list card (switch a line
off, rename, double-click apply, open the list); an entries card and a server-side replay of the same apply
(no doubling); a recipe card; a catalog discard (not proposed again in the same chat) and an applied
rename; „ersetzt"; a failed apply followed by a retry; reload persistence; and the assistant hidden (404,
no nav link) without `OPENROUTER_APP_API_KEY`. As `uat-member`, one entries card was applied, and a foreign
project id returned 404.

**Not done:** member-run new-list, recipe and catalog cards; a non-member user (no third UAT user exists);
the tappable „ähnlich" switch in the browser (the model corrected "Quack" to "Quark" itself, so the badge was
never produced); a phone viewport or Safari; the key-missing state as the owner.

**Findings, none blocking:** recipe quantities are per batch; an applied new-list card still shows the
lines that were switched off, without an "excluded" marker; the model reuses tool results from earlier in
the same chat (the overview is fetched once per conversation).

## 2. Steps taken

1. **Carry-overs (PR #28).** Date module block order; duplicate tool-call ids repaired; history trimmed by
   size as well as tokens; usage logged on every outcome including errors; oversize bodies rejected early from
   `Content-Length`. The same PR fixes a handful of inherited test-typing errors so `tsc` is clean.
2. **Proposal core (PR #26).** Proposal types, the similarity rule, catalog resolution, shared argument
   validation, and three of the four tools. A review found that a huge finite quantity rounded to `Infinity`;
   the finiteness check now runs after rounding.
3. **Apply core and route (PR #29).** Re-validates the untrusted request, re-resolves names, applies per card
   kind, and answers 200/400/404/409/413. Three review rounds hardened the retry rule (rename onto an existing
   name becomes a merge, a retried whole card survives chains of renames and merges, create races become replay
   success) and removed a cross-project existence oracle.
4. **Cards (PR #27).** Pure card state, German effect texts, the `cards` field in the device store, and
   `ProposalCard`. A review made card validation deep and fixed two touch targets and three accessibility
   issues.
5. **Wiring (PR #30).** The fourth tool, append-only registration, proposals collected by the loop, the
   `cardEvents` note, the prompt rules. A review closed a line-separator gap in title sanitising.
6. **Chat (PR #31).** Cards in the chat, apply/discard, „ersetzt", reporting outcomes to the model. A review
   found that more than 20 unreported outcomes would make every send fail; each request now carries at most 20.

## 3. Core components built

- `proposals/types.ts` — pure, client-safe types for proposals, lines, badges, catalog changes, apply request/result.
- `proposals/similarity.ts` — `osaDistance`, `isSimilarName`, `bestSimilar`: the „ähnlich" rule.
- `proposals/resolve.ts` — turns model names into `existing` / `neu` / `ähnlich: X`, resolves units, assigns ids.
- `tools/proposeArgs.ts` and `tools/propose{NewList,AddEntries,Recipe,CatalogChanges}.ts` — validate arguments,
  resolve, write nothing, and return a card plus a compact summary for the model.
- `proposals/events.ts` — parses and sanitises `cardEvents`, formats the `[Karten: …]` note.
- `proposals/parseApply.ts`, `proposals/apply.ts`, `agent/apply/route.ts` — the apply path.
- `proposals/cardState.ts`, `proposals/describe.ts` — what a card shows and what it sends when applied.
- `assistent/ProposalCard.tsx`, `assistent/AssistantChat.tsx` — the UI and the apply/discard state machine.
- `bodyLimit.ts` — `contentLengthExceeds`, used by both routes.

## 4. Most important lines of code

**Similarity is decided by the shorter name, and equal names are never "similar".**

```ts
export function isSimilarName(a: string, b: string): boolean {
  if (a === b) return false;
  return osaDistance(a, b) <= thresholdFor(a, b);
}
```

Equal names are an exact catalog match handled earlier. The threshold depends on the shorter name (≤ 4 characters
never similar, 5–7 distance 1, ≥ 8 distance 2), so "Tee" is never offered as "Teig".

**Ties between candidates are broken by the article order, not by read order.**

```ts
(distance === bestDistance && best !== null && compareArticleNames(candidate.name, best.name) < 0)
```

A badge that changed with the order the catalog was read in would confuse users and make tests flaky.

**A card's switches become a request; a disabled line never reaches the server.**

```ts
if (s.disabled.includes(line.id)) return null;
const similar = s.switched.includes(line.id) && line.badge.kind === "similar" ? line.badge : null;
```

The server never sees a line the user switched off, and a switch to „ähnlich" carries the catalog id.

**The server re-validates everything.** `handleApply` checks body size, JSON, shape and membership in that
order. The card is a convenience for the user, not an authority.

**Retry is a property of the ids, not of the client.** List, recipe and line ids are server-assigned when the
proposal is made, so applying the same card twice collides on ids and becomes a replay instead of a duplicate.
`isAccountedFor` in `apply.ts` extends that to catalog changes and carries a `Ruling` comment about its limit.

**The model never sees ids it does not need.** The tool summary contains only the proposal id (needed for
`replacesProposalId`); a test runs all four tools and asserts no other uuid of the card reaches the model.

## 5. Architecture contribution

This slice turns the read-only assistant of Slice 23 into one that changes data, without giving the model a
write path. The boundary is the important part: **tools propose, the user confirms, and the apply route writes
through the same domain functions as the rest of the app**, with membership re-checked on every request
(closed-access principle). Every change keeps entry-level, id-bearing operations, so it fits the later
offline-queue work.

It connects forward as follows:

- **Slice 25 (photo input):** a photographed list or cookbook page is read by the model and ends up as the
  same cards, with the same apply route. Slice 25 hands an image into `buildUserMessage`/`runTurn` and raises
  `MAX_REQUEST_BYTES`; it adds nothing to the apply path.
- **Slice 26 (voice input):** only changes the composer; cards are unaffected.
- The device store stays `v1`: cards are an optional field on a bubble, and malformed cards are dropped on
  load without losing the bubble.

## 6. Follow-ups found in manual testing (PRs #33 and #34)

- **#33 — three bugs from a real chat.** (1) After the user renamed a new-list card and applied it, the next
  `[Karten: …]` note still named the original proposal, so the model could not connect the list it saw in the
  project ("Rewe 02.01.") to the card. `ApplyResult` now returns the persisted `name` and `entityId`, carried through
  card state into `CardEvent.outcome` (sanitised like the title). (2) Two identical `propose_add_entries` cards
  appeared for one message; applying both could have doubled quantities, because `applyOperation` merges compatible
  quantified entries and replay protection only knows ids. The loop now runs identical `propose_*` calls once per turn
  (tool name plus key-sorted args), and the client resolves `replacesProposalId` among the cards of the same turn.
  (3) The English word "apply" leaked into a German reply; the prompt now pins „Übernehmen/Verwerfen".
- **#34 — "Das war zu umfangreich für eine Antwort" on a merge-duplicates request.** The model ran out of output tokens
  (reasoning counts against `MAX_OUTPUT_TOKENS`) preparing ~20 merges in one call while also refetching the whole
  catalog. A card now holds at most 5 catalog changes (server-enforced; the apply route still accepts up to 20 so older
  cards stay applicable), the prompt says "clearest first, say how many remain, offer the next batch", and the
  truncation reply suggests a smaller step. Not done: raising `MAX_OUTPUT_TOKENS`, and a server-side duplicate finder
  (the current similarity rule would miss e.g. Apfel/Äpfel).

- **Consolidation review (PR #35).** An integration review of the merged branch found two real defects, both fixed
  before merge: a recipe card whose only line was switched off left *Übernehmen* enabled although the server rejects
  an empty recipe, and `propose_new_list` had no recipe-count cap although the apply route rejects more than 50
  (`MAX_PROPOSAL_RECIPES`). Owner decision on long lists: a card now holds up to **100 items** (`MAX_PROPOSAL_LINES`,
  shared by the tools and the apply route); for more, the model puts the first 100 on the card and adds the rest with a
  follow-up `propose_add_entries` card once the first card is applied (the card-event note then carries the list id).
  `MAX_APPLY_REQUEST_BYTES` is now 512 KiB (same as `MAX_REQUEST_BYTES`; an abuse guard only): a worst-case legal card (100 lines, 50 recipes) is about 59 KB in ASCII, 139 KB in CJK and 259 KB with JSON-escaped control characters. **Not measured:** the
  apply route's `maxDuration` is 120 s and a 100-item card means 100 sequential `add_item` calls; this has not been
  timed against Neon.
