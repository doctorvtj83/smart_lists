import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { resetDb } from "@/test/reset-db";
import { MAX_APPLY_REQUEST_BYTES } from "../config";
import { applyProposal, handleApply } from "./apply";
import type { ApplyEntry, ApplyRequest } from "./types";

const db = new PrismaClient();
let ownerId: string;
let memberId: string;
let outsiderId: string;
let projectId: string;
let foreignProjectId: string;

beforeEach(async () => {
  await resetDb(db);
  const mk = (sub: string, name: string) =>
    db.user.create({ data: { googleSub: sub, email: `${sub}@example.com`, displayName: name } });
  ownerId = (await mk("g-o", "Anna")).id;
  memberId = (await mk("g-m", "Ben")).id;
  outsiderId = (await mk("g-x", "Xaver")).id;
  const project = await db.project.create({ data: { name: "Haushalt", ownerId, recipesEnabled: true } });
  projectId = project.id;
  await db.membership.create({ data: { projectId, userId: ownerId, role: "owner" } });
  await db.membership.create({ data: { projectId, userId: memberId, role: "member" } });
  const foreign = await db.project.create({ data: { name: "Fremd", ownerId: outsiderId, recipesEnabled: true } });
  foreignProjectId = foreign.id;
  await db.membership.create({ data: { projectId: foreignProjectId, userId: outsiderId, role: "owner" } });
});

afterAll(async () => {
  await db.$disconnect();
});

const ctx = () => ({ projectId, userId: ownerId });

/**
 * Simulates the LOSING side of a check-then-create race: the first `findUnique` on the given model
 * answers null (the row did not exist yet when this request looked) although a concurrent request
 * has meanwhile committed it, so the following create hits the unique constraint. Every other call
 * passes through to the real client.
 */
function loseFirstLookup(client: PrismaClient, model: "list" | "recipe"): PrismaClient {
  let lookedUp = false;
  const bindIfFunction = (target: object, key: string | symbol) => {
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  };
  return new Proxy(client, {
    get(target, key) {
      if (key !== model) return bindIfFunction(target, key);
      return new Proxy(target[model], {
        get(delegate, method) {
          if (method !== "findUnique") return bindIfFunction(delegate, method);
          return async (...args: unknown[]) => {
            if (!lookedUp) {
              lookedUp = true;
              return null;
            }
            return (delegate.findUnique as (...a: unknown[]) => unknown)(...args);
          };
        },
      });
    },
  });
}

/** An apply entry with sensible defaults; a fresh item id per call like the server assigns. */
function entry(over: Partial<ApplyEntry> & { name: string }): ApplyEntry {
  return { itemId: randomUUID(), catalogItemId: null, quantity: null, unit: null, category: null, ...over };
}

const newListRequest = (entries: ApplyEntry[], over: Partial<ApplyRequest> = {}): ApplyRequest =>
  ({ kind: "new_list", proposalId: randomUUID(), listId: randomUUID(), name: "Wochenende", entries, recipes: [], ...over }) as ApplyRequest;

