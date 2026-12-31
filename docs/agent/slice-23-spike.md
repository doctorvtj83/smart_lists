# Slice 23 spike — the assistant's model against the real API

**Date:** 2026-12-31 · **Script:** `npx tsx scripts/agent-spike.ts` (re-run whenever `AGENT_MODEL`
in `src/lib/agent/config.ts` changes) · Answers the open points of the
[agent design](../superpowers/specs/2026-12-30-smart-lists-agent-design.md) §12.

## Model

`mistralai/mistral-5-nano` (owner's choice). OpenRouter lists it with a 1 048 576-token context,
262 144 max completion tokens, text + image input, `tools`, `parallel_tool_calls`, `reasoning` /
`reasoning_effort`. Price on 2026-12-31: $0.042 / M prompt tokens, $0.12 / M completion tokens,
$0.005 / M cached prompt tokens. Every request was served by the provider **Mistral**.

## Results (second run; all five PASS)

| Check | Result |
|---|---|
| (a) capabilities | context 1048576, input text+image, tools true, parallel_tool_calls true |
| (b) tool round trip | `get_time({})` called, then „Es ist **14:05 Uhr**." — note the **Markdown** (see below) |
| (c) caching | 2 450-token prompt, 4 identical calls: cached 1408, 0, 0, 1408 |
| (d) `provider.data_collection: "deny"` | accepted (HTTP 200), routed to Mistral |
| (e) German answer at `max_tokens` 4 000, reasoning `low` | 237–397 completion tokens for ~230 characters of answer |

## Findings

- **Tool calling and image input:** as listed. Image input is exercised in Slice 25's spike.
- **Caching is implicit and best-effort.** No `cache_control` markers are needed. An explicit
  `cache_control: { type: "ephemeral" }` block made no difference, and neither did a `session_id`.
  Across 9 repeated calls, roughly every other repeat hit, presumably on different backend replicas.
  A hit caches 1 408 of 2 450 prompt tokens, in blocks, and halves that call's cost ($0.000142 → $0.000071).
  Cache hits are reported as `usage.prompt_tokens_details.cached_tokens`, which is what the adapter
  reads. The design's cost lever 1 (stable prefix, append-only history) therefore still pays off, but
  only about half the time. At this price it does not matter much.
- **`data_collection`:** the parameter name is `provider.data_collection` with value `"deny"`, as the
  spec assumed.
- **Reasoning tokens are real.** With effort `low`, a 230-character answer cost 237–397 completion
  tokens, so most of them were reasoning. `MAX_OUTPUT_TOKENS = 4_000` leaves ample room. It stays.
- **Markdown:** without an instruction, the model formats with `**bold**` and lists. The system prompt
  (Task 7) has to say "plain text, no Markdown" explicitly, and UAT checks that it is followed.
- **Cost scale:** a 30 000-token prompt costs about $0.0013 per call. `HISTORY_TOKEN_BUDGET = 30_000`
  stays as the start value. It is a cost-and-latency choice, not a context limit. It is calibrated
  from the UAT usage logs.
- **`maxDuration = 120`** (agent route): Vercel functions with Fluid compute, the default for new
  projects, allow up to 300 s on Hobby and 800 s on Pro, so 120 s is within either plan. The
  project's actual plan was not inspected; the runner's Vercel CLI is read-only by rule.

## Config changes

None. `MAX_OUTPUT_TOKENS`, `HISTORY_TOKEN_BUDGET` and `AGENT_REASONING_EFFORT` keep their start
values; the comments in `config.ts` now cite this document.
