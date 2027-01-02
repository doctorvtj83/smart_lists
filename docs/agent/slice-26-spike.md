# Slice 26 spike — voice input: Web Speech in the installed iOS PWA vs. server transcription

**Date:** 2027-01-02 · **Probe:** `public/voice-spike.html` (temporary, deleted in the same branch),
served from the Vercel preview of draft PR #38 and installed on the owner's iPhone ·
**Script:** `npx tsx scripts/voice-spike.ts <audio-file>` · Answers spec §12 (Web Speech availability
in the installed iOS PWA) and §11 row 26 (server transcription via OpenRouter, AAC/MP4).

**Decision:** path B (server transcription, model `openai/gpt-4o-mini-transcribe`, format m4a —
sent as a multipart `file` with type `audio/mp4` to OpenRouter's `/api/v1/audio/transcriptions`)

> **Plan deviation the owner must confirm before Task 3B-1.** The plan's path B assumed a
> chat completion with an `input_audio` part (base64). The spike found that OpenRouter now has a
> dedicated OpenAI-style transcription endpoint, and on the iPhone file it was the only option that
> got every word right. Task 3B-1's `toTranscriptionRequest` therefore builds a **multipart form**
> (`file`, `model`, `language=de`, `provider={"data_collection":"deny"}`) for that endpoint instead
> of a chat body; no base64, no instruction prompt, no `max_tokens`. The `openai` SDK's
> `audio.transcriptions.create` could send it, but it cannot add the `provider` field, so a plain
> `fetch` with `FormData` is the simpler adapter.

## Device

iPhone, UA `iPhone OS 18_7 … Version/27.3.1 Mobile/15E148 Safari/604.1`. Every run below was in
**standalone** mode (`display-mode: standalone` and `navigator.standalone` both true), opened from
the home screen. Vercel's deployment protection asked for a login in the installed app as well.

## Web Speech (path A) — fails the reliability rule

| Check | Result |
|---|---|
| (2) API present | `webkitSpeechRecognition` only (`SpeechRecognition` undefined). `getUserMedia` and `MediaRecorder` present |
| (3) runs with `continuous = false` | **14 starts, 6 with text, 8 ended `aborted` / "No speech detected" after 5.6–34.7 s** |
| (3) runs with `continuous = true` | 3 starts, 1 with text (garbled), 2 `aborted`. iOS ended the one success on its own after 5.8 s, so `continuous` is effectively ignored |
| Auto-end | **Not reliable.** Owner: many attempts were aborted by hand because the session did not end on its own after speaking. The aborted runs produced no text at all (the `audioend` → `aborted` pair in the log), so what had been said was lost |
| Latency (successful runs) | 5.9 – 10.8 s from start to the final result, the one result delivered only at the end |
| After app switch | A later run delivered text again (10:09 „Füge Joghurt …"), but so did failures before it; no difference detectable |
| Offline (flight mode) | 1 success (10:08, `online: false`, correct text: recognition can run on the device), 1 `aborted` |
| Stray events | `audio-capture` errors („Source is muted", „Source is stopped") arrive **8–28 s after `end`** of a finished session |
| Double start | The probe's guard caught a start during a running session (10:10) |

Transcripts of the successful runs (the reference phrases are in the plan, Task 1 Step 4):

| Phrase | Recognised |
|---|---|
| 1 | „Setz Milch zwei Packungen Quark und 500 g Gramm Hackfleisch auf die Einkaufsliste" — usable, „500 g Gramm" duplicated |
| 2 | „Setz was steht auf meiner Wocheneinkauf Liste" (a leftover „Setz" from an aborted run?) and, offline, „Was steht auf meiner Wocheneinkauf Liste" |
| 3 | „Füge Joghurt Zucchini und Backpapier hinzu" — twice, exact |
| continuous | „Mache Milch zu einem Mama meiner Favoriten" — garbled |

Each successful phrase was recognised well enough. Path A still fails the plan's rule: a repeated
start does not work reliably, and the common failure is a session that does not end (user has to
abort) and then loses everything instead of returning an error code promptly. A button that works
about 40 % of the time is worse than iOS keyboard dictation, which stays available in the text
field anyway.

Permission prompts (owner): iOS asked for the microphone **once**, at the first use in the installed
app, and never again during the whole session — across 17 Web Speech starts, the app switch, flight
mode and both MediaRecorder recordings. Whether the grant survives a cold start of the PWA was not
tested; UAT on production covers it.

## MediaRecorder (input for path B)

| Check | Result |
|---|---|
| `isTypeSupported` | `audio/mp4` ✓, `audio/mp4;codecs=mp4a.40.2` ✓, `audio/webm;codecs=opus` ✓, `audio/webm` ✓, `audio/aac` ✗, `audio/wav` ✗ |
| Default `recorder.mimeType` | `audio/mp4; codecs=mp4a.40.2` (AAC in MP4) — note the space after `;`, so a MIME check must compare the essence (`audio/mp4`), not the full string |
| `getUserMedia` after permission | 281–293 ms |
| Size | 154 479 B / 6.7 s and 237 938 B / 10.0 s → **≈ 235 KB per 10 s ≈ 1.4 MB per minute** |
| Share sheet | `navigator.share({ files })` worked (`canShare: true`); the upload itself needed a zip, because the chat tool rejects `.m4a` |

## OpenRouter (script output)

(a) 57 models list `audio` input; cheapest real-time ones `google/gemini-3.5-flash-lite` and
`google/gemini-2.5-flash-lite` (audio $0.30 / M tokens). `:batch`, `~…-latest`, `:free` and
`openrouter/*` entries are excluded as candidates.

(b) `POST /api/v1/audio/transcriptions` **exists** (empty form → 400 "Missing required file").
It accepts `openai/gpt-4o-mini-transcribe`, `openai/gpt-4o-transcribe`, `openai/whisper-1`, none of
which appear in `/models`; `google/gemini-2.5-flash-lite` and `mistralai/voxtral-small-24b-2507`
are rejected there ("does not exist").

The iPhone file (phrase 1, 10.0 s, 237 938 B), run 1:

```
PASS c google/gemini-3.5-flash-lite format=m4a: 1413 ms, prompt 271 (audio 251), completion 23, cost 0.0001388 — «Setz mich, zwei Packungen Quark und 500 g Hackfleisch auf die Einkaufsliste.»
PASS c google/gemini-3.5-flash-lite format=aac: 1398 ms, prompt 271 (audio 251), completion 23, cost 0.0001388 — «Setz mich zwei Packungen Quark und 500 g Hackfleisch auf die Einkaufliste.»
PASS c google/gemini-3.5-flash-lite format=mp4: 1067 ms, prompt 271 (audio 251), completion 23, cost 0.0001388 — «Setz mich zwei Packungen Quark und 500 Gramm Hackfleisch auf die Einkaufliste.»
PASS c google/gemini-2.5-flash-lite format=m4a: 1551 ms, prompt 344 (audio 323), completion 22, cost 0.0001078 — «Setz mich zwei Packungen Quark und 500 g Hackfleisch auf die Einkaufsliste.»
PASS c google/gemini-2.5-flash-lite format=aac: 1073 ms, prompt 344 (audio 323), completion 22, cost 0.0001078 — «Setz mich zwei Packungen Quark und 500 Gramm Hackfleisch auf die Einkaufsliste.»
PASS c google/gemini-2.5-flash-lite format=mp4: 1029 ms, prompt 344 (audio 323), completion 23, cost 0.0001082 — «Setz mich, zwei Packungen Quark und 500 Gramm Hackfleisch auf die Einkaufsliste.»
PASS d google/gemini-2.5-flash-lite format=mp4 data_collection=deny: 747 ms, prompt 344 (audio 323), completion 23, cost 0.0001082 — «Setz mich zwei Packungen Quark und 500 g Hackfleisch auf die Einkaufsliste.»
PASS f endpoint openai/gpt-4o-mini-transcribe: 834 ms, usage {"total_tokens":124,"input_tokens":100,"output_tokens":24,"cost":0.000245} — «Setz Milch, zwei Packungen Quark und 500 Gramm Hackfleisch auf die Einkaufsliste.»
PASS f endpoint openai/gpt-4o-transcribe: 888 ms, usage {"total_tokens":124,"input_tokens":100,"output_tokens":24,"cost":0.00049} — «Setz Milch, zwei Packungen Quark und 500 Gramm Hackfleisch auf die Einkaufsliste.»
PASS f endpoint openai/whisper-1: 1543 ms, usage {"seconds":11,"cost":0.0011} — «Setz Milch, 2 Packungen Quark und 500 Gramm Hackfleisch auf die Einkaufsliste.»
SKIP e wav control: ffmpeg not available in the runner
```

The script's PASS only means "non-empty text"; the reading is:

- **Gemini via `input_audio` loses the first article in all seven runs** („Setz *mich*" for
  „Setz *Milch*"). The `format` value makes no difference, and a WAV labelled `m4a` was accepted as
  well, so the field is evidently not checked strictly.
- **All three transcription-endpoint models are exact.** `gpt-4o-mini-transcribe` is the cheapest
  of them and the fastest (834 ms for 10 s of audio).
- `whisper-1` writes „2" instead of „zwei": also fine for the quantity parser (Slice 15).

### Silence (1 s of 16 kHz digital silence, generated in the runner)

| Model | Answer |
|---|---|
| `gpt-4o-mini-transcribe` (endpoint) | `""` — **empty** |
| `gpt-4o-transcribe` (endpoint) | „Kaliforniya'da" |
| `whisper-1` (endpoint) | „Untertitel der Amara.org-Community" (Whisper's known hallucination) |
| Gemini 3.5 / 2.5 flash-lite (`input_audio`) | invented sentences, e.g. „Ich mache dann erstmal eine Pause für eine halbe Stunde." |

This decides between the endpoint models: only `gpt-4o-mini-transcribe` turns silence into an empty
text, which maps straight onto the plan's `no-speech` → *Nichts verstanden* path. With the others, a
pocket-dial or a mic tap without speaking would put invented text into the field.

### Privacy routing

The endpoint reads a multipart `provider` field: `{"only":["no-such-provider"]}` is refused with a
404 routing error ("Providers serving openai/gpt-4o-mini-transcribe: openai"), and
`{"data_collection":"deny"}` is accepted, so OpenRouter counts its only provider (OpenAI) as not
collecting. A JSON body is rejected; the endpoint is multipart only.

## Calibrated values for path B

| Constant | Value | Why |
|---|---|---|
| `TRANSCRIBE_MODEL` | `"openai/gpt-4o-mini-transcribe"` | exact on the iPhone file, empty on silence, cheapest of the exact three |
| `MAX_AUDIO_BYTES` | `2 * 1024 * 1024` (keep the placeholder) | 60 s cap × ≈ 1.4 MB/min ≈ 1.43 MB, +40 % headroom, well under Vercel's 4.5 MB body limit (the audio goes up raw, not base64) |
| `TRANSCRIBE_TIMEOUT_MS` | `20_000` (keep) | 834 ms measured for 10 s; a full minute is expected well under 5 s |
| `ALLOWED_AUDIO_TYPES` | compare the MIME essence; `audio/mp4` is what iOS sends | iOS reports `audio/mp4; codecs=mp4a.40.2`; webm is also supported by iOS and by the endpoint's OpenAI backend |

Cost: $0.000245 for 10 s → **≈ $0.0015 per minute**, ≈ $0.0015 for a full 60 s session.

## Privacy note

- Web Speech on iOS may send audio to Apple's servers (it also worked once offline, so iOS can
  recognise on the device); path A is not chosen.
- Path B sends the recording to OpenRouter and on to OpenAI, with `data_collection: "deny"`. It is
  the only new data flow; the agent model still never receives audio (A7), only the corrected text
  the user sends.

## Limitations

- One recording of one phrase by one speaker; the silence sample is synthetic, not room noise.
  UAT should dictate phrases 2 and 3 and a silent tap through the real route.
- No `ffmpeg` in the runner, so the WAV control (e) was skipped. It was not needed: AAC/MP4 is
  accepted as is.
- The probe ran behind Vercel's deployment protection; production has none, so nothing there
  differs for the real app.
