import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { resetDb } from "@/test/reset-db";
import { MAX_AUDIO_BYTES } from "../config";
import { LlmUnavailableError } from "../llm/types";
import { handleTranscribe } from "./transcribe";
import { FakeTranscriber } from "./transcriber";
import { VOICE_ERROR_MESSAGES } from "./types";

const db = new PrismaClient();
let projectId: string;
let ownerId: string;
let lines: string[];
const log = (line: string) => lines.push(line);
const bytes = (n: number) => new Uint8Array(n).fill(1);

beforeEach(async () => {
  await resetDb(db);
  lines = [];
  const owner = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com" } });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: owner.id } });
  await db.membership.create({ data: { projectId: project.id, userId: owner.id, role: "owner" } });
  projectId = project.id;
  ownerId = owner.id;
});

afterAll(async () => {
  await db.$disconnect();
});

/** Expects the promise to reject with an ApiError of this status (and message, if given). */
async function expectApiError(promise: Promise<unknown>, status: number, message?: string) {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(status);
  if (message) expect((error as ApiError).message).toBe(message);
}

describe("handleTranscribe", () => {
  it("transcribes for a member and trims the text", async () => {
    const transcriber = new FakeTranscriber(["  Milch und Quark \n"]);
    expect(
      await handleTranscribe({ db, transcriber, userId: ownerId, log }, projectId, bytes(1000), "audio/mp4"),
    ).toEqual({ text: "Milch und Quark" });
    expect(transcriber.calls).toEqual([{ bytes: 1000, mimeType: "audio/mp4" }]);
  });

  it("answers a non-member with 404 and never calls the transcriber", async () => {
    const stranger = await db.user.create({ data: { googleSub: "g-s", email: "s@example.com" } });
    const transcriber = new FakeTranscriber(["nie"]);
    await expectApiError(
      handleTranscribe({ db, transcriber, userId: stranger.id, log }, projectId, bytes(10), "audio/mp4"),
      404,
    );
    expect(transcriber.calls).toHaveLength(0);
  });

  it("rejects empty (400), oversized (413) and non-audio (415) bodies before the membership check", async () => {
    const stranger = await db.user.create({ data: { googleSub: "g-s", email: "s@example.com" } });
    const transcriber = new FakeTranscriber([]);
    const deps = { db, transcriber, userId: stranger.id, log };
    // A stranger gets the body error (not 404): proves the cheap checks run first.
    await expectApiError(handleTranscribe(deps, projectId, bytes(0), "audio/mp4"), 400, "Keine Aufnahme");
    await expectApiError(
      handleTranscribe(deps, projectId, bytes(MAX_AUDIO_BYTES + 1), "audio/mp4"),
      413,
      "Aufnahme zu lang",
    );
    await expectApiError(handleTranscribe(deps, projectId, bytes(10), "text/plain"), 415, "Format nicht unterstützt");
    await expectApiError(handleTranscribe(deps, projectId, bytes(10), null), 415, "Format nicht unterstützt");
    expect(transcriber.calls).toHaveLength(0);
  });

  it("accepts a content type with codec parameters", async () => {
    const transcriber = new FakeTranscriber(["a", "b"]);
    const deps = { db, transcriber, userId: ownerId, log };
    await handleTranscribe(deps, projectId, bytes(10), "audio/webm;codecs=opus");
    await handleTranscribe(deps, projectId, bytes(10), "audio/mp4; codecs=mp4a.40.2");
    expect(transcriber.calls.map((c) => c.mimeType)).toEqual(["audio/webm", "audio/mp4"]);
  });

  it("maps a provider failure to 502 with the German message and logs outcome unavailable", async () => {
    const transcriber = new FakeTranscriber([new LlmUnavailableError()]);
    await expectApiError(
      handleTranscribe({ db, transcriber, userId: ownerId, log }, projectId, bytes(10), "audio/mp4"),
      502,
      VOICE_ERROR_MESSAGES.unavailable,
    );
    expect(JSON.parse(lines[0])).toMatchObject({ event: "agent_transcribe", outcome: "unavailable" });
  });

  it("logs outcome error and rethrows an unexpected failure", async () => {
    const boom = new Error("boom");
    const transcriber = new FakeTranscriber([boom]);
    await expect(
      handleTranscribe({ db, transcriber, userId: ownerId, log }, projectId, bytes(10), "audio/mp4"),
    ).rejects.toBe(boom);
    expect(JSON.parse(lines[0])).toMatchObject({ outcome: "error" });
  });

  it("logs numbers only, never the transcript", async () => {
    const transcriber = new FakeTranscriber(["Milch"]);
    await handleTranscribe({ db, transcriber, userId: ownerId, log }, projectId, bytes(1000), "audio/mp4");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({
      event: "agent_transcribe",
      projectId,
      outcome: "ok",
      bytes: 1000,
      promptTokens: 0,
      completionTokens: 0,
    });
    expect(lines[0]).not.toContain("Milch");
  });
});
