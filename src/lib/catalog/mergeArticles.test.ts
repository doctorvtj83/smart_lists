import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getListDelta } from "@/lib/lists/delta";
import { applyOperationDetailed } from "@/lib/lists/operations";
import { computeSuggestions } from "@/lib/suggestions/suggestions";
import { resetDb } from "@/test/reset-db";
import { mergeCatalogArticles } from "./mergeArticles";

const db = new PrismaClient();
let projectId: string;

beforeEach(async () => {
  await resetDb(db);
  const user = await db.user.create({ data: { googleSub: "g-u", email: "u@example.com" } });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: user.id } });
  projectId = project.id;
});

afterAll(async () => {
  await db.$disconnect();
});

// Fixture helpers are built straight on Prisma (like manage.test.ts) so a failure points at the
// merge module and not at applyOperation.
async function makeArticle(name: string, defaults: { category?: string; unit?: string } = {}) {
  return db.catalogItem.create({
    data: {
      projectId,
      name,
      normalizedName: name.trim().toLowerCase(),
      defaultCategory: defaults.category ?? null,
      defaultUnit: defaults.unit ?? null,
    },
  });
}

async function makeList(name: string, completed = false) {
  return db.list.create({
    data: {
      projectId,
      name,
      status: completed ? "completed" : "active",
      completedAt: completed ? new Date() : null,
    },
  });
}

async function addEntry(
  listId: string,
  catalogItemId: string,
  o: { quantity?: number | null; unit?: string | null; checked?: boolean; sortIndex?: number } = {},
) {
  return db.listItem.create({
    data: {
      listId,
      catalogItemId,
      quantity: o.quantity ?? null,
      unit: o.unit ?? null,
      checked: o.checked ?? false,
      sortIndex: o.sortIndex ?? 1,
    },
  });
}

async function makeRecipe(name: string) {
  return db.recipe.create({ data: { projectId, name, normalizedName: name.toLowerCase() } });
}

async function addLine(
  recipeId: string,
  catalogItemId: string,
  quantity: number | null,
  unit: string | null,
) {
  return db.recipeItem.create({ data: { recipeId, catalogItemId, quantity, unit, sortIndex: 0 } });
}