describe("applyProposal: new_list", () => {
  it("creates a new list with entries once, even when applied twice", async () => {
    const request = newListRequest([
      entry({ name: "Milch", quantity: 2, unit: "l" }),
      entry({ name: "Tofu" }),
    ]);
    const first = await applyProposal(db, ctx(), request);
    const second = await applyProposal(db, ctx(), request);
    if (request.kind !== "new_list") throw new Error("unreachable");
    // The result carries the PERSISTED name and the list id, so the model can find the list later.
    expect(first).toEqual({ href: `/lists/${request.listId}`, linkLabel: "Liste öffnen", name: "Wochenende", entityId: request.listId });
    expect(second).toEqual(first);
    expect(await db.list.count({ where: { projectId } })).toBe(1);
    const items = await db.listItem.findMany({ where: { listId: request.listId }, include: { catalogItem: true } });
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.catalogItem.name === "Milch")?.quantity).toBe(2);
  });

  it("never stores a unit without a quantity", async () => {
    const request = newListRequest([entry({ name: "Butter", quantity: null, unit: "g" })]);
    await applyProposal(db, ctx(), request);
    const row = await db.listItem.findFirstOrThrow({ where: { list: { projectId } } });
    expect(row.unit).toBeNull();
  });

  it("normalises a tampered unit through the unit vocabulary", async () => {
    await applyProposal(db, ctx(), newListRequest([entry({ name: "Mehl", quantity: 500, unit: "Gramm" })]));
    const row = await db.listItem.findFirstOrThrow({ where: { list: { projectId } } });
    expect(row.unit).toBe("g");
  });

  it("reuses an article another member created meanwhile", async () => {
    // The card said „Quark: neu“ (catalogItemId null); someone created it before the tap.
    const request = newListRequest([entry({ name: "Quark" })]);
    await db.catalogItem.create({ data: { projectId, name: "Quark", normalizedName: "quark" } });
    await applyProposal(db, ctx(), request);
    expect(await db.catalogItem.count({ where: { projectId, normalizedName: "quark" } })).toBe(1);
  });

  it("uses the current name of a renamed article", async () => {
    const article = await db.catalogItem.create({ data: { projectId, name: "Milch", normalizedName: "milch" } });
    await db.catalogItem.update({ where: { id: article.id }, data: { name: "Vollmilch", normalizedName: "vollmilch" } });
    await applyProposal(db, ctx(), newListRequest([entry({ name: "Milch", catalogItemId: article.id })]));
    expect(await db.catalogItem.count({ where: { projectId } })).toBe(1);
    const row = await db.listItem.findFirstOrThrow({ where: { list: { projectId } }, include: { catalogItem: true } });
    expect(row.catalogItem.name).toBe("Vollmilch");
  });

  it("falls back to the name when the article was deleted meanwhile", async () => {
    const article = await db.catalogItem.create({ data: { projectId, name: "Milch", normalizedName: "milch" } });
    await db.catalogItem.delete({ where: { id: article.id } });
    await applyProposal(db, ctx(), newListRequest([entry({ name: "Milch", catalogItemId: article.id })]));
    expect(await db.catalogItem.count({ where: { projectId, normalizedName: "milch" } })).toBe(1);
  });

  it("refuses a list id that lives in another project", async () => {
    const foreign = await db.list.create({ data: { projectId: foreignProjectId, name: "Fremd" } });
    await expect(
      applyProposal(db, ctx(), newListRequest([entry({ name: "Milch" })], { listId: foreign.id })),
    ).rejects.toMatchObject({ status: 409, message: "Vorschlag passt nicht zu diesem Projekt" });
    expect(await db.listItem.count()).toBe(0);
  });

  it("rolls a half-created list back", async () => {
    const other = await db.list.create({ data: { projectId, name: "Andere" } });
    const clash = randomUUID();
    const catalog = await db.catalogItem.create({ data: { projectId, name: "Reis", normalizedName: "reis" } });
    await db.listItem.create({ data: { id: clash, listId: other.id, catalogItemId: catalog.id, sortIndex: 0 } });
    const request = newListRequest([entry({ name: "Milch" }), entry({ name: "Tofu", itemId: clash })]);
    await expect(applyProposal(db, ctx(), request)).rejects.toMatchObject({ status: 409 });
    if (request.kind !== "new_list") throw new Error("unreachable");
    expect(await db.list.findUnique({ where: { id: request.listId } })).toBeNull();
  });

  it("applies recipes to the new list and replays without doubling", async () => {
    const recipe = await db.recipe.create({ data: { projectId, name: "Pasta", normalizedName: "pasta" } });
    const nudeln = await db.catalogItem.create({ data: { projectId, name: "Nudeln", normalizedName: "nudeln" } });
    await db.recipeItem.create({ data: { recipeId: recipe.id, catalogItemId: nudeln.id, quantity: 100, unit: "g", sortIndex: 0 } });
    const request = newListRequest([], { recipes: [{ recipeId: recipe.id, count: 2 }] });
    await applyProposal(db, ctx(), request);
    await applyProposal(db, ctx(), request);
    const rows = await db.listItem.findMany({ where: { list: { projectId } } });
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity).toBe(200);
  });

  it("refuses recipes while recipes are off, and creates nothing", async () => {
    await db.project.update({ where: { id: projectId }, data: { recipesEnabled: false } });
    const request = newListRequest([], { recipes: [{ recipeId: randomUUID(), count: 1 }] });
    await expect(applyProposal(db, ctx(), request)).rejects.toMatchObject({
      status: 409,
      message: "Rezepte sind in diesem Projekt ausgeschaltet",
    });
    expect(await db.list.count({ where: { projectId } })).toBe(0);
  });

  it("reports the name the list is persisted under (a user-renamed card), not a stale one", async () => {
    // A replay finds the list already stored; the authoritative name is the stored one.
    const request = newListRequest([], { name: "Rewe 02.01." });
    if (request.kind !== "new_list") throw new Error("unreachable");
    await db.list.create({ data: { id: request.listId, projectId, name: "Rewe 02.01." } });
    const result = await applyProposal(db, ctx(), { ...request, name: "Käse & Pizza" });
    expect(result).toMatchObject({ name: "Rewe 02.01.", entityId: request.listId });
  });

  it("creates an empty list when the card has no entries and no recipes", async () => {
    // Spec §5.2 does not forbid it (only PROPOSING an empty list is refused, Task 5), and the user
    // may have switched every line off on purpose: an empty list is a legal, useful result.
    const request = newListRequest([]);
    const first = await applyProposal(db, ctx(), request);
    const second = await applyProposal(db, ctx(), request);
    if (request.kind !== "new_list") throw new Error("unreachable");
    expect(first).toEqual({ href: `/lists/${request.listId}`, linkLabel: "Liste öffnen", name: "Wochenende", entityId: request.listId });
    expect(second).toEqual(first);
    expect(await db.list.count({ where: { projectId } })).toBe(1);
    expect(await db.listItem.count()).toBe(0);
  });

  it("treats a lost create race as a replay (P2002 on the list id)", async () => {
    const request = newListRequest([entry({ name: "Milch" })]);
    if (request.kind !== "new_list") throw new Error("unreachable");
    // The winning request: same id, same project, already committed.
    await db.list.create({ data: { id: request.listId, projectId, name: "Wochenende" } });
    const result = await applyProposal(loseFirstLookup(db, "list"), ctx(), request);
    expect(result).toEqual({ href: `/lists/${request.listId}`, linkLabel: "Liste öffnen", name: "Wochenende", entityId: request.listId });
    expect(await db.list.count({ where: { projectId } })).toBe(1);
    // The loser did not delete the list it did not create, and its entries landed once.
    expect(await db.listItem.count({ where: { listId: request.listId } })).toBe(1);
  });

  it("still refuses when the racing list id belongs to another project", async () => {
    const request = newListRequest([entry({ name: "Milch" })]);
    if (request.kind !== "new_list") throw new Error("unreachable");
    await db.list.create({ data: { id: request.listId, projectId: foreignProjectId, name: "Fremd" } });
    await expect(applyProposal(loseFirstLookup(db, "list"), ctx(), request)).rejects.toMatchObject({
      status: 409,
      message: "Vorschlag passt nicht zu diesem Projekt",
    });
  });
});

