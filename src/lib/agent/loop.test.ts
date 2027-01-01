import { describe, expect, it } from "vitest";
import { HISTORY_TOKEN_BUDGET, MAX_TOOL_ROUNDS, TOOL_RESULT_MARKER_THRESHOLD, TURN_DEADLINE_MS } from "./config";
import { parseTurnRequest } from "./history/validate";
import { assistant, toolTurn, user } from "./history/fixtures";
import { FakeLlm, fakeText, fakeToolCalls, fakeTruncated } from "./llm/fake";
import { LlmUnavailableError, type ToolCall } from "./llm/types";
import { EMPTY_REPLY, ROUND_LIMIT_REPLY, TRUNCATED_NOTE, TRUNCATED_REPLY, buildUserMessage, emptyTurnUsage, runTurn } from "./loop";
import { SYSTEM_PROMPT } from "./prompt";
import { toolDefinitions, type ToolOutcome } from "./tools/registry";
import type { Proposal } from "./proposals/types";
import type { ToolContext } from "./tools/types";

// No DB is touched: runTool is injected, so ctx only has to look like a context.
const ctx = { projectId: "p", userId: "u", recipesEnabled: false, now: new Date() } as unknown as ToolContext;

/** A fake tool runner returning `content` for every call and recording the calls. */
function fakeRunner(content = '{"ok":true}', summary: string | null = "gelesen") {
  const calls: ToolCall[] = [];
  const runTool = async (_ctx: ToolContext, call: ToolCall): Promise<ToolOutcome> => {
    calls.push(call);
    return { toolCallId: call.id, name: call.name, content, summary, proposal: null };
  };
  return { runTool, calls };
}