describe("mergeCatalogArticles — list entries", () => {
  it("repoints an entry on a list that only has the duplicate", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    const row = await addEntry(list.id, quack.id, { quantity: 1, unit: "l" });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const after = await db.listItem.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.catalogItemId).toBe(quark.id);
    expect(after.updatedAt.getTime()).toBeGreaterThan(row.updatedAt.getTime());
  });

  it("sums the duplicate into the survivor row on a list with both (500 ml → 1 l = 1,5 l)", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    const survivorRow = await addEntry(list.id, quark.id, { quantity: 1, unit: "l", sortIndex: 1 });
    const duplicateRow = await addEntry(list.id, quack.id, { quantity: 500, unit: "ml", sortIndex: 2 });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const rows = await db.listItem.findMany({ where: { listId: list.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: survivorRow.id, quantity: 1.5, unit: "l" });
    expect(await db.listItem.findUnique({ where: { id: duplicateRow.id } })).toBeNull();
  });

  it("keeps both rows for incompatible units", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    await addEntry(list.id, quark.id, { quantity: 1, unit: "l", sortIndex: 1 });
    await addEntry(list.id, quack.id, { quantity: 2, unit: "Stk", sortIndex: 2 });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const rows = await db.listItem.findMany({ where: { listId: list.id } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.catalogItemId === quark.id)).toBe(true);
  });

  it.each([
    [false, true, false],
    [true, false, false],
    [true, true, true],
  ])("combined row: survivor checked=%s + duplicate checked=%s → checked=%s", async (s, d, expected) => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    await addEntry(list.id, quark.id, { quantity: 1, unit: "l", checked: s, sortIndex: 1 });
    await addEntry(list.id, quack.id, { quantity: 1, unit: "l", checked: d, sortIndex: 2 });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const [row] = await db.listItem.findMany({ where: { listId: list.id } });
    expect(row.quantity).toBe(2);
    expect(row.checked).toBe(expected);
  });

  it("also merges on completed lists", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Alt", true);
    await addEntry(list.id, quark.id, { quantity: 1, unit: "Stk", checked: true, sortIndex: 1 });
    await addEntry(list.id, quack.id, { quantity: 1, unit: "Stk", checked: true, sortIndex: 2 });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const rows = await db.listItem.findMany({ where: { listId: list.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ quantity: 2, checked: true });
  });

  it("repoints ledger rows that pointed at a removed row", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    await addEntry(list.id, quark.id, { quantity: 1, unit: "l", sortIndex: 1 });
    const quackRow = await addEntry(list.id, quack.id, { quantity: 1, unit: "l", sortIndex: 2 });
    const earlier = await db.absorbedEntry.create({
      data: { id: randomUUID(), listId: list.id, targetItemId: quackRow.id, quantity: 0.5 },
    });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const survivorRow = await db.listItem.findFirstOrThrow({ where: { listId: list.id } });
    const ledger = await db.absorbedEntry.findUniqueOrThrow({ where: { id: earlier.id } });
    expect(ledger.targetItemId).toBe(survivorRow.id);
  });

  // A ledger contribution is expressed in the unit of the row it points at. When the removed row
  // (ml) is absorbed into a row in another unit (l), the contribution must be converted with it,
  // or a replay would compute „row total minus contribution" in mixed units.
  it("converts ledger contributions into the target row's unit", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    await addEntry(list.id, quark.id, { quantity: 1, unit: "l", sortIndex: 1 });
    // 500 ml, of which 200 ml came from an earlier merged add (the ledger row below).
    const quackRow = await addEntry(list.id, quack.id, { quantity: 500, unit: "ml", sortIndex: 2 });
    const earlier = await db.absorbedEntry.create({
      data: { id: randomUUID(), listId: list.id, targetItemId: quackRow.id, quantity: 200 },
    });
    const presence = await db.absorbedEntry.create({
      data: { id: randomUUID(), listId: list.id, targetItemId: quackRow.id, quantity: 0 },
    });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const survivorRow = await db.listItem.findFirstOrThrow({ where: { listId: list.id } });
    const ledger = await db.absorbedEntry.findUniqueOrThrow({ where: { id: earlier.id } });
    expect(ledger).toMatchObject({ targetItemId: survivorRow.id, quantity: 0.2 });
    // 0 is the presence discriminator and must stay 0.
    expect((await db.absorbedEntry.findUniqueOrThrow({ where: { id: presence.id } })).quantity).toBe(0);
  });

  // Rounding boundary 1: 0,2 ml scaled to litres is 0,0002 → rounds to 0, which replay would read
  // as a presence add. A quantified contribution must stay non-zero.
  it("never collapses a tiny quantified ledger contribution to the presence value 0", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    await addEntry(list.id, quark.id, { quantity: 1, unit: "l", sortIndex: 1 });
    const quackRow = await addEntry(list.id, quack.id, { quantity: 500, unit: "ml", sortIndex: 2 });
    const tiny = await db.absorbedEntry.create({
      data: { id: randomUUID(), listId: list.id, targetItemId: quackRow.id, quantity: 0.2 },
    });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    expect((await db.absorbedEntry.findUniqueOrThrow({ where: { id: tiny.id } })).quantity).toBe(0.001);
  });

  // Rounding boundary 2: the factor must come from the unit definitions. A removed row that was
  // edited down to 1,1 ml contributes a rounded 0,001 l; a ratio taken from those two numbers would
  // turn an earlier 100 ml into 0,091 l instead of 0,1 l.
  it("converts ledger contributions with the real unit factor, not the rounded row ratio", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    await addEntry(list.id, quark.id, { quantity: 1, unit: "l", sortIndex: 1 });
    const quackRow = await addEntry(list.id, quack.id, { quantity: 1.1, unit: "ml", sortIndex: 2 });
    const earlier = await db.absorbedEntry.create({
      data: { id: randomUUID(), listId: list.id, targetItemId: quackRow.id, quantity: 100 },
    });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    expect((await db.absorbedEntry.findUniqueOrThrow({ where: { id: earlier.id } })).quantity).toBe(0.1);
  });

  it("resolves a replay of the removed row's add to the survivor row (Review Focus 1)", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    const survivorRow = await addEntry(list.id, quark.id, { quantity: 1, unit: "l", sortIndex: 1 });
    const quackRow = await addEntry(list.id, quack.id, { quantity: 0.5, unit: "l", sortIndex: 2 });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const replay = await applyOperationDetailed(db, list, {
      op: "add_item",
      itemId: quackRow.id,
      name: "Quack",
      quantity: 0.5,
      unit: "l",
    });
    // Assert presence at runtime and narrow the nullable operation result before inspecting its row.
    expect(replay.item).not.toBeNull();
    if (!replay.item) throw new Error("Expected the replay to resolve to the survivor row");
    expect(replay.item.id).toBe(survivorRow.id);
    expect(replay.item.quantity).toBe(1.5); // unchanged: the replay must not add a second time
    expect(await db.catalogItem.findFirst({ where: { projectId, normalizedName: "quack" } })).toBeNull();
  });

  it("shows the merged name in the list delta and drops the removed id", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    await addEntry(list.id, quark.id, { quantity: 1, unit: "l", sortIndex: 1 });
    const quackRow = await addEntry(list.id, quack.id, { quantity: 1, unit: "l", sortIndex: 2 });
    const lone = await makeList("Zweite");
    const repointed = await addEntry(lone.id, quack.id, { sortIndex: 1 });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const delta = await getListDelta(db, list.id);
    expect(delta.itemIds).not.toContain(quackRow.id);
    const loneDelta = await getListDelta(db, lone.id);
    expect(loneDelta.items.find((i) => i.id === repointed.id)?.name).toBe("Quark");
  });

  it("counts the two articles as one in the suggestion statistic", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    // Project defaults are N=3 of M=4, so one Quark list + two Quack lists only reach N when merged.
    for (const [name, article] of [["a", quack], ["b", quack], ["c", quark]] as const) {
      const l = await makeList(name, true);
      await addEntry(l.id, article.id);
    }
    expect((await computeSuggestions(db, projectId)).map((s) => s.name)).not.toContain("Quark");

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    expect((await computeSuggestions(db, projectId)).map((s) => s.name)).toContain("Quark");
  });
});