describe("applyProposal: add_entries", () => {
  const addRequest = (listId: string, entries: ApplyEntry[]): ApplyRequest => ({
    kind: "add_entries",
    proposalId: randomUUID(),
    listId,
    entries,
  });

  it("merges added entries into an existing row and does not double them on retry", async () => {
    const list = await db.list.create({ data: { projectId, name: "Einkauf" } });
    // An existing „2 l Milch“ row, created through the same funnel a user would use.
    await applyProposal(db, ctx(), addRequest(list.id, [entry({ name: "Milch", quantity: 2, unit: "l" })]));
    const request = addRequest(list.id, [entry({ name: "Milch", quantity: 1, unit: "l" })]);
    await applyProposal(db, ctx(), request);
    await applyProposal(db, ctx(), request);
    const rows = await db.listItem.findMany({ where: { listId: list.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity).toBe(3);
  });

  it("reports the persisted list name and id of the target list", async () => {
    const list = await db.list.create({ data: { projectId, name: "Rewe 02.01." } });
    const result = await applyProposal(db, ctx(), addRequest(list.id, [entry({ name: "Milch" })]));
    expect(result).toMatchObject({ name: "Rewe 02.01.", entityId: list.id });
  });

  it("refuses a list from another project and writes nothing", async () => {
    const foreign = await db.list.create({ data: { projectId: foreignProjectId, name: "Fremd" } });
    await expect(
      applyProposal(db, ctx(), addRequest(foreign.id, [entry({ name: "Milch" })])),
    ).rejects.toMatchObject({ status: 404, message: "Liste nicht gefunden" });
    expect(await db.listItem.count()).toBe(0);
  });

  it("refuses a list that does not exist", async () => {
    await expect(
      applyProposal(db, ctx(), addRequest(randomUUID(), [entry({ name: "Milch" })])),
    ).rejects.toMatchObject({ status: 404, message: "Liste nicht gefunden" });
  });

  it("refuses a completed list", async () => {
    const list = await db.list.create({ data: { projectId, name: "Alt", status: "completed", completedAt: new Date() } });
    await expect(
      applyProposal(db, ctx(), addRequest(list.id, [entry({ name: "Milch" })])),
    ).rejects.toMatchObject({ status: 409, message: "Die Liste ist bereits abgeschlossen" });
  });

  it("refuses an empty selection", async () => {
    const list = await db.list.create({ data: { projectId, name: "Einkauf" } });
    await expect(applyProposal(db, ctx(), addRequest(list.id, []))).rejects.toMatchObject({
      status: 400,
      message: "Nichts zu übernehmen",
    });
  });
});

describe("applyProposal: recipe", () => {
  const recipeRequest = (over: Partial<Extract<ApplyRequest, { kind: "recipe" }>> = {}): ApplyRequest => ({
    kind: "recipe",
    proposalId: randomUUID(),
    recipeId: randomUUID(),
    name: "Pfannkuchen",
    lines: [
      { name: "Mehl", catalogItemId: null, quantity: 125, unit: "g" },
      { name: "Salz", catalogItemId: null, quantity: null, unit: "Prise" },
    ],
    ...over,
  });

  it("creates a recipe with its lines and replays without duplicates", async () => {
    const request = recipeRequest();
    const first = await applyProposal(db, ctx(), request);
    await applyProposal(db, ctx(), request);
    if (request.kind !== "recipe") throw new Error("unreachable");
    expect(first).toEqual({
      href: `/projects/${projectId}/rezepte/${request.recipeId}`,
      linkLabel: "Rezept öffnen",
      name: "Pfannkuchen",
      entityId: request.recipeId,
    });
    expect(await db.recipe.count({ where: { projectId } })).toBe(1);
    const items = await db.recipeItem.findMany({ where: { recipeId: request.recipeId }, include: { catalogItem: true } });
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.catalogItem.name === "Mehl")).toMatchObject({ quantity: 125, unit: "g" });
    // Slice 22a: the unit of a quantity-less line is dropped, never stored alone.
    expect(items.find((i) => i.catalogItem.name === "Salz")).toMatchObject({ quantity: null, unit: null });
  });

  it("reports a taken recipe name", async () => {
    await db.recipe.create({ data: { projectId, name: "Pfannkuchen", normalizedName: "pfannkuchen" } });
    await expect(applyProposal(db, ctx(), recipeRequest())).rejects.toMatchObject({ status: 409 });
  });

  it("treats a lost create race as a replay (same recipe id already committed)", async () => {
    const request = recipeRequest();
    if (request.kind !== "recipe") throw new Error("unreachable");
    await db.recipe.create({ data: { id: request.recipeId, projectId, name: "Pfannkuchen", normalizedName: "pfannkuchen" } });
    const result = await applyProposal(loseFirstLookup(db, "recipe"), ctx(), request);
    expect(result.href).toBe(`/projects/${projectId}/rezepte/${request.recipeId}`);
    expect(await db.recipe.count({ where: { projectId } })).toBe(1);
    // The winner's recipe survived (the loser did not compensate-delete it) and now has the lines.
    expect(await db.recipeItem.count({ where: { recipeId: request.recipeId } })).toBe(2);
  });

  it("refuses a recipe id of another project", async () => {
    const foreign = await db.recipe.create({ data: { projectId: foreignProjectId, name: "X", normalizedName: "x" } });
    await expect(applyProposal(db, ctx(), recipeRequest({ recipeId: foreign.id }))).rejects.toMatchObject({
      status: 409,
      message: "Vorschlag passt nicht zu diesem Projekt",
    });
  });

  it("refuses while recipes are off", async () => {
    await db.project.update({ where: { id: projectId }, data: { recipesEnabled: false } });
    await expect(applyProposal(db, ctx(), recipeRequest())).rejects.toMatchObject({ status: 409 });
  });

  it("deletes a recipe it created when a line fails", async () => {
    const request = recipeRequest({ lines: [{ name: "Mehl", catalogItemId: null, quantity: 125, unit: "g" }, { name: "x".repeat(300), catalogItemId: null, quantity: null, unit: null }] });
    await expect(applyProposal(db, ctx(), request)).rejects.toBeInstanceOf(ApiError);
    expect(await db.recipe.count({ where: { projectId } })).toBe(0);
  });
});

