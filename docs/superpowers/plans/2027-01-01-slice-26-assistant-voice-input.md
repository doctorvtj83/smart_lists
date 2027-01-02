# Slice 26 — Assistant: Voice Input Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A mic button in the assistant's composer turns speech into text in the composer's text
field. The user sees the text and can correct it before sending. The model never receives audio.

**Architecture:** A small client-side port under `src/lib/agent/voice/` (`VoiceInput`: `isSupported()`
plus `start(handlers) → { stop, cancel }`) hides the speech backend. `MicButton` and the Composer
wiring depend only on this port, so they are the same for both backends. A spike on a real iPhone (Task 1)
picks **one** backend. Path A uses the Web Speech API in the browser, with no server code. Path B
records with `MediaRecorder` (AAC in MP4 on iOS) and sends the audio to a new route
`POST /api/projects/[projectId]/agent/transcribe`, which transcribes it through OpenRouter.

**Tech Stack:** Next.js 16 App Router (client components; in path B one Route Handler), TypeScript,
Web Speech API (path A) / MediaRecorder + `fetch`/`FormData` against OpenRouter's `/audio/transcriptions` (path B),
Vitest + Testing Library (jsdom), Prisma/Neon test DB (path B membership tests only).

**Spec:** [docs/superpowers/specs/2026-12-30-smart-lists-agent-design.md](../specs/2026-12-30-smart-lists-agent-design.md):
decision A7, "Out of scope" (no audio to the model), §2.2 (`TRANSCRIBE_MODEL`), §6.4 (A13 limits),
§7 (logging, data to the provider), §8 (mic button fills the text field), §10 (UI tests), §11 row 26,
§12 (Web Speech in the installed iOS PWA). Format and conventions follow the
[Slice 23 plan](2026-12-31-slice-23-assistant-foundation.md). Also read
[docs/agent/slice-23-spike.md](../../agent/slice-23-spike.md) for how a spike is recorded.

## Rebase note (2027-01-02): this plan now targets `main` after Slices 24 and 25

