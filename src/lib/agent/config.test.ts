import { HISTORY_TRIM_MESSAGES, HISTORY_TRIM_BYTES, MAX_HISTORY_MESSAGES, MAX_USER_MESSAGE_CHARS, MAX_REQUEST_BYTES, PHOTO_MAX_DATA_URL_CHARS } from "./config";
import { describe, expect, it } from "vitest";
import {
  HISTORY_TTL_HOURS,
  IMAGE_MAX_EDGE_PX,
  MAX_TOOL_ROUNDS,
  isAgentConfigured,
  readAgentEnv,
} from "./config";

describe("readAgentEnv", () => {
  it("returns the key and the code-constant model", () => {
    expect(readAgentEnv({ OPENROUTER_APP_API_KEY: "k" })).toEqual({
      apiKey: "k",
      model: "mistralai/mistral-5-nano",
    });
    expect(isAgentConfigured({ OPENROUTER_APP_API_KEY: "k" })).toBe(true);
  });

  it("is null when the key is missing or blank", () => {
    for (const env of [{}, { OPENROUTER_APP_API_KEY: "" }, { OPENROUTER_APP_API_KEY: " \n" }]) {
      expect(readAgentEnv(env)).toBeNull();
      expect(isAgentConfigured(env)).toBe(false);
    }
  });

  it("trims the key and ignores an AGENT_MODEL env var", () => {
    // The model is a reviewed code constant (spec §2.2): an env var must not be able to swap it.
    expect(readAgentEnv({ OPENROUTER_APP_API_KEY: " k ", AGENT_MODEL: "other/model" })).toEqual({
      apiKey: "k",
      model: "mistralai/mistral-5-nano",
    });
  });
});

it("pins the spec's fixed start values", () => {
  expect([MAX_TOOL_ROUNDS, IMAGE_MAX_EDGE_PX, HISTORY_TTL_HOURS]).toEqual([6, 1500, 12]);
});

// Owner UAT 2027-01-01 (docs/agent/slice-23-spike.md, "Output budget"): a whole-catalog review needs
// up to ~8 500 completion tokens, because this model's reasoning is mandatory and counts against
// max_tokens. The measured throughput was 180–300 tokens/s, so one call must be allowed enough time
// to write the full budget at 200 tokens/s, or a long answer turns into „nicht erreichbar".
it("gives one call room for a whole-catalog review, and the time to write it", async () => {
  const { MAX_OUTPUT_TOKENS, LLM_TIMEOUT_MS } = await import("./config");
  expect(MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(10_000);
  expect(MAX_OUTPUT_TOKENS / (LLM_TIMEOUT_MS / 1000)).toBeLessThanOrEqual(200);
});

// Leave room for the next maximal user message rather than returning an unsendable conversation.
it("keeps trimmed histories inside the request caps", () => {
  expect(HISTORY_TRIM_MESSAGES).toBeLessThan(MAX_HISTORY_MESSAGES);
  // Slice 25: a trimmed history plus a maximal text plus a maximal photo must fit the next request,
  // so a later change to any one of these constants cannot silently make photo turns return 413.
  expect(HISTORY_TRIM_BYTES + MAX_USER_MESSAGE_CHARS * 4 + PHOTO_MAX_DATA_URL_CHARS + 16 * 1024).toBeLessThan(
    MAX_REQUEST_BYTES,
  );
});
