import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { ApiError } from "@/lib/http/errors";
import { runToolCall, toolDefinitions } from "./registry";
import type { ToolContext } from "./types";

const db = new PrismaClient();
let ctx: ToolContext;

beforeEach(async () => {
  await resetDb(db);
  const owner = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com" } });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: owner.id } });
  await db.membership.create({ data: { projectId: project.id, userId: owner.id, role: "owner" } });
  await db.list.create({ data: { projectId: project.id, name: "Wocheneinkauf" } });
  ctx = { db, projectId: project.id, userId: owner.id, recipesEnabled: false, now: new Date() };
});

afterAll(async () => {
  await db.$disconnect();
});

describe("toolDefinitions", () => {
  it("offers all eight tools in the fixed order when recipes are on", () => {
    expect(toolDefinitions({ recipesEnabled: true }).map((d) => d.name)).toEqual([
      "get_project_overview",
      "get_recent_completed_lists",
      "get_suggestions",
      "search_catalog",
      "get_catalog",
      "get_list",
      "get_recipes",
      "get_recipe",
    ]);
  });

  it("hides the recipe tools when recipes are off and keeps the fixed order", () => {
    expect(toolDefinitions({ recipesEnabled: false }).map((d) => d.name)).toEqual([
      "get_project_overview",
      "get_recent_completed_lists",
      "get_suggestions",
      "search_catalog",
      "get_catalog",
      "get_list",
    ]);
  });

  it("returns toolDefinitions byte-identical across calls", () => {
    // The tool definitions are part of the cached request prefix (spec §6.2).
    expect(JSON.stringify(toolDefinitions({ recipesEnabled: true }))).toBe(
      JSON.stringify(toolDefinitions({ recipesEnabled: true })),
    );
  });

  it("gives every tool an object schema that forbids unknown keys", () => {
    for (const definition of toolDefinitions({ recipesEnabled: true })) {
      expect(definition.parameters).toMatchObject({ type: "object", additionalProperties: false });
      expect(definition.description.length).toBeGreaterThan(10);
    }
  });
  it("tells the model that get_list wants the id, never the list's name", () => {
    // The owner UAT showed the model passing a list NAME ("261228") as listId, wasting a round.
    const getList = toolDefinitions({ recipesEnabled: true }).find((tool) => tool.name === "get_list");
    expect(JSON.stringify(getList?.parameters)).toContain("not the list's name");
  });
});

describe("runToolCall", () => {
  it("runs a tool and returns its JSON result with a summary", async () => {
    const out = await runToolCall(ctx, { id: "c1", name: "get_project_overview", arguments: "{}" });
    expect(out.toolCallId).toBe("c1");
    expect(out.name).toBe("get_project_overview");
    expect(JSON.parse(out.content).projectName).toBe("Haushalt");
    expect(out.summary).toBe("Projektübersicht gelesen");
  });

  it("treats empty arguments as {}", async () => {
    const out = await runToolCall(ctx, { id: "c1", name: "get_suggestions", arguments: "" });
    expect(JSON.parse(out.content)).toEqual({ articles: [] });
  });

  it("answers non-JSON arguments with an error result, not a throw", async () => {
    const out = await runToolCall(ctx, { id: "c1", name: "get_suggestions", arguments: "{not json" });
    expect(JSON.parse(out.content)).toEqual({ error: "arguments are not valid JSON" });
    expect(out.summary).toBeNull();
  });

  it("answers an unknown tool with an error result", async () => {
    const out = await runToolCall(ctx, { id: "c1", name: "delete_everything", arguments: "{}" });
    expect(JSON.parse(out.content)).toEqual({ error: "unknown tool: delete_everything" });
    expect(out.summary).toBeNull();
  });

  it("answers invalid arguments with the validator's message", async () => {
    const out = await runToolCall(ctx, {
      id: "c1",
      name: "get_recent_completed_lists",
      arguments: JSON.stringify({ limit: 50 }),
    });
    expect(JSON.parse(out.content)).toEqual({ error: "limit must be an integer between 1 and 10" });
  });

  it("throws 404 when the caller is no longer a member", async () => {
    const stranger = await db.user.create({ data: { googleSub: "g-s", email: "s@example.com" } });
    const call = runToolCall({ ...ctx, userId: stranger.id }, {
      id: "c1",
      name: "get_project_overview",
      arguments: "{}",
    });
    await expect(call).rejects.toBeInstanceOf(ApiError);
    await expect(call).rejects.toMatchObject({ status: 404 });
  });
});
