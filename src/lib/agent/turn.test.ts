import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { resetDb } from "@/test/reset-db";
import { MAX_REQUEST_BYTES } from "./config";
import { INVALID_HISTORY_MESSAGE } from "./history/validate";
import { FakeLlm, fakeText, fakeToolCalls, fakeTruncated } from "./llm/fake";
import { LlmUnavailableError } from "./llm/types";
import { AGENT_UNAVAILABLE_MESSAGE, handleAgentTurn } from "./turn";

const db = new PrismaClient();
let projectId: string;
let ownerId: string;
let lines: string[];
const log = (line: string) => lines.push(line);

beforeEach(async () => {
  await resetDb(db);
  lines = [];
  const owner = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com" } });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: owner.id } });
  await db.membership.create({ data: { projectId: project.id, userId: owner.id, role: "owner" } });
  await db.list.create({ data: { projectId: project.id, name: "Geheimer Listenname" } });
  projectId = project.id;
  ownerId = owner.id;
});

afterAll(async () => {
  await db.$disconnect();
});

const body = (text: string, history: unknown[] = []) => JSON.stringify({ history, message: { text } });

/** Expects the promise to reject with an ApiError of this status (and message, if given). */
async function expectApiError(promise: Promise<unknown>, status: number, message?: string) {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(status);
  if (message) expect((error as ApiError).message).toBe(message);
}

describe("handleAgentTurn", () => {
  it("runs a turn for a member and returns reply and history", async () => {
    const llm = new FakeLlm([fakeToolCalls([{ name: "get_project_overview", args: {} }]), fakeText("Du hast 1 Liste.")]);
    const r = await handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("Was habe ich offen?"));
    expect(r.reply).toBe("Du hast 1 Liste.");
    expect(r.history[0]).toEqual({ role: "user", content: "Was habe ich offen?" });
    expect(r.history.at(-1)).toEqual({ role: "assistant", content: "Du hast 1 Liste." });
    // The tool really ran against the DB: its result names the list.
    expect(JSON.stringify(r.history)).toContain("Geheimer Listenname");
  });

  it("answers a non-member with 404 and never calls the model", async () => {
    const stranger = await db.user.create({ data: { googleSub: "g-s", email: "s@example.com" } });
    const llm = new FakeLlm([fakeText("nie")]);
    await expectApiError(handleAgentTurn({ db, llm, userId: stranger.id, log }, projectId, body("x")), 404);
    expect(llm.requests).toHaveLength(0);
  });

  it("answers malformed JSON with 400 and an oversized body with 413", async () => {
    const llm = new FakeLlm([]);
    await expectApiError(handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, "{nope"), 400, "Ungültige Anfrage");
    const huge = body("x", [{ role: "user", content: "ä".repeat(MAX_REQUEST_BYTES / 2 + 1) }]);
    await expectApiError(handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, huge), 413, "Nachricht zu groß");
  });

  it("answers an invalid history with 400 and the invalid-history message", async () => {
    const orphan = [{ role: "user", content: "a" }, { role: "tool", toolCallId: "x", content: "{}" }];
    await expectApiError(
      handleAgentTurn({ db, llm: new FakeLlm([]), userId: ownerId, log }, projectId, body("x", orphan)),
      400,
      INVALID_HISTORY_MESSAGE,
    );
  });

  it("maps a provider failure to 502 'Assistent gerade nicht erreichbar' and logs outcome unavailable", async () => {
    const llm = new FakeLlm([new LlmUnavailableError()]);
    await expectApiError(handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("x")), 502, AGENT_UNAVAILABLE_MESSAGE);
    expect(AGENT_UNAVAILABLE_MESSAGE).toBe("Assistent gerade nicht erreichbar");
    expect(JSON.parse(lines[0])).toMatchObject({ event: "agent_turn", outcome: "unavailable", projectId });
  });

  it("logs outcome round_limit when the turn hits the limit", async () => {
    const llm = new FakeLlm(Array.from({ length: 6 }, () => fakeToolCalls([{ name: "get_suggestions", args: {} }])));
    await handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("x"));
    expect(JSON.parse(lines[0])).toMatchObject({ outcome: "round_limit", rounds: 6 });
  });

  it("logs outcome truncated when the answer was cut at max_tokens", async () => {
    const llm = new FakeLlm([fakeTruncated(null, { completionTokens: 12_000 })]);
    await handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("x"));
    expect(JSON.parse(lines[0])).toMatchObject({ outcome: "truncated", completionTokens: 12_000 });
  });

  it("offers no recipe tools when the project has recipes off, and all when on", async () => {
    const off = new FakeLlm([fakeText("ok")]);
    await handleAgentTurn({ db, llm: off, userId: ownerId, log }, projectId, body("x"));
    expect(off.requests[0].tools.map((t) => t.name)).not.toContain("get_recipes");

    await db.project.update({ where: { id: projectId }, data: { recipesEnabled: true } });
    const on = new FakeLlm([fakeText("ok")]);
    await handleAgentTurn({ db, llm: on, userId: ownerId, log }, projectId, body("x"));
    expect(on.requests[0].tools.map((t) => t.name)).toContain("get_recipes");
  });

  it("logs token counts but no message content", async () => {
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "get_project_overview", args: {} }], { promptTokens: 100, completionTokens: 5, cachedTokens: 64 }),
      fakeText("Du hast 1 Liste.", { promptTokens: 180, completionTokens: 9, cachedTokens: 64 }),
    ]);
    await handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("Was habe ich offen?"));
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]);
    expect(entry).toMatchObject({ event: "agent_turn", outcome: "ok", rounds: 2, promptTokens: 280, completionTokens: 14, cachedTokens: 128, projectId });
    expect(typeof entry.durationMs).toBe("number");
    for (const content of ["Was habe ich offen?", "Du hast 1 Liste.", "Geheimer Listenname", "Haushalt"]) {
      expect(lines[0]).not.toContain(content);
    }
  });
});

