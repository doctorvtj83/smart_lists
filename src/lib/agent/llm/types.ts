/**
 * The provider port of the assistant (spec §2.1): the ONE interface the rest of the agent code
 * talks to when it needs a language model.
 *
 * Pattern: ports and adapters. Everything outside `llm/` depends on these types only; the
 * OpenRouter adapter (openrouter.ts) and the scripted FakeLlm (fake.ts) are interchangeable
 * implementations. That is what lets the whole tool loop run in Vitest without network, key or
 * cost, and what keeps a provider change confined to a single file.
 *
 * The shapes are deliberately our own, not the OpenAI SDK's: they carry only what the loop needs,
 * and the camelCase names follow the codebase convention. The adapter translates.
 */

/** One function call the model asked for. */
export interface ToolCall {
  /** The provider's id; the tool result must echo it so the model can pair call and result. */
  id: string;
  name: string;
  /**
   * The arguments as the RAW JSON text the model produced. Kept unparsed on purpose: the model's
   * output is untrusted input, and parsing (plus the error result when it fails) is the tool
   * dispatcher's job, not the transport's.
   */
  arguments: string;
}

/**
 * One message of a conversation as it is sent to the model and stored on the device.
 *
 * `user.content` is a plain string everywhere a history is STORED or RETURNED (spec §6.1: the device
 * never keeps an image). The part-array form exists only inside one turn's model calls, where
 * `buildUserMessage` (loop.ts) attaches the turn's photo (Slice 25); `stripPhotoParts` swaps it for
 * a text marker before the history leaves the turn.
 */
export type ChatMessage =
  | { role: "user"; content: string | UserContentPart[] }
  /** `content` is null when the model answered with tool calls only. */
  | { role: "assistant"; content: string | null; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

/**
 * One part of a user message that carries a photo (Slice 25, decision A6): text, or one image as a
 * `data:image/jpeg;base64,…` URL. Our own shape, not the OpenAI SDK's; the adapter translates.
 */
export type UserContentPart = { type: "text"; text: string } | { type: "image"; dataUrl: string };

/** What the model is told about one tool: name, purpose and a JSON Schema for its arguments. */
export interface ToolDefinition {
  name: string;
  description: string;
  /** A JSON Schema object (type "object"), passed through to the provider unchanged. */
  parameters: Record<string, unknown>;
}

/** Token counts of one model call, as the provider reports them (they feed §6.3 and §7 logging). */
export interface Usage {
  promptTokens: number;
  completionTokens: number;
  /** Prompt tokens served from the provider's prompt cache — the measure of §6.2 lever 1. */
  cachedTokens: number;
}

/** One model call. The system prompt is separate so the adapter can put it first (cache prefix). */
export interface LlmRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
  maxTokens: number;
}

/** The model's answer: text, tool calls, or (rarely) both. */
export interface LlmResponse {
  text: string | null;
  toolCalls: ToolCall[];
  usage: Usage;
  /**
   * The answer was cut off at maxTokens (OpenAI-compatible `finish_reason: "length"`). Reasoning
   * counts against that limit, so a cut answer can arrive with no text at all; the loop must not
   * mistake that for the model having nothing to say.
   */
  truncated: boolean;
}

/** The port itself. */
export interface Llm {
  complete(request: LlmRequest): Promise<LlmResponse>;
}

/**
 * The provider could not answer: it is down, timed out, or returned a non-2xx status.
 *
 * One error class for all of these because the user-facing reaction is identical (spec §7:
 * „Assistent gerade nicht erreichbar" with a resend). The original error rides along as `cause`
 * for debugging, but is never logged by us — provider error bodies can echo message content.
 */
export class LlmUnavailableError extends Error {
  constructor(message = "LLM provider unavailable", options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LlmUnavailableError";
  }
}
