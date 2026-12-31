import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../llm/types";
import { assistant, assistantCalls, tool, toolTurn, user } from "./fixtures";
import { applyMarkers, formatMarker, splitTurns, trimHistory } from "./shape";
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
    expect(trimHistory(five, 30_000, 30_000)).toBe(five);
  });

  it("trimHistory drops the oldest half of the turns in one chunk", () => {
    const trimmed = trimHistory(five, 30_001, 30_000);
    // floor(5/2) = 2 turns dropped, turns 3..5 remain.
    expect(trimmed).toEqual([3, 4, 5].flatMap(toolTurn));
    expect(trimmed[0]).toEqual(user("Frage 3"));
  });

  it("trimHistory never drops the only turn", () => {
    const one = toolTurn(1);
    expect(trimHistory(one, 99_999, 10)).toEqual(one);
  });

  it("drops one of two turns", () => {
    expect(trimHistory([1, 2].flatMap(toolTurn), 99_999, 10)).toEqual(toolTurn(2));
  });

  it("trimHistory never separates a tool call from its results", () => {
    for (let n = 1; n <= 6; n++) {
      const history = Array.from({ length: n }, (_, i) => toolTurn(i + 1)).flat();
      const trimmed = trimHistory(history, 99_999, 10);
      expect(() => parseTurnRequest({ history: trimmed, message: { text: "y" } })).not.toThrow();
    }
  });
});
