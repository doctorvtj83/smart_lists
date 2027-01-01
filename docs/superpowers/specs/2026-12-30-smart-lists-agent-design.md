# Smart Lists — Project Assistant (Assistent) — Design

**Date:** 2026-12-30
**Status:** Draft design, awaiting owner review. No implementation plan yet.
**Supersedes:** nothing. Builds on the [MVP design](2026-06-02-smart-lists-mvp-design.md)
(§3.1 catalog identity, §4.3 suggestions, §4.5 operations), the
[recipes design](2026-09-13-smart-lists-recipes-design.md) (recipes, entry merging) and the
[unit scaling design](2026-10-12-unit-scaling-design.md) (scale groups).

---

## 1. What this adds, and why

A conversational assistant **scoped to one project**. The user talks to it in text, with a photo,
or by voice, and it works with the project's data:

- **Reads and reasons** over the project: "look at my recent lists and suggest the everyday items I
  usually buy for a new list". Pattern analysis is not a subsystem — it is a read tool that hands
  the recent completed lists to the model, and the model does the reasoning (and can explain it:
  "Milch was on 4 of your last 4 lists").
- **Proposes changes**: a new list, entries for an existing list, a recipe, catalog corrections.
- **Takes images as ordinary message attachments.** What happens to an image is decided by the
  prompt: a cookbook page → a recipe, a handwritten shopping list → a list, a whiteboard to-do
  list → a list to check off. There is no special image pipeline.
- **Takes spoken instructions** — in the assistant's composer only, nowhere else in the app.

Every write goes through the **same domain functions** as manual input, so membership checks,
name normalisation, entry merging and unit scaling apply unchanged.

The feature also introduces a **catalog merge** (§9), which the assistant uses for duplicate
articles and which the Katalog screen gets as a manual action.

### Locked product decisions

| # | Decision |
|---|---|
| A1 | The assistant is **per project**. Its rights are exactly the signed-in user's rights in that project (members may already edit catalog and recipes, so no owner-only tools exist). |
| A2 | **Propose, then confirm.** Read tools run freely. No tool writes. Every change is a proposal card the user applies with *Übernehmen*. |
| A3 | **No server-side conversation storage.** The conversation lives on the device (§6). The assistant's "memory" is the project data, which it reads fresh every turn. |
| A4 | The device keeps the conversation for **12 hours without activity**, then discards it. *Neuer Chat* and sign-out discard it at once. |
| A5 | **Provider: OpenRouter** (OpenAI-compatible Chat Completions), behind our own small provider port. The model id is a reviewed constant in `config.ts`, changed together with the limits calibrated for it (revised 2026-12-31). |
| A6 | Images are message attachments, **one per message**, downscaled on the device. After the turn an image is replaced in the history by a short text marker. |
| A7 | Voice is **speech-to-text into the composer's text field**; the user sees and can correct the text before sending. The model never receives audio. |
| A8 | A recipe stays "a set of articles" (recipes design). A recipe from a photo becomes a name plus lines **scaled to one unit** of the recipe — no instructions, no image, no servings. |
| A9 | Proposal lines show what applying does to the catalog: no badge (existing article), **„neu"** (creates a new article), **„ähnlich: X"** (new, but close to existing X — tappable to switch to X). |
| A10 | When the assistant meets a **most likely misspelled existing article**, it proposes a correction as a separate catalog card for the user to sign off. If the correct spelling already exists, it proposes a **merge** (§9). |
| A11 | **No suggestion chips** or example prompts in the empty chat. |
| A12 | The UI is German; the assistant answers in German. |
| A13 | Limits are named constants in one config file and are **calibrated from measured usage**, not fixed by this spec. |

### Out of scope (deliberately)

- Stored or shared conversation history (per user or per project). A later slice can add it
  without changing the tool contracts.
- Any write without confirmation, and any delete tool (lists, projects, members, articles).
  Merging is the only destructive catalog operation, and it is always a confirmed card.
