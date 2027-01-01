import type { Llm, LlmRequest, LlmResponse, Usage } from "./types";

/**
 * One scripted step: a fixed answer, an error to throw, or a function that computes the answer
 * from the request (for tests that need to look at what the loop sent).
 */
export type FakeScriptEntry = LlmResponse | Error | ((request: LlmRequest) => LlmResponse);

/**
 * A scripted stand-in for the model (spec §2.1, §10).
 *
 * Why it exists: the tool loop is the heart of the assistant, and testing it against a real model
 * would need network, a key and money, and would never be deterministic. FakeLlm replays a fixed
 * script ("call get_recent_completed_lists, then answer") so the loop's behaviour — rounds,
 * parallel calls, error feedback, the round limit — is pinned in plain unit tests.
 *
 * Pattern: test double behind the provider port. It implements the same `Llm` interface as the
 * OpenRouter adapter, so the code under test cannot tell them apart.
 */
export class FakeLlm implements Llm {
  /** Every request received, as a deep copy taken at call time (see complete()). */
  readonly requests: LlmRequest[] = [];
  private readonly script: FakeScriptEntry[];
  // Position in the script; advances by one per complete() call.
  private next = 0;
  // Counter for default tool-call ids. Per instance, so each test starts at call_1.
  private callCounter = 0;

  constructor(script: FakeScriptEntry[]) {
    // Copy so a test mutating its array after construction cannot change what is replayed.
    this.script = [...script];
  }

  /** Records the request and replays the next script entry. */
  async complete(request: LlmRequest): Promise<LlmResponse> {
    // structuredClone, not a reference: the loop keeps appending to the same messages array, and
    // a test asserting "what did round 1 send?" must see round 1's state, not the final one.
    this.requests.push(structuredClone(request));

    if (this.next >= this.script.length) throw new Error("FakeLlm: script exhausted");
    const entry = this.script[this.next++];

    if (entry instanceof Error) throw entry;
    const response = typeof entry === "function" ? entry(request) : entry;

    // Fill in default ids here rather than in fakeToolCalls(): the helper runs before the instance
    // exists, and ids must count per FakeLlm instance (call_1, call_2, … across its responses).
    return {
      ...response,
      toolCalls: response.toolCalls.map((call) =>
        call.id ? call : { ...call, id: `call_${++this.callCounter}` },
      ),
    };
  }
}

/** Usage with zero defaults, so tests only spell out the counts they assert on. */
function usageOf(usage: Partial<Usage> = {}): Usage {
  return { promptTokens: 0, completionTokens: 0, cachedTokens: 0, ...usage };
}

/** A script entry for a plain text answer. */
export function fakeText(text: string, usage?: Partial<Usage>): LlmResponse {
  return { text, toolCalls: [], usage: usageOf(usage), truncated: false };
}

/**
 * A script entry for an answer cut off at maxTokens: no text at all (reasoning used the whole
 * budget) or a partial text. Mirrors what the adapter makes of `finish_reason: "length"`.
 */
export function fakeTruncated(text: string | null, usage?: Partial<Usage>): LlmResponse {
  return { text, toolCalls: [], usage: usageOf(usage), truncated: true };
}

/**
 * A script entry for an answer that only calls tools. `args` are serialised the way a model sends
 * them (a JSON string). An omitted id stays empty here and is numbered by the FakeLlm instance.
 */
export function fakeToolCalls(
  calls: Array<{ name: string; args: unknown; id?: string }>,
  usage?: Partial<Usage>,
): LlmResponse {
  return {
    text: null,
    toolCalls: calls.map((call) => ({
      id: call.id ?? "",
      name: call.name,
      arguments: JSON.stringify(call.args),
    })),
    usage: usageOf(usage),
    truncated: false,
  };
}
