/**
 * Every limit and model setting of the assistant, in one file (spec decision A13).
 *
 * Why one file: the start values are placeholders to be calibrated from measured usage (spec §6.4),
 * so whoever tunes them must find them all in one place, with the reason for each value next to it.
 */

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/**
 * The OpenRouter model id (owner's choice, 2026-12-31; spec §2.2).
 *
 * Deliberately a CODE constant, not an environment variable: the system prompt, MAX_OUTPUT_TOKENS,
 * HISTORY_TOKEN_BUDGET and AGENT_REASONING_EFFORT below are calibrated for this one model. Changing
 * the model is therefore a reviewed one-line change that travels together with those values. An env
 * var in Vercel would need a redeploy anyway and could silently break the calibration.
 */
export const AGENT_MODEL = "mistralai/mistral-5-nano";

/** OpenRouter's unified reasoning setting. Confirmed in the spike (docs/agent/slice-23-spike.md). */
export const AGENT_REASONING_EFFORT: "low" | "medium" | "high" = "low";

// ---------------------------------------------------------------------------
// Loop and cost limits (spec §6.4)
// ---------------------------------------------------------------------------

/** Model calls per turn. A typical turn needs 2–3; the rest is headroom against tool loops. */
export const MAX_TOOL_ROUNDS = 6;

/**
 * Bounds one answer. Reasoning tokens count against it, and for this model reasoning is mandatory
 * (it cannot be switched off, and `effort`/a reasoning budget are ignored).
 *
 * A short German answer measured 237–397 tokens, but a whole-catalog review (311 articles, owner
 * UAT 2027-01-01) needed up to ~8 500: at the first value, 4 000, seven of eight runs were cut
 * before writing a single word of the answer. 10 000 leaves headroom above that; together with the
 * short-reasoning rule in prompt.ts such a review measured 2 600–4 000 tokens
 * (docs/agent/slice-23-spike.md, "Output budget"). Cost of a full budget: ~$0.003.
 */
export const MAX_OUTPUT_TOKENS = 10_000;

/**
 * When the measured prompt tokens of a turn's last call exceed this, the oldest turns are dropped
 * in a chunk (spec §6.3). Replaces a fixed turn count. A cost choice (~$0.0013 per call at this size), not a context limit; calibrate from UAT logs (docs/agent/slice-23-spike.md).
 */
export const HISTORY_TOKEN_BUDGET = 30_000;

/**
 * Above this many CHARACTERS of JSON, a tool result is replaced by a short marker at the end of the
 * turn (spec §6.2 lever 2). Characters rather than tokens: deterministic and needs no tokenizer.
 */
export const TOOL_RESULT_MARKER_THRESHOLD = 2_000;

/**
 * One model call may take this long before the provider counts as unreachable.
 *
 * Sized from MAX_OUTPUT_TOKENS: the measured throughput was 180–300 tokens/s, so 50 s lets one call
 * write the full 10 000-token budget at 200 tokens/s (pinned by config.test.ts). Shorter, and a long
 * but healthy answer would surface as „nicht erreichbar".
 */
export const LLM_TIMEOUT_MS = 50_000;

/**
 * After this much wall-clock time a turn starts no new model round (final review of Slice 23).
 *
 * Why: MAX_TOOL_ROUNDS × LLM_TIMEOUT_MS = 180 s, more than the route's maxDuration of 120 s. Without
 * a deadline a slow provider day lets the platform kill the function mid-turn: no answer, no log
 * line. A round started just before the deadline can still take a full call timeout plus its tools,
 * so 60 s + 50 s leaves 10 s of headroom under 120 s (pinned by loop.test.ts).
 */
export const TURN_DEADLINE_MS = 60_000;

/** Longest image edge after on-device downscaling (Slice 25). Fixed by the spec. */
export const IMAGE_MAX_EDGE_PX = 1500;

/** The device forgets a conversation after this long without activity (decision A4). */
export const HISTORY_TTL_HOURS = 12;

// ---------------------------------------------------------------------------
// Request caps — the device's history is untrusted input
// ---------------------------------------------------------------------------

