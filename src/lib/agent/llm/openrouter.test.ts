import { parseTurnRequest } from "../history/validate";
import { describe, expect, it } from "vitest";
import { createOpenRouterLlm, fromOpenAiCompletion, toOpenAiMessages } from "./openrouter";
import { LlmUnavailableError, type LlmRequest } from "./types";

// A minimal Chat Completions answer in the provider's wire format.
function completion(message: Record<string, unknown>, usage?: Record<string, unknown>, finishReason = "stop") {
  return {
    id: "gen-1",
    object: "chat.completion",
    created: 0,
    model: "m",
    choices: [{ index: 0, finish_reason: finishReason, message: { role: "assistant", ...message } }],
    ...(usage ? { usage } : {}),
  };
}

// A stub fetch: records the request and answers with a JSON body (or the given status).
function stubFetch(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetchStub, calls };
}

const request: LlmRequest = {
  system: "S",
  messages: [{ role: "user", content: "Hallo" }],
  tools: [{ name: "get_catalog", description: "d", parameters: { type: "object", properties: {} } }],
  maxTokens: 123,
};

describe("createOpenRouterLlm", () => {
  it("posts to OpenRouter with model, key, data_collection deny and the mapped messages", async () => {
    const { fetchStub, calls } = stubFetch(completion({ content: "Hi" }));
    const llm = createOpenRouterLlm({ apiKey: "k", model: "m", fetch: fetchStub });
    const answer = await llm.complete(request);

    expect(answer.text).toBe("Hi");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const headers = new Headers(calls[0].init.headers);
    expect(headers.get("authorization")).toBe("Bearer k");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe("m");
    expect(body.provider).toEqual({ data_collection: "deny" });
    expect(body.max_tokens).toBe(123);
    expect(body.messages[0]).toEqual({ role: "system", content: "S" });
    expect(body.messages[1]).toEqual({ role: "user", content: "Hallo" });
    expect(body.tools[0].function.name).toBe("get_catalog");
    expect(body.tools[0].type).toBe("function");
  });

  it("omits tools when none are offered", async () => {
    const { fetchStub, calls } = stubFetch(completion({ content: "Hi" }));
    await createOpenRouterLlm({ apiKey: "k", model: "m", fetch: fetchStub }).complete({
      ...request,
      tools: [],
    });
    expect("tools" in JSON.parse(String(calls[0].init.body))).toBe(false);
  });

  it("rejects with LlmUnavailableError on a 503", async () => {
    const { fetchStub } = stubFetch({ error: { message: "overloaded" } }, 503);
    const llm = createOpenRouterLlm({ apiKey: "k", model: "m", fetch: fetchStub });
    await expect(llm.complete(request)).rejects.toBeInstanceOf(LlmUnavailableError);
  });

  it("rejects with LlmUnavailableError when fetch itself throws", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const llm = createOpenRouterLlm({ apiKey: "k", model: "m", fetch: failing });
    await expect(llm.complete(request)).rejects.toBeInstanceOf(LlmUnavailableError);
  });
});

describe("toOpenAiMessages", () => {
  it("maps an assistant tool call and its tool result into OpenAI shape", () => {
    expect(
      toOpenAiMessages("S", [
        {
          role: "assistant",
          content: null,
          toolCalls: [{ id: "c1", name: "get_catalog", arguments: "{}" }],
        },
        { role: "tool", toolCallId: "c1", content: '{"articles":[]}' },
      ]).slice(1),
    ).toEqual([
      {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "c1", type: "function", function: { name: "get_catalog", arguments: "{}" } },
        ],
      },
      { role: "tool", tool_call_id: "c1", content: '{"articles":[]}' },
    ]);
  });

  it("puts the system prompt first and leaves a plain assistant message without tool_calls", () => {
    expect(toOpenAiMessages("S", [{ role: "assistant", content: "ok" }])).toEqual([
      { role: "system", content: "S" },
      { role: "assistant", content: "ok" },
    ]);
  });
});

describe("fromOpenAiCompletion", () => {
  it("reads text, tool calls and cached tokens from a completion", () => {
    const answer = fromOpenAiCompletion(
      completion(
        {
          content: "Moment",
          tool_calls: [
            { id: "c1", type: "function", function: { name: "get_catalog", arguments: "{}" } },
          ],
        },
        { prompt_tokens: 1200, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 1024 } },
      ) as never,
    );
    expect(answer).toEqual({
      text: "Moment",
      toolCalls: [{ id: "c1", name: "get_catalog", arguments: "{}" }],
      usage: { promptTokens: 1200, completionTokens: 40, cachedTokens: 1024 },
      truncated: false,
    });
  });

  it("turns an empty string answer into null and missing usage into zeros", () => {
    expect(fromOpenAiCompletion(completion({ content: "" }) as never)).toEqual({
      text: null,
      toolCalls: [],
      usage: { promptTokens: 0, completionTokens: 0, cachedTokens: 0 },
      truncated: false,
    });
  });

  // Owner UAT 2027-01-01: on a 311-article catalog the model spent all max_tokens on (mandatory)
  // reasoning and answered nothing. finish_reason "length" is the provider's signal for that cut.
  it("marks an answer cut at max_tokens as truncated", () => {
    expect(fromOpenAiCompletion(completion({ content: "" }, undefined, "length") as never).truncated).toBe(true);
    expect(fromOpenAiCompletion(completion({ content: "Halb" }, undefined, "length") as never)).toMatchObject({
      text: "Halb",
      truncated: true,
    });
  });

  it("keeps only function tool calls", () => {
    const answer = fromOpenAiCompletion(
      completion({
        content: null,
        tool_calls: [{ id: "x", type: "custom", custom: { name: "n", input: "" } }],
      }) as never,
    );
    expect(answer.toolCalls).toEqual([]);
  });
});

// Provider ids must survive storage and the next request's strict call/result validation.
describe("tool-call ids", () => {
  it.each([
    ["re-ids a duplicate tool-call id within one round", ["c1", "c1"], ["c1", "c1_1"]],
    ["re-ids an empty id and never collides with an existing one", ["", "call_0", ""], ["call_1", "call_0", "call_2"]],
    ["leaves unique ids untouched", ["a", "b"], ["a", "b"]],
  ])("%s", (_name, ids, expected) => {
    const toolCalls = fromOpenAiCompletion(completion({
      content: null,
      tool_calls: ids.map((id) => ({ id, type: "function", function: { name: "get_catalog", arguments: "{}" } })),
    }) as never).toolCalls;
    expect(toolCalls.map((call) => call.id)).toEqual(expected);
    expect(toolCalls.map(({ name, arguments: args }) => [name, args])).toEqual(ids.map(() => ["get_catalog", "{}"]));
    expect(() => parseTurnRequest({ history: [
      { role: "user", content: "x" },
      { role: "assistant", content: null, toolCalls },
      ...toolCalls.map((call) => ({ role: "tool", toolCallId: call.id, content: "{}" })),
      { role: "assistant", content: "ok" },
    ], message: { text: "y" } })).not.toThrow();
  });
});
