import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { MAX_HISTORY_CONTENT_CHARS, MAX_USER_MESSAGE_CHARS } from "../config";
import { assistant, assistantCalls, tool, toolTurn, user } from "./fixtures";
import { INVALID_HISTORY_MESSAGE, parseTurnRequest } from "./validate";

/** Asserts the call throws an ApiError(400) with exactly this message. */
function expect400(fn: () => unknown, message: string) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).message).toBe(message);
    return;
  }
  throw new Error("expected a throw");
}

describe("parseTurnRequest", () => {
  it("accepts an empty history and trims the text", () => {
    expect(parseTurnRequest({ history: [], message: { text: "  Hallo " } })).toEqual({ history: [], text: "Hallo" });
  });

  it("accepts a full tool turn with two calls", () => {
    const history = [user("a"), assistantCalls("c1", "c2"), tool("c1"), tool("c2"), assistant("ok")];
    expect(parseTurnRequest({ history, message: { text: "x" } }).history).toEqual(history);
  });

  it("accepts several turns", () => {
    const history = [...toolTurn(1), ...toolTurn(2), user("ohne Tool"), assistant("gern")];
    expect(parseTurnRequest({ history, message: { text: "x" } }).history).toEqual(history);
  });

  it.each([
    ["not an array", "nope"],
    ["orphan tool message", [user("a"), { role: "tool", toolCallId: "x", content: "{}" }]],
    ["unanswered tool call", [user("a"), assistantCalls("c1")]],
    ["missing one of two results", [user("a"), assistantCalls("c1", "c2"), tool("c1"), assistant("ok")]],
    ["a result for the wrong id", [user("a"), assistantCalls("c1"), tool("c9"), assistant("ok")]],
    ["the same result twice", [user("a"), assistantCalls("c1"), tool("c1"), tool("c1"), assistant("ok")]],
    ["starts with assistant", [assistant("hi")]],
    ["unknown role", [user("a"), { role: "system", content: "x" }]],
    ["null content without tool calls", [user("a"), { role: "assistant", content: null }]],
    ["non-string user content", [{ role: "user", content: 5 }]],
    ["a malformed tool call", [user("a"), { role: "assistant", content: null, toolCalls: [{ id: "c1" }] }]],
    ["over-long content", [user("x".repeat(MAX_HISTORY_CONTENT_CHARS + 1))]],
    ["too many messages", Array.from({ length: 301 }, () => user("a"))],
  ])("rejects %s with the invalid-history message", (_label, history) => {
    expect400(() => parseTurnRequest({ history, message: { text: "x" } }), INVALID_HISTORY_MESSAGE);
  });

  it("rejects blank and over-long text with status 400", () => {
    expect400(() => parseTurnRequest({ history: [], message: { text: "   " } }), "Nachricht darf nicht leer sein");
    expect400(() => parseTurnRequest({ history: [], message: {} }), "Nachricht darf nicht leer sein");
    expect400(
      () => parseTurnRequest({ history: [], message: { text: "x".repeat(MAX_USER_MESSAGE_CHARS + 1) } }),
      `Nachricht darf höchstens ${MAX_USER_MESSAGE_CHARS} Zeichen lang sein`,
    );
  });

  it("rejects a body that is not an object as an invalid history", () => {
    expect400(() => parseTurnRequest(null), INVALID_HISTORY_MESSAGE);
  });

  it("drops unknown fields from history messages", () => {
    const parsed = parseTurnRequest({
      history: [
        { role: "user", content: "a", evil: 1 },
        { role: "assistant", content: null, toolCalls: [{ id: "c1", name: "n", arguments: "{}", extra: true }] },
        { role: "tool", toolCallId: "c1", content: "{}", name: "x" },
      ],
      message: { text: "x" },
    });
    expect(parsed.history).toEqual([user("a"), { role: "assistant", content: null, toolCalls: [{ id: "c1", name: "n", arguments: "{}" }] }, tool("c1")]);
  });
});