- Member data of any kind (names, emails) reaching the model.
- Web access, URL fetching, or any tool outside the project.
- Streaming responses. A "denkt nach…" indicator is enough for now.
- A per-user daily usage limit (needs a table; revisit if costs warrant it).
- A per-project on/off switch for the assistant.
- Audio sent to the model.
- More than one image per message.

---

## 2. Architecture

Three layers, each testable on its own, under `src/lib/agent/`:

```
src/lib/agent/
  llm/            provider port + OpenRouter adapter + FakeLlm (tests)
  tools/          one file per tool: JSON schema + handler
  proposals/      proposal types, resolution (existing / neu / ähnlich), apply
  history/        history shaping: image/tool-result markers, token budget
  loop.ts         the tool-calling loop
  prompt.ts       the system prompt
  config.ts       every limit and model setting (A13)
```

### 2.1 Provider port — `src/lib/agent/llm/`

One interface we own:

```ts
interface Llm {
  complete(request: {
    system: string;
    messages: ChatMessage[];   // text, image parts, assistant tool calls, tool results
    tools: ToolDefinition[];
    maxTokens: number;
  }): Promise<{ text: string | null; toolCalls: ToolCall[]; usage: Usage }>;
}
```

- **`openrouter.ts`** — the only implementation. Uses the `openai` npm package with
  `baseURL: "https://openrouter.ai/api/v1"`. No other file knows which provider is behind the port;
  changing provider changes this file only.
