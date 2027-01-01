import { describe, expect, it } from "vitest";
import { FakeLlm, fakeText, fakeToolCalls } from "./fake";
import type { LlmRequest } from "./types";

// A minimal request; the fake does not interpret it, it only records it.
function request(text: string): LlmRequest {
  return { system: "S", messages: [{ role: "user", content: text }], tools: [], maxTokens: 10 };
}

describe("FakeLlm", () => {
  it("replays the script in order and records each request", async () => {
    const llm = new FakeLlm([fakeToolCalls([{ name: "get_catalog", args: {} }]), fakeText("Fertig")]);
    const first = await llm.complete(request("a"));
    const second = await llm.complete(request("b"));
    expect(first.toolCalls).toEqual([{ id: "call_1", name: "get_catalog", arguments: "{}" }]);
    expect(first.text).toBeNull();
    expect(second.text).toBe("Fertig");
    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[1].messages).toEqual([{ role: "user", content: "b" }]);
  });

  it("numbers default tool-call ids across responses of one instance", async () => {
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "a", args: { x: 1 } }, { name: "b", args: {}, id: "own" }]),
    ]);
    const response = await llm.complete(request("a"));
    expect(response.toolCalls.map((call) => call.id)).toEqual(["call_1", "own"]);
    expect(response.toolCalls[0].arguments).toBe('{"x":1}');
  });

  it("lets a script entry compute its answer from the request", async () => {
    const llm = new FakeLlm([(req) => fakeText(`echo ${req.messages.length}`)]);
    expect((await llm.complete(request("a"))).text).toBe("echo 1");
  });

  it("throws a scripted Error", async () => {
    const boom = new Error("down");
    const llm = new FakeLlm([boom]);
    await expect(llm.complete(request("a"))).rejects.toBe(boom);
  });

  it("throws 'FakeLlm: script exhausted' past the end", async () => {
    const llm = new FakeLlm([]);
    await expect(llm.complete(request("a"))).rejects.toThrow("FakeLlm: script exhausted");
  });

  it("records a copy, so later mutation of the caller's array does not change requests[0]", async () => {
    const llm = new FakeLlm([fakeText("ok")]);
    const req = request("a");
    await llm.complete(req);
    req.messages.push({ role: "user", content: "later" });
    expect(llm.requests[0].messages).toHaveLength(1);
  });

  it("fills usage defaults with zeros and keeps given values", () => {
    expect(fakeText("x", { promptTokens: 5 }).usage).toEqual({
      promptTokens: 5,
      completionTokens: 0,
      cachedTokens: 0,
    });
  });
});
