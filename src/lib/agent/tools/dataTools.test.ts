import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { runToolCall } from "./registry";
import type { ToolContext } from "./types";

const db = new PrismaClient();
let ctx: ToolContext;
// A second project the caller ALSO belongs to: the dangerous case for cross-project ids, because
// a plain membership check would let its data through.
let otherProjectId: string;

beforeEach(async () => {
  await resetDb(db);
  const owner = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com" } });
  const project = await db.project.create({
    data: { name: "Haushalt", ownerId: owner.id, recipesEnabled: true },
  });
  const other = await db.project.create({ data: { name: "Camping", ownerId: owner.id, recipesEnabled: true } });
  for (const p of [project, other]) {
    await db.membership.create({ data: { projectId: p.id, userId: owner.id, role: "owner" } });
  }
  otherProjectId = other.id;
  ctx = { db, projectId: project.id, userId: owner.id, recipesEnabled: true, now: new Date() };
});

afterAll(async () => {
  await db.$disconnect();
});

async function article(name: string, projectId = ctx.projectId) {
  return db.catalogItem.create({
    data: { projectId, name, normalizedName: name.toLowerCase(), defaultUnit: "l", defaultCategory: "Kühlregal" },
  });
}

async function recipe(name: string, projectId = ctx.projectId) {
  return db.recipe.create({ data: { projectId, name, normalizedName: name.toLowerCase() } });
}

/** Runs a tool through the dispatcher, as the loop does, and parses its result. */
async function run(name: string, args: unknown = {}, context = ctx) {
  const out = await runToolCall(context, { id: "c1", name, arguments: JSON.stringify(args) });
  return { result: JSON.parse(out.content), summary: out.summary };
}

describe("search_catalog", () => {
  it("finds by substring", async () => {
    await article("Buttermilch");
    await article("Brot");
    const { result, summary } = await run("search_catalog", { query: "milch" });
    expect(result.articles).toEqual([
      { id: expect.any(String), name: "Buttermilch", unit: "l", category: "Kühlregal" },
    ]);
    expect(summary).toBe("1 Artikel gefunden");
  });

  it("caps at 20", async () => {
    for (let i = 10; i < 35; i++) await article(`Tee ${i}`);
    expect((await run("search_catalog", { query: "tee" })).result.articles).toHaveLength(20);
  });

  it("requires a query", async () => {
    expect((await run("search_catalog", {})).result).toEqual({ error: "query must be a non-empty string" });
  });
});

describe("get_catalog", () => {
  it("reports usage counts and the favourite flag, and only this project's articles", async () => {
    const milch = await article("Milch");
    await article("Zelt", otherProjectId);
    const list = await db.list.create({ data: { projectId: ctx.projectId, name: "L" } });
    await db.listItem.create({ data: { listId: list.id, catalogItemId: milch.id, sortIndex: 0 } });
    const r = await recipe("Kakao");
    await db.recipeItem.create({ data: { recipeId: r.id, catalogItemId: milch.id, sortIndex: 0 } });
    await db.favorite.create({ data: { projectId: ctx.projectId, catalogItemId: milch.id } });

    const { result, summary } = await run("get_catalog");
    expect(result.articles).toEqual([
      { id: milch.id, name: "Milch", unit: "l", category: "Kühlregal", listCount: 1, recipeCount: 1, favorite: true },
    ]);
    expect(summary).toBe("Katalog gelesen (1 Artikel)");
  });
});

describe("get_list", () => {
  it("returns the entries of a list in this project", async () => {
    const milch = await article("Milch");
    const list = await db.list.create({ data: { projectId: ctx.projectId, name: "Wocheneinkauf" } });
    await db.listItem.create({
      data: { listId: list.id, catalogItemId: milch.id, quantity: 1, unit: "l", sortIndex: 0 },
    });
    const { result, summary } = await run("get_list", { listId: list.id });
    expect(result).toEqual({
      id: list.id,
      name: "Wocheneinkauf",
      status: "active",
      entries: [{ name: "Milch", quantity: 1, unit: "l", category: null, checked: false }],
    });
    expect(summary).toBe("Liste „Wocheneinkauf“ gelesen");
  });

  it("refuses a list of another project the caller also belongs to", async () => {
    const foreign = await db.list.create({ data: { projectId: otherProjectId, name: "Packliste" } });
    expect((await run("get_list", { listId: foreign.id })).result).toEqual({ error: "Liste nicht gefunden" });
  });

  it("refuses a list of a project the caller does not belong to, with the same answer", async () => {
    const stranger = await db.user.create({ data: { googleSub: "g-s", email: "s@example.com" } });
    const strangers = await db.project.create({ data: { name: "Fremd", ownerId: stranger.id } });
    const foreign = await db.list.create({ data: { projectId: strangers.id, name: "Geheim" } });
    expect((await run("get_list", { listId: foreign.id })).result).toEqual({ error: "Liste nicht gefunden" });
  });

  it("answers a missing and a malformed id", async () => {
    expect((await run("get_list", { listId: randomUUID() })).result).toEqual({ error: "Liste nicht gefunden" });
    expect((await run("get_list", { listId: "abc" })).result).toEqual({ error: "listId must be a uuid" });
  });
});

describe("recipe tools", () => {
  it("get_recipes lists this project's recipes with their line counts", async () => {
    const milch = await article("Milch");
    const r = await recipe("Kakao");
    await db.recipeItem.create({ data: { recipeId: r.id, catalogItemId: milch.id, sortIndex: 0 } });
    await recipe("Fremdrezept", otherProjectId);
    const { result, summary } = await run("get_recipes");
    expect(result).toEqual({ recipes: [{ id: r.id, name: "Kakao", lineCount: 1 }] });
    expect(summary).toBe("1 Rezepte gelesen");
  });

  it("get_recipe returns one recipe's lines", async () => {
    const milch = await article("Milch");
    const r = await recipe("Kakao");
    await db.recipeItem.create({
      data: { recipeId: r.id, catalogItemId: milch.id, quantity: 0.25, unit: "l", sortIndex: 0 },
    });
    const { result, summary } = await run("get_recipe", { recipeId: r.id });
    expect(result).toEqual({ id: r.id, name: "Kakao", lines: [{ name: "Milch", quantity: 0.25, unit: "l" }] });
    expect(summary).toBe("Rezept „Kakao“ gelesen");
  });

  it("get_recipe refuses a recipe of another project", async () => {
    const foreign = await recipe("Lagerfeuer", otherProjectId);
    expect((await run("get_recipe", { recipeId: foreign.id })).result).toEqual({ error: "Rezept nicht gefunden" });
  });

  it("recipe tools are unknown while recipes are off", async () => {
    const off = { ...ctx, recipesEnabled: false };
    expect((await run("get_recipes", {}, off)).result).toEqual({ error: "unknown tool: get_recipes" });
    expect((await run("get_recipe", { recipeId: randomUUID() }, off)).result).toEqual({
      error: "unknown tool: get_recipe",
    });
  });
});
