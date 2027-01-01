import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { proposeAddEntriesTool } from "./proposeAddEntries";
import { proposeNewListTool } from "./proposeNewList";
import { proposeRecipeTool } from "./proposeRecipe";
import { ToolArgumentError, type ToolContext } from "./types";

const db = new PrismaClient();
let ctx: ToolContext;
let otherProjectId: string;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

beforeEach(async () => {
  await resetDb(db);
  const owner = await db.user.create({
    data: { googleSub: "g-o", email: "anna@example.com", displayName: "Anna Beispiel" },
  });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: owner.id } });
  await db.membership.create({ data: { projectId: project.id, userId: owner.id, role: "owner" } });
  otherProjectId = (await db.project.create({ data: { name: "Fremd", ownerId: owner.id } })).id;
  ctx = { db, projectId: project.id, userId: owner.id, recipesEnabled: true, now: new Date("2026-12-31T10:00:00Z") };
});

afterAll(async () => {
  await db.$disconnect();
});

/**
 * parseArgs + run, the way the dispatcher does it (validate untrusted args, then execute), so the
 * tests exercise the same two-step path the loop uses.
 */
const call = <A, R>(tool: { parseArgs(r: unknown): A; run(c: ToolContext, a: A): Promise<R> }, raw: unknown) =>
  tool.run(ctx, tool.parseArgs(raw));

describe("propose_new_list", () => {
  it("returns a new_list proposal with server-assigned uuids and writes nothing", async () => {
    const before = await db.list.count();
    const { proposal, forModel } = await call(proposeNewListTool, {
      name: "Wochenende",
      entries: [{ name: "Milch", quantity: 2, unit: "Liter" }, { name: "Tofu" }],
    });
    expect(proposal.kind).toBe("new_list");
    if (proposal.kind !== "new_list") return;
    expect(proposal.id).toMatch(UUID_RE);
    expect(proposal.listId).toMatch(UUID_RE);
    expect(proposal.lines.every((l) => UUID_RE.test(l.id))).toBe(true);
    expect(proposal.lines[0].unit).toBe("l");
    expect(forModel.proposalId).toBe(proposal.id);
    expect(await db.list.count()).toBe(before);
  });

  it.each([
    ["a string instead of an array", { name: "X", entries: "Milch" }],
    ["a string quantity", { name: "X", entries: [{ name: "Milch", quantity: "2" }] }],
    ["a negative quantity", { name: "X", entries: [{ name: "Milch", quantity: -1 }] }],
    // Finite inputs that overflow to Infinity inside round3 (it scales by 1000 first): they would
    // pass a finiteness check done BEFORE rounding and later serialise to null in JSON.
    ["a huge quantity (1e308)", { name: "X", entries: [{ name: "Milch", quantity: 1e308 }] }],
    ["Number.MAX_VALUE", { name: "X", entries: [{ name: "Milch", quantity: Number.MAX_VALUE }] }],
    ["51 entries", { name: "X", entries: Array.from({ length: 51 }, (_, i) => ({ name: `a${i}` })) }],
    ["no entries and no recipes", { name: "X", entries: [] }],
  ])("rejects %s", (_label, raw) => {
    expect(() => proposeNewListTool.parseArgs(raw)).toThrow(ToolArgumentError);
  });

  it("rejects recipes while recipes are off", async () => {
    ctx.recipesEnabled = false;
    const recipe = await db.recipe.create({
      data: { projectId: ctx.projectId, name: "Pasta", normalizedName: "pasta" },
    });
    await expect(
      call(proposeNewListTool, { name: "X", entries: [], recipes: [{ recipeId: recipe.id, count: 1 }] }),
    ).rejects.toThrow(ToolArgumentError);
  });

  it("rejects a recipe of another project like a missing one", async () => {
    const foreign = await db.recipe.create({
      data: { projectId: otherProjectId, name: "Pasta", normalizedName: "pasta" },
    });
    await expect(
      call(proposeNewListTool, { name: "X", entries: [], recipes: [{ recipeId: foreign.id, count: 1 }] }),
    ).rejects.toThrow(/recipe not found/);
  });
});

describe("propose_add_entries", () => {
  it("answers a foreign and a missing list with the same sentence", async () => {
    const foreign = await db.list.create({ data: { projectId: otherProjectId, name: "F" } });
    const missing = "11111111-1111-4111-8111-111111111111";
    for (const listId of [foreign.id, missing]) {
      await expect(call(proposeAddEntriesTool, { listId, entries: [{ name: "Milch" }] })).rejects.toThrow(
        "Liste nicht gefunden",
      );
    }
  });

  it("refuses a completed list", async () => {
    const done = await db.list.create({
      data: { projectId: ctx.projectId, name: "Alt", status: "completed", completedAt: new Date() },
    });
    await expect(call(proposeAddEntriesTool, { listId: done.id, entries: [{ name: "Milch" }] })).rejects.toThrow(
      "Die Liste ist bereits abgeschlossen",
    );
  });

  it("proposes entries for an open list and carries its name", async () => {
    const open = await db.list.create({ data: { projectId: ctx.projectId, name: "Einkauf" } });
    const { proposal } = await call(proposeAddEntriesTool, { listId: open.id, entries: [{ name: "Milch" }] });
    expect(proposal).toMatchObject({ kind: "add_entries", listId: open.id, listName: "Einkauf" });
  });

  it("rejects an empty entries array", () => {
    expect(() => proposeAddEntriesTool.parseArgs({ listId: "11111111-1111-4111-8111-111111111111", entries: [] })).toThrow(
      ToolArgumentError,
    );
  });
});

describe("propose_recipe", () => {
  it("flags an existing recipe name and tells the model", async () => {
    await db.recipe.create({ data: { projectId: ctx.projectId, name: "Lasagne", normalizedName: "lasagne" } });
    const { proposal, forModel } = await call(proposeRecipeTool, { name: " lasagne ", lines: [{ name: "Nudeln" }] });
    expect(proposal).toMatchObject({ kind: "recipe", nameTaken: true, label: "Rezept" });
    expect(forModel.notes).toContain("Rezeptname existiert bereits");
  });

  it("is hidden while recipes are off", () => {
    expect(proposeRecipeTool.requiresRecipes).toBe(true);
  });
});

describe("forModel", () => {
  it("carries no member email or display name", async () => {
    const { forModel } = await call(proposeNewListTool, { name: "X", entries: [{ name: "Milch" }] });
    const text = JSON.stringify(forModel);
    expect(text).not.toContain("anna@example.com");
    expect(text).not.toContain("Anna Beispiel");
  });
});