// Failed turns still consumed successful rounds; their cost must not disappear from calibration.
describe("failed turn usage", () => {
  it("logs the partial usage as unavailable when a later round fails", async () => {
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "get_catalog", args: {} }], { promptTokens: 100, completionTokens: 10, cachedTokens: 50 }),
      new LlmUnavailableError(),
    ]);
    await expectApiError(handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("x")), 502);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ outcome: "unavailable", rounds: 1, promptTokens: 100, completionTokens: 10, cachedTokens: 50 });
  });

  it("logs outcome error with usage when membership is revoked mid-turn", async () => {
    // Dependency injection simulates another member revoking access after the model has charged us.
    const llm = { complete: async () => {
      await db.membership.deleteMany({ where: { projectId, userId: ownerId } });
      return fakeToolCalls([{ id: "c1", name: "get_catalog", args: {} }], { promptTokens: 100 });
    } };
    await expectApiError(handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("x")), 404);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ outcome: "error", rounds: 1, promptTokens: 100 });
  });

  it("logs unexpected loop errors with partial usage and preserves the error", async () => {
    const failure = new Error("unexpected provider failure");
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "get_catalog", args: {} }], { promptTokens: 42 }), failure,
    ]);
    await expect(handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("x"))).rejects.toBe(failure);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ outcome: "error", rounds: 1, promptTokens: 42 });
  });

  it("does not log validation or initial membership errors before the loop", async () => {
    const llm = new FakeLlm([]);
    await expectApiError(handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, "{"), 400);
    await db.membership.deleteMany({ where: { projectId, userId: ownerId } });
    await expectApiError(handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("x")), 404);
    expect(lines).toEqual([]);
  });
});

// Slice 24: the response carries the cards, and card events reach the model as a note.
describe("handleAgentTurn — proposals and card events", () => {
  const EVENT_ID = "33333333-3333-4333-8333-333333333333";

  it("answers a plain turn with proposals: []", async () => {
    const result = await handleAgentTurn({ db, llm: new FakeLlm([fakeText("Hallo")]), userId: ownerId, log }, projectId, body("Hi"));
    expect(result.proposals).toEqual([]);
    expect(result.reply).toBe("Hallo");
  });

  it("returns the card a proposal tool produced and writes no list", async () => {
    const llm = new FakeLlm([
      fakeToolCalls([{ name: "propose_new_list", args: { name: "Party", entries: [{ name: "Chips" }] } }]),
      fakeText("Vorschlag bereit"),
    ]);
    const before = await db.list.count();
    const result = await handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, body("Party-Liste"));
    expect(result.proposals.map((p) => p.kind)).toEqual(["new_list"]);
    expect(await db.list.count()).toBe(before);
  });

  it("prepends the card-event note to the stored user message", async () => {
    const llm = new FakeLlm([fakeText("ok")]);
    const raw = JSON.stringify({
      history: [],
      message: { text: "weiter" },
      cardEvents: [{ proposalId: EVENT_ID, status: "discarded", title: "Katalog-Änderungen" }],
    });
    const result = await handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, raw);
    const first = result.history[0];
    expect(first.role).toBe("user");
    expect(first.content).toMatch(/^\[Karten: „Katalog-Änderungen" \(33333333-3333-4333-8333-333333333333\) verworfen\]\n\nweiter$/);
  });

  it("rejects a malformed cardEvents field with 400 before the model is called", async () => {
    const llm = new FakeLlm([fakeText("nie")]);
    const raw = JSON.stringify({ history: [], message: { text: "x" }, cardEvents: "x" });
    await expectApiError(handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, raw), 400, INVALID_HISTORY_MESSAGE);
    expect(llm.requests).toHaveLength(0);
  });
});
