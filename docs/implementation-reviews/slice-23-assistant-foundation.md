# Slice 23 — Assistant foundation (text, read-only)

## 1. What was achieved

Every project now has an **Assistent**: a text chat that reads the project's lists, catalog,
suggestions and recipes through tools and answers in German. It changes nothing (decision A2:
proposals and *Übernehmen* are Slice 24). The conversation lives on the device for 12 hours, survives
a reload or app eviction mid-request (*Antwort nicht angekommen* / *Erneut senden*), and is
discarded by *Neuer Chat* or *Abmelden*. The feature exists only when `OPENROUTER_APP_API_KEY` is set;
the model is the code constant `AGENT_MODEL = "mistralai/mistral-5-nano"`. The slice goal is fully
met, with two UAT caveats (§2, step 12). No schema change and no migration.

## 2. Steps taken

1. **Config, provider port, FakeLlm.** `src/lib/agent/config.ts` holds every limit (A13) and the model.
   `llm/types.ts` defines the `Llm` port, and `llm/fake.ts` is a scripted test double.
2. **OpenRouter adapter** (`llm/openrouter.ts`, `openai` package). It always sends
   `provider: { data_collection: "deny" }` and `reasoning: { effort: "low" }`. All failures become
   `LlmUnavailableError`.
3. **Spike** (`scripts/agent-spike.ts`, findings in `docs/agent/slice-23-spike.md`). Tools, image
   input, `data_collection` and German answers pass. Caching is implicit and best-effort: about half
   of repeated identical calls hit. The model emits Markdown unless told otherwise.
4. **Tool contract and dispatcher** (`tools/types.ts`, `args.ts`, `registry.ts`) plus the project tools
   `get_project_overview` (with today's date in Berlin time), `get_recent_completed_lists` and
   `get_suggestions`.
5. **Data tools**: `search_catalog`, `get_catalog`, `get_list` (cross-project refusal) and
   `get_recipes`/`get_recipe` (only while recipes are on).
6. **History**: `parseTurnRequest` validates the untrusted device history; `shape.ts` handles markers and
   chunked trimming.
7. **Prompt and loop**: the constant `SYSTEM_PROMPT`, and `runTurn` with parallel calls, error
   feedback, the round limit, markers and trimming.
8. **Route**: `handleAgentTurn` (413/400/404/502), `logTurnUsage` (numbers only) and
   `POST /api/projects/[projectId]/agent` (`maxDuration = 120`).
9. **Device store** (`history/deviceStore.ts`) and `SignOutForm`, used by both sign-out places.
10. **Chat UI**: `AssistantChat` and `Composer` (owner-approved sketch from the plan).
11. **Page and nav**: `/projects/[projectId]/assistent`, and the nav entry below Katalog.
12. **UAT on dev** as `uat-owner` in the browser: (a) entry below Katalog ✔; (b) empty chat shows the
    composer only ✔; (c) „Was steht auf meinen offenen Listen?" named the real entries (Butter 250 g,
    Quark 1,5 l), plain text with `- ` lines ✔; (d) „Welche Artikel kaufe ich regelmäßig?" ✔ but only
    partly checked, because the UAT project has **no completed lists**: the answer correctly said
    there was no data yet, so citing list counts could not be observed; (e) reload restores ✔ (the
    scroll position was not measured, the content was too short to scroll); (f) dev server stopped →
    *Antwort nicht angekommen* with the text back ✔. The restart reloaded the page, which restored the
    pending message (the eviction path), and *Erneut senden* worked ✔; (g) *Neuer Chat* → *Chat verwerfen*
    → empty after reload, storage key gone ✔; (h) *Abmelden* removed the stored chat ✔ (verified by
    the storage state, no second sign-in); (i) `agent_turn` lines carry token counts only, and none
    of the message texts appear in the log ✔ — but **`cachedTokens` was 0 on all five turns**;
    (j) with a blank key: page 404, route 404, no nav entry ✔. As `uat-member`, (c) was checked **over
    HTTP (curl)**, not in the browser ✔.

13. **Final review fix pass** (fresh reviewer, 0 Critical / 3 Important). (1) Only 400/404/413 offer
    *Neuer Chat*. 500, 502, function timeouts and answers without a body offer *Erneut senden*. A 401
    or a redirect to `/login` shows „Sitzung abgelaufen — bitte neu anmelden." and keeps the chat.
    (2) `TURN_DEADLINE_MS = 85 000`: the loop starts no new round after it, so a turn
    (85 s + one 30 s call) always ends inside `maxDuration = 120`. (3) A generation counter in
    `AssistantChat` drops answers that arrive after *Neuer Chat* or after leaving the screen
    (sign-out), so a discarded chat cannot come back. Each fix had a test that failed first. The
    deferred minors are listed in the PR.