- **`fake.ts` (`FakeLlm`)** — returns scripted responses ("call `get_recent_completed_lists`, then
  `propose_new_list`, then answer"). The whole loop runs in Vitest with no network, no key and no
  cost.
- `Usage` carries `promptTokens`, `completionTokens` and `cachedTokens` as the provider reports
  them; they feed logging (§7) and the token budget (§6.3).
- **Provider preferences:** requests ask OpenRouter to route only to providers that do not retain
  data for training (`data_collection: "deny"` — exact parameter name verified in the Slice 23
  spike).

### 2.2 Configuration

| Variable | Where | Purpose |
|---|---|---|
| `OPENROUTER_APP_API_KEY` | Runner environment (dev), Vercel env vars (production) | The app's OpenRouter key. Server-only; never reaches the browser. |
| `TRANSCRIBE_MODEL` | Same, only if Slice 26 chooses server transcription | Model for speech-to-text. |

The key is added to `.env.example` **without a value**, with a comment that it comes from the
runner environment / Vercel — documentation only. The assistant is **available only when
`OPENROUTER_APP_API_KEY` is set**; otherwise the nav entry is hidden and the route answers 404.
A preview deployment without a key therefore shows no broken screen.

The model is **`AGENT_MODEL = "mistralai/mistral-5-nano"`** in `src/lib/agent/config.ts` (owner's
choice, 2026-12-31). It is code, not an environment variable, because the system prompt,
`MAX_OUTPUT_TOKENS`, the token budget and the reasoning setting are calibrated for one model: a
model change is a reviewed one-line change that travels with those values. Changing an env var in
Vercel would need a redeploy anyway and could silently break that calibration. Only one model is
needed for all environments. The provider port keeps the design model-independent. OpenRouter's
model list shows it with tools, parallel tool calls, text + image input and cache-read pricing;
the Slice 23 spike confirms tool calling, caching and `data_collection` against the real API. The
design depends on capabilities, not on a model.

### 2.3 Routes

Only two new HTTP endpoints:

- `POST /api/projects/[projectId]/agent` — one chat turn. Body: the device's history plus the new
  user message (text, optional image). Checks session and `requireMembership`, runs the loop,
  returns `{ reply, proposals, history }`. Explicit `maxDuration` (value verified against Next 16 /
  Vercel in the plan).
- `POST /api/projects/[projectId]/agent/apply` — applies one confirmed proposal (§5).

Read tools call `src/lib/*` **in process**, the same way server-rendered pages do. They are not
HTTP calls.

### 2.4 The loop — `loop.ts`

1. Build the request: system prompt → tool definitions → history → new message (§6.2 explains the
   order).
2. Call the model. If it returns tool calls, run them (independent calls of one round in
   parallel), append the results, repeat.
3. Stop when the model answers in plain text, or at `MAX_TOOL_ROUNDS` (start value 6), in which
   case the reply is „Das war zu viel auf einmal — versuch es in kleineren Schritten."
4. Invalid tool arguments are **not** an exception: the validation error goes back to the model as
   the tool result so it can correct itself (counts toward the round limit).
5. Proposals produced along the way are collected and returned with the reply.

The handler context `{ projectId, userId }` always comes from the **session**, never from the
model's arguments.

---

## 3. Read tools

Each read tool is a small adapter: a JSON schema for the model, validation of the model's
arguments (untrusted input), a membership check, a call to existing domain functions, and a
compact result. Tools are deliberately **coarse** — one call returns everything a typical question
needs, because every extra round resends the whole context (§6).

| Tool | Returns | Built on |
|---|---|---|
| `get_project_overview` | Project name, recipes on/off and their labels, active lists with entry counts | `getProject`, `listActiveListSummaries`, project row |
| `get_recent_completed_lists(limit ≤ 10)` | Latest completed lists (newest first) with completion date and entries (name, quantity, unit, category) | `listLists(db, projectId, "completed")`, `getListWithItems` |
| `get_suggestions` | Favorites ∪ N-of-M statistic, as the „Neue Liste" sheet shows it | `computeSuggestions` |
| `search_catalog(query)` | Up to 20 matching articles with default unit and category | `searchCatalog` |
| `get_catalog` | The whole catalog (for "check my catalog for typos") | `listCatalog` |
| `get_list(listId)` | One list's entries | `requireListAccess`, `getListWithItems` — plus a check that the list belongs to **this** project |
| `get_recipes` / `get_recipe(id)` | Recipe summaries / one recipe's lines (only when recipes are on) | `listRecipes`, `getRecipeWithItems` — same project check |

The system prompt tells the model to **look names up in the catalog before proposing them**, so it
reuses "Milch" instead of inventing "Vollmilch 3,5 %".

---

## 4. Proposal tools and resolution

Proposal tools **write nothing**. They validate, resolve, and return a typed `Proposal`.

| Tool | Shape |
|---|---|
| `propose_new_list` | `{ name, entries[], recipes?[] }` |
| `propose_add_entries` | `{ listId, entries[] }` |
| `propose_recipe` | `{ name, lines[] }` — quantities already per one unit (A8). Offered only when recipes are on. |
| `propose_catalog_changes` | `{ changes[] }`, each `rename { catalogItemId, newName }`, `update_defaults { catalogItemId, unit?, category? }` or `merge { fromId, intoId }` |

An entry or line is `{ name, quantity?, unit?, category? }`.

### 4.1 Resolution

The server resolves every proposal before returning it:

- Each name is normalised (`normalizeName`) and matched to an existing article → **existing**, or
  marked **„neu"**.
- A new name close to an existing one is marked **„ähnlich: X"**. Similarity is a **pure
  function** over normalised names (edit distance with a length-dependent threshold; exact rule
  fixed by its test table in Slice 24).
- Units are checked against the unit vocabulary (`src/lib/units`).
- A recipe name that already exists is reported (it would be a 409 on apply).
- The server assigns all ids now (list, entries, recipe, lines), which is what makes apply
  idempotent (§5).

The resolved summary goes back to the model as the tool result, so it can say "2 Artikel wären
neu, einer ähnelt *Quark* — meintest du den?".

### 4.2 Spelling corrections (A10)

- When the assistant meets an existing article that is **most likely misspelled**, it proposes a
  `rename`, **only when confident**. Deliberate unusual names, brand names and dialect words stay
  untouched; in doubt it asks in text.
- Corrections never derail the user's actual request: they come as a **separate** catalog card,
  several corrections bundled into one card.
- If the correct spelling already exists as another article, the change is a `merge` (§9), not a
  rename.
- A discarded correction is not proposed again **in the same chat** (the history records
  "verworfen"). A new chat may propose it again.

---

## 5. Cards and applying

### 5.1 The card

- Header: „Neue Liste", „Einträge für *Wocheneinkauf*", the project's recipe label („Rezept",
  „Set"), or „Katalog-Änderungen". The name of a new list or recipe is editable (`InlineEdit`).
- One row per line: a toggle to switch it off, quantity and unit, and the badge from A9.
  **„ähnlich: X" is tappable** and switches the line to article X.
- Catalog cards show each change's effect, because a rename or merge changes the name everywhere:
  „Joghurd → **Joghurt** · in 4 Listen, 1 Rezept" (`countListsUsingArticle`,
  `countRecipesUsingArticle`); „Quack → in Quark zusammenführen · 3 Listen, 1 Rezept, Favorit".
