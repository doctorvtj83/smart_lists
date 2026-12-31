import type { ChatMessage } from "../llm/types";

/**
 * Tiny builders for history test fixtures (test-only, not imported by production code). Shared by
 * the history, loop and turn tests so a conversation reads like a conversation.
 */
export const user = (content: string): ChatMessage => ({ role: "user", content });
export const assistant = (content: string): ChatMessage => ({ role: "assistant", content });
export const assistantCalls = (...ids: string[]): ChatMessage => ({
  role: "assistant",
  content: null,
  toolCalls: ids.map((id) => ({ id, name: "get_catalog", arguments: "{}" })),
});
export const tool = (toolCallId: string, content = "{}"): ChatMessage => ({ role: "tool", toolCallId, content });

/** One complete turn with a tool round: user → calls → results → answer. */
export function toolTurn(n: number): ChatMessage[] {
  return [user(`Frage ${n}`), assistantCalls(`c${n}`), tool(`c${n}`), assistant(`Antwort ${n}`)];
}
