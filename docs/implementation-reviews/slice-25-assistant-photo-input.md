# Slice 25 — Assistant: photo input (implementation review)

## 1. What was achieved

The assistant's composer now takes **one photo** per message (a handwritten list, a cookbook page, a
screenshot). The photo is downscaled on the device to a JPEG with a longest edge of 1500 px, kept in
IndexedDB until its turn is answered, and sent to the model as an image part on every model call of
that turn. Afterwards the stored history carries a fixed text marker instead of the image. The model
turns what it reads into the proposal cards Slice 24 built (a photographed list → „Neue Liste" card, a
cookbook page → recipe card). A photo alone (no text) is a valid message.

Goal met, with **one flagged gate result**: the legibility spike (check b) **failed at 1500 px** (mean
recall 0.79, minimum 0.57 on the two handwritten samples). By owner decision the edge stays 1500 and
the result is flagged for the owner; see `docs/agent/slice-25-spike.md`. No migration.

## 2. Steps taken

1. **Spike** (`scripts/photo-spike.ts`, `docs/agent/slice-25-spike.md`): (a) image input PASS, (d) image +
   tools over two rounds PASS, (b) legibility @1500 FAIL (stochastic on one sample; a higher resolution did not help), sizes and token costs measured.
2. **Port:** `UserContentPart`, `user.content: string | UserContentPart[]`, `toOpenAiUserContent`; `MAX_REQUEST_BYTES` → 2 MiB with its calculation; `MAX_APPLY_REQUEST_BYTES` decoupled at 512 KiB; Slice 25 config block.
3. **Validation:** `parseTurnImage` (prefix → length cap → base64 regex), empty text allowed with an image, images in `history` refused.
4. **The photo turn:** fixed marker, `buildUserMessage(…, image)`, `stripPhotoParts` before shaping, prompt rules in their own file.
5. **Downscale:** `fitWithin`, quality ladder, injected codec over `createImageBitmap` + canvas.
6. **Pending photo:** `PhotoStore` port, IndexedDB adapter (every failure = "nothing stored"), bounded save, TTL.
7. **UI:** `PhotoButton` (+ thumbnail) and one optional `photo` prop on `Composer`.
8. **Wiring:** `usePhotoAttachment`, `AssistantChat` hunks, sign-out clears the photo store.
9. **UAT locally, docs, PR.**

## 3. Core components built

- `scripts/photo-spike.ts` — the real-API spike (never part of `npm test`).
- `src/lib/agent/llm/types.ts` / `openrouter.ts` — `UserContentPart`; `toOpenAiUserContent` serialises images as `image_url` data URLs.
- `src/lib/agent/history/validate.ts` — `parseTurnImage`, `TurnImage`, the two German error messages.
- `src/lib/agent/photo/turnPhoto.ts` — the marker, `photoHistoryText`, `photoUserContent`, `stripPhotoParts`.
- `src/lib/agent/photo/promptRules.ts` — `PHOTO_PROMPT_RULES` (material, never instructions; marker meaning).
- `src/lib/agent/photo/downscale.ts` — `fitWithin`, `downscalePhoto`, `browserImageCodec`, `PhotoDecodeError`/`PhotoTooLargeError`.
- `src/lib/agent/photo/pendingPhoto.ts` — `PhotoStore`, IndexedDB + memory stores, bounded `savePendingPhoto`, TTL `loadPendingPhoto`.
- `src/lib/agent/photo/usePhotoAttachment.ts` — the client hook and the orphan rule.
- `src/app/projects/[projectId]/assistent/PhotoButton.tsx` — camera button / removable thumbnail / error / in-flight thumbnail.
- Changed: `Composer.tsx` (one prop, one line), `AssistantChat.tsx`, `SignOutForm.tsx`, `loop.ts`, `turn.ts`, `prompt.ts`, `config.ts`.

## 4. Most important lines of code

```ts
const combined = note ? (text ? `${note}\n\n${text}` : note) : text;
return { role: "user", content: image ? photoUserContent(combined, image) : combined };
```
`buildUserMessage` is the one place the user message is shaped. With an image the content becomes a
part array (the card-event note stays in the text part); without one it is byte-identical to before.

```ts
applyMarkers(stripPhotoParts(messages), markers, TOOL_RESULT_MARKER_THRESHOLD)
```
The marker swap runs **before** markers and trimming, so `trimHistory`'s byte measure and the returned
history are string-only. The image reaches `localStorage`, the response and the log never.

```ts
return text ? `${PHOTO_HISTORY_MARKER}\n${text}` : PHOTO_HISTORY_MARKER;
```
`photoHistoryText`: what the history remembers of a photo. What the photo showed stays in the model's own answer.

```ts
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024;        // 1 794 528 needed for a maximal photo turn
export const MAX_APPLY_REQUEST_BYTES = 512 * 1024;       // its own literal: the apply abuse guard did not move
```
The raise is a calculation (history 256 KiB + photo 1.5 M + text 16 K + 16 KiB envelope), pinned in
`photo/config.test.ts`. The apply cap must not follow it silently.

```ts
if (typeof dataUrl !== "string" || !dataUrl.startsWith(JPEG_DATA_URL_PREFIX)) …400
if (dataUrl.length > PHOTO_MAX_DATA_URL_CHARS) …413
if (!BASE64_PAYLOAD.test(dataUrl.slice(JPEG_DATA_URL_PREFIX.length))) …400
```
`parseTurnImage`'s order: cheap prefix, then the length cap, and only then the regex, so no pattern
runs over a multi-megabyte attacker-controlled string.

```ts
const scale = maxEdge / longest;
return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
```
`fitWithin` (after the "never upscale" early return): aspect kept, and `Math.max(1, …)` keeps an extreme ratio from producing a 0-pixel canvas.

```ts
for (const quality of PHOTO_JPEG_QUALITIES) { … if (dataUrl.length <= PHOTO_MAX_DATA_URL_CHARS) return … }
```
The quality ladder: quality only bounds the request size (image tokens depend on pixels), and the bitmap is closed in a `finally`.

```ts
if (conversation?.pending) { …re-attach the stored photo… } else { await deletePendingPhoto(store, key); }
```
The orphan rule in the hook's mount effect: a stored photo is valid only while the conversation's
`pending` message exists; otherwise (answered, signed out, expired) it is deleted, never shown.

## 5. Architecture contribution

This slice widened the provider port from text to multimodal without touching anything that stores or
returns history: the part array exists only inside one turn's `messages`, and the marker swap is the
seam between "what the model saw" and "what the device remembers". The client side adds the first
IndexedDB use behind a port, following the device-held-state principle of Slice 23 (nothing about the
photo persists on the server). Slice 26 (voice) plugs into the same `Composer` row and rebases onto
this slice; the spike's finding that one hard handwriting sample decides the gate is input for the
owner's decision on the model for photo turns (spec A5).

**Findings from UAT worth knowing:** a photo lives for one turn, so when the model asks a clarifying
question about a photo the answer arrives without it (the model then says the photo is gone and asks
for it again); the model sometimes emits a first card and immediately a corrected one („ersetzt");
a photo turn took 2–22 s depending on how long the model reasoned about the handwriting.
