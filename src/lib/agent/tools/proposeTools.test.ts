import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { proposeAddEntriesTool } from "./proposeAddEntries";
import { proposeFavoritesTool } from "./proposeFavorites";
import { proposeCatalogChangesTool } from "./proposeCatalogChanges";
import { proposeNewListTool } from "./proposeNewList";
import { proposeRecipeTool } from "./proposeRecipe";
import { randomUUID } from "node:crypto";
import { MAX_CATALOG_CHANGES_PER_CARD, MAX_PROPOSAL_LINES, MAX_PROPOSAL_RECIPES } from "../config";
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
        ["no entries and no recipes", { name: "X", entries: [] }],
  ])("rejects %s", (_label, raw) => {
    expect(() => proposeNewListTool.parseArgs(raw)).toThrow(ToolArgumentError);
  });

  it("accepts exactly MAX_PROPOSAL_LINES entries and rejects one more with an actionable German error", () => {
    const entries = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `a${i}` }));
    expect(MAX_PROPOSAL_LINES).toBe(100);
    expect(proposeNewListTool.parseArgs({ name: "X", entries: entries(100) }).entries).toHaveLength(100);
    let error: unknown;
    try {
      proposeNewListTool.parseArgs({ name: "X", entries: entries(101) });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ToolArgumentError);
    expect((error as Error).message).toMatch(/höchstens 100 Einträge/);
    expect((error as Error).message).toMatch(/Folgekarte/);
    expect((error as Error).message).toMatch(/stillschweigend/);
  });

  it("caps recipes at MAX_PROPOSAL_RECIPES (same limit as the apply parser)", () => {
    const recipes = (n: number) => Array.from({ length: n }, () => ({ recipeId: randomUUID(), count: 1 }));
    expect(proposeNewListTool.parseArgs({ name: "X", entries: [], recipes: recipes(MAX_PROPOSAL_RECIPES) }).recipes).toHaveLength(50);
    expect(() => proposeNewListTool.parseArgs({ name: "X", entries: [], recipes: recipes(MAX_PROPOSAL_RECIPES + 1) })).toThrow(ToolArgumentError);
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

describe("propose_catalog_changes", () => {
  /** Creates a catalog article (normalizedName derived like the app does). */
  async function article(name: string, extra: Record<string, unknown> = {}, projectId = ctx.projectId) {
    const { normalizeName } = await import("@/lib/catalog/normalize");
    return db.catalogItem.create({ data: { projectId, name, normalizedName: normalizeName(name), ...extra } });
  }

  it("proposes a rename with the lists and recipes that use the article", async () => {
    const joghurd = await article("Joghurd");
    const listA = await db.list.create({ data: { projectId: ctx.projectId, name: "A" } });
    const listB = await db.list.create({ data: { projectId: ctx.projectId, name: "B" } });
    for (const list of [listA, listB]) {
      await db.listItem.create({ data: { listId: list.id, catalogItemId: joghurd.id, sortIndex: 0 } });
    }
    const recipe = await db.recipe.create({ data: { projectId: ctx.projectId, name: "Müsli", normalizedName: "müsli" } });
    await db.recipeItem.create({ data: { recipeId: recipe.id, catalogItemId: joghurd.id, sortIndex: 0 } });

    const { proposal } = await call(proposeCatalogChangesTool, {
      changes: [{ type: "rename", catalogItemId: joghurd.id, newName: "Joghurt" }],
    });
    expect(proposal.kind).toBe("catalog");
    if (proposal.kind !== "catalog") return;
    expect(proposal.changes[0]).toMatchObject({ kind: "rename", fromName: "Joghurd", newName: "Joghurt", lists: 2, recipes: 1 });
    expect(proposal.recipeLabelSingular).toBe("Rezept");
  });

  it("turns a rename onto another article's name into a merge (favorite flag included)", async () => {
    const quack = await article("Quack");
    const quark = await article("Quark");
    await db.favorite.create({ data: { projectId: ctx.projectId, catalogItemId: quack.id } });
    const { proposal } = await call(proposeCatalogChangesTool, {
      changes: [{ type: "rename", catalogItemId: quack.id, newName: "quark" }],
    });
    if (proposal.kind !== "catalog") throw new Error("expected catalog");
    expect(proposal.changes[0]).toMatchObject({
      kind: "merge", fromId: quack.id, fromName: "Quack", intoId: quark.id, intoName: "Quark", favorite: true,
    });
  });

  it("keeps a case-only rename of the same article a rename", async () => {
    const milch = await article("milch");
    const { proposal } = await call(proposeCatalogChangesTool, {
      changes: [{ type: "rename", catalogItemId: milch.id, newName: "Milch" }],
    });
    if (proposal.kind !== "catalog") throw new Error("expected catalog");
    expect(proposal.changes[0].kind).toBe("rename");
  });

  it("normalises the unit of update_defaults", async () => {
    const mehl = await article("Mehl");
    const { proposal } = await call(proposeCatalogChangesTool, {
      changes: [{ type: "update_defaults", catalogItemId: mehl.id, unit: "Gramm", category: "Backen" }],
    });
    if (proposal.kind !== "catalog") throw new Error("expected catalog");
    expect(proposal.changes[0]).toMatchObject({ kind: "update_defaults", unit: "g", category: "Backen" });
  });

  it("answers a foreign article like a missing one: „Artikel nicht gefunden“", async () => {
    const foreign = await article("Fremd", {}, otherProjectId);
    await expect(
      call(proposeCatalogChangesTool, { changes: [{ type: "rename", catalogItemId: foreign.id, newName: "Eigen" }] }),
    ).rejects.toMatchObject({ status: 404, message: "Artikel nicht gefunden" });
  });

  it("rejects a merge into itself, an empty list and an update without fields", async () => {
    const milch = await article("Milch");
    await expect(call(proposeCatalogChangesTool, { changes: [{ type: "merge", fromId: milch.id, intoId: milch.id }] })).rejects.toBeInstanceOf(ToolArgumentError);
    expect(() => proposeCatalogChangesTool.parseArgs({ changes: [] })).toThrow(ToolArgumentError);
    expect(() => proposeCatalogChangesTool.parseArgs({ changes: [{ type: "update_defaults", catalogItemId: milch.id }] })).toThrow(ToolArgumentError);
    expect(() => proposeCatalogChangesTool.parseArgs({ changes: [{ type: "explode", catalogItemId: milch.id }] })).toThrow(ToolArgumentError);
  });

  // Owner UAT 2027-01-01: ~20 merges in one call exhausted MAX_OUTPUT_TOKENS (reasoning counts too).
  // The tool now caps a card at MAX_CATALOG_CHANGES_PER_CARD and tells the model to work in batches.
  it("caps a card at 5 changes with a correctable German error that asks for batches", () => {
    const one = { type: "rename", catalogItemId: "11111111-1111-4111-8111-111111111111", newName: "X" };
    expect(MAX_CATALOG_CHANGES_PER_CARD).toBe(5);
    expect(() => proposeCatalogChangesTool.parseArgs({ changes: Array(5).fill(one) })).not.toThrow();
    let message = "";
    try {
      proposeCatalogChangesTool.parseArgs({ changes: Array(6).fill(one) });
    } catch (e) {
      expect(e).toBeInstanceOf(ToolArgumentError);
      message = (e as Error).message;
    }
    expect(message).toMatch(/höchstens 5/);
    expect(message).toMatch(/Stapel|Batches/i);
  });

  it("tells the model in the tool description to propose at most 5 changes per card", () => {
    const d = proposeCatalogChangesTool.definition.description;
    expect(d).not.toContain("Bundle all corrections");
    expect(d).toMatch(/at most 5/);
  });

  it("writes nothing and exposes the proposal through toProposal", async () => {
    const joghurd = await article("Joghurd");
    const result = await call(proposeCatalogChangesTool, {
      changes: [{ type: "rename", catalogItemId: joghurd.id, newName: "Joghurt" }],
    });
    expect((await db.catalogItem.findUniqueOrThrow({ where: { id: joghurd.id } })).name).toBe("Joghurd");
    const split = proposeCatalogChangesTool.toProposal?.(result);
    expect(split?.proposal).toBe(result.proposal);
    expect(split?.modelResult).toBe(result.forModel);
  });
});

describe("propose_favorites", () => {
  it("returns a favorites proposal with server-assigned uuids and writes nothing", async () => {
    const before = await db.favorite.count();
    const { proposal, forModel } = await call(proposeFavoritesTool, { names: ["Milch", "Tofu"] });
    expect(proposal?.kind).toBe("favorites");
    if (proposal?.kind !== "favorites") return;
    expect(proposal.action).toBe("add");
    expect(proposal.id).toMatch(UUID_RE);
    expect(proposal.lines.every((l) => UUID_RE.test(l.id))).toBe(true);
    expect(forModel.proposalId).toBe(proposal.id);
    expect(await db.favorite.count()).toBe(before);
  });

  it("marks an existing favorite with a note but still proposes the other lines", async () => {
    const milch = await db.catalogItem.create({ data: { projectId: ctx.projectId, name: "Milch", normalizedName: "milch" } });
    await db.favorite.create({ data: { projectId: ctx.projectId, catalogItemId: milch.id } });
    const { proposal } = await call(proposeFavoritesTool, { names: ["Milch", "Tofu"] });
    if (proposal?.kind !== "favorites") throw new Error("expected a favorites proposal");
    expect(proposal.lines.find((l) => l.name === "Milch")?.note).toBe("already_favorite");
    expect(proposal.lines.find((l) => l.name === "Tofu")?.note).toBeNull();
  });

  it("returns NO proposal when every line is already a favorite, and tells the model plainly", async () => {
    const milch = await db.catalogItem.create({ data: { projectId: ctx.projectId, name: "Milch", normalizedName: "milch" } });
    await db.favorite.create({ data: { projectId: ctx.projectId, catalogItemId: milch.id } });
    const result = await call(proposeFavoritesTool, { names: ["Milch"] });
    expect(result.proposal).toBeNull();
    expect(result.forModel.proposalId).toBeNull();
    expect(JSON.stringify(result.forModel)).toContain("Nothing to do");
    expect(proposeFavoritesTool.toProposal?.(result)?.proposal).toBeNull();
    expect(typeof proposeFavoritesTool.marker(result)).toBe("string");
  });

  it("reports favorites lines with their own status, never „vorhanden“ for a not-yet-favorite article", async () => {
    const milch = await db.catalogItem.create({ data: { projectId: ctx.projectId, name: "Milch", normalizedName: "milch" } });
    const brot = await db.catalogItem.create({ data: { projectId: ctx.projectId, name: "Brot", normalizedName: "brot" } });
    await db.favorite.create({ data: { projectId: ctx.projectId, catalogItemId: brot.id } });
    const { forModel } = await call(proposeFavoritesTool, { names: ["Milch", "Brot", "Tofu"] });
    const status = (n: string) => forModel.lines.find((l) => l.name === n)?.status;
    expect(milch.id).toBeTruthy();
    // Existing catalog article, not yet a favorite: must NOT read as „already there“.
    expect(status("Milch")).toBe("im Katalog, wird Favorit");
    expect(status("Brot")).toBe("schon Favorit");
    expect(status("Tofu")).toBe("neu, wird angelegt und Favorit");
    expect(JSON.stringify(forModel.lines)).not.toContain("vorhanden");
  });

  it("reports a favorites removal line as „Favorit, wird entfernt“", async () => {
    const milch = await db.catalogItem.create({ data: { projectId: ctx.projectId, name: "Milch", normalizedName: "milch" } });
    const brot = await db.catalogItem.create({ data: { projectId: ctx.projectId, name: "Brot", normalizedName: "brot" } });
    await db.favorite.create({ data: { projectId: ctx.projectId, catalogItemId: milch.id } });
    const { forModel } = await call(proposeFavoritesTool, { action: "remove", names: ["Milch", "Brot"] });
    expect(forModel.lines.find((l) => l.name === "Milch")?.status).toBe("Favorit, wird entfernt");
    expect(forModel.lines.find((l) => l.name === "Brot")?.status).toBe("kein Favorit");
    expect(brot.id).toBeTruthy();
  });

  it("reports a remove of a non-catalog name to the model and proposes no line for it", async () => {
    const result = await call(proposeFavoritesTool, { action: "remove", names: ["Unbekannt"] });
    expect(result.proposal).toBeNull();
    expect(JSON.stringify(result.forModel)).toContain("Unbekannt");
  });

  it("rejects empty names, more than MAX_PROPOSAL_LINES names, non-arrays, long and non-string names, bad action", () => {
    const parse = (raw: unknown) => () => proposeFavoritesTool.parseArgs(raw);
    expect(parse({ names: [] })).toThrow(ToolArgumentError);
    expect(parse({ names: Array.from({ length: MAX_PROPOSAL_LINES + 1 }, (_, i) => `A${i}`) })).toThrow(/at most/);
    expect(parse({ names: "Milch" })).toThrow(/must be an array/);
    expect(parse({ names: [1] })).toThrow(ToolArgumentError);
    expect(parse({ names: ["x".repeat(500)] })).toThrow(ToolArgumentError);
    expect(parse({ names: ["Milch"], action: "delete" })).toThrow(/add or remove/);
    expect(proposeFavoritesTool.parseArgs({ names: ["Milch"] })).toMatchObject({ action: "add", replaces: null });
  });

  it("carries no member email or display name", async () => {
    const { forModel } = await call(proposeFavoritesTool, { names: ["Milch"] });
    const text = JSON.stringify(forModel);
    expect(text).not.toContain("anna@example.com");
    expect(text).not.toContain("Anna Beispiel");
  });
});