describe("mergeCatalogArticles — recipes", () => {
  it("combines recipe lines by the same rule (200 g + 300 g = 500 g, one line)", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const recipe = await makeRecipe("Lasagne");
    await addLine(recipe.id, quark.id, 200, "g");
    await addLine(recipe.id, quack.id, 300, "g");

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const lines = await db.recipeItem.findMany({ where: { recipeId: recipe.id } });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ catalogItemId: quark.id, quantity: 500, unit: "g" });
  });

  it("refuses incompatible recipe units with the project's wording and writes nothing", async () => {
    await db.project.update({
      where: { id: projectId },
      data: { recipeLabelSingular: "Set", recipeLabelPlural: "Sets" },
    });
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    const quackRow = await addEntry(list.id, quack.id, { quantity: 1, unit: "l" });
    const recipe = await makeRecipe("Lasagne");
    await addLine(recipe.id, quark.id, 2, "Becher");
    await addLine(recipe.id, quack.id, 200, "g");

    await expect(
      mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id }),
    ).rejects.toMatchObject({
      status: 409,
      message: "Set „Lasagne“ enthält beide Artikel mit unvereinbaren Einheiten — bitte erst anpassen.",
    });

    // Rollback proof: the duplicate and everything that pointed at it are untouched.
    expect(await db.catalogItem.findUnique({ where: { id: quack.id } })).not.toBeNull();
    expect((await db.listItem.findUniqueOrThrow({ where: { id: quackRow.id } })).catalogItemId).toBe(quack.id);
  });

  it("freezes the duplicate's default unit onto a moved recipe line (Review Focus 2)", async () => {
    const quark = await makeArticle("Quark", { unit: "g" });
    const quack = await makeArticle("Quack", { unit: "Becher" });
    const recipe = await makeRecipe("Dessert");
    await addLine(recipe.id, quack.id, 2, null);

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const [line] = await db.recipeItem.findMany({ where: { recipeId: recipe.id } });
    expect(line).toMatchObject({ catalogItemId: quark.id, quantity: 2, unit: "Becher" });
  });
});

