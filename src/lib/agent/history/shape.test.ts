import { HISTORY_TOKEN_BUDGET, HISTORY_TRIM_BYTES, HISTORY_TRIM_MESSAGES, MAX_HISTORY_MESSAGES, MAX_REQUEST_BYTES, MAX_USER_MESSAGE_CHARS } from "../config";
import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../llm/types";
import { assistant, assistantCalls, tool, toolTurn, user } from "./fixtures";
import { applyMarkers, formatMarker, historyBytes, splitTurns, trimHistory } from "./shape";
import { parseTurnRequest } from "./validate";

describe("splitTurns", () => {
  it("starts a new turn at each user message", () => {
    const turns = splitTurns([...toolTurn(1), user("b"), assistant("B")]);
    expect(turns).toHaveLength(2);
    expect(turns[0]).toHaveLength(4);
    expect(turns[1]).toEqual([user("b"), assistant("B")]);
  });

  it("returns no turns for an empty history", () => {
    expect(splitTurns([])).toEqual([]);
  });
});

describe("formatMarker", () => {
  it("names the tool and invites a fresh call", () => {
    expect(formatMarker("get_catalog", "Katalog gelesen (3 Artikel)")).toBe(
      "[get_catalog: Katalog gelesen (3 Artikel) — bei Bedarf erneut abrufen]",
    );
  });
});

describe("applyMarkers", () => {
  it("markers replace only listed tool results above the threshold", () => {
    const long = "x".repeat(50);
    const messages: ChatMessage[] = [
      user("a"),
      assistantCalls("c1", "c2", "c3"),
      tool("c1", long),
      tool("c2", "short"),
      tool("c3", long),
      assistant("ok"),
    ];
    const marker = formatMarker("get_catalog", "Katalog gelesen (3 Artikel)");
    const markers = new Map([["c1", marker], ["c2", formatMarker("get_catalog", "x")]]);
    const result = applyMarkers(messages, markers, 10);
    expect(result[2]).toEqual(tool("c1", marker));
    expect(result[3]).toEqual(tool("c2", "short"));
    expect(result[4]).toEqual(tool("c3", long));
    expect(result.filter((_, i) => i !== 2)).toEqual(messages.filter((_, i) => i !== 2));
  });

  it("does not mutate its input", () => {
    const messages = [user("a"), assistantCalls("c1"), tool("c1", "x".repeat(50))];
    applyMarkers(messages, new Map([["c1", "[m]"]]), 10);
    expect(messages[2]).toEqual(tool("c1", "x".repeat(50)));
  });
});

describe("trimHistory", () => {
  const five = [1, 2, 3, 4, 5].flatMap(toolTurn);

  it("trimHistory leaves the history untouched at or under budget", () => {
    // The same reference: under budget nothing changes, so the cached prefix stays byte-identical.
    expect(trimHistory(five, 30_000, { tokenBudget: 30_000, maxMessages: 1e9, maxBytes: 1e9 })).toBe(five);
  });

  it("trimHistory drops the oldest half of the turns in one chunk", () => {
    const trimmed = trimHistory(five, 30_001, { tokenBudget: 30_000, maxMessages: 1e9, maxBytes: 1e9 });
    // floor(5/2) = 2 turns dropped, turns 3..5 remain.
    expect(trimmed).toEqual([3, 4, 5].flatMap(toolTurn));
    expect(trimmed[0]).toEqual(user("Frage 3"));
  });

  it("trimHistory never drops the only turn", () => {
    const one = toolTurn(1);
    expect(trimHistory(one, 99_999, { tokenBudget: 10, maxMessages: 1e9, maxBytes: 1e9 })).toEqual(one);
  });

  it("drops one of two turns", () => {
    expect(trimHistory([1, 2].flatMap(toolTurn), 99_999, { tokenBudget: 10, maxMessages: 1e9, maxBytes: 1e9 })).toEqual(toolTurn(2));
  });

  it("trimHistory never separates a tool call from its results", () => {
    for (let n = 1; n <= 6; n++) {
      const history = Array.from({ length: n }, (_, i) => toolTurn(i + 1)).flat();
      const trimmed = trimHistory(history, 99_999, { tokenBudget: 10, maxMessages: 1e9, maxBytes: 1e9 });
      expect(() => parseTurnRequest({ history: trimmed, message: { text: "y" } })).not.toThrow();
    }
  });
});

// Size caps supplement token accounting so every returned multi-turn history can be sent again.
describe("history size limits", () => {
  const generous = { tokenBudget: 1e9, maxMessages: 1e9, maxBytes: 1e9 };

  it("trims by message count even when tokens are under budget", () => {
    const history = Array.from({ length: 60 }, (_, i) => toolTurn(i)).flat();
    const result = trimHistory(history, 10, { ...generous, maxMessages: 200 });
    expect(result.length).toBeLessThanOrEqual(200);
    expect(result[0].role).toBe("user");
    expect(result.slice(-4)).toEqual(toolTurn(59));
  });

  it("trims by bytes", () => {
    const history = Array.from({ length: 10 }, () => [user("x"), assistant("ä".repeat(30_000))]).flat();
    expect(historyBytes(trimHistory(history, 10, { ...generous, maxBytes: 100_000 }))).toBeLessThanOrEqual(100_000);
    expect(historyBytes([assistant("ä")])).toBe(new TextEncoder().encode(JSON.stringify([assistant("ä")])).length);
  });

  it("estimates from bytes when the provider reported no usage", () => {
    const history = Array.from({ length: 10 }, () => [user("x"), assistant("x".repeat(20_000))]).flat();
    const limits = { ...generous, tokenBudget: 30_000 };
    expect(trimHistory(history, 0, limits).length).toBeLessThan(history.length);
    expect(trimHistory(history, 10, limits)).toBe(history);
  });

  it("returns the same array when within every limit", () => {
    const history = toolTurn(1);
    expect(trimHistory(history, 10, generous)).toBe(history);
  });

  it("keeps a single oversized turn rather than returning nothing", () => {
    const history = toolTurn(1);
    expect(trimHistory(history, 0, { tokenBudget: 1, maxMessages: 1, maxBytes: 1 })).toEqual(history);
  });

  it("always returns a history that parseTurnRequest accepts", () => {
    const history = Array.from({ length: Math.ceil((MAX_HISTORY_MESSAGES + 50) / 4) }, (_, i) => [
      ...toolTurn(i).slice(0, 3), assistant("x".repeat(10_000)),
    ]).flat();
    const result = trimHistory(history, 0, { tokenBudget: HISTORY_TOKEN_BUDGET, maxMessages: HISTORY_TRIM_MESSAGES, maxBytes: HISTORY_TRIM_BYTES });
    expect(() => parseTurnRequest({ history: result, message: { text: "x".repeat(MAX_USER_MESSAGE_CHARS) } })).not.toThrow();
    expect(historyBytes(result) + MAX_USER_MESSAGE_CHARS * 4).toBeLessThan(MAX_REQUEST_BYTES);
  });
});
