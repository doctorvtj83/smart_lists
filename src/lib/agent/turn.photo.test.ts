import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { PHOTO_MAX_DATA_URL_CHARS } from "./config";
import { FakeLlm, fakeText } from "./llm/fake";
import { PHOTO_HISTORY_MARKER } from "./photo/turnPhoto";
import { handleAgentTurn } from "./turn";

// Slice 25: the DB-backed photo turn (new file; turn.test.ts stays unchanged).
const db = new PrismaClient();
let projectId: string;
let ownerId: string;
let lines: string[];
const log = (line: string) => lines.push(line);
const JPEG = "data:image/jpeg;base64,/9j/4AAQ";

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

describe("handleAgentTurn with a photo", () => {
  it("accepts a photo without text and stores only the marker", async () => {
    const llm = new FakeLlm([fakeText("Ich sehe eine Einkaufsliste.")]);
    const raw = JSON.stringify({ history: [], message: { text: "", image: { dataUrl: JPEG } } });
    const r = await handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, raw);
    expect(r.reply).toBe("Ich sehe eine Einkaufsliste.");
    expect(r.proposals).toEqual([]);
    expect(llm.requests[0].messages.at(-1)?.content).toEqual([{ type: "image", dataUrl: JPEG }]);
    expect(r.history[0].content).toBe(PHOTO_HISTORY_MARKER);
  });

  it("accepts a ~1.6 MB body (the raised MAX_REQUEST_BYTES)", async () => {
    const prefix = "data:image/jpeg;base64,";
    const dataUrl = prefix + "A".repeat(PHOTO_MAX_DATA_URL_CHARS - 10 - prefix.length);
    const raw = JSON.stringify({ history: [], message: { text: "Liste", image: { dataUrl } } });
    expect(raw.length).toBeGreaterThan(1_400_000);
    const r = await handleAgentTurn({ db, llm: new FakeLlm([fakeText("ok")]), userId: ownerId, log }, projectId, raw);
    expect(r.reply).toBe("ok");
  });

  it("keeps the card-event note in the text part and the marker in the history", async () => {
    const llm = new FakeLlm([fakeText("ok")]);
    const raw = JSON.stringify({
      history: [],
      message: { text: "Liste", image: { dataUrl: JPEG } },
      cardEvents: [{ proposalId: "33333333-3333-4333-8333-333333333333", status: "applied", title: "Einkauf", listId: "44444444-4444-4444-8444-444444444444" }],
    });
    const r = await handleAgentTurn({ db, llm, userId: ownerId, log }, projectId, raw);
    const content = llm.requests[0].messages.at(-1)?.content;
    expect(Array.isArray(content) && content[0].type === "text" && content[0].text.startsWith("[Karten:")).toBe(true);
    expect(String(r.history[0].content).startsWith(PHOTO_HISTORY_MARKER)).toBe(true);
  });

  it("never writes the image to the usage log", async () => {
    const raw = JSON.stringify({ history: [], message: { text: "", image: { dataUrl: JPEG } } });
    await handleAgentTurn({ db, llm: new FakeLlm([fakeText("ok")]), userId: ownerId, log }, projectId, raw);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain("base64");
  });
});
