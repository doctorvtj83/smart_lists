import { describe, expect, it } from "vitest";
import { logTurnUsage } from "./usageLog";

describe("logTurnUsage", () => {
  it("writes one JSON line with event agent_turn", () => {
    const lines: string[] = [];
    logTurnUsage(
      { projectId: "p1", outcome: "ok", rounds: 2, promptTokens: 300, completionTokens: 40, cachedTokens: 128, durationMs: 1234 },
      (line) => lines.push(line),
    );
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual({
      event: "agent_turn",
      projectId: "p1",
      outcome: "ok",
      rounds: 2,
      promptTokens: 300,
      completionTokens: 40,
      cachedTokens: 128,
      durationMs: 1234,
    });
  });
});