// Slice 22a (spec Q10): the freeze exists for „2" inheriting „Becher". A quantity-less line has no
// amount to protect, so moving it must not write a unit onto it.
describe("mergeCatalogArticles — a unit only with a quantity (Slice 22a)", () => {
  it("moves a quantity-less duplicate recipe line without freezing a unit", async () => {
    const quark = await makeArticle("Quark", { unit: "g" });
    const quack = await makeArticle("Quack", { unit: "Becher" });
    const recipe = await makeRecipe("Dessert");
    await addLine(recipe.id, quack.id, null, null);

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const [line] = await db.recipeItem.findMany({ where: { recipeId: recipe.id } });
    expect(line).toMatchObject({ catalogItemId: quark.id, quantity: null, unit: null });
  });
});

describe("mergeCatalogArticles — known limitation", () => {
  // KNOWN LIMITATION (documented, not endorsed): a survivor line with NO unit inherits the
  // article's default at apply time, and „no unit" cannot be frozen explicitly (null = inherit).
  // When the survivor had no default and takes the duplicate's, such a line silently starts to
  // mean „2 Becher". This test pins the behaviour so a future change is a conscious decision.
  it("lets a unit-less survivor recipe line inherit a default filled from the duplicate", async () => {
    const quark = await makeArticle("Quark"); // no default unit
    const quack = await makeArticle("Quack", { unit: "Becher" });
    const recipe = await makeRecipe("Dessert");
    await addLine(recipe.id, quark.id, 2, null);

    const survivor = await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    const [line] = await db.recipeItem.findMany({ where: { recipeId: recipe.id } });
    expect(line.unit).toBeNull(); // stored unit unchanged …
    expect(survivor.defaultUnit).toBe("Becher"); // … but it now inherits this default
  });
});

describe("mergeCatalogArticles — favourites and defaults", () => {
  it("makes the survivor a favourite when the duplicate was one", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    await db.favorite.create({ data: { projectId, catalogItemId: quack.id } });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    expect(await db.favorite.count({ where: { projectId, catalogItemId: quark.id } })).toBe(1);
  });

  it("leaves exactly one favourite when both were", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    await db.favorite.create({ data: { projectId, catalogItemId: quack.id } });
    await db.favorite.create({ data: { projectId, catalogItemId: quark.id } });

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    expect(await db.favorite.count({ where: { projectId } })).toBe(1);
  });

  it("fills only empty survivor defaults", async () => {
    const quark = await makeArticle("Quark", { unit: "g" });
    const quack = await makeArticle("Quack", { category: "Molkerei", unit: "Becher" });

    const result = await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    expect(result).toMatchObject({ defaultCategory: "Molkerei", defaultUnit: "g" });
  });

  it("deletes the duplicate", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");

    await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });

    expect(await db.catalogItem.findUnique({ where: { id: quack.id } })).toBeNull();
  });
});

