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

/** Bounds one answer. Reasoning tokens count against it: a short German answer measured 237–397 tokens (docs/agent/slice-23-spike.md). */
export const MAX_OUTPUT_TOKENS = 4_000;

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

/** One model call may take this long before the provider counts as unreachable. */
export const LLM_TIMEOUT_MS = 30_000;

/**
 * After this much wall-clock time a turn starts no new model round (final review of Slice 23).
 *
 * Why: MAX_TOOL_ROUNDS × LLM_TIMEOUT_MS = 180 s, more than the route's maxDuration of 120 s. Without
 * a deadline a slow provider day lets the platform kill the function mid-turn: no answer, no log
 * line. A round started just before the deadline can still take a full call timeout plus its tools,
 * so 85 s + 30 s leaves 5 s of headroom under 120 s (pinned by loop.test.ts).
 */
export const TURN_DEADLINE_MS = 85_000;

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
/** Largest request body the agent route reads. */
export const MAX_REQUEST_BYTES = 512 * 1024;
/** Most chat bubbles the device keeps (separate from the model's history, see deviceStore). */
export const MAX_DISPLAY_MESSAGES = 200;

// ---------------------------------------------------------------------------
// Tool defaults
// ---------------------------------------------------------------------------

/** get_recent_completed_lists without a limit returns this many lists. */
export const RECENT_LISTS_DEFAULT = 5;
/** …and never more than this many (spec §3). */
export const RECENT_LISTS_MAX = 10;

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