The plan was written in parallel against `main` @ 7a91099 with the merge order 24 → 26 → 25. What
actually happened: Slice 24 merged (PR #35), then Slice 25 merged (PR #36, `main` @ 375dda0), so
**Slice 26 is the last to land** and builds directly on both. Everything below has been updated to
that reality; the differences from the original text are:

- **Base** is current `main` (375dda0 or later), not 7a91099. There is no rebase to do.
- **`Composer.tsx` already has the photo button** (`photo?: PhotoSlot`, `PhotoButton`, and a `canSend`
  that allows a photo-only message). The mic goes **after** the photo line. Slice 26 does **not**
  change `canSend`: the mic is a sibling button, and a running dictation is cancelled when `disabled`
  turns true (Task 4), so `canSend` needs no recording condition.
- **`AssistantChat.tsx` already carries** `usePhotoAttachment`, the `photo.slot` prop on `<Composer>`,
  and a response type with `proposals`. The fetch stubs in `AssistantChat.photo.test.tsx` already answer
  `{ reply, proposals: [], history }`: copy that shape.
- **`config.ts`**: the Slice 26 block goes after `// --- Slice 25: photo input ---` (the current last
  block, before `// Environment`), not after `RECENT_LISTS_MAX`.
- **`touch-targets.test.ts`**: the mic line goes after the Slice 24 `ProposalCard` lines (there are no
  Slice 25 lines; `PhotoButton` is 44 px by its own size and is pinned in its own test).
- **The agent route is no longer "untouched by everyone"**: Slices 24 and 25 changed it. Slice 26 still
  does not touch it, `turn.ts`, `loop.ts`, `prompt.ts`, `history/**` or `llm/**`.
- **Path B reuses `contentLengthExceeds`** from `src/lib/agent/bodyLimit.ts` (Slice 24) for the early
  413, instead of a hand-written header check.

## Spike outcome (2027-01-02): path B, over the transcription endpoint

[docs/agent/slice-26-spike.md](../../agent/slice-26-spike.md) decided **path B**. Web Speech in the
installed PWA delivered text in only 6 of 17 starts. Sessions often did not end on their own and lost
everything. The owner confirmed (2027-01-02) one deviation from the text below as first written:
Task 3B-1 talks to OpenRouter's **multipart `POST /api/v1/audio/transcriptions`** with
`openai/gpt-4o-mini-transcribe`, not to a chat completion with an `input_audio` part. Why: it was the
only option that was exact on the iPhone recording *and* returned an empty text on silence. The
Gemini chat models dropped „Milch" and invented sentences on silence. Task 3A is skipped, and
Tasks 3B-1/3B-2 below already describe the endpoint.

## Open decisions for the owner

I chose the option the spec leans to for each item below. Confirm or overrule before Task 2.

1. *(Resolved 2027-01-02: path B, see "Spike outcome" above.)* **Which backend** is decided by the spike (Task 1), using the rule given there. If Web Speech works
   in the installed PWA, **path A** wins: no server code, no cost, nothing new sent to OpenRouter.
   If neither path works, the slice stops after Task 1. iOS keyboard dictation is still available in
   the text field either way.
2. **`TRANSCRIBE_MODEL` (path B only) is a code constant in `config.ts`, not an env var.** Spec §2.2
   still lists it as an env var, but the 2026-12-31 revision of A5 made `AGENT_MODEL` a reviewed
   code constant for reasons that apply here too. The runner also cannot set Vercel env vars, so
   there is no deploy step. This is a deviation from the §2.2 table, and the review doc records it.
3. **Only the final transcript enters the field. Interim results are not shown live.** It is
   **appended** to whatever the field already holds, separated by one space. It does not replace the
   field or go in at the caret. This keeps typed text safe (A7: the user corrects before sending).
4. **One session lasts at most `VOICE_MAX_RECORDING_MS` = 60 s** and then stops on its own and
   delivers what was heard. This is a guard against a forgotten open mic and, in path B, against cost
   and body size.
5. **The mic button is hidden, not disabled, where voice is unsupported** (desktop Firefox, a
   WebView without the API). It is also hidden in the server render, so hydration never mismatches.
6. **The spike probe runs from a Vercel preview of a draft PR** (static `public/voice-spike.html`,
   no login needed). It is **deleted again before the slice is reviewed**, so production never ships
   it.

## Global Constraints

- Voice is speech-to-text into the composer only (A7). There is no voice anywhere else in the app
  and no audio in the agent's request or history. The agent route `POST /api/projects/[projectId]/agent`
  and the apply route are **not touched** by this slice (Slices 24 and 25 own them, and both are merged).
- User-facing copy (German, verbatim): mic button `Spracheingabe`; while listening `Aufnahme beenden`;
  while transcribing (path B) `Wird erkannt…`; errors
  `Kein Zugriff aufs Mikrofon — bitte in den Einstellungen erlauben.` (permission),
  `Nichts verstanden — bitte noch einmal.` (no speech / empty transcript),
  `Spracheingabe gerade nicht verfügbar.` (anything else, including provider failure).
- Limits are named constants in `src/lib/agent/config.ts` (A13), appended as **one block at the end
  of the constants** (after `// --- Slice 25: photo input ---`, before `// Environment`), headed
  `// --- Slice 26: voice input ---`. Start values: `VOICE_LANG = "de-DE"`
  (A12), `VOICE_MAX_RECORDING_MS = 60_000`. Path B adds `TRANSCRIBE_MODEL` (from the spike),
  `MAX_AUDIO_BYTES = 2 * 1024 * 1024` (kept after the spike: iOS records ≈ 1.4 MB per minute, so a
  60 s session is ≈ 1.43 MB; it must stay under Vercel's 4.5 MB request body limit; it is independent of `MAX_REQUEST_BYTES`, which
  Slice 25 raised to 2 MiB for photos) and `TRANSCRIBE_TIMEOUT_MS = 20_000`.
- The transcript in the field never exceeds `MAX_USER_MESSAGE_CHARS` (4 000). The textarea's
  `maxLength` does **not** cap programmatic values, so `appendTranscript` caps the text itself.
- Path B: the transcribe route is gated like the agent route. It answers 404 when `readAgentEnv()` is
  null, requires the session, calls `requireMembership` before any model call, and sends every
  OpenRouter request with `provider: { data_collection: "deny" }`. It logs only numbers
  (`event: "agent_transcribe"`: projectId, outcome, bytes, durationMs, token counts). It never logs
  the transcript or audio (§7).
- The microphone is always released when a session ends: stopped tracks in path B, `abort()` in
  path A. This holds on stop, cancel, error, unmount and on sending (the iOS mic indicator must go
  off).
- Controls have ≥ 44 px tap targets. `MicButton.module.css` is registered in
  `src/test/touch-targets.test.ts`. Icons come from `lucide-react` through `Icon`: `Mic` and
  `Square` (path B adds `LoaderCircle`). No new Icon API is needed, because `Icon` takes any Lucide
  glyph.
- No schema change, no migration, no `globals.css`, `src/components/ui/**` or `prisma/**` edits.
  `npm test` never touches the network or a real microphone. Backends are tested with injected fakes.
- **Every** test run is wrapped for the shared Neon test DB:
  `flock /tmp/smart-lists-test-db.lock npx vitest run …` / `flock /tmp/smart-lists-test-db.lock npm test`.
- Worktree: `git worktree add .worktrees/slice-26-voice-input -b feature/slice-26-voice-input main`
  (after `git pull`, so it starts at or after 375dda0),
  then `npm install` and `devspace-env-files --into "$PWD/.worktrees/slice-26-voice-input"` before the
  first test. Never write `.env`/`.env.test` by hand.
- CLAUDE.md documentation standard: each function gets a what + why comment, named patterns are named,
  and existing comments are never thinned out. Component tests: `// @vitest-environment jsdom`, assert
  roles and text, never CSS-Module class names.
- Deploying is a PR. Never push to `main` and never run `gh pr merge`. Vercel stays read-only (`vercel ls`,
  `vercel inspect`). The preview comes from the PR, not from `vercel deploy`.

## Review Focus

1. **The mic is still open when the session should be over.** This covers the user tapping *Senden*
   while listening, leaving the screen, *Neuer Chat*, and the 60 s cap. Expected: the session is
   cancelled (on send and unmount) or stopped (on the cap), the mic is released, and no transcript
   arrives afterwards into a sent or discarded draft. → Task 3A/3B-2 (backend cancel/cap), Task 4
   (cancel when `disabled` turns true and on unmount).
2. **A double tap on the mic, or a tap while `getUserMedia` is still pending.** Expected: exactly one
   session. A cancel that arrives before the stream does stops that stream as soon as it arrives.
   → Task 4 (one session), Task 3B-2 (late stream).
3. **Permission denied, or revoked in iOS Settings.** Expected: the German permission message, the
   button stays usable, and nothing throws. → Task 3A/3B-2 (error mapping), Task 4 (message shown).
4. **Silence, or a transcript that overflows the field.** Expected: an empty or whitespace transcript
   shows *Nichts verstanden* and leaves the draft untouched. A long transcript plus an existing
   draft is cut at 4 000 characters. → Task 2 (`appendTranscript`), Task 3A/3B-2 (empty → `no-speech`).
5. **(Path B) A hostile or broken upload.** This means no body, over `MAX_AUDIO_BYTES` (by
   `content-length` before reading), a wrong content type, a non-member, or the provider down.
   Expected: 400/413/415/404/502 before or instead of a model call, and the client shows
   *Spracheingabe gerade nicht verfügbar*. (Path A: a recognition `network` error while offline →
   the same message.) → Task 3B-1, Task 3A.

---

## File structure

```
docs/agent/slice-26-spike.md                         findings + decision              (Task 1)
scripts/voice-spike.ts                               OpenRouter transcription checks  (Task 1)
public/voice-spike.html, public/voice-spike.webmanifest   iPhone probe, TEMPORARY     (Task 1, deleted in Task 1)
src/lib/agent/voice/
  types.ts            VoiceInput port, VoiceState, VoiceErrorCode, VOICE_ERROR_MESSAGES   (Task 2)
  text.ts             appendTranscript                                                   (Task 2)
  fake.ts             FakeVoiceInput (tests)                                             (Task 2)
  createVoiceInput.ts the one factory the UI calls; picks the spike's backend            (Task 3A or 3B-2)
  webSpeech.ts        path A: createWebSpeechInput                                       (Task 3A)
  transcriber.ts      path B: Transcriber port + FakeTranscriber                         (Task 3B-1)
  openrouterTranscriber.ts  path B: createOpenRouterTranscriber                          (Task 3B-1)
  transcribe.ts       path B: handleTranscribe + logTranscribeUsage (route core)         (Task 3B-1)
  recorder.ts         path B: pickRecordingMimeType, createRecorderInput                 (Task 3B-2)
  transcribeClient.ts path B: postTranscription                                          (Task 3B-2)
src/app/api/projects/[projectId]/agent/transcribe/route.ts   path B only                 (Task 3B-1)
src/app/projects/[projectId]/assistent/
  MicButton.tsx, MicButton.module.css, MicButton.test.tsx                                (Task 4)
  AssistantChat.voice.test.tsx                                                           (Task 5)
  Composer.tsx, AssistantChat.tsx                    shared, minimal touches              (Task 5)
src/lib/agent/config.ts                              shared, one appended block          (Task 2, 3B-1)
src/test/touch-targets.test.ts                       shared, one line                     (Task 4)
```

**Execution order:** Task 1 first. Tasks 2 and 4 depend only on the port, so they can run while the
owner does the iPhone part of Task 1. Then run **exactly one** of Task 3A or Tasks 3B-1 + 3B-2, as
`docs/agent/slice-26-spike.md` decides. Mark the other path "skipped (spike: path X)" in this plan.
Then Tasks 5 and 6.

---

### Task 1: Spike — Web Speech in the installed iOS PWA vs. server transcription (gate)

This task answers spec §12 ("Web Speech API availability in the installed iOS PWA") and the §11
question (server transcription via OpenRouter, including AAC/MP4). **It needs the owner's iPhone.**
The OpenRouter part costs a little real money.

**Files:**
- Create: `public/voice-spike.html`, `public/voice-spike.webmanifest` (temporary), `scripts/voice-spike.ts`,
  `docs/agent/slice-26-spike.md`

**Interfaces:**
- Consumes: `readAgentEnv` (key only; never printed).
- Produces: the decision line in `docs/agent/slice-26-spike.md`:
  `**Decision:** path A (Web Speech)` | `path B (server transcription, model <id>, format <fmt>)` | `stop`.

- [x] **Step 1: Write the probe page** `public/voice-spike.html`. It is plain HTML with inline JS and
  no framework, because the file must stay self-contained. The proxy matcher's `.*\..*` exclusion
  serves it without a login. Its `<head>` has `<link rel="manifest" href="/voice-spike.webmanifest">`
  and `<meta name="apple-mobile-web-app-capable" content="yes">`. The manifest has `display: "standalone"`,
  `start_url` and `scope` `/voice-spike.html`, `id` `/voice-spike`, and it reuses `/icons/icon-192.png`. The page sends
  nothing to any server of ours. It shows, with a button per check:
  (1) standalone or not (`matchMedia("(display-mode: standalone)")`, `navigator.standalone`) and the UA;
  (2) whether `SpeechRecognition` / `webkitSpeechRecognition` exists;
  (3) *Web Speech starten*: `lang = "de-DE"`, `interimResults = false`, `continuous = false`. It shows the
  final text, the ms from start to final, and every `error` event's `.error` code, plus a counter
  of successful runs;
  (4) *Aufnahme 10 s*: `MediaRecorder.isTypeSupported` for `audio/mp4`, `audio/webm;codecs=opus`, `audio/webm`,
  then a recording that shows `recorder.mimeType`, bytes, duration, a playback `<audio>` and
  *Aufnahme teilen* (`navigator.share({ files: [file] })`) so the owner can hand the file over;
  (5) *Ergebnis kopieren*: all results as one JSON to the clipboard.
- [x] **Step 2: Write `scripts/voice-spike.ts`** (run: `npx tsx scripts/voice-spike.ts <audio-file> [<audio-file>…]`).
  It prints one line per check, `PASS|FAIL <check>: <detail>`, and never the key. Checks:
  (a) `GET https://openrouter.ai/api/v1/models`: the ids with `"audio"` in `architecture.input_modalities`
  and their audio pricing (print up to 10, cheapest first);
  (b) whether OpenRouter answers an OpenAI-style `POST /api/v1/audio/transcriptions` (print the status;
  404 means it does not exist);
  (c) for the cheapest two candidates from (a), and for each file: a chat completion whose user content is
  `[{ type: "text", text: "Transkribiere die Aufnahme wörtlich auf Deutsch. Antworte nur mit dem Text." },
  { type: "input_audio", input_audio: { data: <base64>, format } }]` with `format` tried as `"m4a"`,
  `"aac"`, `"mp4"`. Print the text, the latency and the usage;
  (d) the best combination from (c) again with `provider: { data_collection: "deny" }`;
  (e) if `ffmpeg` exists in the runner, the same file as 16 kHz mono WAV (`format: "wav"`) as a control.
- [x] **Step 3: Push the branch and open a draft PR** so Vercel builds a preview. Title:
  `Slice 26 — voice input (draft: spike probe)`. Its body says "spike probe only, do not merge". Get the
  preview URL with `vercel ls` (read-only).
- [x] **Step 4: Owner on the iPhone (by hand).** Give the owner these exact steps and wait for the results:
  1. Open `<preview-url>/voice-spike.html` in Safari. Log in to Vercel if the preview is protected.
  2. Share → *Zum Home-Bildschirm*, then open it **from the home screen** (check 1 must say standalone).
     If the standalone app shows the Vercel login again, log in there too (iOS keeps its own storage).
  3. Check 2. Then check 3 three times, speaking:
     „Setz Milch, zwei Packungen Quark und 500 Gramm Hackfleisch auf die Einkaufsliste.",
     „Was steht auf meiner Wocheneinkauf-Liste?", „Füge Joghurt, Zucchini und Backpapier hinzu."
     Note how often iOS asks for mic permission.
  4. Switch to another app and back, then run check 3 once more. Turn on flight mode and run it once.
  5. Check 4 with phrase 1, then *Aufnahme teilen* and hand the file to the agent (for example via the
     session's file upload). If the share sheet fails, use a Voice Memo of the same phrase instead. It is
     an `.m4a`, the same AAC-in-MP4 container.
  6. *Ergebnis kopieren* and paste the JSON into the chat.
- [x] **Step 5: Run the script** on the owner's file(s). Expected: (a), (c) and (d) print PASS with
  transcripts, or FAIL lines that explain why not.
- [x] **Step 6: Decide by this rule and write `docs/agent/slice-26-spike.md`.**
  **Path A** if, in standalone mode, check 2 is true and all three phrases come back with every article
  name and number usable, a repeated start works (after the app switch too), and errors arrive as
  codes rather than hangs. **Else path B** if (c)+(d) give usable transcripts of the iPhone file with
  latency under about 5 s. Record the model id, the accepted `format` value, the bytes per 10 s
  (which sizes `MAX_AUDIO_BYTES`) and the cost per minute. If the iPhone's AAC/MP4 is rejected in every
  format while WAV (e) works, record that: path B then needs on-device WAV encoding, and the owner
  must approve that extra scope before Task 3B. **Else stop** and report to the owner. The doc records
  every check's raw output, the permission-prompt behaviour, the offline behaviour, the privacy note
  (Web Speech on iOS may use Apple's servers; path B sends audio to the OpenRouter provider) and the
  decision line.
- [x] **Step 7: Delete the probe** (`git rm public/voice-spike.html public/voice-spike.webmanifest`). It
  must not reach production.
- [x] **Step 8: Commit** `docs(agent): Slice 26 voice spike findings` (script + findings doc + probe removal).

---

### Task 2: Voice port, transcript merging, config block

**Files:**
- Create: `src/lib/agent/voice/types.ts`, `src/lib/agent/voice/text.ts`, `src/lib/agent/voice/fake.ts`
- Modify: `src/lib/agent/config.ts` (append the Slice 26 block, see *Shared-file touches*)
- Test: `src/lib/agent/voice/text.test.ts`, `src/lib/agent/voice/fake.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  ```ts
  export type VoiceState = "idle" | "listening" | "transcribing"; // "transcribing" only in path B
  export type VoiceErrorCode = "not-allowed" | "no-speech" | "unavailable";
  export const VOICE_ERROR_MESSAGES: Record<VoiceErrorCode, string>; // the three German strings, verbatim
  export interface VoiceHandlers {
    onState(state: VoiceState): void;
    onTranscript(text: string): void; // trimmed, non-empty
    onError(code: VoiceErrorCode): void;
  }
  export interface VoiceSession { stop(): void; cancel(): void }
  export interface VoiceInput {
    isSupported(): boolean;          // pure feature detection, safe to call repeatedly, false on the server
    start(handlers: VoiceHandlers): VoiceSession;
  }
  ```
  **The session contract every backend honours:** `start` reports `onState("listening")`. A session
  ends exactly once. Either exactly one of `onTranscript` / `onError` fires and then `onState("idle")`,
  or, after `cancel()`, only `onState("idle")` fires with no transcript and no error. `stop()` finishes
  normally. Calls after the end are no-ops.
- Produces (`text.ts`): `appendTranscript(draft: string, transcript: string, max = MAX_USER_MESSAGE_CHARS): string`.
- Produces (`fake.ts`): `class FakeVoiceInput implements VoiceInput` with `constructor(supported = true)`,
  `readonly started: number` (count of `start` calls), `stops`/`cancels` counters, and the drivers
  `emitTranscript(text)`, `emitError(code)`, `emitState(state)`. Each driver acts on the current
  session and honours the session contract.

- [x] **Step 1: Write the failing tests.**

```ts
describe("appendTranscript", () => {
  it.each([
    ["", "Milch und Quark", "Milch und Quark"],
    ["Setz ", "Milch", "Setz Milch"],             // no double space
    ["Setz", "  Milch  ", "Setz Milch"],          // one separating space, transcript trimmed
    ["Hallo", "zwei\n  Packungen", "Hallo zwei Packungen"], // inner whitespace collapsed
    ["   ", "Milch", "Milch"],                    // a blank draft counts as empty
  ])("%j + %j → %j", (draft, t, expected) => expect(appendTranscript(draft, t)).toBe(expected));
  it("leaves the draft untouched for an empty transcript", () => {
    expect(appendTranscript("Hallo", "  ")).toBe("Hallo");
  });
  it("caps the result at MAX_USER_MESSAGE_CHARS", () => {
    expect(appendTranscript("a".repeat(3_990), "b".repeat(50))).toHaveLength(4_000);
    expect(appendTranscript("", "x".repeat(5_000), 10)).toBe("x".repeat(10));
  });
});
describe("FakeVoiceInput", () => {
  it("reports listening on start and idle after a transcript", () => { /* states ["listening","idle"], transcript once */ });
  it("delivers nothing after cancel", () => { /* cancel, then emitTranscript → no onTranscript */ });
  it("is unsupported when constructed with false", () => {});
});
it("has the three German error messages", () => {
  expect(VOICE_ERROR_MESSAGES["no-speech"]).toBe("Nichts verstanden — bitte noch einmal.");
  // …and the other two verbatim from Global Constraints
});
```

- [x] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent/voice`. Expected: FAIL (modules missing).
- [x] **Step 3: Implement** the three files and append the config block (`VOICE_LANG`, `VOICE_MAX_RECORDING_MS`, each
  with a why-comment). `appendTranscript` collapses inner whitespace to single spaces. A separator is
  added only when the draft does not already end in whitespace, and the result is cut with `.slice(0, max)`.
- [x] **Step 4: Run the same command.** Expected: PASS.
- [x] **Step 5: Commit** `feat(agent): voice input port and transcript merging`.

---

### Task 3A: Path A — Web Speech backend *(only if the spike chose path A)* — **skipped (spike: path B)**

**Files:**
- Create: `src/lib/agent/voice/webSpeech.ts`, `src/lib/agent/voice/createVoiceInput.ts`
- Test: `src/lib/agent/voice/webSpeech.test.ts`

**Interfaces:**
- Consumes: Task 2 port, `VOICE_LANG`, `VOICE_MAX_RECORDING_MS`.
- Produces:
  ```ts
  // webSpeech.ts — `win` injectable so tests pass a fake recognition class
  export function createWebSpeechInput(win?: Window & typeof globalThis): VoiceInput
  // createVoiceInput.ts — the ONLY factory the UI calls; identical signature in path B
  export function createVoiceInput(options: { projectId: string }): VoiceInput // path A ignores projectId
  ```
- Behaviour: `isSupported()` is true when `win?.SpeechRecognition ?? win?.webkitSpeechRecognition` exists
  (read lazily, so creating the input on the server is safe). `start` sets `lang = VOICE_LANG`,
  `interimResults = false`, `maxAlternatives = 1`, and `continuous` as the spike recorded. It joins the final
  results' `transcript`s with a space. Error mapping: `not-allowed`/`service-not-allowed` → `"not-allowed"`;
  `no-speech` → `"no-speech"`; `aborted` → ignored (that is our own cancel); anything else (`network`,
  `audio-capture`, …) → `"unavailable"`. On `end`: if there is text, `onTranscript`, else if no error has
  fired, `onError("no-speech")`; then `onState("idle")`. `stop()` → `recognition.stop()`; `cancel()` →
  `recognition.abort()` and suppress every later callback. A `VOICE_MAX_RECORDING_MS` timer calls `stop()`
  and is cleared at the end. A throw from `recognition.start()` (iOS throws when a session is still
  running) → `onError("unavailable")`.

- [ ] **Step 1: Write the failing tests** with a `FakeRecognition` class whose instances record `start/stop/abort`
  calls and expose `fire(type, event)`:

```ts
it("is unsupported without either constructor, supported with webkitSpeechRecognition", () => {});
it("configures German, final results only", () => { /* instance.lang "de-DE", interimResults false */ });
it("delivers the joined final transcript, then idle", () => {
  // fire result [["Milch"],["und Quark"]] then end → onTranscript("Milch und Quark"); states ["listening","idle"]
});
it("maps not-allowed, no-speech and network errors, and ends once", () => {
  // error {error:"not-allowed"} + end → onError("not-allowed") once, no onTranscript
});
it("reports no-speech when it ends without a result", () => {});
it("cancel aborts and reports nothing but idle, even if a result arrives late", () => {});
it("stops by itself after VOICE_MAX_RECORDING_MS", () => { /* vi.useFakeTimers; advance 60_000 → stop called */ });
it("reports unavailable when start() throws", () => {});
```

- [ ] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent/voice/webSpeech.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `webSpeech.ts` and `createVoiceInput.ts`. Declare the minimal recognition type
  locally in `webSpeech.ts`, because the DOM lib may not type `webkitSpeechRecognition`.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): Web Speech voice backend`.

---

### Task 3B-1: Path B — transcription route *(only if the spike chose path B)*

**Files:**
- Create: `src/lib/agent/voice/transcriber.ts`, `src/lib/agent/voice/openrouterTranscriber.ts`,
  `src/lib/agent/voice/transcribe.ts`, `src/app/api/projects/[projectId]/agent/transcribe/route.ts`
- Modify: `src/lib/agent/config.ts` (extend the Slice 26 block: `TRANSCRIBE_MODEL`, `MAX_AUDIO_BYTES`,
  `TRANSCRIBE_TIMEOUT_MS`, with values and citations from the spike doc)
- Test: `src/lib/agent/voice/transcribe.test.ts` (test DB + `FakeTranscriber`), `src/lib/agent/voice/openrouterTranscriber.test.ts` (pure mapping)

**Interfaces:**
- Consumes: `readAgentEnv`, `AgentEnv`, `requireMembership`, `requireUserId`, `ApiError`, `toErrorResponse`,
  `LlmUnavailableError` (from `llm/types.ts`, import only).
- Produces:
  ```ts
  // transcriber.ts
  export interface TranscribeResult { text: string; promptTokens: number; completionTokens: number } // from usage.input_tokens / output_tokens
  export interface Transcriber { transcribe(input: { audio: Uint8Array; mimeType: string }): Promise<TranscribeResult> }
  export class FakeTranscriber implements Transcriber { constructor(script: Array<string | Error>); readonly calls: Array<{ bytes: number; mimeType: string }> }
  // openrouterTranscriber.ts
  export function audioFileName(mimeType: string): string // pure, tested: "audio/mp4" → "audio.m4a", "audio/webm" → "audio.webm", "audio/wav" → "audio.wav"
  export function toTranscriptionForm(input: { audio: Uint8Array; mimeType: string }, model: string): FormData // pure, tested
  export function createOpenRouterTranscriber(env: AgentEnv): Transcriber // throws LlmUnavailableError on timeout/non-2xx
  // transcribe.ts
  export const ALLOWED_AUDIO_TYPES: readonly string[]; // ["audio/mp4", "audio/x-m4a", "audio/webm", "audio/wav"] (iOS records audio/mp4; raw audio/aac is neither recorded by iOS nor a format the endpoint names)
  export interface TranscribeDeps { db: PrismaClient; transcriber: Transcriber; userId: string; log?: (line: string) => void }
  export async function handleTranscribe(deps: TranscribeDeps, projectId: string, audio: Uint8Array, contentType: string | null): Promise<{ text: string }>
  export function logTranscribeUsage(entry: { projectId: string; outcome: "ok" | "unavailable" | "error"; bytes: number; durationMs: number; promptTokens: number; completionTokens: number }, log?: (line: string) => void): void
  ```
- `toTranscriptionForm` builds the multipart form the spike proved works (spike doc, "Privacy routing"):
  `file` (a `Blob` of the audio with the MIME essence as its type, named by `audioFileName`, because the
  OpenAI backend infers the container from the file extension), `model`, `language` = `"de"` (A12), and
  `provider` = `JSON.stringify({ data_collection: "deny" })` as a **string form field**. The endpoint is
  multipart only (a JSON body is rejected), so there is no base64, no instruction prompt and no
  `max_tokens`. `createOpenRouterTranscriber` sends it with plain `fetch` (`Authorization: Bearer <key>`,
  `signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS)`; no `content-type` header, so `fetch` sets the
  multipart boundary). The `openai` SDK's `audio.transcriptions.create` is deliberately not used: it cannot
  send the `provider` field. A timeout, a network error or a non-2xx → `LlmUnavailableError`; a 2xx
  answer's `text` (possibly `""`, which is what silence gives) plus `usage.input_tokens`/`output_tokens`
  (0 when absent) → `TranscribeResult`. This adapter duplicates `OPENROUTER_BASE_URL` with a comment
  pointing at `llm/openrouter.ts`, because that file is shared with Slices 24/25 (*Parallelism notes*).
- `handleTranscribe` order: empty audio → `ApiError(400, "Keine Aufnahme")`; `audio.byteLength > MAX_AUDIO_BYTES` →
  `ApiError(413, "Aufnahme zu lang")`; the content type without parameters is not in `ALLOWED_AUDIO_TYPES` →
  `ApiError(415, "Format nicht unterstützt")`; `requireMembership`; `transcribe`; then log. `LlmUnavailableError` →
  log `unavailable`, then `ApiError(502, VOICE_ERROR_MESSAGES.unavailable)`. Any other error → log `error` and rethrow.
  It returns `{ text: result.text.trim() }`, and an empty text is a 200 (the client maps it to `no-speech`).
- Route: `export const maxDuration = 30;` (a literal; `TRANSCRIBE_TIMEOUT_MS` 20 s plus headroom). `POST(request, { params })`:
  `readAgentEnv()` null → 404 first; `contentLengthExceeds(request, MAX_AUDIO_BYTES)` (from `bodyLimit.ts`, Slice 24) → 413 **before reading
  the body**; `requireUserId()`; `await params`; `new Uint8Array(await request.arrayBuffer())`;
  `handleTranscribe(...)`; JSON; `toErrorResponse` in catch. It is a thin adapter with no test of its own, as in Slice 23.

- [x] **Step 1: Write the failing tests.**

```ts
it("transcribes for a member and trims the text", async () => {
  const transcriber = new FakeTranscriber(["  Milch und Quark \n"]);
  expect(await handleTranscribe({ db, transcriber, userId: owner.id, log }, projectId, bytes(1000), "audio/mp4"))
    .toEqual({ text: "Milch und Quark" });
  expect(transcriber.calls).toEqual([{ bytes: 1000, mimeType: "audio/mp4" }]);
});
it("answers a non-member with 404 and never calls the transcriber", async () => {});
it("rejects empty (400), oversized (413) and non-audio (415) bodies before the membership check", async () => {});
it("accepts a content type with codec parameters", async () => { /* "audio/webm;codecs=opus" and iOS's exact "audio/mp4; codecs=mp4a.40.2" (with a space) */ });
it("maps a provider failure to 502 with the German message and logs outcome unavailable", async () => {});
it("logs numbers only, never the transcript", async () => {
  // log line parses to { event: "agent_transcribe", outcome: "ok", bytes: 1000, ... } and does not contain "Milch"
});
// openrouterTranscriber.test.ts
it("builds a multipart form: file named audio.m4a with type audio/mp4, model, language de, provider data_collection deny", () => {});
it("maps the MIME essence to a file name the endpoint accepts", () => { /* mp4 and x-m4a → .m4a, webm → .webm, wav → .wav */ });
// createOpenRouterTranscriber with an injected fetch: 2xx { text, usage } → TranscribeResult; 2xx { text: "" } → text ""; 5xx / abort → LlmUnavailableError
```

- [x] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent/voice/transcribe.test.ts src/lib/agent/voice/openrouterTranscriber.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement** the four files and extend the config block.
- [x] **Step 4: Run the same command.** Expected: PASS. Then `npm run build` → exit 0, with `ƒ /api/projects/[projectId]/agent/transcribe` listed.
- [x] **Step 5: Commit** `feat(agent): server transcription route`.

---

### Task 3B-2: Path B — recorder backend *(only if the spike chose path B)*

**Files:**
- Create: `src/lib/agent/voice/recorder.ts`, `src/lib/agent/voice/transcribeClient.ts`, `src/lib/agent/voice/createVoiceInput.ts`
- Test: `src/lib/agent/voice/recorder.test.ts`, `src/lib/agent/voice/transcribeClient.test.ts`

**Interfaces:**
- Consumes: Task 2 port, `VOICE_MAX_RECORDING_MS`, the route from Task 3B-1.
- Produces:
  ```ts
  // recorder.ts
  export const RECORDING_MIME_CANDIDATES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"] as const;
  export function pickRecordingMimeType(isTypeSupported: (type: string) => boolean): string | undefined
  export interface RecorderEnv { mediaDevices?: Pick<MediaDevices, "getUserMedia">; MediaRecorder?: typeof MediaRecorder }
  export function createRecorderInput(options: { env?: RecorderEnv; transcribe: (audio: Blob) => Promise<string> }): VoiceInput
  // transcribeClient.ts
  export async function postTranscription(projectId: string, audio: Blob, fetchImpl?: typeof fetch): Promise<string> // throws on !ok or redirected
  // createVoiceInput.ts — same signature as in path A
  export function createVoiceInput(options: { projectId: string }): VoiceInput // recorder + postTranscription(projectId, …)
  ```
- Behaviour: `isSupported()` requires `mediaDevices.getUserMedia` **and** `MediaRecorder`. `start` reports `listening`
  at once and calls `getUserMedia({ audio: true })`. When that rejects with `NotAllowedError` → `"not-allowed"`; any
  other rejection → `"unavailable"`. If `cancel()` ran before the stream arrived, the stream's tracks are stopped
  as soon as it arrives and nothing more fires. The recorder uses `pickRecordingMimeType` (when undefined, it is
  left to the browser). `stop()` and the `VOICE_MAX_RECORDING_MS` timer stop the recorder. On its `stop` event the
  tracks are stopped, the state becomes `transcribing`, and the Blob (type = `recorder.mimeType`) goes to
  `transcribe`. Non-empty text → `onTranscript`; empty → `"no-speech"`; a rejection → `"unavailable"`; then
  `idle`. `cancel()` stops recorder and tracks, discards the chunks and never calls `transcribe`. `postTranscription`
  POSTs the raw Blob to `/api/projects/${projectId}/agent/transcribe` with `content-type: audio.type` and returns
  `body.text`.

- [x] **Step 1: Write the failing tests** with a fake `getUserMedia` (a controllable promise, tracks with a `stop`
  spy) and a fake `MediaRecorder` class (`start`, `stop` → emits `dataavailable` then `stop`):

```ts
it("prefers audio/mp4, then webm/opus, else undefined", () => {
  expect(pickRecordingMimeType((t) => t === "audio/webm")).toBe("audio/webm");
  expect(pickRecordingMimeType(() => false)).toBeUndefined();
});
it("records, transcribes, delivers the text and releases the mic", async () => {
  // states ["listening","transcribing","idle"]; transcribe got a Blob of type "audio/mp4"; every track.stop called
});
it("maps NotAllowedError to not-allowed and other getUserMedia failures to unavailable", async () => {});
it("cancel before the stream arrives stops the late stream and fires only idle", async () => {});
it("cancel while recording never calls transcribe", async () => {});
it("an empty transcript is no-speech, a failed transcribe is unavailable", async () => {});
it("stops by itself after VOICE_MAX_RECORDING_MS", async () => {});
// transcribeClient.test.ts
it("posts the raw audio with its content type and returns the text", async () => {});
it("throws on a non-ok status and on a redirect to /login", async () => {});
```

- [x] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run src/lib/agent/voice/recorder.test.ts src/lib/agent/voice/transcribeClient.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement** the three files.
- [x] **Step 4: Run the same command.** Expected: PASS.
- [x] **Step 5: Commit** `feat(agent): recorder voice backend`.

---

### Task 4: MicButton

**Files:**
- Create: `src/app/projects/[projectId]/assistent/MicButton.tsx`, `MicButton.module.css`
- Modify: `src/test/touch-targets.test.ts` (one `CONTROLS` line, see *Shared-file touches*)
- Test: `src/app/projects/[projectId]/assistent/MicButton.test.tsx`

**Interfaces:**
- Consumes: Task 2 port, `VOICE_ERROR_MESSAGES`, `FakeVoiceInput` (tests).
- Produces:
  ```ts
  export type MicButtonVoice = { input: VoiceInput; onTranscript: (text: string) => void };
  export function MicButton(props: { voice: MicButtonVoice; disabled: boolean }): JSX.Element | null
  ```
- Behaviour: it is a `"use client"` component. Support comes from `useSyncExternalStore(subscribeNever, () => voice.input.isSupported(), () => false)`.
  That gives false in the server render and true after hydration, without a set-state effect. When unsupported it renders `null`. A
  `sessionRef` holds the running session, which gives one session at most, even for two taps in one tick.
  Idle: `aria-label="Spracheingabe"` with the `Mic` icon. Listening: `aria-label="Aufnahme beenden"` with
  `aria-pressed="true"` and the `Square` icon, and a tap calls `stop()`. Transcribing: `aria-label="Wird erkannt…"`,
  disabled. `disabled` (a request in flight) disables the button, and when it turns true during a session, it
  `cancel()`s that session. Unmount cancels too. An error renders `<p role="alert">` with the German message,
  positioned above the composer by `MicButton.module.css`. It is cleared on the next tap. The CSS defines only new
  classes (`.mic`, `.listening`, `.alert`): a 44 px circle with `flex: none` and **no negative left margin**: the
  photo button (Slice 25) is first in the bar and already pulls itself into the composer's 14 px left
  padding with `margin-left: -8px`, so the mic simply follows it with the bar's 8 px gap. (`AssistantChat` always passes a photo slot, so
  the mic is never the first item in practice.) Composer's rules stay untouched.

- [x] **Step 1: Write the failing tests.**

```ts
it("renders nothing when voice is unsupported", () => { /* new FakeVoiceInput(false) → no button "Spracheingabe" */ });
it("starts listening on tap and hands the transcript over", async () => {
  // click "Spracheingabe" → button "Aufnahme beenden" (aria-pressed true); fake.emitTranscript("Milch")
  // → onTranscript("Milch"); back to "Spracheingabe"
});
it("stops on the second tap", async () => { /* fake.stops === 1 */ });
it("starts one session for a double tap", async () => { /* dblClick → fake.started === 1 */ });
it("shows the permission message and stays usable", async () => {
  // emitError("not-allowed") → alert "Kein Zugriff aufs Mikrofon — bitte in den Einstellungen erlauben."; button enabled
});
it("clears the message on the next tap", async () => {});
it("is disabled while transcribing", () => { /* emitState("transcribing") → "Wird erkannt…" disabled */ });
it("cancels the session when disabled turns true and on unmount", () => { /* rerender disabled → cancels 1; unmount → no throw */ });
```

- [x] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run "src/app/projects/[projectId]/assistent/MicButton.test.tsx" src/test/touch-targets.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement** `MicButton.tsx` and `MicButton.module.css`, and add the touch-target line.
- [x] **Step 4: Run the same command.** Expected: PASS.
- [x] **Step 5: Commit** `feat(agent): mic button`.

---

### Task 5: Wire the mic into Composer and AssistantChat

**Files:**
- Modify: `src/app/projects/[projectId]/assistent/Composer.tsx`, `AssistantChat.tsx` (exact hunks in *Shared-file touches*)
- Test: `src/app/projects/[projectId]/assistent/AssistantChat.voice.test.tsx` (new, so the shared `Composer.test.tsx` /
  `AssistantChat.test.tsx` stay untouched)

**Interfaces:**
- Consumes: `MicButton`, `MicButtonVoice`, `createVoiceInput`, `appendTranscript`.
- Produces: `Composer` gains `voice?: MicButtonVoice`. Without it the composer renders exactly as before.

- [x] **Step 1: Write the failing tests.** `vi.mock("@/lib/agent/voice/createVoiceInput", …)` returns one shared
  `FakeVoiceInput`. Render `AssistantChat` as `AssistantChat.photo.test.tsx` does (same wrapper and stubs; it also has the
  `usePhotoAttachment` setup this screen now needs). Its fetch stubs answer `{ reply, proposals: [], history }`.

```ts
it("places the mic button left of the text field", () => {
  // DOM order: "Foto hinzufügen" (Slice 25), "Spracheingabe", textbox "Nachricht", "Senden"
});
it("appends a transcript to the typed text and lets the user edit it before sending", async () => {
  // type "Bitte" → tap mic → emitTranscript("Milch und Quark") → textbox value "Bitte Milch und Quark";
  // no fetch happened (transcript is never auto-sent, A7); type " dazu" → Senden → request body message.text "Bitte Milch und Quark dazu"
});
it("cancels listening when the message is sent", async () => { /* start mic, type, Senden → fake.cancels 1; later emitTranscript has no effect */ });
it("hides the mic where voice is unsupported", () => {});
it("still lets a photo-only message be sent while the mic is present", async () => { /* canSend is unchanged */ });
it("leaves the existing A11 button list in AssistantChat.test.tsx green (drawer, Foto hinzufügen, Senden)", () => {
  // jsdom has neither SpeechRecognition nor MediaRecorder, so the mic is not rendered there: no edit to that file
});
```

- [x] **Step 2: Run** `flock /tmp/smart-lists-test-db.lock npx vitest run "src/app/projects/[projectId]/assistent"`. Expected: the new file FAILs and the existing Composer/AssistantChat tests PASS.
- [x] **Step 3: Implement** the Composer and AssistantChat hunks.
- [x] **Step 4: Run** `flock /tmp/smart-lists-test-db.lock npm test`, `npm run lint`, `npm run build`. Expected: all green, exit 0.
- [x] **Step 5: Commit** `feat(agent): voice input in the assistant composer`.

---

### Task 6: iPhone UAT, implementation review, meta plan, PR

**Files:**
- Create: `docs/implementation-reviews/slice-26-assistant-voice-input.md`
- Modify: `docs/superpowers/plans/2026-06-04-smart-lists-projektplan-meta.md` (row 26 (replace "_to be created_" with the plan link) + one progress-log entry above Slice 25's, append only),
  this plan (tick boxes, mark the skipped path). Path B only: `AGENTS.md`, one sentence after the Slice 23
  line (the transcription model is `TRANSCRIBE_MODEL` in `src/lib/agent/config.ts`, and it needs no extra env var).

- [x] **Step 1: Desktop UAT on dev** (AGENTS.md *Signed-in UAT*, `owner`, Playwright). Check: the mic button sits left
  of the field in Chromium. Voice itself cannot be driven headless, so report it as not performed.
- [ ] **Step 2: Turn the draft PR into the slice PR** (push; the preview rebuilds). **Owner on the iPhone (by hand)**,
  because the real mic needs the real device. Path A works on the preview without a key. Path B needs a key: run
  it on production after the merge, or in the preview only if the owner adds the key to Preview. Give the owner
  this checklist, and record results honestly:
  (a) in the installed app, *Spracheingabe* → speak phrase 1 → the text appears in the field and is **not** sent;
  (b) correct one word by typing, send, and the assistant answers to the corrected text;
  (c) type "Bitte", then dictate: the text is appended after one space;
  (d) start dictating, then tap *Senden* with text typed: the iOS mic indicator goes off and no text arrives later;
  (e) start dictating, then leave for *Listen*: the mic indicator goes off;
  (f) deny the mic in iOS Settings → the permission message; allow again → it works;
  (g) stay silent → *Nichts verstanden — bitte noch einmal.*;
  (h) flight mode → *Spracheingabe gerade nicht verfügbar.*;
  (i) path B: the production log shows `agent_transcribe` lines with numbers only.
- [x] **Step 3: Write the implementation review** (the five AGENTS.md sections). Include the spike decision, the
  §2.2 deviation if path B was taken (open decision 2), and in path B the measured bytes, latency and tokens per
  transcription as the first calibration data.
- [x] **Step 4: Update the meta plan:** row 26 gets the plan link and its status. Add one log entry on top of the
  progress log. Commit `docs: slice 26 implementation review`.
- [ ] **Step 5: PR description.** There is no migration. Path A: no env change. Path B: the new route, and the fact
  that the OpenRouter key's credit limit now covers transcription too. Plus the expected rebase notes below.
  Never merge. After the owner merges, run the AGENTS.md post-merge check.

---

## Shared-file touches

Only these hunks, all additive:

- **`src/lib/agent/config.ts`**: one block appended after `PHOTO_MAX_DATA_URL_CHARS` (the end of the
  Slice 25 block), before the `Environment` section, so it is the last constant block:
  ```ts
  // --- Slice 26: voice input ---
  export const VOICE_LANG = "de-DE";              // + why-comment (A12)
  export const VOICE_MAX_RECORDING_MS = 60_000;   // + why-comment (open decision 4)
  // path B only (Task 3B-1):
  export const TRANSCRIBE_MODEL = "openai/gpt-4o-mini-transcribe"; // code constant, open decision 2; spike: exact, empty on silence, ≈ $0.0015/min
  export const MAX_AUDIO_BYTES = 2 * 1024 * 1024; // spike: ≈ 1.4 MB per minute of iOS AAC/MP4; < Vercel 4.5 MB body limit
  export const TRANSCRIBE_TIMEOUT_MS = 20_000;
  ```
  No existing constant changes. Tests for these live in `src/lib/agent/voice/*.test.ts`, not in `config.test.ts`.
- **`src/app/projects/[projectId]/assistent/Composer.tsx`**: one import (`import { MicButton, type MicButtonVoice } from "./MicButton";`),
  one optional prop in `ComposerProps`, after `photo?` (`/** Slice 26: speech-to-text into this field; absent = no mic button. */ voice?: MicButtonVoice;`)
  destructured in the signature, and **one JSX line directly after the `{photo && <PhotoButton … />}` line and before the `<textarea>`**:
  `{voice && <MicButton voice={voice} disabled={disabled} />}`. `canSend` is not edited. The existing comments stay
  as they are; the component's doc comment says "the mic button (Slice 26) joins it later": update that
  sentence to say it is there now.
- **`src/app/projects/[projectId]/assistent/AssistantChat.tsx`**: imports (`useMemo`, `createVoiceInput`,
  `appendTranscript`, `type MicButtonVoice`). Extend the existing `import { useEffect, useRef, useState } from "react";` with `useMemo`. One memo after the
  `const [draft, setDraft] = useState("");` line:
  `const voice = useMemo<MicButtonVoice>(() => ({ input: createVoiceInput({ projectId }), onTranscript: (text) => setDraft((current) => appendTranscript(current, text)) }), [projectId]);`
  (functional update, so a transcript never overwrites text typed meanwhile). And `voice={voice}` on the
  `<Composer …/>` line, which already reads `… disabled={pendingText !== null} photo={photo.slot} />`: keep `photo`.
  `send()` needs no change: it already clears the draft and sets `pendingText`, which turns `disabled` true and
  cancels a running dictation (Task 4), so no transcript can land in a sent or restored draft.
- **`src/test/touch-targets.test.ts`**: one `CONTROLS` line after the Slice 23 assistant lines:
  `{ file: "src/app/projects/[projectId]/assistent/MicButton.module.css", selector: ".mic" },` (with a `// Slice 26` comment),
  placed after the Slice 24 `ProposalCard` lines.
- **`docs/superpowers/plans/2026-06-04-smart-lists-projektplan-meta.md`**: row 26, plus one log entry on top of Slice 25's (Task 6).
- **`AGENTS.md`** (path B only): one sentence (Task 6).
- `Composer.module.css` is **not** touched. All mic styling lives in `MicButton.module.css`.
- `public/voice-spike.*` is added and deleted on this branch, so the PR diff has no net change.

## Parallelism notes (updated 2027-01-02: Slices 24 and 25 are merged)

- **Branch base:** current `main` (375dda0 or later). Slices 24 and 25 are in; there is nothing to rebase.
  The separately planned Slices 27/28 (catalog favorites, `2027-01-02-slices-27-28-…`) also append to
  `src/test/touch-targets.test.ts`; whichever merges second keeps both lines.
- **Files outside the slice-owned set:** `src/lib/agent/config.ts`, `Composer.tsx`, `AssistantChat.tsx`,
  `src/test/touch-targets.test.ts`, the meta plan, `AGENTS.md` (path B only), and `public/voice-spike.*`
  (temporary, net zero). All edits are small additive hunks (see *Shared-file touches*).
- **Not touched:** `turn.ts`, `loop.ts`, `prompt.ts`, `registry.ts`, `history/**`, `llm/**`, the agent and apply
  routes, `usePhotoAttachment`, `PhotoButton`, `Composer.module.css`.
- **Contract deviation (small, path B only):** the OpenRouter transcription adapter lives in
  `src/lib/agent/voice/openrouterTranscriber.ts`, not in `llm/openrouter.ts`. That file is a chat-message
  adapter with a tool loop; the transcriber is audio-in/text-out. `OPENROUTER_BASE_URL` is a private
  constant there (not exported), so the adapter duplicates it with a comment pointing at `llm/openrouter.ts`
  (or exports it: a one-word change, now safe because no other slice is editing that file). Path A has no
  such deviation.
- **Resulting `Composer.tsx` after this slice:**
  ```tsx
  <div className={styles.composer}>
    {photo && <PhotoButton {...photo} disabled={disabled} />}   {/* Slice 25 — first */}
    {voice && <MicButton voice={voice} disabled={disabled} />}  {/* Slice 26 — left of the textarea */}
    <textarea … />
    <button … aria-label="Senden" …>…</button>
  </div>
  ```
  `AssistantChat.voice.test.tsx` asserts the relative order photo → mic → textbox → Senden.
- **Final check:** `flock /tmp/smart-lists-test-db.lock npm test`, lint and build once on the finished branch.