describe("mergeCatalogArticles — errors", () => {
  it("answers 404 for a malformed id, a foreign-project id, and a missing id", async () => {
    const quark = await makeArticle("Quark");
    const other = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com" } });
    const foreignProject = await db.project.create({ data: { name: "Fremd", ownerId: other.id } });
    const foreign = await db.catalogItem.create({
      data: { projectId: foreignProject.id, name: "Quack", normalizedName: "quack" },
    });

    for (const fromId of ["not-a-uuid", foreign.id, randomUUID()]) {
      await expect(
        mergeCatalogArticles(db, { projectId, fromId, intoId: quark.id }),
      ).rejects.toMatchObject({ status: 404, message: "Artikel nicht gefunden" });
    }
    await expect(
      mergeCatalogArticles(db, { projectId, fromId: quark.id, intoId: foreign.id }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("answers 400 when merging an article into itself", async () => {
    const quark = await makeArticle("Quark");
    await expect(
      mergeCatalogArticles(db, { projectId, fromId: quark.id, intoId: quark.id }),
    ).rejects.toMatchObject({
      status: 400,
      message: "Ein Artikel kann nicht mit sich selbst zusammengeführt werden.",
    });
  });
});

describe("mergeCatalogArticles — concurrency", () => {
  /**
   * Wraps a client so that `hook` runs exactly once INSIDE the merge's transaction, after the
   * transaction's snapshot exists (the first statement has run) and before the merge reads its
   * list rows. This forces the interleaving „a concurrent add commits while the merge is open"
   * deterministically, instead of hoping a Promise.all race lands there.
   */
  function withMidTransactionHook(client: PrismaClient, hook: () => Promise<void>): PrismaClient {
    let fired = false;
    const wrapTx = (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
      new Proxy(tx, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target);
          if (prop !== "listItem") return value;
          return new Proxy(value, {
            get(model, method) {
              const member = Reflect.get(model, method, model);
              if (method !== "findMany") return typeof member === "function" ? member.bind(model) : member;
              return async (...args: unknown[]) => {
                if (!fired) {
                  fired = true;
                  await hook();
                }
                return (member as (...a: unknown[]) => unknown).apply(model, args);
              };
            },
          });
        },
      });
    return new Proxy(client, {
      get(target, prop) {
        if (prop !== "$transaction") {
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        }
        return (fn: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) =>
          target.$transaction((tx) => fn(wrapTx(tx)), options);
      },
    }) as PrismaClient;
  }

  // Review Focus 5, presence variant. A presence add (no quantity) only INSERTS a ledger row
  // pointing at the duplicate row — and targetItemId has no FK — so without the add also WRITING
  // its target row, the merge's Serializable snapshot never conflicts and the ledger row would
  // dangle at the deleted duplicate. Expected: the merge aborts with 409 and nothing dangles.
  it("does not let a concurrent presence add dangle behind a committed merge", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    // Both rows unquantified, so the merge would COMBINE (delete the Quack row), not just repoint:
    // the dangling-ledger hazard only exists when the target row is deleted.
    await addEntry(list.id, quark.id, { sortIndex: 1 });
    const quackRow = await addEntry(list.id, quack.id, { sortIndex: 2 });
    const itemId = randomUUID();

    const hooked = withMidTransactionHook(db, async () => {
      // Real add path, run to completion on another connection while the merge is open.
      await applyOperationDetailed(db, list, { op: "add_item", itemId, name: "Quack" });
    });

    await expect(
      mergeCatalogArticles(hooked, { projectId, fromId: quack.id, intoId: quark.id }),
    ).rejects.toMatchObject({ status: 409 });

    // The merge rolled back: the duplicate row is still there and the ledger row points at it.
    expect(await db.listItem.findUnique({ where: { id: quackRow.id } })).not.toBeNull();
    const ledger = await db.absorbedEntry.findUniqueOrThrow({ where: { id: itemId } });
    expect(await db.listItem.findUnique({ where: { id: ledger.targetItemId } })).not.toBeNull();
  });

  // The opposite order, deterministic: the add has already READ its target (the Quack row) when the
  // merge runs to completion and deletes it. The add's own write then finds no row and fails — it
  // must not leave a ledger row pointing at the deleted row.
  it("rejects a presence add whose target a merge removed first, leaving no dangling ledger row", async () => {
    const quark = await makeArticle("Quark");
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    await addEntry(list.id, quark.id, { sortIndex: 1 });
    const quackRow = await addEntry(list.id, quack.id, { sortIndex: 2 });
    const itemId = randomUUID();

    // Runs the merge right after the add's target lookup returned, before the add writes.
    let fired = false;
    const addClient = new Proxy(db, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop !== "listItem") return typeof value === "function" ? value.bind(target) : value;
        return new Proxy(value, {
          get(model, method) {
            const member = Reflect.get(model, method, model);
            if (method !== "findMany") return typeof member === "function" ? member.bind(model) : member;
            return async (...args: unknown[]) => {
              const rows = await (member as (...a: unknown[]) => Promise<unknown>).apply(model, args);
              if (!fired) {
                fired = true;
                await mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id });
              }
              return rows;
            };
          },
        });
      },
    }) as PrismaClient;

    await expect(
      applyOperationDetailed(addClient, list, { op: "add_item", itemId, name: "Quack" }),
    ).rejects.toBeDefined();

    expect(fired).toBe(true);
    expect(await db.listItem.findUnique({ where: { id: quackRow.id } })).toBeNull(); // merge committed
    expect(await db.absorbedEntry.findUnique({ where: { id: itemId } })).toBeNull(); // nothing dangles
  });

  it("makes a presence add write its target row, so a concurrent merge conflicts", async () => {
    const quack = await makeArticle("Quack");
    const list = await makeList("Einkauf");
    // Seeded with an explicitly OLD updatedAt so the assertion never depends on wall-clock elapse.
    const quackRow = await db.listItem.create({
      data: {
        listId: list.id,
        catalogItemId: quack.id,
        sortIndex: 1,
        updatedAt: new Date(Date.now() - 60_000),
      },
    });

    await applyOperationDetailed(db, list, { op: "add_item", itemId: randomUUID(), name: "Quack" });

    const after = await db.listItem.findUniqueOrThrow({ where: { id: quackRow.id } });
    expect(after.updatedAt.getTime()).toBeGreaterThan(quackRow.updatedAt.getTime());
  });

  // Review Focus 5: a rejected add or a 409 merge is fine; an add that "succeeded" and then vanished
  // is not. Five rounds exercise both orders without making the suite slow.
  it("never silently loses a concurrent add (Review Focus 5)", async () => {
    for (let round = 0; round < 5; round++) {
      await resetDb(db);
      const user = await db.user.create({ data: { googleSub: `g-${round}`, email: `u${round}@example.com` } });
      const project = await db.project.create({ data: { name: "Haushalt", ownerId: user.id } });
      projectId = project.id;
      const quark = await makeArticle("Quark");
      const quack = await makeArticle("Quack");
      const list = await makeList("Einkauf");
      await addEntry(list.id, quark.id, { quantity: 1, unit: "l", sortIndex: 1 });
      await addEntry(list.id, quack.id, { quantity: 1, unit: "l", sortIndex: 2 });
      const itemId = randomUUID();

      const [merge, add] = await Promise.allSettled([
        mergeCatalogArticles(db, { projectId, fromId: quack.id, intoId: quark.id }),
        applyOperationDetailed(db, list, { op: "add_item", itemId, name: "Quack", quantity: 1, unit: "l" }),
      ]);

      if (merge.status === "rejected") {
        expect(merge.reason).toMatchObject({ status: 409 });
      }
      if (add.status === "fulfilled") {
        // Either a row with that id exists, or the ledger resolves it to an existing target row.
        const row = await db.listItem.findUnique({ where: { id: itemId } });
        const ledger = await db.absorbedEntry.findUnique({ where: { id: itemId } });
        const target = ledger
          ? await db.listItem.findUnique({ where: { id: ledger.targetItemId } })
          : null;
        expect(row ?? target).not.toBeNull();
      }
    }
    // Five rounds of reset + fixtures + a race over Neon exceed Vitest's 5 s default.
  }, 90_000);
});