/** Longest user message. The composer enforces it too; the server is the gate. */
export const MAX_USER_MESSAGE_CHARS = 4_000;
/** Most messages a device history may carry. Trimming keeps real histories far below this. */
export const MAX_HISTORY_MESSAGES = 300;
/** Longest content of a single history message. */
export const MAX_HISTORY_CONTENT_CHARS = 50_000;
/**
 * Largest request body the agent route reads.
 *
 * Raised from 512 KiB to 2 MiB in Slice 25 (photo input, contract Amendment 1.3). The budget: a
 * trimmed history <= HISTORY_TRIM_BYTES (256 KiB) + the photo <= PHOTO_MAX_DATA_URL_CHARS bytes (a
 * data URL is ASCII) + the text <= MAX_USER_MESSAGE_CHARS * 4 bytes (the factor Slice 24's
 * invariant uses) + 16 KiB for the JSON envelope and up to MAX_CARD_EVENTS card events
 * = 262 144 + 1 500 000 + 16 000 + 16 384 = 1 794 528 < 2 097 152. The remaining ~300 KB is headroom
 * for a history that trimHistory kept above its byte budget (it never drops the last turn).
 *
 * It is the cap of BOTH checks that read it: the route's early `contentLengthExceeds(request,
 * MAX_REQUEST_BYTES)` and handleAgentTurn's `Buffer.byteLength(rawBody)` check. It stays below
 * Vercel's 4.5 MB function request-body limit and the 10 MB default of Next's
 * `proxyClientMaxBodySize` (relevant because src/proxy.ts's matcher covers /api/projects/…).
 * A literal, not an expression: it is declared above the Slice 24/25 blocks, and a module-level
 * const cannot reference a later one. Pinned by photo/config.test.ts.
 */
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
/** Most chat bubbles the device keeps (separate from the model's history, see deviceStore). */
export const MAX_DISPLAY_MESSAGES = 200;

// ---------------------------------------------------------------------------
// Tool defaults
// ---------------------------------------------------------------------------

/** get_recent_completed_lists without a limit returns this many lists. */
export const RECENT_LISTS_DEFAULT = 5;
/** …and never more than this many (spec §3). */
export const RECENT_LISTS_MAX = 10;

// --- Slice 24: proposals, apply, history size ---

/** Below MAX_HISTORY_MESSAGES so a trimmed history leaves room for the next turn. */
export const HISTORY_TRIM_MESSAGES = 200;
/** Below the request cap so history plus one maximal UTF-8 user message fits the next request. */
export const HISTORY_TRIM_BYTES = 256 * 1024;
/**
 * A proposal card carries at most this many entries/lines (keeps the card and the apply body small).
 * Owner decision 2027-01-01: raised from 50 to 100. One constant for BOTH the tool side
 * (parseLineInputs) and the apply side (parseApply reuses parseLineInputs).
 */
export const MAX_PROPOSAL_LINES = 100;
/**
 * A new-list card attaches at most this many recipes. One constant for BOTH the propose_new_list
 * tool and the apply-body parser, so valid tool output can never become an unapplicable card.
 */
export const MAX_PROPOSAL_RECIPES = 50;
/**
 * The apply route accepts a catalog card with at most this many changes. Deliberately larger than
 * MAX_CATALOG_CHANGES_PER_CARD: cards created before the per-card cap was lowered (and any card the
 * UI could legitimately have carried) must stay applicable.
 */
export const MAX_CATALOG_CHANGES = 20;
/**
 * propose_catalog_changes accepts at most this many changes per call (owner UAT 2027-01-01: ~20
 * merges in one call exhausted MAX_OUTPUT_TOKENS, reasoning tokens included). Enforced server-side
 * in argument parsing; the model works through a long list in batches of this size.
 */
