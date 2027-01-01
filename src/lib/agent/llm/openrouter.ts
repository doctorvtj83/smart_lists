import OpenAI from "openai";
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionUserMessageParam,
} from "openai/resources/chat/completions";
import { AGENT_REASONING_EFFORT, LLM_TIMEOUT_MS } from "../config";
import { LlmUnavailableError, type ChatMessage, type Llm, type LlmResponse, type ToolCall, type UserContentPart } from "./types";

/**
 * The OpenRouter adapter behind the provider port (spec §2.1) — the ONLY file that knows which
 * provider serves the model.
 *
 * Why the `openai` package: OpenRouter speaks the OpenAI Chat Completions protocol, so the official
 * SDK gives us typed requests, timeouts and error classes for free; pointing `baseURL` at OpenRouter
 * is the whole integration. Changing provider later means changing this file only.
 */

/** OpenRouter's OpenAI-compatible endpoint. */
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/**
 * The two OpenRouter-only request fields, on top of the OpenAI request shape.
 *
 * - `provider.data_collection: "deny"` routes only to providers that do not retain prompts for
 *   training (spec §2.1). Sent on EVERY request, because the conversation contains the household's
 *   lists.
 * - `reasoning.effort` is OpenRouter's unified reasoning switch; "low" keeps reasoning tokens (which
 *   count against max_tokens and cost money) small for a chat about shopping lists.
 */
type OpenRouterParams = ChatCompletionCreateParamsNonStreaming & {
  provider: { data_collection: "deny" };
  reasoning: { effort: typeof AGENT_REASONING_EFFORT };
};

/**
 * Translates a user message's content into the wire format (Slice 25).
 *
 * A string passes through unchanged (every text-only turn, byte-identical to before). A part array
 * maps `text` to a text part and `image` to an `image_url` part whose URL is the data URL itself:
 * the photo never gets a public URL, it travels inside the request. Order is kept, because the
 * model reads the parts in sequence.
 */
export function toOpenAiUserContent(content: string | UserContentPart[]): ChatCompletionUserMessageParam["content"] {
  if (typeof content === "string") return content;
  return content.map((part) =>
    part.type === "text"
      ? { type: "text" as const, text: part.text }
      : { type: "image_url" as const, image_url: { url: part.dataUrl } },
  );
}

/**
 * Translates our messages into the OpenAI wire format, system prompt first.
 *
 * The system prompt goes first because it never changes: providers cache the longest identical
 * PREFIX of a request, so stable content at the start is what makes caching work (spec §6.2).
 */
export function toOpenAiMessages(system: string, messages: ChatMessage[]): ChatCompletionMessageParam[] {
  return [
    { role: "system", content: system },
    ...messages.map((message): ChatCompletionMessageParam => {
      switch (message.role) {
        case "user":
          return { role: "user", content: toOpenAiUserContent(message.content) };
        case "tool":
          return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
        case "assistant":
          // Only add tool_calls when there are some: an empty array is rejected by some providers.
          return message.toolCalls?.length
            ? {
                role: "assistant",
                content: message.content,
                tool_calls: message.toolCalls.map((call) => ({
                  id: call.id,
                  type: "function" as const,
                  function: { name: call.name, arguments: call.arguments },
                })),
              }
            : { role: "assistant", content: message.content };
      }
    }),
  ];
}

/**
 * Repairs duplicate or empty provider ids before they reach stored history: its validator rejects
 * duplicate ids, which would otherwise make the next turn fail as „Verlauf ungültig“.
 */
export function dedupeToolCallIds(calls: ToolCall[]): ToolCall[] {
  // Reserve original ids first so a generated replacement cannot steal a later call's valid id.
  const reserved = new Set(calls.map((call) => call.id).filter(Boolean));
  const seen = new Set<string>();
  return calls.map((call, index) => {
    if (call.id && !seen.has(call.id)) {
      seen.add(call.id);
      return call;
    }
    let suffix = index;
    let id = `${call.id || "call"}_${suffix}`;
    while (reserved.has(id) || seen.has(id)) id = `${call.id || "call"}_${++suffix}`;
    seen.add(id);
    return { ...call, id };
  });
}

/**
 * Translates a Chat Completions answer into our response shape.
 *
 * - An empty string answer becomes null, so the loop has one "no text" case to handle, not two.
 * - Only `function` tool calls are kept: we offer no other kind, so anything else is noise.
 * - `cached_tokens` is how OpenAI-compatible providers report prompt-cache hits; a provider that
 *   omits usage simply reports zeros rather than crashing the turn.
 * - `finish_reason: "length"` means the answer hit max_tokens. It becomes `truncated`, because with
 *   mandatory reasoning the cut often lands before the first word of the answer.
 */
export function fromOpenAiCompletion(completion: ChatCompletion): LlmResponse {
  const choice = completion.choices[0];
  const message = choice?.message;
  const toolCalls: ToolCall[] = (message?.tool_calls ?? []).flatMap((call) =>
    call.type === "function"
      ? [{ id: call.id, name: call.function.name, arguments: call.function.arguments }]
      : [],
  );
  return {
    text: message?.content ? message.content : null,
    toolCalls: dedupeToolCallIds(toolCalls),
    usage: {
      promptTokens: completion.usage?.prompt_tokens ?? 0,
      completionTokens: completion.usage?.completion_tokens ?? 0,
      cachedTokens: completion.usage?.prompt_tokens_details?.cached_tokens ?? 0,
    },
    truncated: choice?.finish_reason === "length",
  };
}

/**
 * Builds the production `Llm`.
 *
 * `fetch` is injectable so tests can capture the exact request and simulate failures without any
 * network (dependency injection, as with the Prisma client everywhere else).
 */
export function createOpenRouterLlm(options: {
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
}): Llm {
  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: OPENROUTER_BASE_URL,
    timeout: LLM_TIMEOUT_MS,
    // No SDK retries: one turn may already make several calls, and a retry would double a 30 s
    // wait inside the route's time budget. The user gets „Erneut senden" instead.
    maxRetries: 0,
    fetch: options.fetch,
  });

  return {
    async complete(request) {
      const tools: ChatCompletionTool[] = request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
      // Built as a typed VARIABLE rather than a literal in the call: TypeScript checks excess
      // properties only on literals, so the OpenRouter-only fields pass without a ts-expect-error,
      // while every standard field is still type-checked.
      const params: OpenRouterParams = {
        model: options.model,
        messages: toOpenAiMessages(request.system, request.messages),
        max_tokens: request.maxTokens,
        provider: { data_collection: "deny" },
        reasoning: { effort: AGENT_REASONING_EFFORT },
        // Spread only when non-empty: some providers reject an empty tools array.
        ...(tools.length ? { tools } : {}),
      };

      try {
        return fromOpenAiCompletion(await client.chat.completions.create(params));
      } catch (error) {
        // Every failure (HTTP error, connection error, timeout) means the same to the user. No
        // logging here: provider error bodies can echo message content (spec §7).
        throw new LlmUnavailableError("LLM provider unavailable", { cause: error });
      }
    },
  };
}