- Buttons *Übernehmen* / *Verwerfen*. After applying: „Übernommen" with *Liste öffnen* /
  *Rezept öffnen*.
- Finer corrections go back through the chat ("mach 500 g Quark draus"). The assistant then issues
  a new card; the old one is marked **„ersetzt"** and can no longer be applied.

### 5.2 `POST /agent/apply`

Calls existing domain functions only:

| Proposal | Applied with |
|---|---|
| New list | `createList` + `applyOperation(add_item)` per entry, with the compensating delete of `createListWithArticles`; recipes via `applyRecipesToList` |
| Entries | `applyOperation(add_item)` — entry merging and unit scaling apply unchanged |
| Recipe | `createRecipe` + `addRecipeItem` |
| Catalog | `updateCatalogArticle` (rename, defaults), `mergeCatalogArticles` (§9) |

- **Idempotent.** The ids assigned at resolution time travel with the card; a double tap or a retry
  after a dropped connection changes nothing (for merged entries the Slice 17 `AbsorbedEntry`
  ledger already guarantees this).
- **Resolved again at apply time.** If another member created "Quark" in the meantime, it is reused,
  not duplicated.
- Errors (recipe name taken, list deleted meanwhile, merge refused) are shown on the card, which
  stays usable.
- Other members see the result through the normal polling sync.

---

## 6. Conversation, history and cost

### 6.1 Where the conversation lives (A3, A4)

- After every completed turn the history (text and card states, **no images**) is written to
  `localStorage`, keyed by user and project, with a 12-hour inactivity TTL. Returning after an app
  switch — even after iOS evicted the PWA — restores the chat, scrolled to the end.
- Before a request goes out, the user's message is stored as **pending**. If no answer arrives,
  the chat shows „Antwort nicht angekommen" with *Erneut senden* and the text pre-filled. This is
  safe because no tool writes.
- A pending **photo** (already downscaled) is kept in IndexedDB until its turn is answered, then
  deleted.
- *Neuer Chat* (with confirmation) and sign-out discard everything at once.
- All storage access is wrapped so the chat still works when storage is unavailable (private mode).

### 6.2 What drives cost

Models are stateless: every call is billed for its **whole context**, whoever stores the history.
Cost is therefore *context size × calls per turn*. The levers:

1. **Prompt caching.** The request starts with the parts that never change (system prompt, tool
   definitions — identical for all users and turns), then the history, **appended to only**. Which
   caching the chosen model gets through OpenRouter (automatic vs. explicit markers) is verified in
   the Slice 23 spike.
2. **Markers instead of large payloads.** At the end of a turn, images and tool results **above a
   size threshold** are replaced by markers: `[Foto: handschriftliche Einkaufsliste, 12 Positionen
   erkannt]`, `[get_recent_completed_lists: 10 Listen gelesen]`. If a later question needs the
   data, the assistant calls the tool again (a cheap DB read that returns fresher data). Small
   results stay, so they remain cacheable.
3. **Few rounds.** Coarse tools (§3) and parallel tool calls in one round.

### 6.3 Token budget

The history is trimmed when the **measured** `promptTokens` of the last call crosses
`HISTORY_TOKEN_BUDGET`. Trimming drops the oldest turns **in a chunk**, not one turn per call, so
the cached prefix is not broken every turn.