export const MAX_CATALOG_CHANGES_PER_CARD = 5;
/** A turn request reports at most this many card outcomes (cardEvents); more is a tampered body. */
export const MAX_CARD_EVENTS = 20;
/** Longest card title kept in a card-event note (the title is user-visible text echoed to the model). */
export const MAX_CARD_EVENT_TITLE_CHARS = 120;
/**
 * The apply route refuses a body above this many bytes (413). This is ONLY an abuse guard (memory),
 * not a content rule: the real limits are the field and line caps in parseApply, and the byte cap
 * must never be the one that rejects a legal card. Worst legal 100-line card with 50 recipe refs,
 * measured: ~59 KB as ASCII, ~139 KB with CJK text (3 bytes per character), ~259 KB when the text
 * is JSON-escaped control characters (6 bytes per character). All fit below 512 KiB. Its own
 * literal since Slice 25: it was the same value as MAX_REQUEST_BYTES, which Slice 25 raised to 2 MiB
 * for photos; an apply body never carries a photo, so the abuse guard stays at 512 KiB. A realistic
 * 100-line card is ~15 KiB.
 */
export const MAX_APPLY_REQUEST_BYTES = 512 * 1024;

// --- Slice 25: photo input ---

/**
 * The JPEG quality ladder of the on-device downscaler (tried in order until the data URL fits
 * PHOTO_MAX_DATA_URL_CHARS). 0.8 is the rung the spike measured (docs/agent/slice-25-spike.md).
 * Image tokens do not depend on quality, so the ladder only bounds the request size.
 */
export const PHOTO_JPEG_QUALITIES: readonly number[] = [0.8, 0.65, 0.5];
/**
 * Longest accepted photo data URL, in characters (= bytes, it is ASCII). Enforced by the device
 * (after the ladder) and by the server (`Foto zu groß`, 413). Spike: the two clean samples are
 * ~190 000 chars at 1500 px / q0.8; the cap leaves room for a noisy photo several times larger.
 * MAX_REQUEST_BYTES above is sized for exactly this value.
 */
export const PHOTO_MAX_DATA_URL_CHARS = 1_500_000;

// --- Slice 26: voice input ---

/**
 * The language the speech is transcribed in (decision A12). The product is German, and naming the
 * language up front avoids the recogniser guessing wrong on short phrases like article names.
 */
export const VOICE_LANG = "de-DE";
/**
 * A recording stops by itself after this long (open decision 4). Bounds the audio size (a minute is
 * well below the upload limit) and protects against a mic left open by accident.
 */
export const VOICE_MAX_RECORDING_MS = 60_000;

// Path B (server transcription, Task 3B-1). Values calibrated in docs/agent/slice-26-spike.md.

/**
 * The OpenRouter model that turns a recording into text (open decision 2). A code constant, like
 * AGENT_MODEL, not an env var. Spike ("Calibrated values for path B"): transcribes the German test
 * phrases exactly, answers "" on silence, costs about $0.0015 per minute of audio.
 */
export const TRANSCRIBE_MODEL = "openai/gpt-4o-mini-transcribe";
/**
 * Largest recording the transcribe route accepts. Spike: iOS records AAC/MP4 at about 1.4 MB per
 * minute, so a VOICE_MAX_RECORDING_MS session is about 1.43 MB. Stays under Vercel's 4.5 MB request
 * body limit, and is independent of MAX_REQUEST_BYTES (which Slice 25 sized for photos).
 */
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
/**
 * How long the route waits for OpenRouter before giving up (-> 502). Below the route's
 * `maxDuration = 30` (a literal there, because Next reads it statically) so our error beats the
 * platform's timeout.
 */
export const TRANSCRIBE_TIMEOUT_MS = 20_000;

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

/** What the OpenRouter adapter needs to be built. */
export interface AgentEnv {
  apiKey: string;
  model: string;
}

/**
 * Reads the assistant's configuration, or null when the assistant is not available.
 *
 * The API key is the ONLY switch (spec §2.2): without it the nav entry is hidden and the route
 * answers 404, so a preview deployment without a key shows no broken screen. The env is injectable
 * so tests do not have to mutate process.env.
 */
export function readAgentEnv(
  env: Record<string, string | undefined> = process.env,
): AgentEnv | null {
  // Trim: a value pasted into Vercel or 1Password easily picks up a trailing newline, and a
  // whitespace-only key would otherwise "enable" a feature that then fails on every call.
  const apiKey = env.OPENROUTER_APP_API_KEY?.trim();
  if (!apiKey) return null;
  return { apiKey, model: AGENT_MODEL };
}

/** Whether the assistant is available. Used by the layout (nav entry) and the page (404). */
export function isAgentConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return readAgentEnv(env) !== null;
}
