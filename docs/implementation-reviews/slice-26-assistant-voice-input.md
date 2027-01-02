# Slice 26 — Assistant: voice input (implementation review)

## 1. What was achieved

The assistant's composer now has a **mic button** (*Spracheingabe*) between the photo button and the
text field. Tap to record, tap again to stop: the recording goes to the server, is transcribed, and the
text is **appended to the draft** (one space between what was typed and what was said). It is never sent
automatically, so the user can correct a misheard word before pressing *Senden*. Everything after that is
the existing text turn; the agent model never receives audio.

Goal met in code. **Not yet verified on the real device:** the iPhone checklist is pending (section 5).
No migration.

**Spike decision: path B** (`docs/agent/slice-26-spike.md`). Web Speech on the installed iOS PWA failed
the reliability rule (14 starts with `continuous = false`: 6 with text, 8 ended `aborted` after 5.6–34.7 s
and lost what had been said). So the slice records with `MediaRecorder` and transcribes on the server
with `openai/gpt-4o-mini-transcribe`. Task 3A (Web Speech backend) was skipped.

## 2. Steps taken

1. **Spike** (merged earlier in PR #38): Web Speech vs. `MediaRecorder` + OpenRouter on the owner's iPhone; path B chosen, values calibrated.
2. **Task 2 — port and text:** `VoiceInput` port (`types.ts`), `FakeVoiceInput` (`fake.ts`), `appendTranscript` (`text.ts`), German `VOICE_ERROR_MESSAGES`, config block `VOICE_LANG` / `VOICE_MAX_RECORDING_MS`.
3. **Task 3B-1 — server route:** `POST /api/projects/[projectId]/agent/transcribe` (raw audio body, content type = the recording's), `TRANSCRIBE_MODEL`, `MAX_AUDIO_BYTES`, `TRANSCRIBE_TIMEOUT_MS`, the OpenRouter transcriber adapter and a content-free log line.
4. **Task 3B-2 — recorder backend:** `recorder.ts` (getUserMedia + MediaRecorder session), `transcribeClient.ts` (the multipart POST and error mapping), `createVoiceInput.ts`.
5. **Task 4 — `MicButton`:** idle / recording / transcribing states, `aria-label`, cancel on unmount and when `disabled`, touch-target test line.
6. **Task 5 — wiring:** one optional `voice` prop and one JSX line in `Composer`; a memoised `voice` object in `AssistantChat`.
7. **Final review fix wave:** *Neuer Chat* ends a running dictation (`voiceEpoch`), an empty recording maps to no-speech without a request, the mic error clears when `disabled` turns true, comment and doc-comment cleanups, a `stop()`-before-stream characterization test.
8. **Task 6:** desktop UAT, this review, meta-plan status and log entry, plan tick-boxes, one sentence in `AGENTS.md`.

## 3. Core components built

- `src/lib/agent/voice/types.ts` — the `VoiceInput` port, `VoiceSession`, `VoiceState`, `VoiceErrorCode`, `VOICE_ERROR_MESSAGES` (German).
- `src/lib/agent/voice/fake.ts` — `FakeVoiceInput`, the test double every UI test drives.
- `src/lib/agent/voice/text.ts` — `appendTranscript(current, transcript, max)`: trim, single-space join, cap at `MAX_USER_MESSAGE_CHARS`.
- `src/lib/agent/voice/recorder.ts` — the device backend: permission, `MediaRecorder`, the 60 s cap, release of the mic stream, upload, result mapping.
- `src/lib/agent/voice/transcribeClient.ts` — `postTranscription`: POST of the raw audio blob to the route, HTTP status → error code.
- `src/lib/agent/voice/createVoiceInput.ts` — factory that picks the real recorder; `isSupported` is false where `MediaRecorder`/`getUserMedia` are missing (jsdom), so the button is simply absent.
- `src/lib/agent/voice/transcribe.ts` — the route's core `handleTranscribe`: empty/size/MIME checks (400/413/415), membership, transcriber call, numbers-only log.
- `src/lib/agent/voice/transcriber.ts` / `openrouterTranscriber.ts` — the `Transcriber` port, its fake, and the OpenRouter adapter (multipart `file`, `model`, `language=de`, `provider={"data_collection":"deny"}`, `AbortSignal.timeout`).
- `src/app/api/projects/[projectId]/agent/transcribe/route.ts` — the thin route: key check (404 without it), early `Content-Length` 413, then `handleTranscribe`.
- `src/app/projects/[projectId]/assistent/MicButton.tsx` (+ CSS) — the button, states, error text under the composer, cancel hooks.
- Changed: `Composer.tsx` (one prop, one line), `AssistantChat.tsx` (`voice` memo, `voiceEpoch`), `config.ts` (the Slice 26 block), `touch-targets.test.ts`.

## 4. Most important lines of code

```ts
onTranscript: (text) => setDraft((current) => appendTranscript(current, text)),
```
The transcript arrives seconds after the tap. A **functional** update means text typed in the meantime
is never overwritten, and nothing is sent: the human stays in the loop.

```ts
const voice = useMemo<MicButtonVoice>(() => ({ input: createVoiceInput({ projectId }), onTranscript }), [projectId, setDraft, voiceEpoch]);
```
One stable voice object per project. `voiceEpoch` is bumped by *Neuer Chat*; a fresh object makes
`MicButton`'s `useEffect(() => cancelRunning, [voice])` cancel the old session, so a late transcript
cannot land in the new, empty draft (final-review fix).

```ts
if (audio.size === 0) { …fail("no-speech") … } // recorder.ts: no request for an empty recording
```
An empty recording never reaches the network; it shows *Nichts verstanden — bitte noch einmal.* like silence does.

```ts
return (base + separator + clean).slice(0, max);
```
`appendTranscript`'s cap. It keeps the request under the server limit, but it cuts **silently**: see
known limits.

```ts
form.append("file", new Blob([…], { type: essence }), audioFileName(essence));
form.append("model", model);
form.append("language", VOICE_LANG.split("-")[0]);
form.append("provider", JSON.stringify({ data_collection: "deny" }));
```
The whole adapter contract (`toTranscriptionForm`, spike finding): the dedicated endpoint takes multipart only, and
`data_collection: "deny"` keeps OpenRouter from routing to a provider that retains the audio.

```ts
if (contentLengthExceeds(request, MAX_AUDIO_BYTES)) { return NextResponse.json({ error: "Aufnahme zu lang" }, { status: 413 }); }
```
The route rejects a declared oversized upload before `arrayBuffer()` buffers it; `handleTranscribe`
re-measures the real bytes. Inside the core the order is 400 (empty) / 413 / 415, then the membership
check, then the paid call, so a bad upload never costs a database read or an upstream request.

```ts
log(JSON.stringify({ event: "agent_transcribe", projectId, bytes, durationMs, outcome, promptTokens, completionTokens }))
```
The usage log carries numbers only, never audio or text, the same content-free rule as Slice 23.

## 5. Architecture contribution

This slice adds the first **device capability behind a port** that produces *input text* instead of
history: `VoiceInput` is to the composer what `PhotoStore` is to photos. The UI only knows the port
(with a fake for tests); the real backend is a `MediaRecorder` session that uploads to one new route.
Voice therefore stays a pure **text-in-the-field** feature: no change to the turn API, history, tools,
or the agent prompt, and the model still sees only the text the user chose to send.

**Deviations and rulings**

- **Spec §2.2 deviation (open decision 2):** `TRANSCRIBE_MODEL` is a **code constant** in `src/lib/agent/config.ts`, like `AGENT_MODEL`, not an env var. No extra configuration beyond `OPENROUTER_APP_API_KEY`; the AGENTS.md sentence says so.
- **Multipart transcription endpoint, not a chat completion** (browser → our route is a raw audio body; our route → OpenRouter is multipart): the plan assumed `input_audio` in a chat body. The spike found `/api/v1/audio/transcriptions`; Gemini via `input_audio` lost the first article in 7 of 7 runs, all three endpoint models were exact, and only `gpt-4o-mini-transcribe` returns an empty string on silence (the others hallucinate), which maps onto the no-speech path.
- **`useMemo` deps** are `[projectId, setDraft, voiceEpoch]`, not the plan's `[projectId]`: the React Compiler lint rule errors otherwise; `setDraft` is stable, so behaviour is identical.
- **Final-review fix:** *Neuer Chat* ends a running dictation via `voiceEpoch`; an empty recording is no-speech without a request.
- **First calibration data (spike):** one 10 s iPhone recording = 237 938 B (AAC/MP4, ≈ 1.4 MB/min), 834 ms transcription, $0.000245 (≈ $0.0015/min). `MAX_AUDIO_BYTES` = 2 MiB covers 60 s plus 40 % headroom and stays under Vercel's 4.5 MB body limit. Compare with production `agent_transcribe` lines after the merge.
- **Pre-merge check through our own route (2027-01-02, local dev server, `uat-owner`, real OpenRouter key):** the raw body was POSTed straight to `POST /api/projects/<id>/agent/transcribe`, so this covers the server half (session, membership, multipart form, `.m4a` file name, `data_collection: deny`, response parsing, log line), not in-browser recording.

  | Input | Answer | Round trip | `agent_transcribe` log line |
  |---|---|---|---|
  | The spike's iPhone recording, 237 938 B `audio/mp4` | 200 `{"text":"Setz Milch, zwei Packungen Quark und fünfhundert Gramm Hackfleisch auf die Einkaufsliste."}` (exact) | 2.4 s (cold dev route) | `outcome ok, bytes 237938, durationMs 1457, promptTokens 100, completionTokens 25` |
  | 3 s of generated 16 kHz silence, 96 044 B `audio/wav` | 200 `{"text":""}` → the client shows *Nichts verstanden* | 0.5 s | `outcome ok, bytes 96044, durationMs 465, promptTokens 30, completionTokens 2` |
  | Recording without a session cookie | 307 to `/login` (the proxy; `postTranscription` treats the redirect as a failure) | — | none |
  | `text/plain` body | 415 `Format nicht unterstützt` | — | none |

  The log lines held numbers only (no transcript), and the dev server logged no errors. The cost was a fraction of a cent.

**Known limits and deferred minors**

- A transcript is **silently cut** when the draft is already near 4 000 characters (`appendTranscript` slices to `MAX_USER_MESSAGE_CHARS`); the slice can also split a surrogate pair.
- Calibration rests on one recording of one speaker; the silence sample was synthetic.
- Deferred (ledger): `fake.ts` `emitState("idle")` does not end the session; a throwing `onTranscript` skips `finish()`; `recorder.ts` start guard is weaker than `isSupported` (a synchronously throwing `getUserMedia` would escape); MIME-essence parsing is duplicated three times; `createVoiceInput` has no test (jsdom has no `MediaRecorder`); `MicButton`'s `onState` is not gated after cancel; the log test should pin exact keys; two Task 5 tests are weak (pairwise order only; "hides the mic" passes before the wiring and is a regression guard).

**Desktop UAT (dev, headless Chromium, `uat-owner`), performed:** `/projects/<id>/assistent` shows, in order, *Foto hinzufügen*, *Spracheingabe*, the *Nachricht* textbox, *Senden* (disabled). Tapping the mic without a microphone showed the alert *Spracheingabe gerade nicht verfügbar.* under the button; the page stayed usable. **Not performed:** real in-browser recording (no microphone headless). The server transcription itself was checked against the real API (see "Pre-merge check" above).

**iPhone checklist — pending — owner, on production after merge** (path B needs the OpenRouter key, which previews do not have):

- (a) in the installed app, *Spracheingabe* → speak phrase 1 → the text appears in the field and is **not** sent;
- (b) correct one word by typing, send, and the assistant answers to the corrected text;
- (c) type "Bitte", then dictate: the text is appended after one space;
- (d) start dictating, then tap *Senden* with text typed: the iOS mic indicator goes off and no text arrives later;
- (e) start dictating, then leave for *Listen*: the mic indicator goes off;
- (f) deny the mic in iOS Settings → the permission message; allow again → it works;
- (g) stay silent → *Nichts verstanden — bitte noch einmal.*;
- (h) flight mode → *Spracheingabe gerade nicht verfügbar.*;
- (i) the production log shows `agent_transcribe` lines with numbers only.

Results: **not performed by agents**.