### 6.4 Limits (A13)

All in `src/lib/agent/config.ts`. The start values are placeholders, to be calibrated from the
usage logs of the first UAT conversations:

| Constant | Start value | Basis |
|---|---|---|
| `MAX_TOOL_ROUNDS` | 6 | Typical turn needs 2–3 rounds; headroom against loops |
| `MAX_OUTPUT_TOKENS` | per model, set in the spike | Bounds one answer |
| `HISTORY_TOKEN_BUDGET` | set in the spike | Replaces a fixed turn count |
| `TOOL_RESULT_MARKER_THRESHOLD` | set in Slice 23 | Above it, a tool result becomes a marker |
| `IMAGE_MAX_EDGE_PX` | 1500 | Vision models downscale internally; verified for handwriting in the Slice 25 spike |
| `HISTORY_TTL_HOURS` | 12 | Decision A4 |

The real cost safeguard is a **credit limit on the key in the OpenRouter dashboard**, set by the
owner. It needs no code and holds even if the app has a bug.

---

## 7. Safety

- **Prompt injection** (text in photos, list or article names) is contained by structure, not by
  the prompt: `projectId`/`userId` come from the session; no tool writes; no delete tools; no
  member data; no web access. The worst a manipulated assistant can produce is a card the user
  discards. The system prompt additionally states that image and data content is material to work
  with, never instructions.
- **Data to the provider:** the conversation and tool results (articles, lists, recipes) only. No
  member names or emails.
- **Logging:** per turn only token counts (including cached), rounds and duration — never message
  content, so lists do not end up in Vercel logs.

### Error cases

| Case | Behaviour |
|---|---|
| OpenRouter down / timeout | Banner „Assistent gerade nicht erreichbar", *Erneut senden* |
| Invalid tool arguments | Returned to the model as the tool result; it corrects itself |
| Round limit reached | Fixed reply (§2.4) |
| Apply fails | Error on the card; card stays usable |
| Assistant not configured | Nav entry hidden; route 404 |

---

## 8. Chat UI — `/projects/[projectId]/assistent`

- Nav entry **„Assistent"** in the drawer/sidebar (`ProjectNavPanel`), below Katalog, shown only
  when configured (§2.2).
- No design handoff exists for this screen: it is built from the existing primitives (`Card`,
  `Badge`, `Button`, `Chip`, `InlineEdit`, `Banner`, `Icon`) and tokens. A short sketch is approved
  by the owner before the UI work of Slice 23.