describe("runTurn", () => {
  it("answers in one round with the fixed system prompt and tools", async () => {
    const llm = new FakeLlm([fakeText("Hallo!")]);
    const { runTool } = fakeRunner();
    const r = await runTurn({ llm, ctx, history: [], text: "Hi", runTool });
    expect(r.reply).toBe("Hallo!");
    expect(llm.requests[0].system).toBe(SYSTEM_PROMPT);
    expect(llm.requests[0].tools).toEqual(toolDefinitions(ctx));
    expect(llm.requests[0].messages).toEqual([{ role: "user", content: "Hi" }]);
    expect(r.history).toEqual([user("Hi"), assistant("Hallo!")]);
    expect(r.hitRoundLimit).toBe(false);
    expect(r.usage.rounds).toBe(1);
  });

  it("keeps the prefix stable: turn 2's request starts with turn 1's returned history", async () => {
    const { runTool } = fakeRunner();
    const first = await runTurn({ llm: new FakeLlm([fakeText("A")]), ctx, history: [], text: "1", runTool });
    const llm = new FakeLlm([fakeText("B")]);
    await runTurn({ llm, ctx, history: first.history, text: "2", runTool });
    expect(llm.requests[0].messages.slice(0, first.history.length)).toEqual(first.history);
  });

  it("feeds tool results back and answers in the next round", async () => {
    const llm = new FakeLlm([fakeToolCalls([{ name: "get_catalog", args: {} }]), fakeText("3 Artikel")]);
    const { runTool, calls } = fakeRunner('{"articles":[]}');
    const r = await runTurn({ llm, ctx, history: [], text: "Katalog?", runTool });
    expect(calls).toEqual([{ id: "call_1", name: "get_catalog", arguments: "{}" }]);
    expect(llm.requests[1].messages).toEqual([
      user("Katalog?"),
      { role: "assistant", content: null, toolCalls: [{ id: "call_1", name: "get_catalog", arguments: "{}" }] },
      { role: "tool", toolCallId: "call_1", content: '{"articles":[]}' },
    ]);
    expect(r.reply).toBe("3 Artikel");
    expect(r.usage.rounds).toBe(2);
  });

  it("runs the calls of one round in parallel", async () => {
    // "a" can only finish once "b" has STARTED. Run one after the other, "a" would wait forever and
    // the test would time out; run together, both finish.
    let bStarted!: () => void;
    const bHasStarted = new Promise<void>((resolve) => (bStarted = resolve));
    const runTool = async (_ctx: ToolContext, call: ToolCall): Promise<ToolOutcome> => {
      if (call.name === "a") await bHasStarted;
      else bStarted();
      return { toolCallId: call.id, name: call.name, content: "{}", summary: null, proposal: null };
    };
    const llm = new FakeLlm([fakeToolCalls([{ name: "a", args: {} }, { name: "b", args: {} }]), fakeText("ok")]);
    const r = await runTurn({ llm, ctx, history: [], text: "x", runTool });
    expect(r.reply).toBe("ok");
    // Results stay in CALL order, whatever order they finished in.
    const tools = llm.requests[1].messages.filter((m) => m.role === "tool");
    expect(tools.map((m) => (m.role === "tool" ? m.toolCallId : ""))).toEqual(["call_1", "call_2"]);
  }, 2_000);

  it("feeds an error result back and lets the model correct itself", async () => {
    const error = '{"error":"limit must be an integer between 1 and 10"}';
    let first = true;
    const runTool = async (_ctx: ToolContext, call: ToolCall): Promise<ToolOutcome> => {
      const content = first ? error : '{"lists":[]}';
      first = false;
      return { toolCallId: call.id, name: call.name, content, summary: null, proposal: null };
    };
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "get_recent_completed_lists", args: { limit: 50 } }]),
      fakeToolCalls([{ name: "get_recent_completed_lists", args: { limit: 10 } }]),
      fakeText("Keine Listen"),
    ]);
    const r = await runTurn({ llm, ctx, history: [], text: "x", runTool });
    expect(llm.requests[1].messages.at(-1)).toEqual({ role: "tool", toolCallId: "call_1", content: error });
    expect(r.reply).toBe("Keine Listen");
    expect(r.usage.rounds).toBe(3);
  });

  it("stops after MAX_TOOL_ROUNDS model calls with the fixed reply", async () => {
    const llm = new FakeLlm(Array.from({ length: MAX_TOOL_ROUNDS }, () => fakeToolCalls([{ name: "get_catalog", args: {} }])));
    const { runTool } = fakeRunner();
    const r = await runTurn({ llm, ctx, history: [], text: "x", runTool });
    expect(llm.requests).toHaveLength(6);
    expect(r.reply).toBe(ROUND_LIMIT_REPLY);
    expect(r.reply).toBe("Das war zu viel auf einmal — versuch es in kleineren Schritten.");
    expect(r.hitRoundLimit).toBe(true);
    expect(r.history.at(-1)).toEqual(assistant(ROUND_LIMIT_REPLY));
    expect(() => parseTurnRequest({ history: r.history, message: { text: "y" } })).not.toThrow();
  });

  it("uses EMPTY_REPLY when the model answers with neither text nor calls", async () => {
    const llm = new FakeLlm([{ text: null, toolCalls: [], usage: { promptTokens: 0, completionTokens: 0, cachedTokens: 0 }, truncated: false }]);
    const r = await runTurn({ llm, ctx, history: [], text: "x", runTool: fakeRunner().runTool });
    expect(r.reply).toBe(EMPTY_REPLY);
    expect(r.reply).toBe("Dazu habe ich gerade keine Antwort — formuliere es bitte anders.");
  });

  it("markers large results in the returned history but sent them in full within the turn", async () => {
    const big = JSON.stringify({ articles: "x".repeat(TOOL_RESULT_MARKER_THRESHOLD + 1000) });
    const llm = new FakeLlm([fakeToolCalls([{ name: "get_catalog", args: {} }]), fakeText("ok")]);
    const r = await runTurn({ llm, ctx, history: [], text: "x", runTool: fakeRunner(big, "Katalog gelesen (3 Artikel)").runTool });
    expect(llm.requests[1].messages.at(-1)).toEqual({ role: "tool", toolCallId: "call_1", content: big });
    expect(r.history[2]).toEqual({
      role: "tool",
      toolCallId: "call_1",
      content: "[get_catalog: Katalog gelesen (3 Artikel) — bei Bedarf erneut abrufen]",
    });
  });

  it("keeps a large error result verbatim (errors carry no summary)", async () => {
    const big = JSON.stringify({ error: "x".repeat(TOOL_RESULT_MARKER_THRESHOLD + 10) });
    const llm = new FakeLlm([fakeToolCalls([{ name: "get_catalog", args: {} }]), fakeText("ok")]);
    const r = await runTurn({ llm, ctx, history: [], text: "x", runTool: fakeRunner(big, null).runTool });
    expect(r.history[2]).toEqual({ role: "tool", toolCallId: "call_1", content: big });
  });

  it("sums usage across rounds and reports the last prompt size", async () => {
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "get_catalog", args: {} }], { promptTokens: 100, completionTokens: 10, cachedTokens: 50 }),
      fakeText("ok", { promptTokens: 150, completionTokens: 20, cachedTokens: 100 }),
    ]);
    const r = await runTurn({ llm, ctx, history: [], text: "x", runTool: fakeRunner().runTool });
    expect(r.usage).toEqual({ rounds: 2, lastPromptTokens: 150, promptTokens: 250, completionTokens: 30, cachedTokens: 150 });
  });

  it("trims when the last prompt crossed the budget", async () => {
    const history = [1, 2, 3, 4].flatMap(toolTurn);
    const llm = new FakeLlm([fakeText("ok", { promptTokens: HISTORY_TOKEN_BUDGET + 1 })]);
    const r = await runTurn({ llm, ctx, history, text: "neu", runTool: fakeRunner().runTool });
    // 5 turns, floor(5/2) = 2 dropped → turns 3, 4 and the new one remain.
    expect(r.history).toEqual([...[3, 4].flatMap(toolTurn), user("neu"), assistant("ok")]);
  });

  it("propagates LlmUnavailableError", async () => {
    const llm = new FakeLlm([new LlmUnavailableError()]);
    await expect(runTurn({ llm, ctx, history: [], text: "x", runTool: fakeRunner().runTool })).rejects.toBeInstanceOf(LlmUnavailableError);
  });
  // Final review: 6 rounds × a 30 s call timeout exceed the route's maxDuration of 120 s. The loop
  // starts no new round once TURN_DEADLINE_MS have passed, so the turn ends with an answer and a
  // valid history instead of being killed by the platform.
  it("starts no new round after the turn deadline and answers with the fixed reply", async () => {
    const calls = Array.from({ length: MAX_TOOL_ROUNDS }, (_, i) =>
      fakeToolCalls([{ id: `c${i}`, name: "get_project_overview", args: {} }]),
    );
    const llm = new FakeLlm(calls);
    const { runTool } = fakeRunner();
    // Each clock read advances 50 s: start 0, after round 1 → 50 s, after round 2 → 100 s.
    let t = -50_000;
    const clock = () => (t += 50_000);
    const r = await runTurn({ llm, ctx, history: [], text: "Hi", runTool, clock });
    expect(TURN_DEADLINE_MS).toBeLessThan(100_000);
    expect(r.usage.rounds).toBe(2);
    expect(r.hitRoundLimit).toBe(true);
    expect(r.reply).toBe(ROUND_LIMIT_REPLY);
    expect(() => parseTurnRequest({ history: r.history, message: { text: "weiter" } })).not.toThrow();
  });

  it("keeps the deadline below maxDuration minus one call timeout", async () => {
    const { LLM_TIMEOUT_MS } = await import("./config");
    // A round started just before the deadline may still take a full call timeout (plus tools).
    expect(TURN_DEADLINE_MS + LLM_TIMEOUT_MS).toBeLessThanOrEqual(120_000 - 5_000);
  });
  // Owner UAT 2027-01-01: a cut answer used to surface as EMPTY_REPLY („formuliere es bitte anders"),
  // which blamed the wording. A cut is about size, so the reply says so and suggests narrowing down.
  it("answers a cut answer without text with TRUNCATED_REPLY and reports it", async () => {
    const llm = new FakeLlm([fakeToolCalls([{ name: "get_catalog", args: {} }]), fakeTruncated(null)]);
    const { runTool } = fakeRunner();
    const r = await runTurn({ llm, ctx, history: [], text: "Prüf den Katalog", runTool });
    expect(r.reply).toBe(TRUNCATED_REPLY);
    expect(r.reply).not.toBe(EMPTY_REPLY);
    // Offers a smaller step (first 5 cases) instead of the vague "ask more precisely".
    expect(TRUNCATED_REPLY).toContain("ersten 5");
    expect(TRUNCATED_REPLY).not.toContain("gezielter");
    expect(r.truncated).toBe(true);
    expect(r.history.at(-1)).toEqual(assistant(TRUNCATED_REPLY));
    expect(() => parseTurnRequest({ history: r.history, message: { text: "weiter" } })).not.toThrow();
  });

  it("keeps the text of a cut answer and adds the note that it was shortened", async () => {
    const llm = new FakeLlm([fakeTruncated("- Apfel / Äpfel\n- Avo")]);
    const r = await runTurn({ llm, ctx, history: [], text: "Doubletten?", runTool: fakeRunner().runTool });
    expect(r.reply).toBe(`- Apfel / Äpfel\n- Avo${TRUNCATED_NOTE}`);
    expect(r.truncated).toBe(true);
  });

  it("reports an uncut turn as not truncated", async () => {
    const r = await runTurn({ llm: new FakeLlm([fakeText("ok")]), ctx, history: [], text: "x", runTool: fakeRunner().runTool });
    expect(r.truncated).toBe(false);
  });
});

