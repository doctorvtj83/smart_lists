# Slice 24 — Assistant: Proposals and Apply Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The assistant proposes changes (a new list, entries for a list, a recipe, catalog corrections
and merges) as cards in the chat. The user confirms a card with *Übernehmen*, and
`POST /api/projects/[projectId]/agent/apply` applies it through the existing domain functions. This
slice also closes the five Slice 23 carry-overs.

**Architecture:** Four proposal tools (`tools/propose*.ts`) validate the model's arguments and resolve
them against the catalog (`proposals/resolve.ts`: existing / „neu" / „ähnlich: X", unit vocabulary,
server-assigned ids). They write nothing. Each returns a typed `Proposal` for the client and a compact
summary for the model. The loop collects the proposals, and the turn response grows a `proposals` field.
The client keeps card state next to the chat bubbles in the device store. On *Übernehmen* it turns
proposal + card state into an `ApplyRequest` (`proposals/cardState.ts`). The apply core
(`proposals/apply.ts`) validates that request again, resolves names again and calls `createList`,
`applyOperation(add_item)`, `applyRecipesToList`, `createRecipe`/`addRecipeItem`,
`updateCatalogArticle` and `mergeCatalogArticles`. Server-assigned ids make a retry a no-op.
Card outcomes (übernommen / verworfen) go back to the model with the next message as a note.

**Tech Stack:** Next.js 16 App Router (Route Handlers), TypeScript, Prisma/Neon, Vitest + Testing Library.

**Spec:** [docs/superpowers/specs/2026-12-30-smart-lists-agent-design.md](../specs/2026-12-30-smart-lists-agent-design.md):
§1 (A1, A2, A8, A9, A10, A12, A13), §2.3 (apply route), §4, §5, §6.1 (card states), §7, §9 (merge use
only, Slice 22 built it), §10 and the §11 row for Slice 24. Also the meta plan
([projektplan-meta](2026-06-04-smart-lists-projektplan-meta.md)) progress-log entries of 2027-01-01
(the five carry-overs; Slice 22a: "apply path must go through `unitForQuantity`") and 2026-12-31
(append-only `ALL_TOOLS`, `proposals` field, card states in the device history, `marker()` on every
tool, no member data). Parallel-work rules: the shared contract for Slices 24/25/26, summarised under
*Parallelism notes* at the end.

## Open decisions for the owner

The plan picks the option the spec leans to for each. The executor implements it as written unless
the owner rules otherwise before execution.

1. **„ersetzt" is explicit.** Every proposal tool takes an optional `replacesProposalId`. The client
   marks the named card „ersetzt" if it is still open. Another option was to replace automatically by
   kind and target. It was not chosen because it could silently retire a catalog card that the user
   still wanted.
2. **„verworfen"/„übernommen" reach the model as a note on the next user message.** The note looks
   like `[Karten: „Katalog-Änderungen" (…id) verworfen]`. The server formats it from a new, optional
   `cardEvents` body field. The note is stored in the history, so the model remembers a discarded
   correction for the rest of the chat (§4.2). The displayed bubble shows only the user's text.