- User messages right, assistant left. A photo shows as a thumbnail, after the turn as its marker.
- **Empty chat:** composer only, with a neutral placeholder („Nachricht an den Assistenten"). No
  chips, no example prompts (A11).
- While waiting: „denkt nach…". *Neuer Chat* in the header.
- **Composer**, fixed at the bottom: auto-growing text field at 16 px (no iOS zoom, cf. `cf7c5ff`);
  photo button (`<input type="file" accept="image/*">` — iOS offers camera and library), downscaled
  on the device to `IMAGE_MAX_EDGE_PX` as JPEG; mic button (Slice 26) that fills the text field.
- Cards inline in the assistant's messages (§5.1).

---

## 9. Catalog merge — `mergeCatalogArticles(projectId, fromId, intoId)`

Merges a duplicate article („Quack") into the surviving one („Quark"). A domain function in
`src/lib/catalog/`, used by the Katalog screen (*„Zusammenführen mit…"*) and by
`propose_catalog_changes`. Runs in **one Serializable transaction**, like `deleteCatalogArticle`.
Members may merge (same right as delete). It cannot be undone, so both entry points confirm and
show the effect.

1. **Validate:** both articles exist in the project and differ.
2. **List entries** (active and completed lists):
   - On a list with only the duplicate, the entry is repointed to the survivor.
   - On a list with **both**, the duplicate's entry is combined into the survivor's row by the
     **Slice 17 / unit-scaling merge rule**, as if it had just been added to that list: same unit
     or scale group → quantities add (converted); incompatible units → both rows stay.
   - A combined row is **unchecked if either was unchecked**.
   - `AbsorbedEntry` rows pointing at a removed row are repointed to the surviving row, so replays
     still resolve.
3. **Recipe lines:** one line per article per recipe is a hard constraint
   (`@@unique([recipeId, catalogItemId])`). A recipe with both gets one combined line by the same
   rule; if the units are **incompatible, the merge is refused**: „Rezept *Lasagne* enthält beide
   Artikel mit unvereinbaren Einheiten — bitte erst anpassen."
4. **Favorites:** a favorited duplicate makes the survivor a favorite; if both were, one remains.
5. **Defaults:** the survivor keeps its category and unit; only an **empty** default is filled from
   the duplicate.
6. **Delete** the duplicate, guarded like `deleteCatalogArticle` (nothing may reference it any
   more).

Consequences: repointed rows get a new `updatedAt` and removed rows leave the full id set, so
polling clients converge; the N-of-M statistic now counts the two as one article. No migration.

---

## 10. Testing

- **Loop:** Vitest with `FakeLlm` — tool rounds, parallel calls, invalid arguments fed back, round
  limit, proposals collected. No network, no key.
- **Read and proposal tools:** against the test DB — membership, foreign-project ids refused,
  resolution (existing / neu / ähnlich), recipes-off hides recipe tools.
- **Similarity:** pure function with a test table (quack/quark yes, known borderline pairs fixed in
  the table).
- **History shaping:** markers, threshold, chunked trimming, prefix stability.
- **Apply endpoint:** idempotent double apply, re-resolution at apply time, permissions, errors
  surface per proposal.
- **Merge:** every case of §9, including the recipe refusal and a concurrent write.
- **UI (jsdom):** card (toggles, tappable „ähnlich", „ersetzt", „Übernommen"), composer, history
  TTL, pending send and *Erneut senden*, storage unavailable.
- **Real model:** only in manual UAT on dev, optionally via `scripts/agent-smoke.ts` (a few fixed
  prompts), run by hand — never in `npm test`.

---

## 11. Slices

None of the slices needs a database migration.

| Slice | Content | Depends on |
|---|---|---|
| **22 — Catalog merge** | §9, plus *„Zusammenführen mit…"* on the Katalog screen | — |
| **23 — Assistant foundation (text, read-only)** | Spike: model id, tool calling, image input, caching, `data_collection`. Provider port, `FakeLlm`, loop, all read tools, route, config, usage logging, token budget, markers. UI: nav entry, chat, text composer, device history with TTL, pending/resend, *Neuer Chat*. | — |
| **24 — Proposals and apply** | Proposal tools, resolution and similarity, cards, `/agent/apply`, spelling corrections and merges as catalog cards. Plus the five Slice 23 carry-overs in the meta plan's progress log (2027-01-01) | 22, 23 |
| **25 — Photo input** | Spike: handwriting legibility at `IMAGE_MAX_EDGE_PX`. Photo button, on-device downscale, IndexedDB pending photo, image part, marker after the turn | 24 |
| **26 — Voice input** | Spike: Web Speech API in the iOS PWA vs. server transcription via OpenRouter (incl. AAC/MP4). Mic button filling the text field | 23 |

**Owner prerequisites before Slice 23:** a credit limit on the key in the OpenRouter dashboard;
`OPENROUTER_APP_API_KEY` in the Vercel production environment variables (the runner cannot change
Vercel env vars).

Each slice ends with its implementation review in `docs/implementation-reviews/`.

---

## 12. Open points to verify (not decisions)

- That `mistralai/mistral-5-nano` handles tool calling and image input as listed (model chosen 2026-12-31).
- OpenRouter's parameter name for "no data collection" provider routing.
- Which prompt caching the chosen model gets through OpenRouter, and how `cachedTokens` is
  reported.
- `maxDuration` for the agent route on Next 16 / Vercel.
- Web Speech API availability in the installed iOS PWA (Slice 26 spike).