// Caller-owned counters survive exceptions without changing the successful result contract.
describe("caller-owned turn usage", () => {
  it("returns the supplied usage object and accumulates into it", async () => {
    const usage = emptyTurnUsage();
    const result = await runTurn({ llm: new FakeLlm([fakeText("ok", { promptTokens: 12 })]), ctx, history: [], text: "x", usage });
    expect(result.usage).toBe(usage);
    expect(usage).toEqual({ rounds: 1, lastPromptTokens: 12, promptTokens: 12, completionTokens: 0, cachedTokens: 0 });
    expect(emptyTurnUsage()).not.toBe(usage);
  });

  it("keeps successful round counts when a later round throws", async () => {
    const usage = emptyTurnUsage();
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "get_catalog", args: {} }], { promptTokens: 100, completionTokens: 10 }),
      new LlmUnavailableError(),
    ]);
    await expect(runTurn({ llm, ctx, history: [], text: "x", usage, runTool: fakeRunner().runTool })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(usage).toMatchObject({ rounds: 1, promptTokens: 100, completionTokens: 10 });
  });
});

// Slice 24: proposals are collected from the tool outcomes, in call order.
describe("proposals in a turn", () => {
  /** A minimal card of the given kind; the loop never looks inside it. */
  const card = (kind: "new_list" | "catalog", id: string): Proposal =>
    kind === "catalog"
      ? { id, replaces: null, kind, changes: [], recipeLabelSingular: "Rezept", recipeLabelPlural: "Rezepte" }
      : { id, replaces: null, kind, listId: id, name: "L", lines: [], recipes: [] };

  /** A runner that answers the two proposal tools with a card and everything else without one. */
  const proposalRunner = async (_ctx: ToolContext, call: ToolCall): Promise<ToolOutcome> => ({
    toolCallId: call.id,
    name: call.name,
    content: "{}",
    summary: null,
    proposal: call.name === "propose_new_list" ? card("new_list", "p1") : call.name === "propose_catalog_changes" ? card("catalog", "p2") : null,
  });

  it("collects the cards of one round in call order", async () => {
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "propose_new_list", args: {} }, { name: "propose_catalog_changes", args: {} }]),
      fakeText("Ich habe zwei Vorschläge vorbereitet."),
    ]);
    const r = await runTurn({ llm, ctx, history: [], text: "x", runTool: proposalRunner });
    expect(r.proposals.map((p) => p.kind)).toEqual(["new_list", "catalog"]);
  });

  it("returns [] when no tool proposed anything", async () => {
    const r = await runTurn({ llm: new FakeLlm([fakeText("Hallo")]), ctx, history: [], text: "x", runTool: proposalRunner });
    expect(r.proposals).toEqual([]);
  });

  it("still returns the cards gathered before the round limit", async () => {
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "propose_new_list", args: {} }]),
      ...Array.from({ length: MAX_TOOL_ROUNDS - 1 }, () => fakeToolCalls([{ name: "get_catalog", args: {} }])),
    ]);
    const r = await runTurn({ llm, ctx, history: [], text: "x", runTool: proposalRunner });
    expect(r.hitRoundLimit).toBe(true);
    expect(r.proposals.map((p) => p.id)).toEqual(["p1"]);
  });

  // Owner UAT: one user message produced two identical propose_add_entries cards. The runner below
  // mints a fresh card id per EXECUTION (like the real tools' uuids), so only the loop can dedupe.
  describe("duplicate proposal calls", () => {
    /** Counts executions and returns a card with a fresh id each time. */
    function countingRunner() {
      let runs = 0;
      const runTool = async (_ctx: ToolContext, call: ToolCall): Promise<ToolOutcome> => {
        runs += 1;
        const id = `card-${runs}`;
        return { toolCallId: call.id, name: call.name, content: JSON.stringify({ proposalId: id }), summary: null, proposal: card("new_list", id) };
      };
      return { runTool, runs: () => runs };
    }

    it("executes identical propose_* calls of one round once and emits one card", async () => {
      const llm = new FakeLlm([
        // Same args, different key order: canonical comparison must still see them as equal.
        fakeToolCalls([
          { name: "propose_new_list", args: { name: "A", entries: [{ name: "Milch", quantity: 1 }] } },
          { name: "propose_new_list", args: { entries: [{ quantity: 1, name: "Milch" }], name: "A" } },
        ]),
        fakeText("ok"),
      ]);
      const runner = countingRunner();
      const r = await runTurn({ llm, ctx, history: [], text: "x", runTool: runner.runTool });
      expect(runner.runs()).toBe(1);
      expect(r.proposals.map((p) => p.id)).toEqual(["card-1"]);
      // Both calls are still answered (well-formed history), the repeat with the FIRST card's result.
      const tools = r.history.filter((m) => m.role === "tool");
      expect(tools).toHaveLength(2);
      expect(tools[1]).toMatchObject({ content: JSON.stringify({ proposalId: "card-1" }) });
    });

    it("dedupes across rounds of the same turn", async () => {
      const args = { name: "A", entries: [] };
      const llm = new FakeLlm([
        fakeToolCalls([{ name: "propose_new_list", args }]),
        fakeToolCalls([{ name: "propose_new_list", args }]),
        fakeText("ok"),
      ]);
      const runner = countingRunner();
      const r = await runTurn({ llm, ctx, history: [], text: "x", runTool: runner.runTool });
      expect(runner.runs()).toBe(1);
      expect(r.proposals).toHaveLength(1);
    });

    it("keeps calls that differ in name or arguments, and never dedupes read tools", async () => {
      const llm = new FakeLlm([
        fakeToolCalls([
          { name: "propose_new_list", args: { name: "A" } },
          { name: "propose_new_list", args: { name: "B" } },
          { name: "get_catalog", args: {} },
          { name: "get_catalog", args: {} },
        ]),
        fakeText("ok"),
      ]);
      const runner = countingRunner();
      const r = await runTurn({ llm, ctx, history: [], text: "x", runTool: runner.runTool });
      expect(runner.runs()).toBe(4);
      expect(r.proposals).toHaveLength(4);
    });
  });

  it("puts the card-event note in front of the user's text", async () => {
    const llm = new FakeLlm([fakeText("ok")]);
    await runTurn({ llm, ctx, history: [], text: "Hallo", note: "[Karten: x]", runTool: proposalRunner });
    expect(llm.requests[0].messages[0]).toEqual({ role: "user", content: "[Karten: x]\n\nHallo" });
  });
});

describe("buildUserMessage", () => {
  it("prepends the note with a blank line, or leaves the text alone without one", () => {
    expect(buildUserMessage("hi", "[Karten: x]")).toEqual({ role: "user", content: "[Karten: x]\n\nhi" });
    expect(buildUserMessage("hi", null)).toEqual({ role: "user", content: "hi" });
  });
});