3. **No extra confirmation sheet before a merge card is applied.** The card shows the effect
   („Quack → in Quark zusammenführen · 3 Listen, 1 Rezept, Favorit"), and *Übernehmen* is the
   confirmation (A2, §9 "confirm and show the effect").
4. **A `rename` onto a name that already exists becomes a `merge` on the server** (A10). The model
   does not have to pick it. The card then shows the merge text.
5. **A merge replayed after it succeeded counts as success.** On a retry, the duplicate is missing and
   the survivor exists. That means "already merged", not "Artikel nicht gefunden".
6. **Applying to a completed list is refused** with „Die Liste ist bereits abgeschlossen" (409), the
   same as `applyRecipesToList`. This applies both when proposing and when applying.
7. **Similarity rule** (the spec fixes it "by its test table"): optimal-string-alignment edit distance
   on normalised names. The threshold depends on the SHORTER name: ≤ 4 characters → never similar;
   5–7 → distance ≤ 1; ≥ 8 → distance ≤ 2. The table is in Task 4.
8. **Device-store format stays `v1`.** Card states are an optional field `cards` on a bubble, and old
   entries have no `cards`. The contract gives this slice ownership of any version bump. This plan
   decides that no bump is needed and that the loader cleans malformed cards instead.

## Global Constraints

- **A2: no tool writes.** Proposal tools only read and resolve. Every write goes through
  `POST /agent/apply`, and only through the existing domain functions (§5.2 table):
  `createList`, `applyOperation` (`add_item`), `applyRecipesToList`, `createRecipe`, `addRecipeItem`,
  `getOrCreateCatalogItem`, `updateCatalogArticle`, `mergeCatalogArticles`. No direct Prisma writes
  except the compensating deletes (the `createListWithArticles` pattern).
- **Slice 22a:** every unit that a card shows or that apply sends goes through
  `unitForQuantity(quantity, unit)` (`src/lib/units/requireQuantity.ts`). A row with a unit but no
  quantity violates the CHECK constraint `23514`.
- **Tool order:** the new tools are APPENDED to `ALL_TOOLS` in this order: `propose_new_list`,
  `propose_add_entries`, `propose_recipe` (`requiresRecipes: true`), `propose_catalog_changes`. Existing
  entries keep their order (cache prefix, §6.2). Every new tool has `marker()`. No tool result carries
  member data.
- `projectId`/`userId` always come from the session and the URL, in the turn and in apply. Ids in the
  model's arguments or the apply body are untrusted. Every lookup is project-scoped, and a foreign id
  answers like a missing one.
- The system prompt stays a constant, byte-identical for all users and turns. No date, no project data.
- Response of the turn route: `{ reply, proposals, history }` (spec §2.3).
- Config (A13). Append one block at the end of the constants of `src/lib/agent/config.ts` (after `RECENT_LISTS_MAX`, before *Environment*), headed
  `// --- Slice 24: proposals, apply, history size ---`:
  `MAX_PROPOSAL_LINES = 50`, `MAX_CATALOG_CHANGES = 20`, `MAX_CARD_EVENTS = 20`,
  `MAX_CARD_EVENT_TITLE_CHARS = 120`, `MAX_APPLY_REQUEST_BYTES = 64 * 1024`,
  `HISTORY_TRIM_MESSAGES = 200`, `HISTORY_TRIM_BYTES = 256 * 1024`. No existing constant changes.
- German copy, verbatim:
  card headers `Neue Liste`, `Einträge für {listName}`, `{recipeLabels.singular}` (e.g. `Rezept`/`Set`),
  `Katalog-Änderungen`; badges `neu`, `ähnlich: {X}`; buttons `Übernehmen`, `Verwerfen`,
  `Liste öffnen`, `{singular} öffnen`; statuses `Übernommen`, `Verworfen`, `ersetzt`;
  applying `wird übernommen…`; recipe name taken `Name bereits vergeben`;
  apply errors `Nichts zu übernehmen` (400), `Ungültiger Vorschlag` (400),
  `Die Liste ist bereits abgeschlossen` (409), `Vorschlag passt nicht zu diesem Projekt` (409, id
  used in another project), fallback `Übernehmen fehlgeschlagen — bitte erneut versuchen.`;
  catalog effect strings exactly as in Task 9.
- Tests never touch the network. Every DB test run is `flock /tmp/smart-lists-test-db.lock npx vitest run …`
  (or `flock /tmp/smart-lists-test-db.lock npm test`). Work in `.worktrees/slice-24-proposals-apply`
  after `devspace-env-files --into "$PWD/.worktrees/slice-24-proposals-apply"` and `npm install`.
- No `prisma/**`, `src/app/globals.css` or `src/components/ui/**` edits. No migration, so the migration
  gate does not apply.
- CLAUDE.md standard: every function gets a what + why comment, patterns are named, existing comments
  are never thinned out. Component tests: `// @vitest-environment jsdom`, assert roles and text.
  New tap targets are ≥ 44 px (`src/test/touch-targets.test.ts`).

## Review Focus

1. **Double tap / retry after a dropped connection on *Übernehmen*.** Expected: the list, the entries
   and the recipe exist exactly once, and quantities are not added twice. Test: sequential double apply
   for every kind (Task 7). The client also keeps a per-card in-flight ref (Task 11).
2. **Another member changes the catalog between proposal and apply**: creates „Quark", renames the
   matched article, or deletes it. Expected: the existing article is reused (no duplicate). A line whose
   `catalogItemId` is gone falls back to its name and get-or-create. Test in Task 7.
3. **A tampered or stale apply body** (foreign list id, list deleted, a recipe id or catalog id from
   another project, a unit without a quantity, 10 000 entries). Expected: a German 4xx on the card, no
   write, no 500, no `23514`. Tests in Task 7 (core) and Task 8 (route size check).
4. **The model proposes nonsense**: an empty entries array, a quantity of `"2"` or `-1`, a unit
   „Gramm", a list id as a list NAME, `propose_recipe` while recipes are off. Expected: a correctable
   tool error or a normalised value („Gramm" → „g"). Never an exception. Tests in Tasks 5–6.
5. **A long chat with big tool results and no usage reported by the provider.** Expected: the returned
   history always passes `parseTurnRequest` on the next turn (messages ≤ `MAX_HISTORY_MESSAGES`,
   bytes < `MAX_REQUEST_BYTES`). Test in Task 2.

---

## File structure

```
src/lib/agent/
  proposals/types.ts        Proposal, ProposalLine, LineBadge, CatalogChange, ApplyRequest, ApplyResult, CardEvent   (Task 4)
  proposals/similarity.ts   osaDistance, isSimilarName, bestSimilar                                   (Task 4)
  proposals/resolve.ts      loadCatalogIndex, resolveLines, resolveUnit, resolveCatalogChanges       (Task 5)
  proposals/events.ts       parseCardEvents, formatCardEventsNote                                      (Task 6)
  proposals/parseApply.ts   parseApplyRequest                                                          (Task 7)
  proposals/apply.ts        applyProposal, handleApply                                                 (Task 7)
  proposals/describe.ts     describeCatalogChange, cardTitle                                           (Task 9)
  proposals/cardState.ts    CardState, initialCardState, toggleLine, switchToSimilar, toApplyRequest,
                            applyReplacements, unreportedEvents, sanitizeCards                         (Task 9)
  tools/proposeArgs.ts      parseEntryArgs (shared argument validation of the four tools)             (Task 5)
  tools/proposeNewList.ts, tools/proposeAddEntries.ts, tools/proposeRecipe.ts,
  tools/proposeCatalogChanges.ts                                                                       (Tasks 5, 6)
  tools/types.ts            + optional AgentTool.toProposal hook                                       (Task 6)
  tools/registry.ts         + four tools appended, ToolOutcome.proposal                                (Task 6)
  loop.ts                   collects proposals, caller-owned usage, user note                          (Tasks 3, 6)
  turn.ts                   usage on every outcome, cardEvents, proposals in the response              (Tasks 3, 6)
  usageLog.ts               outcome "error"                                                            (Task 3)
  bodyLimit.ts              contentLengthExceeds                                                       (Task 3)
  history/shape.ts          trimHistory by tokens, message count and bytes                             (Task 2)
  history/deviceStore.ts    DisplayMessage.cards, cleaned on load                                      (Task 9)
  prompt.ts                 proposal rules                                                             (Task 6)
  llm/openrouter.ts         dedupeToolCallIds inside fromOpenAiCompletion                              (Task 1)
  config.ts                 Slice 24 block                                                             (Tasks 2, 5, 6, 7)
src/lib/format/date.ts      block move (carry-over 4)                                                  (Task 1)
src/app/api/projects/[projectId]/agent/route.ts        early content-length reject                      (Task 3)
src/app/api/projects/[projectId]/agent/apply/route.ts  new                                             (Task 8)
src/app/projects/[projectId]/assistent/ProposalCard.tsx (+ .module.css, .test.tsx)                     (Task 10)
src/app/projects/[projectId]/assistent/AssistantChat.tsx (+ test)                                      (Task 11)
src/test/touch-targets.test.ts                          + ProposalCard entries                         (Task 10)
docs/implementation-reviews/slice-24-assistant-proposals-apply.md                                      (Task 12)
```

---

### Task 1: Carry-overs 4 and 5 — date module order, duplicate tool-call ids

**Files:**
- Modify: `src/lib/format/date.ts` (move the `isoDateFormatter` block with its two comment lines above
  the "maximumFractionDigits: 3 trims Float noise…" comment, so that comment sits directly on
  `numberFormatter`. No code change.)
- Modify: `src/lib/agent/llm/openrouter.ts` (inside `fromOpenAiCompletion` only, plus one new exported
  helper above it)
- Test: `src/lib/agent/llm/openrouter.test.ts`

**Interfaces:**
- Produces: `export function dedupeToolCallIds(calls: ToolCall[]): ToolCall[]`. The first occurrence
  of an id keeps it. A later duplicate or an empty id becomes `${id || "call"}_${index}`, with the
  suffix incremented until it is unique within the round. Order is kept. `fromOpenAiCompletion`
  returns `toolCalls: dedupeToolCallIds(...)`.

- [ ] **Step 1: Write the failing tests** in `openrouter.test.ts`:
  `it("re-ids a duplicate tool-call id within one round")`. Given a completion with two function calls
  both `id: "c1"`, expect ids `["c1", "c1_1"]` and unchanged names/arguments.
  `it("re-ids an empty id and never collides with an existing one")`. Given ids `["", "call_0", ""]`,
  expect three distinct ids with `"call_0"` kept. Also `it("leaves unique ids untouched")`.
  Also add the check that the result passes the history validator: wrap in
  `parseTurnRequest({ history: [{role:"user",content:"x"},{role:"assistant",content:null,toolCalls},…tool results…,{role:"assistant",content:"ok"}], message:{text:"y"} })`
  and expect no throw.
- [ ] **Step 2: Run** `npx vitest run src/lib/agent/llm/openrouter.test.ts`. Expected: the 2 new
  duplicate tests FAIL.
- [ ] **Step 3: Implement** `dedupeToolCallIds` and use it in `fromOpenAiCompletion`. Its comment
  explains why: the history validator rejects duplicate ids, and the next turn would fail as „Verlauf
  ungültig". Move the date block in `date.ts`.
- [ ] **Step 4: Run** `npx vitest run src/lib/agent/llm src/lib/format`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(agent): re-id duplicate tool calls; tidy date formatter order`

---

### Task 2: Carry-over 1 — trim the history by size as well as tokens

**Files:**
- Modify: `src/lib/agent/config.ts` (Slice 24 block: `HISTORY_TRIM_MESSAGES`, `HISTORY_TRIM_BYTES`)
- Modify: `src/lib/agent/history/shape.ts`, `src/lib/agent/loop.ts` (the `trimHistory` call only)
- Test: `src/lib/agent/history/shape.test.ts`, `src/lib/agent/config.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface TrimLimits { tokenBudget: number; maxMessages: number; maxBytes: number }
  export function historyBytes(history: ChatMessage[]): number   // UTF-8 bytes of JSON.stringify(history), via TextEncoder
  export function trimHistory(history: ChatMessage[], lastPromptTokens: number, limits: TrimLimits): ChatMessage[]
  ```
  Rule: the history is over budget when `lastPromptTokens > tokenBudget`, OR `lastPromptTokens === 0`
  (the provider reported no usage) and `historyBytes / 4 > tokenBudget`, OR `length > maxMessages`, OR
  `historyBytes > maxBytes`. While it is over budget and has more than one turn, drop the oldest half of
  the turns (the existing chunk rule: at least one turn, never the newest), then re-check message count
  and bytes. Tokens are checked once, because the measurement only describes the input. Under budget,
  the SAME array is returned (prefix stability). Per Amendment 1.3, this measures the history only,
  never the next user message.
- The loop calls `trimHistory(shaped, usage.lastPromptTokens, { tokenBudget: HISTORY_TOKEN_BUDGET, maxMessages: HISTORY_TRIM_MESSAGES, maxBytes: HISTORY_TRIM_BYTES })`.

- [ ] **Step 1: Write the failing tests** in `shape.test.ts` (update existing `trimHistory` calls to
  the limits object):
  - `it("trims by message count even when tokens are under budget")`: 60 turns × 4 messages, limits
    `{tokenBudget: 1e9, maxMessages: 200, maxBytes: 1e9}` → result length ≤ 200, starts with a `user`
    message, and the last turn is intact.
  - `it("trims by bytes")`: 10 turns each with a 30 000-char assistant reply, `maxBytes: 100_000` →
    `historyBytes(result) <= 100_000`.
  - `it("estimates from bytes when the provider reported no usage")`: `lastPromptTokens = 0`, history of
    ~200 000 bytes, `tokenBudget: 30_000` → trimmed. The same history with `lastPromptTokens = 10` →
    returned unchanged (`toBe` the input).
  - `it("returns the same array when within every limit")` (`toBe`).
  - `it("keeps a single oversized turn rather than returning nothing")`.
  - `it("always returns a history that parseTurnRequest accepts")`: build a worst case from
    `MAX_HISTORY_MESSAGES` + 50 messages, trim with the real config limits, then
    `parseTurnRequest({ history: result, message: { text: "x".repeat(MAX_USER_MESSAGE_CHARS) } })` does
    not throw, and `historyBytes(result) + MAX_USER_MESSAGE_CHARS * 4 < MAX_REQUEST_BYTES`.
  - In `config.test.ts`: `it("keeps trimmed histories inside the request caps")`:
    `HISTORY_TRIM_MESSAGES < MAX_HISTORY_MESSAGES` and
    `HISTORY_TRIM_BYTES + MAX_USER_MESSAGE_CHARS * 4 < MAX_REQUEST_BYTES`.
- [ ] **Step 2: Run** `npx vitest run src/lib/agent/history/shape.test.ts src/lib/agent/config.test.ts`.
  Expected: FAIL (signature, constants missing).
- [ ] **Step 3: Implement** the constants (each with a why comment: they sit below the request caps,
  so a trimmed history plus one maximal message always passes `parseTurnRequest`) and the new
  `trimHistory`. Update the loop call.
- [ ] **Step 4: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(agent): trim history by message count and bytes, not only tokens`

---

### Task 3: Carry-overs 2 and 3 — usage on every outcome, early size reject

**Files:**
- Create: `src/lib/agent/bodyLimit.ts`, `src/lib/agent/bodyLimit.test.ts`
- Modify: `src/lib/agent/loop.ts`, `src/lib/agent/turn.ts`, `src/lib/agent/usageLog.ts`,
  `src/app/api/projects/[projectId]/agent/route.ts`
- Test: `src/lib/agent/turn.test.ts`, `src/lib/agent/loop.test.ts`

**Interfaces:**
- Produces:
  - `loop.ts`: `export function emptyTurnUsage(): TurnUsage`. `runTurn` input gains
    `usage?: TurnUsage`. When given, the loop adds to THAT object in place (so the caller still has the
    partial counts when `runTurn` throws). `TurnResult.usage` is the same object.
  - `usageLog.ts`: `outcome` gains `"error"`.
  - `turn.ts`: `handleAgentTurn` creates `const usage = emptyTurnUsage()` and passes it. On
    `LlmUnavailableError` it logs `outcome: "unavailable"` with the partial usage, then throws 502 as
    today. On any other error (ApiError from a revoked membership, unexpected errors) it logs
    `outcome: "error"` with the partial usage and rethrows. Errors thrown BEFORE the loop (body size,
    JSON, history, membership) still log nothing, as today: they cost no tokens.
  - `bodyLimit.ts`: `export function contentLengthExceeds(request: Request, maxBytes: number): boolean`.
    It returns true only for a numeric `content-length` header greater than `maxBytes`. A missing or
    invalid header returns false, and the byte check in the core still catches it.
  - Route: right after the env gate and before `requireUserId`/`request.text()`:
    `if (contentLengthExceeds(request, MAX_REQUEST_BYTES)) return NextResponse.json({ error: "Nachricht zu groß" }, { status: 413 });`.
    Per Amendment 1.3, it compares against the ONE constant `MAX_REQUEST_BYTES`. Slice 25 raises only
    that constant's value.

- [ ] **Step 1: Write the failing tests**
  - `turn.test.ts`: `it("logs the partial usage as unavailable when a later round fails")`. FakeLlm
    script `[fakeToolCalls([{name:"get_catalog",args:{}}], {promptTokens: 100, completionTokens: 10}), new LlmUnavailableError()]`
    → throws ApiError 502, and the one log line has `outcome: "unavailable", rounds: 1, promptTokens: 100`.
  - `it("logs outcome error with usage when membership is revoked mid-turn")`: a script function that
    deletes the membership in round 1 and returns a tool call → rejects with ApiError 404, and the log
    line has `outcome: "error", rounds: 1`.
  - `bodyLimit.test.ts`: header `"600000"` with max 512 KiB → true; `"100"` → false; missing → false;
    `"abc"` → false.
- [ ] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent/turn.test.ts src/lib/agent/bodyLimit.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces. Replace the old "zeros keep the line honest" comment with
  the new reasoning and keep the rest of the comments.
- [ ] **Step 4: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(agent): log partial usage on failed turns; reject oversized bodies early`

---

### Task 4: Proposal types and similarity

**Files:**
- Create: `src/lib/agent/proposals/types.ts`, `src/lib/agent/proposals/similarity.ts`
- Test: `src/lib/agent/proposals/similarity.test.ts`

**Interfaces:**
- Produces (`types.ts`, pure types only, importable from client code):
  ```ts
  export type LineBadge =
    | { kind: "existing" }                                   // no badge shown (A9)
    | { kind: "new" }                                        // „neu"
    | { kind: "similar"; catalogItemId: string; name: string }; // „ähnlich: X", tappable
  export interface ProposalLine {
    id: string;                 // server-assigned uuid: the ListItem id (entries) or a line key (recipe)
    name: string;               // display name: the catalog's name when existing, else the model's (trimmed, collapsed)
    catalogItemId: string | null;   // set when existing
    quantity: number | null;
    unit: string | null;        // already through unitForQuantity
    category: string | null;    // entries only; null for recipe lines
    badge: LineBadge;
  }
  export type CatalogChange =
    | { id: string; kind: "rename"; catalogItemId: string; fromName: string; newName: string; lists: number; recipes: number }
    | { id: string; kind: "update_defaults"; catalogItemId: string; name: string; unit?: string | null; category?: string | null }
    | { id: string; kind: "merge"; fromId: string; fromName: string; intoId: string; intoName: string; lists: number; recipes: number; favorite: boolean };
  interface ProposalBase { id: string; replaces: string | null }
  export type Proposal =
    | (ProposalBase & { kind: "new_list"; listId: string; name: string; lines: ProposalLine[]; recipes: { recipeId: string; name: string; count: number }[] })
    | (ProposalBase & { kind: "add_entries"; listId: string; listName: string; lines: ProposalLine[] })
    | (ProposalBase & { kind: "recipe"; recipeId: string; name: string; label: string; nameTaken: boolean; lines: ProposalLine[] })
    | (ProposalBase & { kind: "catalog"; changes: CatalogChange[]; recipeLabelSingular: string; recipeLabelPlural: string });
  export interface ApplyEntry { itemId: string; name: string; catalogItemId: string | null; quantity: number | null; unit: string | null; category: string | null }
  export type CatalogChangeRequest =
    | { kind: "rename"; catalogItemId: string; newName: string }
    | { kind: "update_defaults"; catalogItemId: string; unit?: string | null; category?: string | null }
    | { kind: "merge"; fromId: string; intoId: string };
  export type ApplyRequest =
    | { kind: "new_list"; proposalId: string; listId: string; name: string; entries: ApplyEntry[]; recipes: { recipeId: string; count: number }[] }
    | { kind: "add_entries"; proposalId: string; listId: string; entries: ApplyEntry[] }
    | { kind: "recipe"; proposalId: string; recipeId: string; name: string; lines: Omit<ApplyEntry, "itemId" | "category">[] }
    | { kind: "catalog"; proposalId: string; changes: CatalogChangeRequest[] };
  export interface ApplyResult { href: string | null; linkLabel: string | null }
  export interface CardEvent { proposalId: string; status: "applied" | "discarded"; title: string }
  ```
- Produces (`similarity.ts`):
  `osaDistance(a: string, b: string): number` (optimal string alignment: insert/delete/substitute plus
  adjacent transposition),
  `isSimilarName(a: string, b: string): boolean` (inputs already normalised; equal → false; threshold
  by the SHORTER length: ≤4 → 0, 5–7 → 1, ≥8 → 2), and
  `bestSimilar<T extends { name: string; normalizedName: string }>(normalized: string, candidates: T[]): T | null`
  (the smallest distance among similar candidates, ties broken by `compareArticleNames`).

- [ ] **Step 1: Write the failing test table** `it.each` over `[a, b, expected]`:
  `quack/quark ✓`, `joghurd/joghurt ✓`, `äpfel/apfel ✓`, `tomate/tomaten ✓`, `butter/mutter ✓`
  (accepted false positive, it is only a badge), `spaghetti/spagetti ✓`, `mozzarela/mozzarella ✓`,
  `reis/eis ✗`, `salz/malz ✗`, `milch/milch ✗` (equal is not "similar"), `paprika/paprika rot ✗`,
  `brot/brötchen ✗`, `joghurt/jogurt ✓`, `ei/eis ✗`. Also `osaDistance("ab","ba") === 1` and
  `bestSimilar("quack", [quark, quader])` returns quark.
- [ ] **Step 2: Run** `npx vitest run src/lib/agent/proposals/similarity.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both files. `types.ts` carries one comment per type on what it represents
  and why ids are assigned at resolution time (idempotent apply, §4.1/§5.2).
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): proposal types and name similarity`

---

### Task 5: Resolution and the three entry/line tools

**Files:**
- Create: `src/lib/agent/proposals/resolve.ts`, `src/lib/agent/tools/proposeArgs.ts`,
  `src/lib/agent/tools/proposeNewList.ts`, `src/lib/agent/tools/proposeAddEntries.ts`,
  `src/lib/agent/tools/proposeRecipe.ts`
- Modify: `src/lib/agent/config.ts` (Slice 24 block: `MAX_PROPOSAL_LINES`, `MAX_CATALOG_CHANGES`)
- Test: `src/lib/agent/proposals/resolve.test.ts`, `src/lib/agent/tools/proposeTools.test.ts`

**Interfaces:**
- Consumes: Task 4 types and `bestSimilar`; `normalizeName`, `canonicalUnit`, `unitForQuantity`,
  `requireListAccess`, `getRecipeWithItems`, `recipeLabels`, `MAX_ITEM_NAME_LENGTH`,
  `MAX_LIST_NAME_LENGTH`, `MAX_RECIPE_NAME_LENGTH`, `MAX_TEXT_FIELD_LENGTH`, `MAX_RECIPE_COUNT`.
- Produces (`resolve.ts`):
  ```ts
  export interface CatalogIndexEntry { id: string; name: string; normalizedName: string; defaultUnit: string | null; defaultCategory: string | null }
  export interface CatalogIndex { byNormalized: Map<string, CatalogIndexEntry>; all: CatalogIndexEntry[]; units: string[] }
  export async function loadCatalogIndex(db: PrismaClient, projectId: string): Promise<CatalogIndex> // one project-scoped findMany, narrow select
  export interface LineInput { name: string; quantity: number | null; unit: string | null; category: string | null }
  export function resolveUnit(raw: string | null, index: CatalogIndex): string | null
    // canonicalUnit(raw) ?? the project's known unit matching case-insensitively ?? raw trimmed; "" → null
  export function resolveLines(inputs: LineInput[], index: CatalogIndex, opts: { withCategory: boolean; newId: () => string }): ProposalLine[]
  ```
  `resolveLines` works per line. An exact normalised match → `existing`, with the catalog name and
  `catalogItemId`; a missing unit/category inherits the article's defaults. Otherwise
  `bestSimilar` → `similar`. Otherwise `new`. Then `unit = unitForQuantity(quantity, resolvedUnit)`.
  `category` is null when `!withCategory`.
- Produces (`tools/proposeArgs.ts`, throws `ToolArgumentError`):
  `parseLineInputs(obj, key: "entries" | "lines", opts: { withCategory: boolean; min: number }): LineInput[]`
  (an array with 0 < length ≤ `MAX_PROPOSAL_LINES`; each `name` is a required string ≤ `MAX_ITEM_NAME_LENGTH`;
  `quantity` is an optional finite number > 0, rounded with `round3`, and a numeric string is rejected;
  `unit`/`category` are optional strings ≤ `MAX_TEXT_FIELD_LENGTH`), and
  `optionalReplaces(obj): string | null` (a uuid or absent).
- Produces three `AgentTool`s. Each `run` returns
  `ProposalToolResult = { proposal: Proposal; forModel: unknown }`, and Task 6 wires the hook. For this
  task, tests call `tool.run(ctx, tool.parseArgs(raw))` directly.
  - `proposeNewListTool` (`propose_new_list`): args `{ name, entries[], recipes?: [{recipeId, count}], replacesProposalId? }`.
    It assigns `listId`, `proposal.id` and every line id with `randomUUID()`. `recipes` while recipes are
    off → `ToolArgumentError("recipes are off in this project")`. Each recipe goes through
    `getRecipeWithItems(db, projectId, id)`; null → `ToolArgumentError("recipe not found: <id>")`.
    `count` is an integer 1…`MAX_RECIPE_COUNT`. `entries` may be empty only when `recipes` is non-empty.
  - `proposeAddEntriesTool` (`propose_add_entries`): args `{ listId, entries[], replacesProposalId? }`. The
    list check is the same as `get_list` (requireListAccess + same projectId, every 404 →
    „Liste nicht gefunden"). A completed list → `ApiError(409, "Die Liste ist bereits abgeschlossen")`.
    The proposal carries `listName`.
  - `proposeRecipeTool` (`propose_recipe`, `requiresRecipes: true`): args `{ name, lines[], replacesProposalId? }`.
    Lines have no category. It checks for an existing recipe with the same normalised name →
    `nameTaken: true`. `label` comes from `recipeLabels(project).singular` (narrow select of the two
    label columns). The description states that quantities are per ONE unit of the recipe (A8).
  - `forModel` is a compact summary:
    `{ proposalId, title, lines: [{ name, status: "vorhanden" | "neu" | "ähnlich", similarTo? }], notes: string[] }`.
    `notes` includes `"Rezeptname existiert bereits"` when `nameTaken`. It has no ids other than
    `proposalId`, and no member data.
  - `marker(result)` → `Vorschlag ${id}: ${title}, ${n} Zeilen`.
  - Every definition's `description` says it creates a CARD that the user confirms, and that nothing
    is written.

- [ ] **Step 1: Write the failing DB tests** (`resolve.test.ts`, fixtures straight on Prisma as in
  `projectTools.test.ts`):
  - an existing „Milch" (default `l`, `Kühlregal`): input `{name:" milch ", quantity:2}` →
    `badge existing`, `name "Milch"`, `unit "l"`, `category "Kühlregal"`;
  - `{name:"Milch"}` without a quantity → `unit null` (Slice 22a);
  - `{name:"Quack"}` with „Quark" in the catalog → `badge {kind:"similar", name:"Quark"}`, `catalogItemId null`;
  - `{name:"Tofu"}` → `badge new`;
  - `resolveUnit("Gramm")` → `"g"`; a project unit „Becher" and input `"becher"` → `"Becher"`; `"Kiste"` → `"Kiste"`;
  - an article of ANOTHER project named „Tofu" does not make „Tofu" existing.
- [ ] **Step 2: Write the failing tool tests** (`proposeTools.test.ts`):
  - `propose_new_list` returns a `new_list` proposal with uuid `listId`/`id`/line ids, and
    `db.list.count()` is unchanged (writes nothing);
  - `entries: "Milch"` → ToolArgumentError; `quantity: "2"` → ToolArgumentError; 51 entries → ToolArgumentError;
  - `propose_add_entries` with a foreign project's list id and with a missing id → both
    „Liste nicht gefunden"; a completed list → „Die Liste ist bereits abgeschlossen";
  - `propose_recipe` with an existing recipe name → `nameTaken: true` and the note in `forModel`;
  - `recipes` on `propose_new_list` while recipes are off → ToolArgumentError;
  - `JSON.stringify(forModel)` contains no member email or display name (fixture „Anna Beispiel").
- [ ] **Step 3: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent/proposals src/lib/agent/tools/proposeTools.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement.** The JSON schemas use `type: "array"` with `items` objects,
  `additionalProperties: false`, and `required` only for `name` (and `listId`/`entries`/`lines`).
  Comment why resolution re-reads the catalog per call: the model may have proposed after a long
  pause, and freshness costs one indexed read.
- [ ] **Step 5: Run** the same. Expected: PASS.
- [ ] **Step 6: Commit** `feat(agent): proposal resolution and list/entry/recipe proposal tools`

---

### Task 6: Catalog-change tool, registry wiring, loop/turn proposals, card-event note, prompt

**Files:**
- Create: `src/lib/agent/tools/proposeCatalogChanges.ts`, `src/lib/agent/proposals/events.ts`
- Modify: `src/lib/agent/proposals/resolve.ts` (add `resolveCatalogChanges`),
  `src/lib/agent/tools/types.ts`, `src/lib/agent/tools/registry.ts`, `src/lib/agent/loop.ts`,
  `src/lib/agent/turn.ts`, `src/lib/agent/prompt.ts`, `src/lib/agent/config.ts` (`MAX_CARD_EVENTS`,
  `MAX_CARD_EVENT_TITLE_CHARS`), `src/app/api/projects/[projectId]/agent/route.ts` (doc comment of the
  response only)
- Test: `src/lib/agent/tools/proposeTools.test.ts`, `src/lib/agent/tools/registry.test.ts`,
  `src/lib/agent/loop.test.ts`, `src/lib/agent/turn.test.ts`, `src/lib/agent/proposals/events.test.ts`,
  `src/lib/agent/prompt.test.ts`

**Interfaces:**
- Produces:
  - `resolve.ts`: `resolveCatalogChanges(db, projectId, inputs: CatalogChangeRequest[], newId: () => string): Promise<CatalogChange[]>`.
    Each article is loaded project-scoped; a missing or foreign one → `ApiError(404, "Artikel nicht gefunden")`.
    A `rename` whose normalised `newName` equals ANOTHER article's → a `merge { fromId: catalogItemId, intoId: other }`
    (open decision 4). A rename to the same normalised name (a case fix) stays a rename. `lists` uses
    `countListsUsingArticle` and `recipes` uses `countRecipesUsingArticle` (for a merge: of the `from`
    article). `favorite` = whether a `Favorite` row exists for `fromId`. `update_defaults` units go
    through `resolveUnit`. `fromId === intoId` → `ToolArgumentError`.
  - `proposeCatalogChangesTool` (`propose_catalog_changes`): args `{ changes: [{ type: "rename", catalogItemId, newName } | { type: "update_defaults", catalogItemId, unit?, category? } | { type: "merge", fromId, intoId }], replacesProposalId? }`,
    1…`MAX_CATALOG_CHANGES`. The description says to bundle corrections into ONE call, to use it only
    when confident, and to keep it separate from the user's actual request (§4.2).
  - `tools/types.ts`: `AgentTool` gains
    `toProposal?(result: R): { modelResult: unknown; proposal: Proposal }`. The four proposal tools
    implement it (`modelResult = result.forModel`).
  - `registry.ts`: `ALL_TOOLS` appended with the four tools in the Global Constraints order.
    `ToolOutcome` gains `proposal: Proposal | null`. `runToolCall` stringifies `modelResult` (not the
    whole result) for proposal tools, sets `proposal`, and sets `proposal: null` for read tools and
    errors.
  - `events.ts`: `parseCardEvents(body: unknown): CardEvent[]`. It reads `body.cardEvents` and returns
    `[]` when the field is absent. Otherwise it needs an array of ≤ `MAX_CARD_EVENTS` items with a uuid
    `proposalId`, a status `applied|discarded`, and a string `title`. The title has newlines and
    `[`/`]` stripped and is cut to `MAX_CARD_EVENT_TITLE_CHARS`. Anything else →
    `ApiError(400, INVALID_HISTORY_MESSAGE)`. Also `formatCardEventsNote(events: CardEvent[]): string | null`
    → `null` for none, else `[Karten: „{title}" ({proposalId}) übernommen; „{title}" ({proposalId}) verworfen]`.
  - `loop.ts`: `runTurn` input gains `note?: string | null`. The user message is built by ONE helper,
    `export function buildUserMessage(text: string, note: string | null): ChatMessage`, which returns
    `content = note ? \`${note}\n\n${text}\` : text`. The loop collects `outcome.proposal` in call order
    into `TurnResult.proposals: Proposal[]`. They are returned on the round-limit/deadline path too.
  - `turn.ts`: `handleAgentTurn` calls `parseCardEvents(body)` right after `parseTurnRequest(body)`
    (validate.ts stays untouched), passes `note: formatCardEventsNote(events)`, and returns
    `{ reply, proposals, history }`.
  - `prompt.ts`: replace the read-only paragraph with proposal rules. Per Amendment 1.1 they are written
    input-neutrally. Required phrases (pinned by the test): `propose_new_list`, `propose_add_entries`,
    `propose_recipe`, `propose_catalog_changes`, `Übernehmen`, `typed or photographed`,
    `typed or from a cookbook page`, `scaled to ONE unit`, `replacesProposalId`, `only when you are confident`,
    `[Karten:`, `verworfen`. The content: you never change anything yourself, you create cards the user
    applies with „Übernehmen", and you never claim that something was created. A shopping list (typed or
    photographed) → `propose_new_list`, or `propose_add_entries` for an existing list (the id from
    `get_project_overview`). A recipe (typed or from a cookbook page) → `propose_recipe`, with
    quantities scaled to ONE unit of the recipe, no instructions and no servings (A8). Look names up
    first and reuse existing names. Likely misspellings of EXISTING articles → a separate
    `propose_catalog_changes` card, bundled, only when you are confident; brand names, dialect and
    deliberately unusual names stay as they are; when in doubt, ask. If the correct spelling exists, it
    is a merge. To correct a card, issue a new one with `replacesProposalId`. A `[Karten: …]` note at the
    start of a user message reports what the user did with earlier cards: never propose a discarded
    correction again in this chat. The "Zusammenführen mit…" sentence becomes: propose a merge card
    (the user can also merge in Katalog via „Zusammenführen mit…"). Keep the existing data/safety
    paragraph and the reasoning rule.

- [ ] **Step 1: Write the failing tests**
  - `proposeTools.test.ts`: a rename „Joghurd" → „Joghurt" with 2 lists and 1 recipe using it →
    `{kind:"rename", lists:2, recipes:1}`; a rename „Quack" → „quark" while „Quark" exists → a
    `merge` with `intoName "Quark"` and `favorite` true when „Quack" is a favorite; a foreign
    `catalogItemId` → tool error „Artikel nicht gefunden"; a merge into itself → ToolArgumentError.
  - `registry.test.ts`: `ALL_TOOLS` names equal the eight Slice 23 names followed by
    `["propose_new_list","propose_add_entries","propose_recipe","propose_catalog_changes"]`; with
    recipes off, `propose_recipe` is absent from `toolDefinitions`; `runToolCall` for
    `propose_new_list` returns `proposal` with `kind "new_list"` and `content` equal to the JSON of
    `forModel`; every tool in `ALL_TOOLS` has a `marker` function.
  - `loop.test.ts`: a FakeLlm script calling `propose_new_list` and `propose_catalog_changes` in ONE
    round, then text → `result.proposals.map(p => p.kind)` equals `["new_list","catalog"]`; the
    round-limit path still returns proposals gathered earlier; `buildUserMessage("hi", "[Karten: x]")`
    content equals `"[Karten: x]\n\nhi"`.
  - `turn.test.ts`: the response has `proposals: []` for a plain answer; with
    `cardEvents: [{proposalId: <uuid>, status: "discarded", title: "Katalog-Änderungen"}]` the history's
    last user message starts with `[Karten: „Katalog-Änderungen"`; `cardEvents: "x"` → 400.
  - `events.test.ts`: the title is stripped and cut; 21 events → 400; the note format is exact.
  - `prompt.test.ts`: replace the "read" assertion with the required phrases above, and keep the
    "no per-request data" test.
- [ ] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** as in Interfaces. In `registry.ts`, comment that appending keeps the cached
  prefix of the Slice 23 definitions intact. In `loop.ts`, comment that `buildUserMessage` is the one
  place where the user message is shaped (Slice 25 extends it for the image part).
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): catalog-change proposals, proposals in the turn response, card-event notes`

---

### Task 7: The apply core

**Files:**
- Create: `src/lib/agent/proposals/parseApply.ts`, `src/lib/agent/proposals/apply.ts`
- Modify: `src/lib/agent/config.ts` (`MAX_APPLY_REQUEST_BYTES`)
- Test: `src/lib/agent/proposals/apply.test.ts`

**Interfaces:**
- Consumes: Task 4 types; `parseLineInputs`-style validation from `tools/proposeArgs.ts` (reused;
  a `ToolArgumentError` becomes `ApiError(400, "Ungültiger Vorschlag")`).
- Produces:
  ```ts
  export function parseApplyRequest(body: unknown): ApplyRequest          // every id a uuid; lengths as in Task 5; ApiError 400 „Ungültiger Vorschlag"
  export async function applyProposal(db: PrismaClient, ctx: { projectId: string; userId: string }, request: ApplyRequest): Promise<ApplyResult>
  export async function handleApply(deps: { db: PrismaClient; userId: string }, projectId: string, rawBody: string): Promise<ApplyResult>
    // byte check (MAX_APPLY_REQUEST_BYTES → 413 „Vorschlag zu groß") → JSON (400) → parseApplyRequest → requireMembership → applyProposal
  ```
  Rules, one per kind:
  - **Entry name at apply time:** if `catalogItemId` is set and that article still exists in the
    project, use its CURRENT name. Otherwise use `name`. `add_item` receives
    `{ op: "add_item", itemId, name, quantity, unit: unitForQuantity(quantity, unit) ?? undefined, category: category ?? undefined }`
    (undefined = inherit the catalog default, as manual input does).
  - **new_list:** if a list with `listId` exists in the project → replay; if it exists elsewhere →
    409 „Vorschlag passt nicht zu diesem Projekt"; otherwise `createList({ projectId, name, id: listId })`.
    Then `applyRecipesToList(db, list, recipes, proposalId, recipeLabels(project))` when there are
    recipes (recipes off → 409 „Rezepte sind in diesem Projekt ausgeschaltet"), then the entries,
    sequentially. If this call created the list and anything fails → compensating delete, then rethrow
    (the `createListWithArticles` pattern). Result `{ href: "/lists/<id>", linkLabel: "Liste öffnen" }`.
  - **add_entries:** `requireListAccess` plus the same-project check (404 „Liste nicht gefunden");
    completed → 409 „Die Liste ist bereits abgeschlossen"; `entries.length === 0` → 400 „Nichts zu übernehmen".
    Same result link.
  - **recipe:** recipes off → 409 as above. A recipe with `recipeId` in the project → replay; elsewhere
    → 409; otherwise `createRecipe({ projectId, name, id: recipeId }, labels)` (name taken → its 409,
    shown on the card). Per line: `getOrCreateCatalogItem` with the apply-time name, then
    `addRecipeItem({ projectId, recipeId, catalogItemId, quantity, unit })` (an upsert, so it is
    idempotent). A created recipe is deleted again on failure. Result
    `{ href: "/projects/<pid>/rezepte/<id>", linkLabel: "<singular> öffnen" }`.
  - **catalog:** `changes.length === 0` → 400 „Nichts zu übernehmen". The changes run IN ORDER and
    stop at the first error (each change is idempotent, so a retry replays the earlier ones). rename →
    `updateCatalogArticle({ name: newName, category/unit: the article's CURRENT defaults })`;
    update_defaults → `updateCatalogArticle({ name: current name, category: change.category !== undefined ? change.category : current, unit: same rule through resolveUnit })`;
    merge → `mergeCatalogArticles`, except that when `fromId` is missing and `intoId` exists the change is
    skipped as already merged (open decision 5). Result `{ href: null, linkLabel: null }`.

- [ ] **Step 1: Write the failing DB tests** (`apply.test.ts`, one owner + one member + a foreign project):
  - `it("creates a new list with entries once, even when applied twice")`: apply the same request
    twice → one list, entry count equal to the lines, quantities not doubled;
  - `it("merges added entries into an existing row and does not double them on retry")`: an existing
    „2 l Milch" row plus an entry `1 l Milch` applied twice → `3` l;
  - `it("reuses an article another member created meanwhile")`: proposal line `Quark` with badge new
    and `catalogItemId null`; create „Quark" directly; apply → one „Quark" catalog row;
  - `it("uses the current name of a renamed article")`;
  - `it("never stores a unit without a quantity")`: entry `{quantity:null, unit:"g"}` → row `unit null` (no 23514);
  - `it("refuses a list from another project")` → 404 „Liste nicht gefunden", nothing written;
  - `it("refuses a completed list")` → 409;
  - `it("rolls a half-created list back")`: the second entry has an `itemId` already used on ANOTHER list
    → rejects 409, and the list does not exist;
  - `it("creates a recipe with lines scaled per unit and replays without duplicates")`;
  - `it("reports a taken recipe name")` → 409 with the recipe module's duplicate message;
  - `it("applies rename, update_defaults and merge; a replayed merge succeeds")`;
  - `it("surfaces the merge refusal for incompatible recipe units")` → the
    `mergeCatalogArticles` message, and the card's earlier changes stay applied;
  - `it("refuses non-members")` → 404; `it("rejects a malformed body")` → 400 „Ungültiger Vorschlag";
    an oversized body → 413.
- [ ] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent/proposals/apply.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both files. Comment on why apply re-validates everything (the body comes
  from the device, A1 means it can do no more than the user could do by hand) and why there is no
  transaction (the same reasoning as `applyRecipesToList`: the idempotent ids make a retry safe).
- [ ] **Step 4: Run** the same, then `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): apply core for confirmed proposals`

---

### Task 8: `POST /api/projects/[projectId]/agent/apply`

**Files:**
- Create: `src/app/api/projects/[projectId]/agent/apply/route.ts`, `…/apply/route.test.ts`

**Interfaces:**
- Consumes: `handleApply`, `readAgentEnv`, `contentLengthExceeds`, `MAX_APPLY_REQUEST_BYTES`,
  `requireUserId`, `toErrorResponse`.
- Produces: `POST` → 200 `ApplyResult` · 400 · 404 (assistant off or not a member) · 409 · 413.
  `export const maxDuration = 60;` (a literal; a 50-entry list means 50 sequential `add_item`s).
  The order follows the turn route: env gate → content-length → `requireUserId` → `await params` →
  `handleApply(…, await request.text())`.

- [ ] **Step 1: Write the failing test.** Mock `@/lib/auth/session` and set/unset
  `process.env.OPENROUTER_APP_API_KEY` the way the turn route's existing tests do. If no such test
  exists, use `vi.mock` for `requireUserId`.
  Cases: no key → 404; `content-length: 70000` → 413 without reading the body; a valid body → 200
  `{ href: "/lists/…", linkLabel: "Liste öffnen" }`.
- [ ] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run "src/app/api/projects/[projectId]/agent/apply"`. Expected: FAIL.
- [ ] **Step 3: Implement** as a thin adapter with the same comment structure as the turn route. Check
  `node_modules/next/dist/docs/` for Route Handler `params` (a Promise) and `maxDuration`.
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): apply route`

---

### Task 9: Card state, descriptions, device store

**Files:**
- Create: `src/lib/agent/proposals/cardState.ts`, `src/lib/agent/proposals/describe.ts`
- Modify: `src/lib/agent/history/deviceStore.ts`
- Test: `src/lib/agent/proposals/cardState.test.ts`, `src/lib/agent/proposals/describe.test.ts`,
  `src/lib/agent/history/deviceStore.test.ts`

**Interfaces:**
- Produces (`cardState.ts`, pure and client-safe):
  ```ts
  export type CardStatus = "open" | "applying" | "applied" | "discarded" | "replaced";
  export interface CardState { status: CardStatus; disabled: string[]; switched: string[]; name: string | null; result: ApplyResult | null; error: string | null; reported: boolean }
  export interface StoredCard { proposal: Proposal; state: CardState }
  export function initialCardState(p: Proposal): CardState              // open, nothing disabled/switched, name null (= proposal's), reported false
  export function toggleLine(s: CardState, lineId: string): CardState
  export function switchToSimilar(s: CardState, lineId: string): CardState
  export function hasSomethingToApply(p: Proposal, s: CardState): boolean // false for add_entries/catalog with everything off
  export function toApplyRequest(p: Proposal, s: CardState): ApplyRequest // drops disabled lines/changes; a switched line → { name: badge.name, catalogItemId: badge.catalogItemId }; name = s.name ?? p.name
  export function applyReplacements(cards: StoredCard[], incoming: Proposal[]): StoredCard[] // an open card named by incoming[].replaces → "replaced"
  export function unreportedEvents(cards: StoredCard[]): CardEvent[]   // applied/discarded && !reported, title from cardTitle
  export function markReported(cards: StoredCard[], ids: string[]): StoredCard[]
  export function sanitizeCards(raw: unknown): StoredCard[] | undefined // drops cards without proposal.id/kind or a known status; "applying" → "open" (a reload lost the request)
  ```
- Produces (`describe.ts`):
  `cardTitle(p: Proposal): string` → `Neue Liste „{name}"` / `Einträge für {listName}` / `{label} „{name}"` / `Katalog-Änderungen`;
  `describeCatalogChange(c: CatalogChange, labels: { singular: string; plural: string }): string`, with exact outputs:
  rename „Joghurd → Joghurt · in 4 Listen, 1 Rezept"; a rename with zero usage „Joghurd → Joghurt";
  merge „Quack → in Quark zusammenführen · 3 Listen, 1 Rezept, Favorit"; merge with one list, no recipe,
  no favorite „Quack → in Quark zusammenführen · 1 Liste"; update_defaults „Milch: Einheit l, Kategorie Kühlregal"
  (a field set to null reads „Einheit entfernt"). Recipe counts use the project label
  („1 Set", „2 Sets").
- Modifies (`deviceStore.ts`): `DisplayMessage` gains `cards?: StoredCard[]`. `loadConversation` maps
  each bubble's `cards` through `sanitizeCards`. The key prefix stays `v1` (open decision 8; the comment
  says why no bump is needed).

- [ ] **Step 1: Write the failing tests** for every function above, with the exact strings. Also
  `toApplyRequest` of a new_list where line 2 is disabled, line 3 is switched to „Quark" and the name
  is edited to „Samstag" → exactly that request; `applyReplacements` leaves an APPLIED card alone;
  `deviceStore.test.ts` restores a conversation with a valid card and drops a malformed card without
  dropping the bubble.
- [ ] **Step 2: Run** `npx vitest run src/lib/agent/proposals src/lib/agent/history`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): card state, catalog effect texts, cards in the device store`

---

### Task 10: `ProposalCard` component

**Files:**
- Create: `src/app/projects/[projectId]/assistent/ProposalCard.tsx`, `ProposalCard.module.css`, `ProposalCard.test.tsx`
- Modify: `src/test/touch-targets.test.ts` (append `{ file: ".../ProposalCard.module.css", selector: ".lineToggle" }`,
  `.similar` and `.action`). If a new `Icon` glyph is needed (e.g. `Check`), it is imported from
  `lucide-react` through the existing `Icon`, and `Icon.tsx` is not edited.

**Interfaces:**
- Consumes: Task 9 helpers and the primitives `Card`, `Badge`, `Button`, `InlineEdit`, `Toggle`, `Icon`; `next/link`.
- Produces:
  ```ts
  export function ProposalCard(props: {
    card: StoredCard;
    onChange: (next: CardState) => void;   // toggles, switch, rename, discard
    onApply: () => void;                    // the parent does the fetch (Task 11)
  }): JSX.Element
  ```
  Layout (§5.1): the header comes from `cardTitle`. For new_list and recipe the name is an `InlineEdit`
  (label `Name`), and for a `nameTaken` recipe the `error` prop is `Name bereits vergeben` until the
  name is edited. Each line has a `Toggle` (label = line name), the quantity via `formatGermanNumber`
  plus the unit, and the badge: none / `Badge` „neu" / a `<button>` „ähnlich: X" that calls
  `switchToSimilar`, after which the line shows X without a badge. Catalog cards show one
  toggle-able row per change with `describeCatalogChange`. The recipes of a new_list show as
  `{name} ×{count}`. Buttons: `Übernehmen` (primary, disabled unless `hasSomethingToApply` and status
  open) and `Verwerfen` (text). Statuses: `applying` → `wird übernommen…`, buttons disabled;
  `applied` → `Übernommen` plus a link `result.linkLabel` to `result.href` when set; `discarded` →
  `Verworfen`; `replaced` → `ersetzt`, no buttons and no toggles; `error` → `role="alert"` text under
  the buttons, the card stays usable.

- [ ] **Step 1: Write the failing jsdom tests:** toggling a line calls `onChange` with the line in
  `disabled`; clicking „ähnlich: Quark" calls `onChange` with the line in `switched`, and after a
  rerender „Quark" shows and the badge is gone; `Übernehmen` calls `onApply`; an applied card shows
  „Übernommen" and a link „Liste öffnen" with `href="/lists/l1"`; a replaced card shows „ersetzt" and
  has no „Übernehmen"; an error shows as an alert and `Übernehmen` is enabled; a catalog card shows
  „Joghurd → Joghurt · in 4 Listen, 1 Rezept"; an add_entries card with every line off has
  `Übernehmen` disabled; a nameTaken recipe shows „Name bereits vergeben".
- [ ] **Step 2: Run** `npx vitest run "src/app/projects/[projectId]/assistent/ProposalCard.test.tsx" src/test/touch-targets.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with CSS Modules and tokens only. Rows follow the existing list-row
  density. The card fits the assistant bubble's width.
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistent): proposal card`

---

### Task 11: Cards in the chat

**Files:**
- Modify: `src/app/projects/[projectId]/assistent/AssistantChat.tsx`, `AssistantChat.module.css` (new class names only), `AssistantChat.test.tsx`

**Interfaces:**
- Consumes: `ProposalCard`, Task 9 helpers, the apply route.
- Behaviour:
  - On a successful turn, the assistant bubble gets
    `cards: body.proposals.map(p => ({ proposal: p, state: initialCardState(p) }))` (missing
    `proposals` → `[]`, for an older server). Earlier bubbles' cards pass through
    `applyReplacements(…, body.proposals)`.
  - `send()` puts `cardEvents: unreportedEvents(allCards)` into the body (omitted when empty). After
    success those ids are `markReported`. This is done once, in one helper `withCards(display, fn)` that
    maps over every bubble's cards.
  - `applyCard(messageId, proposalId)`: a per-card in-flight `useRef<Set<string>>` guard; state
    `applying`; `POST /api/projects/${projectId}/agent/apply` with `toApplyRequest`; 200 → `applied` +
    `result`; otherwise → `open` + `error: body?.error ?? "Übernehmen fehlgeschlagen — bitte erneut versuchen."`;
    a network error → the same fallback. Every change is persisted with `persist()`.
  - `Verwerfen` → `discarded` and persist. Cards render inside the assistant bubble's container, below the text.
  - Only the pieces named here change. The composer bar, banner and pending logic stay as they are
    (Slices 25/26 touch them).

- [ ] **Step 1: Write the failing jsdom tests:**
  - a turn answer with one `new_list` proposal renders the card; after applying (fetch stub 200) it shows
    „Übernommen" and `localStorage` holds the card with status `applied`;
  - a reload (unmount + render again) restores the card states;
  - discard, then the next send → the request body has
    `cardEvents: [{ proposalId, status: "discarded", title: "Katalog-Änderungen" }]`, and the send after
    that has no `cardEvents`;
  - a second turn whose proposal has `replaces: <first id>` marks the first card „ersetzt";
  - an apply 409 `{ error: "Die Liste ist bereits abgeschlossen" }` shows that text on the card, and
    `Übernehmen` is enabled again;
  - a double click on `Übernehmen` sends exactly one apply request.
- [ ] **Step 2: Run** `npx vitest run "src/app/projects/[projectId]/assistent"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `flock /tmp/smart-lists-test-db.lock npm test`, then `npm run lint`, then `npm run build`.
  Expected: all green, and the build lists `/api/projects/[projectId]/agent/apply`.
