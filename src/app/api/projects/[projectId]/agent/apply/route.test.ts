import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDb } from "@/test/reset-db";

// The session is the one thing a route test cannot produce: Auth.js needs a real cookie. The mock
// answers with whichever user the test sets; everything below it (core, Prisma, Neon) is real.
let sessionUserId = "";
vi.mock("@/lib/auth/session", () => ({ requireUserId: async () => sessionUserId }));

import { POST } from "./route";

const db = new PrismaClient();
let projectId: string;

beforeEach(async () => {
  await resetDb(db);
  const owner = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com", displayName: "Anna" } });
  sessionUserId = owner.id;
  projectId = (await db.project.create({ data: { name: "Haushalt", ownerId: owner.id } })).id;
  await db.membership.create({ data: { projectId, userId: owner.id, role: "owner" } });
  vi.stubEnv("OPENROUTER_APP_API_KEY", "test-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await db.$disconnect();
});

const call = (body: string, headers: Record<string, string> = {}) =>
  POST(new Request("http://localhost/apply", { method: "POST", body, headers }), {
    params: Promise.resolve({ projectId }),
  });

const validBody = () =>
  JSON.stringify({
    kind: "new_list",
    proposalId: randomUUID(),
    listId: randomUUID(),
    name: "Wochenende",
    entries: [{ itemId: randomUUID(), name: "Milch", catalogItemId: null, quantity: 2, unit: "l", category: null }],
    recipes: [],
  });

describe("POST /api/projects/[projectId]/agent/apply", () => {
  it("answers 404 when the assistant is not configured", async () => {
    vi.stubEnv("OPENROUTER_APP_API_KEY", "");
    const response = await call(validBody());
    expect(response.status).toBe(404);
  });

  it("answers 413 from the content-length header without reading the body", async () => {
    const response = await call("{}", { "content-length": "70000" });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "Vorschlag zu groß" });
  });

  it("applies a valid body and returns the link", async () => {
    const response = await call(validBody());
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toMatchObject({ linkLabel: "Liste öffnen" });
    expect(json.href).toMatch(/^\/lists\//);
    expect(await db.list.count({ where: { projectId } })).toBe(1);
  });

  it("answers a malformed body with a German 400", async () => {
    const response = await call(JSON.stringify({ kind: "nope" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Ungültiger Vorschlag" });
  });
});
