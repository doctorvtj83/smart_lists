# Slice 25 spike — photo input against the real API

**Date:** 2027-01-01 · **Script:** `npx tsx scripts/photo-spike.ts ~/spike-photos` · Answers spec §6.4
and §11 row 25: can `AGENT_MODEL` (`mistralai/mistral-5-nano`, reasoning `low`, `max_tokens` 10 000)
read a photo at `IMAGE_MAX_EDGE_PX = 1500`, what does a photo cost, and how big is the data URL?

## Gate: (b) failed at 1500 — the owner decides the next step

Owner decision 2027-01-01 (plan, Open decision 4): `IMAGE_MAX_EDGE_PX` stays **1500** no matter what;
the implementation continued and the failure is flagged in the PR description and the final report.

| Edge | handwritten-1 recall | handwritten-2 recall | mean | min | verdict |
|---|---|---|---|---|---|
| 1024 | 1.00 (5/5) | 0.43 (3/7) | 0.71 | 0.43 | FAIL (informational) |
| **1500** | 1.00 (5/5) | 0.57 (4/7) | **0.79** | **0.57** | **FAIL** (needs mean ≥ 0.90, min ≥ 0.80) |
| 2048 | 1.00 (5/5) | 0.29 (2/7) | 0.64 | 0.29 | FAIL (informational) |

**Reading the result honestly.** The failure sits entirely on `handwritten-2`, and a higher
resolution did **not** help (2048 was worse than 1500), so the edge is not what limits it:

- The model is **non-deterministic** on that sample. Two extra runs at 1500 (console only, not in the
  script's table): one read all seven items (it wrote „Zwiebel" where the best-effort `.txt` says
  „Zwiebeln", which the substring check counts as a miss — a stem mismatch, not a reading error, so
  that run scores 6/7 by the script although it read 7/7); the other garbled four items and spent
  4 614 completion tokens (13–17 s in the script's runs) on reasoning. The script's runs of the same
  sample also differ in completion tokens (4 347, 3 627, 450), i.e. how long the model "struggles".
- `handwritten-1` (a packing list) was read perfectly at all three edges.
- Only two handwritten samples exist, and the expectations are best-effort by the planning agent, not
  owner-verified. The statistical power of the gate is therefore low: one hard sample decides it.
- What the owner may want to decide: keep 1500 and accept that hard handwriting is read unreliably
  (the assistant names what it cannot read, and the user sees every card before applying it), try a
  stronger model for photo turns (A5: a reviewed decision), or a retry/„nochmal lesen" affordance.

## Model

`mistralai/mistral-5-nano`, still listing `text+image` input on 2027-01-01. Prices as measured in
the Slice 23 spike: $0.042 / M prompt tokens, $0.12 / M completion tokens.

## Samples

All four live **outside the repo** (`~/spike-photos`, household handwriting); expected lists were
written best-effort by the planning agent, one item per line, no quantities.

| Sample | Kind | Size | Gated |
|---|---|---|---|
| `handwritten-1.jpg` | handwritten list (5 items), converted from HEIC | 3024 × 4032 | yes |
| `handwritten-2.jpg` | handwritten list (7 items), converted from HEIC | 3024 × 4032 | yes |
| `recipe-lasagne.png` | iPhone screenshot of an ingredient list (10 items) | 1179 × 2556 | no |
| `recipe-rosmarinkartoffeln.png` | iPhone screenshot of an ingredient list (8 items) | 1179 × 2556 | no |

Limitations: only 2 handwritten lists (the plan wanted ≥ 3 writers/pens/lights), no real cookbook
photo, no whiteboard, expectations not owner-verified. `sharp`'s prebuilt libvips cannot decode HEIC,
so the samples were converted beforehand; the real app decodes on the device in the browser, where
iOS Safari usually delivers a JPEG for `accept="image/*"` (UAT item (g), the owner's).

## Results

| Check | Result |
|---|---|
| (a) image input | PASS — `text+image` |
| (b) legibility @1500 | **FAIL** — see the gate section above |
| (b) screenshots @1024 / 1500 / 2048 (not gated) | recall 1.00 on both recipe screenshots at every edge |
| (c) image tokens @1500 | handwritten (3024 × 4032 → 1125 × 1500): **2 268** image tokens; recipe screenshot (692 × 1500): **1 404**. Text-only baseline 39 prompt tokens |
| (c) cost per photo turn @1500 | $0.000081 – $0.000116 when the answer is short; **$0.000532** for the one run that reasoned 3 627 tokens |
| (d) image + tools, two rounds | PASS — round 1 `search_catalog({"query": "2 Paar Socken"})`; with the image sent again, round 2 answered in text (2 463 prompt tokens) |
| (e) largest data URL @1500 | q0.8: **189 279** chars · q0.65: 111 331 · q0.5: 76 991 |

Latency (script runs, 1500): 1.4 – 1.7 s for a clean read, 12.6 s for the struggling one.
Image tokens are independent of JPEG quality, so the quality ladder only bounds request size.

## Findings

- Sending the image again in the tool round is accepted (d), so `runTurn` may resend it on every call.
- A photo costs ~1 400 – 2 300 prompt tokens, about a twentieth of a cent at most on its own; the
  cost risk is the model's reasoning on an illegible photo, which `MAX_OUTPUT_TOKENS` already caps.
- 1500 px is **not** the limiting factor for handwriting on this model (2048 was worse); the recipe
  screenshots (printed text) are read perfectly even at 1024.

## Config values

- `PHOTO_JPEG_QUALITIES = [0.8, 0.65, 0.5]` — unchanged start values; the ladder's first rung is the
  one measured here.
- `PHOTO_MAX_DATA_URL_CHARS = 1_500_000` — unchanged start value. The plan's minimum is the largest
  data URL at 0.8 rounded up to 100 000, i.e. 200 000; that is the lower bound, not the choice. The
  two clean samples are ~190 000, but a noisy, detailed photo (whiteboard, crumpled paper) at 1500 px
  can be several times larger, and a cap at 200 000 would push those down the ladder or reject them
  for a reason the user cannot influence. The cap is a transport/abuse bound (tokens do not depend on
  it), and `MAX_REQUEST_BYTES = 2 MiB` is sized for 1 500 000 (Task 2).

## Gate decision

(a) PASS, (d) PASS → not a hard stop. (b) FAIL at 1500 → continue with `IMAGE_MAX_EDGE_PX = 1500`
unchanged, flagged for the owner.
