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
