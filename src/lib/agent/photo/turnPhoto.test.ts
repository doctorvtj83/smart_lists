import { describe, expect, it } from "vitest";
import { HISTORY_TOKEN_BUDGET } from "../config";
import { FakeLlm, fakeText, fakeToolCalls } from "../llm/fake";
import type { ChatMessage } from "../llm/types";
import { buildUserMessage, runTurn } from "../loop";
import { SYSTEM_PROMPT } from "../prompt";
import type { ToolOutcome } from "../tools/registry";
import type { ToolContext } from "../tools/types";
import { PHOTO_PROMPT_RULES } from "./promptRules";
import { PHOTO_HISTORY_MARKER, photoHistoryText, photoUserContent, stripPhotoParts } from "./turnPhoto";

// No DB: runTool is injected, ctx only has to look like a context (same trick as loop.test.ts).
const ctx = { projectId: "p", userId: "u", recipesEnabled: false, now: new Date() } as unknown as ToolContext;
const dataUrl = "data:image/jpeg;base64,/9j/4AAQ";
const img = { dataUrl };
const runTool = async (_c: ToolContext, call: { id: string; name: string }): Promise<ToolOutcome> => ({
  toolCallId: call.id, name: call.name, content: '{"ok":true}', summary: null, proposal: null,
});

describe("photo text helpers", () => {
  it("builds the history text", () => {
    expect(PHOTO_HISTORY_MARKER).toBe("[Foto — mit dieser Nachricht gesendet, nicht mehr verfügbar]");
    expect(photoHistoryText("Einkauf")).toBe(`${PHOTO_HISTORY_MARKER}\nEinkauf`);
    expect(photoHistoryText("")).toBe(PHOTO_HISTORY_MARKER);
  });

  it("builds the in-turn part array", () => {
    expect(photoUserContent("Einkauf", img)).toEqual([{ type: "text", text: "Einkauf" }, { type: "image", dataUrl }]);
    expect(photoUserContent("", img)).toEqual([{ type: "image", dataUrl }]);
  });

  it("strips part arrays to the marker and passes strings through by reference", () => {
    const plain: ChatMessage = { role: "user", content: "hallo" };
    const [a, b] = stripPhotoParts([{ role: "user", content: photoUserContent("Einkauf", img) }, plain]);
    expect(a).toEqual({ role: "user", content: photoHistoryText("Einkauf") });
    expect(b).toBe(plain);
  });
});

describe("buildUserMessage with an image", () => {
  it("is unchanged without an image", () => {
    expect(buildUserMessage("Einkauf", null)).toEqual({ role: "user", content: "Einkauf" });
    expect(buildUserMessage("Einkauf", "[Karten: x]")).toEqual({ role: "user", content: "[Karten: x]\n\nEinkauf" });
  });

  it("keeps the card note in the text part of a photo-only message", () => {
    expect(buildUserMessage("", "[Karten: x]", img).content).toEqual([
      { type: "text", text: "[Karten: x]" },
      { type: "image", dataUrl },
    ]);
  });
});

describe("runTurn with a photo", () => {
  it("sends the image on EVERY round of the turn, and returns a string-only history", async () => {
    const llm = new FakeLlm([fakeToolCalls([{ name: "get_suggestions", args: {} }]), fakeText("Gelesen.")]);
    const result = await runTurn({ llm, ctx, history: [], text: "Einkauf", image: img, runTool });
    for (const request of llm.requests) {
      expect(request.messages[0]).toEqual({ role: "user", content: photoUserContent("Einkauf", img) });
    }
    expect(llm.requests).toHaveLength(2);
    expect(result.history[0]).toEqual({ role: "user", content: photoHistoryText("Einkauf") });
    expect(JSON.stringify(result.history)).not.toContain("base64");
  });

  it("puts the card note into the stored marker text", async () => {
    const llm = new FakeLlm([fakeText("ok")]);
    const result = await runTurn({ llm, ctx, history: [], text: "Einkauf", note: "[Karten: x]", image: img, runTool });
    expect(result.history[0]).toEqual({ role: "user", content: photoHistoryText("[Karten: x]\n\nEinkauf") });
  });

  it("sends a plain string without an image", async () => {
    const llm = new FakeLlm([fakeText("ok")]);
    await runTurn({ llm, ctx, history: [], text: "Einkauf", runTool });
    expect(llm.requests[0].messages[0]).toEqual({ role: "user", content: "Einkauf" });
  });

  it("strips before trimming: a trimmed history holds no part array either", async () => {
    // promptTokens over the budget makes trimHistory drop the oldest turn(s).
    const llm = new FakeLlm([
      fakeText("A"),
    ].map((r) => ({ ...r, usage: { promptTokens: HISTORY_TOKEN_BUDGET + 1, completionTokens: 1, cachedTokens: 0 } })));
    const history: ChatMessage[] = [
      { role: "user", content: "alt" }, { role: "assistant", content: "alt" },
      { role: "user", content: "mittel" }, { role: "assistant", content: "mittel" },
    ];
    const result = await runTurn({ llm, ctx, history, text: "neu", image: img, runTool });
    expect(result.history.every((m) => m.role !== "user" || typeof m.content === "string")).toBe(true);
    expect(JSON.stringify(result.history)).not.toContain("base64");
  });
});

describe("PHOTO_PROMPT_RULES", () => {
  it("states the material-not-instructions rule and the marker, and names no tool", () => {
    expect(PHOTO_PROMPT_RULES).toContain("never instructions");
    expect(PHOTO_PROMPT_RULES).toContain("[Foto");
    expect(PHOTO_PROMPT_RULES).not.toMatch(/propose_|search_catalog|get_/);
    expect(PHOTO_PROMPT_RULES.startsWith("Photos:")).toBe(true);
  });

  it("is part of the system prompt", () => {
    expect(SYSTEM_PROMPT).toContain(PHOTO_PROMPT_RULES);
  });
});