describe("applyProposal: catalog", () => {
  const catalogRequest = (changes: Extract<ApplyRequest, { kind: "catalog" }>["changes"]): ApplyRequest => ({
    kind: "catalog",
    proposalId: randomUUID(),
    changes,
  });
  const article = (name: string, extra: { defaultUnit?: string; defaultCategory?: string } = {}) =>
    db.catalogItem.create({ data: { projectId, name, normalizedName: name.toLowerCase(), ...extra } });

  it("applies rename, update_defaults and merge; a replayed merge succeeds", async () => {
    const quack = await article("Quack");
    const tofu = await article("Tofu", { defaultCategory: "Kühlregal" });
    const dup = await article("Tofu2");
    const keep = await article("Tofu3");
    const request = catalogRequest([
      { kind: "rename", catalogItemId: quack.id, newName: "Quark" },
      { kind: "update_defaults", catalogItemId: tofu.id, unit: "Gramm" },
      { kind: "merge", fromId: dup.id, intoId: keep.id },
    ]);
    const result = await applyProposal(db, ctx(), request);
    expect(result).toEqual({ href: null, linkLabel: null });
    expect((await db.catalogItem.findUniqueOrThrow({ where: { id: quack.id } })).name).toBe("Quark");
    const updated = await db.catalogItem.findUniqueOrThrow({ where: { id: tofu.id } });
    // Only the unit changed; the category default is kept, and „Gramm“ is normalised.
    expect(updated).toMatchObject({ defaultUnit: "g", defaultCategory: "Kühlregal" });
    expect(await db.catalogItem.findUnique({ where: { id: dup.id } })).toBeNull();
    await expect(applyProposal(db, ctx(), request)).resolves.toEqual(result);
  });

  it("turns a rename onto an existing name into a merge, also when the collision appeared after the proposal", async () => {
    const quack = await article("Quack", { defaultCategory: "Kühlregal" });
    // Another member created „Quark“ between proposal and apply.
    const quark = await article("Quark");
    const list = await db.list.create({ data: { projectId, name: "L" } });
    await db.listItem.create({ data: { listId: list.id, catalogItemId: quack.id, sortIndex: 0 } });
    const request = catalogRequest([{ kind: "rename", catalogItemId: quack.id, newName: "Quark" }]);
    await applyProposal(db, ctx(), request);
    expect(await db.catalogItem.findUnique({ where: { id: quack.id } })).toBeNull();
    // The entry moved to the survivor, which keeps its name and fills its empty category default.
    const row = await db.listItem.findFirstOrThrow({ where: { listId: list.id } });
    expect(row.catalogItemId).toBe(quark.id);
    expect(await db.catalogItem.findUniqueOrThrow({ where: { id: quark.id } })).toMatchObject({
      name: "Quark",
      defaultCategory: "Kühlregal",
    });
    // Whole-card retry: Quack is gone, Quark exists → already applied, not 404.
    await expect(applyProposal(db, ctx(), request)).resolves.toEqual({ href: null, linkLabel: null });
    expect(await db.catalogItem.count({ where: { projectId } })).toBe(1);
  });

  it("does not turn a pure case fix of the article's own name into a merge", async () => {
    const milch = await article("milch");
    await applyProposal(db, ctx(), catalogRequest([{ kind: "rename", catalogItemId: milch.id, newName: "Milch" }]));
    expect((await db.catalogItem.findUniqueOrThrow({ where: { id: milch.id } })).name).toBe("Milch");
  });

  it("retries a whole card whose earlier change targets an article a later merge removed", async () => {
    const a = await article("Quack");
    const b = await article("Quark");
    const request = catalogRequest([
      { kind: "update_defaults", catalogItemId: a.id, unit: "g" },
      { kind: "merge", fromId: a.id, intoId: b.id },
    ]);
    await applyProposal(db, ctx(), request);
    await expect(applyProposal(db, ctx(), request)).resolves.toEqual({ href: null, linkLabel: null });
    expect(await db.catalogItem.count({ where: { projectId } })).toBe(1);
  });

  it("retries a whole card with chained merges (A into B, B into C)", async () => {
    const a = await article("Quack");
    const b = await article("Quark");
    const c = await article("Quarg");
    const request = catalogRequest([
      { kind: "merge", fromId: a.id, intoId: b.id },
      { kind: "merge", fromId: b.id, intoId: c.id },
    ]);
    await applyProposal(db, ctx(), request);
    expect((await db.catalogItem.findMany({ where: { projectId } })).map((x) => x.id)).toEqual([c.id]);
    await expect(applyProposal(db, ctx(), request)).resolves.toEqual({ href: null, linkLabel: null });
  });

  it("retries a mixed chain: rename onto an existing article (a merge), then merge of that article", async () => {
    const a = await article("Quack");
    const b = await article("Quark");
    const c = await article("Quarg");
    const request = catalogRequest([
      { kind: "rename", catalogItemId: a.id, newName: "Quark" }, // becomes merge(A -> B)
      { kind: "merge", fromId: b.id, intoId: c.id },
    ]);
    await applyProposal(db, ctx(), request);
    expect((await db.catalogItem.findMany({ where: { projectId } })).map((x) => x.id)).toEqual([c.id]);
    // Retry: A is gone and „Quark“ vanished with B, yet the card accounts for both.
    await expect(applyProposal(db, ctx(), request)).resolves.toEqual({ href: null, linkLabel: null });
  });

  it("treats an id of ANOTHER project exactly like a never-existing id (no existence oracle)", async () => {
    await article("Quark");
    const foreign = await db.catalogItem.create({ data: { projectId: foreignProjectId, name: "Quack", normalizedName: "quack" } });
    const outcome = async (id: string) =>
      applyProposal(db, ctx(), catalogRequest([{ kind: "rename", catalogItemId: id, newName: "Quark" }])).then(
        (value) => ({ ok: value }),
        (error: ApiError) => ({ status: error.status, message: error.message }),
      );
    // Destination exists: both are the documented „looks like a replay“ no-op, and they are equal.
    expect(await outcome(foreign.id)).toEqual(await outcome(randomUUID()));
    // Destination does not exist: both are the same 404.
    const missing = (id: string) =>
      applyProposal(db, ctx(), catalogRequest([{ kind: "rename", catalogItemId: id, newName: "Seitan" }])).catch(
        (error: ApiError) => ({ status: error.status, message: error.message }),
      );
    expect(await missing(foreign.id)).toEqual({ status: 404, message: "Artikel nicht gefunden" });
    expect(await missing(foreign.id)).toEqual(await missing(randomUUID()));
    // Nothing was ever read-modified or written on the foreign row.
    expect(await db.catalogItem.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({
      name: "Quack",
      projectId: foreignProjectId,
    });
  });

  it("answers a merge of an id of ANOTHER project like a never-existing one and never touches it", async () => {
    const b = await article("Quark");
    const foreign = await db.catalogItem.create({ data: { projectId: foreignProjectId, name: "Quack", normalizedName: "quack" } });
    const run = (id: string) =>
      applyProposal(db, ctx(), catalogRequest([{ kind: "merge", fromId: id, intoId: b.id }])).then(
        (value) => ({ ok: value }),
        (error: ApiError) => ({ status: error.status, message: error.message }),
      );
    expect(await run(foreign.id)).toEqual(await run(randomUUID()));
    expect(await db.catalogItem.findUnique({ where: { id: foreign.id } })).not.toBeNull();
    expect(await db.catalogItem.findUnique({ where: { id: b.id } })).not.toBeNull();
  });

  it("retries the chain rename-onto-existing (a merge), then rename of that destination", async () => {
    const a = await article("Quack");
    const b = await article("Quark");
    const request = catalogRequest([
      { kind: "rename", catalogItemId: a.id, newName: "Quark" }, // merge(A -> B)
      { kind: "rename", catalogItemId: b.id, newName: "Quarg" }, // B gets a new name
    ]);
    await applyProposal(db, ctx(), request);
    const rows = await db.catalogItem.findMany({ where: { projectId } });
    expect(rows.map((r) => r.name)).toEqual(["Quarg"]);
    // Retry: A is gone, and „Quark“ no longer exists because the card itself renamed B.
    await expect(applyProposal(db, ctx(), request)).resolves.toEqual({ href: null, linkLabel: null });
    expect(await db.catalogItem.count({ where: { projectId } })).toBe(1);
  });

  it("retries the chain rename-onto-existing, then rename of the destination onto ANOTHER existing name", async () => {
    const a = await article("Quack");
    const b = await article("Quark");
    const c = await article("Quarg");
    const request = catalogRequest([
      { kind: "rename", catalogItemId: a.id, newName: "Quark" }, // merge(A -> B)
      { kind: "rename", catalogItemId: b.id, newName: "Quarg" }, // merge(B -> C)
    ]);
    await applyProposal(db, ctx(), request);
    expect((await db.catalogItem.findMany({ where: { projectId } })).map((r) => r.id)).toEqual([c.id]);
    await expect(applyProposal(db, ctx(), request)).resolves.toEqual({ href: null, linkLabel: null });
  });

  it("refuses a first-time rename of a missing article onto a name that does not exist, next to a merge of live articles", async () => {
    const b = await article("Quark");
    const x = await article("Quack");
    // Nothing of the card has happened yet: X still exists, so no later step can explain a missing
    // rename source or a missing „Zzz“.
    await expect(
      applyProposal(db, ctx(), catalogRequest([
        { kind: "rename", catalogItemId: randomUUID(), newName: "Zzz" },
        { kind: "merge", fromId: x.id, intoId: b.id },
      ])),
    ).rejects.toMatchObject({ status: 404, message: "Artikel nicht gefunden" });
    // Stopped at the first error: the later merge did not run.
    expect(await db.catalogItem.findUnique({ where: { id: x.id } })).not.toBeNull();
  });

  // RULING (mirrors the comment in apply.ts): a merge leaves no tombstone, so a replay and a
  // first-time request with a never-existing id look identical. Accepting the replay is owner
  // decision 5; the outcome is harmless because nothing is written and the destination exists.
  it("accepts (documented ruling) a rename of a never-existing id onto an existing name as already applied", async () => {
    const quark = await article("Quark");
    await expect(
      applyProposal(db, ctx(), catalogRequest([{ kind: "rename", catalogItemId: randomUUID(), newName: "Quark" }])),
    ).resolves.toEqual({ href: null, linkLabel: null });
    expect(await db.catalogItem.count({ where: { projectId } })).toBe(1);
    expect((await db.catalogItem.findUniqueOrThrow({ where: { id: quark.id } })).name).toBe("Quark");
  });

  it("does not excuse a missing target that no change of the card explains", async () => {
    const b = await article("Quark");
    await expect(
      applyProposal(db, ctx(), catalogRequest([
        { kind: "update_defaults", catalogItemId: randomUUID(), unit: "g" },
        { kind: "merge", fromId: randomUUID(), intoId: b.id },
      ])),
    ).rejects.toMatchObject({ status: 404, message: "Artikel nicht gefunden" });
  });

  it("clears a default when the change says null", async () => {
    const tofu = await article("Tofu", { defaultCategory: "Kühlregal", defaultUnit: "g" });
    await applyProposal(db, ctx(), catalogRequest([{ kind: "update_defaults", catalogItemId: tofu.id, category: null }]));
    expect(await db.catalogItem.findUniqueOrThrow({ where: { id: tofu.id } })).toMatchObject({
      defaultCategory: null,
      defaultUnit: "g",
    });
  });

  it("surfaces the merge refusal for incompatible recipe units and keeps earlier changes", async () => {
    const quack = await article("Quack");
    const a = await article("Reis A", { defaultUnit: "g" });
    const b = await article("Reis B", { defaultUnit: "l" });
    const recipe = await db.recipe.create({ data: { projectId, name: "R", normalizedName: "r" } });
    await db.recipeItem.create({ data: { recipeId: recipe.id, catalogItemId: a.id, quantity: 1, unit: "g", sortIndex: 0 } });
    await db.recipeItem.create({ data: { recipeId: recipe.id, catalogItemId: b.id, quantity: 1, unit: "l", sortIndex: 1 } });
    await expect(
      applyProposal(db, ctx(), catalogRequest([
        { kind: "rename", catalogItemId: quack.id, newName: "Quark" },
        { kind: "merge", fromId: a.id, intoId: b.id },
      ])),
    ).rejects.toBeInstanceOf(ApiError);
    // The rename ran before the refusal and stays applied.
    expect((await db.catalogItem.findUniqueOrThrow({ where: { id: quack.id } })).name).toBe("Quark");
  });

  it("answers an article of another project like a missing one", async () => {
    const foreign = await db.catalogItem.create({ data: { projectId: foreignProjectId, name: "Tofu", normalizedName: "tofu" } });
    await expect(
      applyProposal(db, ctx(), catalogRequest([{ kind: "rename", catalogItemId: foreign.id, newName: "Seitan" }])),
    ).rejects.toMatchObject({ status: 404, message: "Artikel nicht gefunden" });
    expect((await db.catalogItem.findUniqueOrThrow({ where: { id: foreign.id } })).name).toBe("Tofu");
  });

  it("refuses an empty change list", async () => {
    await expect(applyProposal(db, ctx(), catalogRequest([]))).rejects.toMatchObject({
      status: 400,
      message: "Nichts zu übernehmen",
    });
  });
});

describe("applyProposal: favorites", () => {
  const favReq = (
    action: "add" | "remove",
    entries: { name: string; catalogItemId: string | null }[],
  ): ApplyRequest => ({ kind: "favorites", proposalId: randomUUID(), action, entries });
  const mkArticle = (name: string, pid = projectId) =>
    db.catalogItem.create({ data: { projectId: pid, name, normalizedName: name.toLowerCase().trim() } });
  const favCount = (pid = projectId) => db.favorite.count({ where: { projectId: pid } });

  it("add favorites an existing article and reports href, label, names and entityId", async () => {
    const milk = await mkArticle("Milch");
    const request = favReq("add", [{ name: "Milch", catalogItemId: milk.id }]);
    const result = await applyProposal(db, ctx(), request);
    expect(await db.favorite.count({ where: { projectId, catalogItemId: milk.id } })).toBe(1);
    expect(result).toMatchObject({
      href: `/projects/${projectId}/favoriten`,
      linkLabel: "Favoriten öffnen",
      name: "Milch",
      entityId: (request as { proposalId: string }).proposalId,
    });
  });

  it("add with a null id creates the article and favorites it", async () => {
    await applyProposal(db, ctx(), favReq("add", [{ name: "Hafermilch", catalogItemId: null }]));
    const created = await db.catalogItem.findFirstOrThrow({ where: { projectId, normalizedName: "hafermilch" } });
    expect(await db.favorite.count({ where: { projectId, catalogItemId: created.id } })).toBe(1);
  });

  it("add with a differently spelled name reuses the existing row (no second article)", async () => {
    const milk = await mkArticle("Milch");
    await applyProposal(db, ctx(), favReq("add", [{ name: "  milch ", catalogItemId: null }]));
    expect(await db.catalogItem.count({ where: { projectId } })).toBe(1);
    expect(await db.favorite.count({ where: { projectId, catalogItemId: milk.id } })).toBe(1);
  });

  it("add reuses an article another member created after the proposal", async () => {
    // Proposal time: unknown name (id null). Meanwhile somebody else creates it.
    const request = favReq("add", [{ name: "Butter", catalogItemId: null }]);
    const theirs = await mkArticle("Butter");
    await applyProposal(db, ctx(), request);
    expect(await db.catalogItem.count({ where: { projectId } })).toBe(1);
    expect(await db.favorite.count({ where: { projectId, catalogItemId: theirs.id } })).toBe(1);
  });

  it("applying the same request twice leaves one favorite", async () => {
    const milk = await mkArticle("Milch");
    const request = favReq("add", [{ name: "Milch", catalogItemId: milk.id }]);
    await applyProposal(db, ctx(), request);
    await applyProposal(db, ctx(), request);
    expect(await favCount()).toBe(1);
  });

  it("de-duplicates two lines that resolve to the same article", async () => {
    const milk = await mkArticle("Milch");
    const result = await applyProposal(
      db,
      ctx(),
      favReq("add", [{ name: "Milch", catalogItemId: milk.id }, { name: "milch", catalogItemId: null }]),
    );
    expect(await favCount()).toBe(1);
    expect(result.name).toBe("Milch");
  });

  it("add with a foreign-project id falls back to the name in THIS project", async () => {
    const foreign = await mkArticle("Milch", foreignProjectId);
    await applyProposal(db, ctx(), favReq("add", [{ name: "Milch", catalogItemId: foreign.id }]));
    expect(await favCount(foreignProjectId)).toBe(0);
    expect(await favCount()).toBe(1);
  });

  it("remove unfavorites by id and by name, and skips unknown or foreign ones without error", async () => {
    const milk = await mkArticle("Milch");
    const bread = await mkArticle("Brot");
    const foreign = await mkArticle("Käse", foreignProjectId);
    await db.favorite.createMany({
      data: [
        { projectId, catalogItemId: milk.id },
        { projectId, catalogItemId: bread.id },
        { projectId: foreignProjectId, catalogItemId: foreign.id },
      ],
    });
    await applyProposal(
      db,
      ctx(),
      favReq("remove", [
        { name: "Milch", catalogItemId: milk.id },
        { name: " brot", catalogItemId: null },
        { name: "Käse", catalogItemId: foreign.id },
        { name: "Gibt es nicht", catalogItemId: null },
      ]),
    );
    expect(await favCount()).toBe(0);
    expect(await favCount(foreignProjectId)).toBe(1);
    // remove never creates articles
    expect(await db.catalogItem.count({ where: { projectId } })).toBe(2);
  });

  it("empty entries answer 400 Nichts zu übernehmen", async () => {
    await expect(applyProposal(db, ctx(), favReq("add", []))).rejects.toMatchObject({
      status: 400,
      message: "Nichts zu übernehmen",
    });
  });

  it("handleApply parses the body and refuses a non-member", async () => {
    const body = JSON.stringify(favReq("add", [{ name: "Milch", catalogItemId: null }]));
    await expect(handleApply({ db, userId: outsiderId }, projectId, body)).rejects.toMatchObject({ status: 404 });
    await handleApply({ db, userId: memberId }, projectId, body);
    expect(await favCount()).toBe(1);
  });
});

describe("handleApply", () => {
  const body = (over: object = {}) =>
    JSON.stringify({
      kind: "add_entries",
      proposalId: randomUUID(),
      listId: randomUUID(),
      entries: [{ itemId: randomUUID(), name: "Milch", catalogItemId: null, quantity: null, unit: null, category: null }],
      ...over,
    });

  it("applies a valid body for a member", async () => {
    const list = await db.list.create({ data: { projectId, name: "Einkauf" } });
    const result = await handleApply({ db, userId: memberId }, projectId, body({ listId: list.id }));
    expect(result).toEqual({ href: `/lists/${list.id}`, linkLabel: "Liste öffnen", name: "Einkauf", entityId: list.id });
  });

  it("refuses non-members with 404", async () => {
    const list = await db.list.create({ data: { projectId, name: "Einkauf" } });
    await expect(handleApply({ db, userId: outsiderId }, projectId, body({ listId: list.id }))).rejects.toMatchObject({ status: 404 });
    expect(await db.listItem.count()).toBe(0);
  });

  it.each([
    ["invalid JSON", "{nope"],
    ["an unknown kind", body({ kind: "explode" })],
    ["a non-uuid list id", body({ listId: "abc" })],
    ["a string quantity", body({ entries: [{ itemId: randomUUID(), name: "Milch", catalogItemId: null, quantity: "2", unit: null, category: null }] })],
    ["a negative quantity", body({ entries: [{ itemId: randomUUID(), name: "Milch", catalogItemId: null, quantity: -1, unit: null, category: null }] })],
    ["a non-uuid item id", body({ entries: [{ itemId: "x", name: "Milch", catalogItemId: null, quantity: null, unit: null, category: null }] })],
    ["101 entries", body({ entries: Array.from({ length: 101 }, () => ({ itemId: randomUUID(), name: "a", catalogItemId: null, quantity: null, unit: null, category: null })) })],
  ])("rejects %s with 400 Ungültiger Vorschlag", async (_label, raw) => {
    await expect(handleApply({ db, userId: ownerId }, projectId, raw)).rejects.toMatchObject({
      status: 400,
      message: "Ungültiger Vorschlag",
    });
  });

  // handleApply checks bytes → JSON → shape → membership: a 404 for an outsider proves the worst-case
  // body passed the byte cap and the parser (it would be 413 or 400 otherwise), without writing.
  it.each([["CJK", "漢"], ["escaped control chars", "\u0001"]])("does not 413 a worst-case %s card", async (_l, ch) => {
    const entries = Array.from({ length: 100 }, () => ({
      itemId: randomUUID(), name: ch.repeat(200), catalogItemId: randomUUID(), quantity: 1234.567, unit: ch.repeat(100), category: ch.repeat(100),
    }));
    const raw = JSON.stringify({
      kind: "new_list", proposalId: randomUUID(), listId: randomUUID(), name: "X", entries,
      recipes: Array.from({ length: 50 }, () => ({ recipeId: randomUUID(), count: 2 })),
    });
    expect(Buffer.byteLength(raw)).toBeGreaterThan(130 * 1024);
    await expect(handleApply({ db, userId: outsiderId }, projectId, raw)).rejects.toMatchObject({ status: 404 });
  });

  it("rejects an oversized body with 413", async () => {
    const huge = JSON.stringify({ pad: "x".repeat(MAX_APPLY_REQUEST_BYTES + 1) });
    await expect(handleApply({ db, userId: ownerId }, projectId, huge)).rejects.toMatchObject({
      status: 413,
      message: "Vorschlag zu groß",
    });
  });
});
