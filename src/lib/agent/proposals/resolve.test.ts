import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { loadCatalogIndex, resolveFavoriteLines, resolveLines, resolveUnit, type CatalogIndex, type LineInput } from "./resolve";

const db = new PrismaClient();
let projectId: string;
let otherProjectId: string;

beforeEach(async () => {
  await resetDb(db);
  const owner = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com", displayName: "O" } });
  projectId = (await db.project.create({ data: { name: "A", ownerId: owner.id } })).id;
  otherProjectId = (await db.project.create({ data: { name: "B", ownerId: owner.id } })).id;
});

afterAll(async () => {
  await db.$disconnect();
});

/**
 * Creates a catalog article straight on Prisma (normalizedName = lowercase name), so a failure
 * points at resolution and not at the catalog write path. Defaults to the test project.
 */
async function article(name: string, o: { projectId?: string; unit?: string; category?: string } = {}) {
  return db.catalogItem.create({
    data: {
      projectId: o.projectId ?? projectId,
      name,
      normalizedName: name.toLowerCase(),
      defaultUnit: o.unit ?? null,
      defaultCategory: o.category ?? null,
    },
  });
}

/** Builds a LineInput with „nothing given" defaults, so each test states only what it cares about. */
const input = (name: string, extra: Partial<LineInput> = {}): LineInput => ({
  name,
  quantity: null,
  unit: null,
  category: null,
  ...extra,
});

let n = 0;
const opts = { withCategory: true, newId: () => `id-${n++}` };

describe("resolveLines", () => {
  it("resolves an exact match to the catalog article and inherits its defaults", async () => {
    const milch = await article("Milch", { unit: "l", category: "Kühlregal" });
    const index = await loadCatalogIndex(db, projectId);
    const [line] = resolveLines([input(" milch ", { quantity: 2 })], index, opts);
    expect(line).toMatchObject({
      name: "Milch",
      catalogItemId: milch.id,
      quantity: 2,
      unit: "l",
      category: "Kühlregal",
      badge: { kind: "existing" },
    });
  });

  it("drops the inherited unit when there is no quantity (Slice 22a)", async () => {
    await article("Milch", { unit: "l" });
    const index = await loadCatalogIndex(db, projectId);
    expect(resolveLines([input("Milch")], index, opts)[0].unit).toBeNull();
  });

  it("flags a near-miss as similar without linking it", async () => {
    const quark = await article("Quark");
    const index = await loadCatalogIndex(db, projectId);
    const [line] = resolveLines([input("Quack")], index, opts);
    expect(line.catalogItemId).toBeNull();
    expect(line.badge).toEqual({ kind: "similar", catalogItemId: quark.id, name: "Quark" });
  });

  it("flags an unknown name as new", async () => {
    await article("Quark");
    const index = await loadCatalogIndex(db, projectId);
    expect(resolveLines([input("Tofu")], index, opts)[0].badge).toEqual({ kind: "new" });
  });

  it("ignores articles of another project", async () => {
    await article("Tofu", { projectId: otherProjectId });
    const index = await loadCatalogIndex(db, projectId);
    expect(resolveLines([input("Tofu")], index, opts)[0].badge).toEqual({ kind: "new" });
  });

  it("returns a null category when categories are off", async () => {
    await article("Milch", { category: "Kühlregal" });
    const index = await loadCatalogIndex(db, projectId);
    const [line] = resolveLines([input("Milch")], index, { ...opts, withCategory: false });
    expect(line.category).toBeNull();
  });
});

describe("resolveUnit", () => {
  it("maps base-vocabulary aliases, project units case-insensitively, and keeps unknown text", async () => {
    await article("Joghurt", { unit: "Becher" });
    const index = await loadCatalogIndex(db, projectId);
    expect(resolveUnit("Gramm", index)).toBe("g");
    expect(resolveUnit("becher", index)).toBe("Becher");
    expect(resolveUnit("Kiste", index)).toBe("Kiste");
    expect(resolveUnit("  ", index)).toBeNull();
    expect(resolveUnit(null, index)).toBeNull();
  });
});

/** Builds a CatalogIndex by hand (no DB): resolveFavoriteLines is pure, so its tests are too. */
function handIndex(names: string[]): CatalogIndex {
  const all = names.map((name) => ({
    id: `c-${name.toLowerCase()}`,
    name,
    normalizedName: name.toLowerCase(),
    defaultUnit: null,
    defaultCategory: null,
  }));
  return { byNormalized: new Map(all.map((e) => [e.normalizedName, e])), all, units: [] };
}

describe("resolveFavoriteLines", () => {
  let k = 0;
  const favOpts = { newId: () => `f-${k++}` };
  const index = handIndex(["Milch", "Quark"]);
  const none: ReadonlySet<string> = new Set();

  it("add: an existing non-favorite is a plain existing line without note", () => {
    const { lines, dropped } = resolveFavoriteLines(["milch"], "add", index, none, favOpts);
    expect(dropped).toEqual([]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      name: "Milch", catalogItemId: "c-milch", badge: { kind: "existing" }, note: null,
      quantity: null, unit: null, category: null,
    });
  });

  it("add: an existing article that is already a favorite carries the note", () => {
    const { lines } = resolveFavoriteLines(["Milch"], "add", index, new Set(["c-milch"]), favOpts);
    expect(lines[0].note).toBe("already_favorite");
  });

  it("add: unknown names are new, close ones are similar (same threshold as resolveLines)", () => {
    const { lines } = resolveFavoriteLines(["Tofu", "Quack"], "add", index, none, favOpts);
    expect(lines[0]).toMatchObject({ badge: { kind: "new" }, catalogItemId: null, note: null });
    expect(lines[1]).toMatchObject({ badge: { kind: "similar", catalogItemId: "c-quark", name: "Quark" }, catalogItemId: null });
  });

  it("resolves padded, differently-cased names to the existing article", () => {
    const { lines } = resolveFavoriteLines(["  MILCH "], "add", index, none, favOpts);
    expect(lines[0]).toMatchObject({ name: "Milch", catalogItemId: "c-milch", badge: { kind: "existing" } });
  });

  it("de-duplicates on the normalised name, first wins", () => {
    const { lines } = resolveFavoriteLines(["Milch", "milch", " MILCH"], "add", index, none, favOpts);
    expect(lines).toHaveLength(1);
  });

  it("remove: an existing non-favorite gets the not_favorite note, a favorite none", () => {
    const { lines } = resolveFavoriteLines(["Milch", "Quark"], "remove", index, new Set(["c-quark"]), favOpts);
    expect(lines[0].note).toBe("not_favorite");
    expect(lines[1].note).toBeNull();
  });

  it("remove: unknown names (even close ones) are dropped and never new/similar", () => {
    const { lines, dropped } = resolveFavoriteLines(["Tofu", "Quack", "Milch"], "remove", index, new Set(["c-milch"]), favOpts);
    expect(dropped).toEqual(["Tofu", "Quack"]);
    expect(lines).toHaveLength(1);
    expect(lines[0].badge).toEqual({ kind: "existing" });
  });
});