- [ ] **Step 5: Commit** `feat(assistent): proposal cards in the chat with apply, discard and replace`

---

### Task 12: UAT, implementation review, meta plan

**Files:**
- Create: `docs/implementation-reviews/slice-24-assistant-proposals-apply.md`
- Modify: `docs/superpowers/plans/2026-06-04-smart-lists-projektplan-meta.md` (row 24 + ONE progress-log entry, append only)

- [ ] **Step 1: Prepare the UAT data** on dev as `uat-owner`: complete two lists in „UAT-Projekt"
  (the inherited item from Slice 23), and make sure „Quark" and a misspelled „Joghurd" exist.
- [ ] **Step 2: Signed-in UAT** (AGENTS.md *Signed-in UAT*), real model on dev. Check:
  (a) „Mach mir eine Einkaufsliste für Samstag mit Milch, Quack und Tofu" → a Neue-Liste card, Quack
  „ähnlich: Quark" tappable, Tofu „neu"; switch, rename, apply, „Liste öffnen" shows the list.
  (b) „Füg 500 g Mehl zu <Liste> hinzu" → Einträge card, apply, then tap apply again after a reload →
  no doubling. (c) A recipe from text with servings („für 4 Personen") → lines per one unit.
  (d) „Prüf meinen Katalog auf Tippfehler" → a separate catalog card with „Joghurd → Joghurt · …";
  discard it, ask again in the same chat → not proposed again. (e) „mach 500 g Quark draus" → a new card,
  the old one „ersetzt". (f) As `uat-member`: apply one card. Record what was and was not performed.
- [ ] **Step 3: Write the review** with the five AGENTS.md sections. Say what it builds for Slice 25:
  a photographed list ends up as the same cards.
- [ ] **Step 4: Update the meta plan row 24 and append the log entry** (template in the meta plan).
- [ ] **Step 5: Commit** `docs: slice 24 review and meta plan entry`, then open the PR (never merge).
  The PR lists no migrations.

---

## Shared-file touches

The exact additive hunks this slice adds to files that the contract marks as shared:

- `src/lib/agent/config.ts`: ONE block at the end of the constants, directly after `RECENT_LISTS_MAX`
  and before the *Environment* section (the functions stay last). Its heading is
  `// --- Slice 24: proposals, apply, history size ---`, and it holds `MAX_PROPOSAL_LINES`, `MAX_CATALOG_CHANGES`,
  `MAX_CARD_EVENTS`, `MAX_CARD_EVENT_TITLE_CHARS`, `MAX_APPLY_REQUEST_BYTES`, `HISTORY_TRIM_MESSAGES`,
  `HISTORY_TRIM_BYTES`. No existing constant is edited (`MAX_REQUEST_BYTES` keeps its value; Slice 25
  owns raising it).
- `src/lib/agent/llm/types.ts`: **not touched.** Proposal types live in `proposals/types.ts`.
- `src/lib/agent/llm/openrouter.ts`: `dedupeToolCallIds` (a new function placed directly above
  `fromOpenAiCompletion`) plus its call inside `fromOpenAiCompletion`. `toOpenAiMessages` is not touched.
- `src/lib/agent/llm/fake.ts`: not touched.
- `src/lib/agent/history/validate.ts`: **not touched.** `cardEvents` is parsed in `proposals/events.ts`
  and called from `turn.ts`, so `parseTurnRequest` and `parseMessage` stay exactly as Slice 25 expects.
- `src/app/api/projects/[projectId]/agent/route.ts`: one import line plus the early
  `contentLengthExceeds(request, MAX_REQUEST_BYTES)` check after the env gate, and the response line
  in the doc comment gains `proposals`.
- `src/app/projects/[projectId]/assistent/AssistantChat.tsx`: card rendering inside the assistant bubble,
  `proposals`/`cardEvents` in `send()`, `applyCard`, discard handler. The `<Composer …/>` line, the
  banner and the pending logic are unchanged.
- `Composer.tsx`, `Composer.module.css`, `globals.css`, `src/components/ui/**`, `prisma/**`: not touched.
- Meta plan: row 24 plus one appended log entry (Task 12).

## Parallelism notes

- **Files touched outside the Slice-24-owned set:** `src/lib/agent/config.ts`,
  `src/lib/agent/llm/openrouter.ts`, `src/app/api/projects/[projectId]/agent/route.ts`,
  `src/app/projects/[projectId]/assistent/AssistantChat.tsx` (+ its css/test) — all listed above. The
  contract does not list the following, but no other slice claims them: `src/lib/format/date.ts`
  (carry-over 4; the contract lists it as 24's), `src/lib/agent/usageLog.ts` (outcome `"error"`),
  `src/lib/agent/tools/types.ts` (optional `toProposal` hook), the new `src/lib/agent/bodyLimit.ts`,
  `src/lib/agent/proposals/events.ts`, `src/test/touch-targets.test.ts` (three appended entries;
  Slices 25/26 append their own buttons there too, which is a trivial adjacent-line conflict), and
  the meta plan.
- **Merge order 24 → 26 → 25.** Slice 24 merges first, so it rebases nothing. What the later slices
  meet:
  - Slice 26: `AssistantChat.tsx` (its one prop/state line next to the unchanged `<Composer>` line)
    and `touch-targets.test.ts`. Both conflicts are trivial.
  - Slice 25: `config.ts` (two appended blocks, keep both); `openrouter.ts` (24 changes only the
    response side, 25 only `toOpenAiMessages`); `route.ts` (25 does not edit it. The check already
    compares against `MAX_REQUEST_BYTES`, so raising that constant is all it needs, Amendment 1.3);
    `prompt.ts` (25 adds one line that includes its `photo/promptRules.ts` constant, appended after the
    proposal rules, Amendment 1.1).
  - **`loop.ts`/`turn.ts`:** Slice 25 must hand the image into `runTurn` and the user message. The
    contract lists both files as 24-owned but does not list a Slice 25 touch. This plan keeps the
    user-message construction in ONE exported helper `buildUserMessage(text, note)` and the
    `parseTurnRequest` call unchanged, so 25's rebase is: add an `image` parameter to
    `buildUserMessage`/`runTurn` and pass `image` from `parseTurnRequest` in `handleAgentTurn`.
    *(Adopted as contract Amendment 2.)* Slice 25 also wraps the first argument of the
    `applyMarkers(...)` call in the post-turn shaping with `stripPhotoParts(...)`. Task 2 of this plan
    rewrites the `trimHistory(...)` call around it, so keep that call as one expression with
    `applyMarkers(messages, …)` as its first argument. Slice 25's rebase then wraps `messages` in place,
    an adjacent-line conflict at worst.
- **Device store:** per Amendment 1.2 Slice 24 owns the version. It stays `v1` (open decision 8).
  Slice 25 replaces images by markers server-side, so `content: string` stays true.
- **Behavioural link 25 → 24:** a photographed list arrives as the same cards only after the rebase.
  The prompt rules written here already name photographed lists and cookbook pages (Amendment 1.1).
  Nothing in Slice 24's tests depends on images.
- **Contract rules not honoured:** none. The one gap is the `loop.ts`/`turn.ts` touch for Slice 25
  described above. It is the contract's gap, and this plan keeps it to a single function.
