import { describe, expect, it } from "vitest";
import { createOpenRouterLlm, toOpenAiMessages, toOpenAiUserContent } from "./openrouter";
import type { UserContentPart } from "./types";

// Slice 25: the adapter serialises image parts as `image_url` data URLs (new file so that later
// slices' edits to openrouter.test.ts never conflict with it).
const URL = "data:image/jpeg;base64,AAAA";
const imagePart: UserContentPart = { type: "image", dataUrl: URL };

describe("toOpenAiUserContent", () => {
  it("passes a plain string through unchanged", () => {
    expect(toOpenAiUserContent("Hallo")).toBe("Hallo");
  });

  it("maps text and image parts, in order", () => {
    expect(toOpenAiUserContent([{ type: "text", text: "Liste" }, imagePart])).toEqual([
      { type: "text", text: "Liste" },
      { type: "image_url", image_url: { url: URL } },
    ]);
  });
});

describe("toOpenAiMessages with an image", () => {
  it("serialises an image-only user message", () => {
    expect(toOpenAiMessages("sys", [{ role: "user", content: [imagePart] }])[1]).toEqual({
      role: "user",
      content: [{ type: "image_url", image_url: { url: URL } }],
    });
  });
});

describe("createOpenRouterLlm with an image", () => {
  it("puts the data URL into the request body", async () => {
    const calls: RequestInit[] = [];
    const fetchStub = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init ?? {});
      return new Response(
        JSON.stringify({
          id: "g", object: "chat.completion", created: 0, model: "m",
          choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const llm = createOpenRouterLlm({ apiKey: "k", model: "m", fetch: fetchStub });
    await llm.complete({
      system: "S",
      messages: [{ role: "user", content: [{ type: "text", text: "Liste" }, imagePart] }],
      tools: [],
      maxTokens: 10,
    });
    const body = JSON.parse(String(calls[0].body));
    expect(body.messages[1].content[1].image_url.url).toBe(URL);
  });
});