14. **Owner UAT fix: answers cut by reasoning.** A whole-catalog review (311 articles) answered
    „formuliere es bitte anders". Replaying the round showed `finish_reason: "length"` at 4 000
    tokens, nearly all of it reasoning, in 7 of 8 runs. This model's reasoning cannot be switched
    off, and `effort` and a reasoning budget are ignored. The fix has three parts:
    - A prompt rule: short reasoning, report the clearest findings.
    - `MAX_OUTPUT_TOKENS` 10 000, with `LLM_TIMEOUT_MS` 50 s and `TURN_DEADLINE_MS` 60 s to match.
    - The adapter maps the cut to `truncated`, which gives an honest reply and the log outcome
      `truncated`.

    The owner's turn replayed with the real code: 4 of 4 answered. An automated run of 12 test
    prompts against the owner's dev project found all answers consistent with the database.
    Measurements are in `docs/agent/slice-23-spike.md`, "Output budget".
15. **Two findings from that automated run.**
    - Asked to merge two duplicates, the model suggested re-adding and deleting entries by hand.
      The prompt now names the in-app merge and its direction: tap the article that should
      disappear, choose „Zusammenführen mit…", pick the one to keep. A first wording left the
      direction open, and the model got it backwards; with the direction spelled out, 4 of 4 live
      answers were right.
    - The model once passed a list's name as `listId`, which cost a round. The `get_list` schema
      now says the id comes from the overview or the recent lists, "not the list's name".

## 3. Core components built

- `src/lib/agent/config.ts` — limits, `AGENT_MODEL`, `readAgentEnv`/`isAgentConfigured` (the key is the only switch).
- `src/lib/agent/llm/{types,fake,openrouter}.ts` — the port, the scripted double, the only provider-aware file.
- `src/lib/agent/tools/*` — eight read tools behind one dispatcher (`runToolCall`).
- `src/lib/agent/history/{validate,shape,deviceStore}.ts` — untrusted-input validation, markers and trimming, the device store with TTL.
- `src/lib/agent/{prompt,loop,turn,usageLog}.ts` — the prompt, the loop, the route core, the content-free log.
- `src/app/api/projects/[projectId]/agent/route.ts` — thin adapter.
- `src/app/projects/[projectId]/assistent/{page,AssistantChat,Composer}.tsx` — the screen.
- `src/components/nav/SignOutForm.tsx` — sign-out that also discards chats.
- `src/lib/format/date.ts` — new `formatIsoDate` (Berlin calendar day).
- `scripts/agent-spike.ts` — re-runnable capability check for the model.

## 4. Most important lines of code

1. `config.ts` — `export const AGENT_MODEL = "mistralai/mistral-5-nano";` — the model is reviewed code,
   because the prompt and the limits are calibrated for it.
2. `registry.ts` — `await requireMembership(ctx.db, ctx.projectId, ctx.userId);` placed **outside** the
   error mapping. Every tool call re-checks membership, and a revoked member aborts the turn instead of
   reading on.
3. `registry.ts` — `if (error instanceof ToolArgumentError || error instanceof ApiError) return errorOutcome(...)`.
   Model mistakes and domain refusals become tool results the model can correct; real bugs still throw.
4. `list.ts` — `if (list.projectId !== ctx.projectId) throw new ApiError(404, LIST_NOT_FOUND);`. A
   list id from the model is untrusted, and a member of two projects must not read across them.
5. `loop.ts` — `await Promise.all(response.toolCalls.map((call) => runTool(ctx, call)))`. Calls run in
   parallel and results stay in call order.
6. `loop.ts` — `trimHistory(applyMarkers(messages, markers, THRESHOLD), usage.lastPromptTokens, BUDGET)`.
   History is shaped only after the turn, so the model always worked with full data.
7. `shape.ts` — `Math.min(Math.max(1, Math.floor(turns.length / 2)), turns.length - 1)`. Turns are
   dropped in chunks at turn boundaries, which never splits a tool call from its results.
8. `validate.ts` — `if (!open.delete(message.toolCallId)) throw new InvalidHistory();`. The pairing rule
   providers enforce is checked here, with a sentence the user can act on.
9. `AssistantChat.tsx` — `persist(key, { display, history, pending: { text: trimmed } });` **before**
   `fetch`. That ordering is what makes a lost answer recoverable. Its counterpart
   `if (generation.current !== startedIn) return;` makes sure a late answer never revives a chat the
   user already discarded.
10. `route.ts` — `if (!env) return NextResponse.json({ error: "Nicht gefunden" }, { status: 404 });`, run
    before identity. A deployment without a key reveals nothing.

## 5. Architecture contribution

This slice builds the assistant's spine (spec §2): provider port → tool loop → read tools → route →
device-held conversation. Slice 24 plugs proposal tools into the same registry and loop, adds a
`proposals` field to the response and `/agent/apply`, and stores card states in the device history.
Slice 25 widens `ChatMessage.user.content` with an image part and adds a marker after the turn.
Slice 26 only fills the composer's text field.

**Open for calibration:** cache hits were 0 in UAT (best-effort cache, see spike). At $0.042/M prompt
tokens a 3 500-token turn costs about $0.0002, so this matters little. `HISTORY_TOKEN_BUDGET` stays at
30 000 until real conversations are measured. The deviations taken during execution are listed in
the PR.
