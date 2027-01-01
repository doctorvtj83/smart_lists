import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { CHECK_MIGRATION, dropUnitChecks, runMigration } from "./migrationSql";

/**
 * Tests the Slice 22a phase 2 migration (spec §6): the CHECK constraints
 * list_items_unit_requires_quantity and recipe_items_unit_requires_quantity.
 *
 * Why raw SQL inserts: the app's write paths already strip a unit without a quantity in code
 * (unitForQuantity / toStoredUnit), so going through them would never reach the database with a
 * violating row. The constraint exists for every OTHER writer (raw SQL, future agent writes), so the
 * test plays such a writer. global-setup has applied the migration to the test branch before this
 * file runs, so the constraints are live here.
 */
const db = new PrismaClient();

/** Postgres' SQLSTATE for check_violation: the code a rejected write carries. */
const CHECK_VIOLATION = "23514";

/**
 * Runs `insert` and returns the Postgres SQLSTATE it failed with, or null when it succeeded.
 * Why: $executeRaw surfaces a database error as PrismaClientKnownRequestError P2010 with the
 * original SQLSTATE in meta.code; unwrapping it here keeps each test a one-line assertion.
 */
async function sqlStateOf(insert: () => Promise<unknown>): Promise<string | null> {
  try {
    await insert();
    return null;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      return String((error.meta as { code?: string } | undefined)?.code ?? error.code);
    }
    throw error;
  }
}

let listId: string;
let catalogItemId: string;
/** A second article: recipe_items is unique per (recipe, article), so a second line needs one. */
let otherCatalogItemId: string;
let recipeId: string;

beforeEach(async () => {
  await resetDb(db);
  const user = await db.user.create({ data: { googleSub: "g-u", email: "u@example.com" } });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: user.id } });
  listId = (await db.list.create({ data: { projectId: project.id, name: "Einkauf" } })).id;
  catalogItemId = (
    await db.catalogItem.create({
      data: { projectId: project.id, name: "Butter", normalizedName: "butter", defaultUnit: "g" },
    })
  ).id;
  otherCatalogItemId = (
    await db.catalogItem.create({
      data: { projectId: project.id, name: "Zucker", normalizedName: "zucker", defaultUnit: "g" },
    })
  ).id;
  recipeId = (
    await db.recipe.create({ data: { projectId: project.id, name: "Kuchen", normalizedName: "kuchen" } })
  ).id;
});

afterAll(async () => {
  await db.$disconnect();
});

/**
 * Inserts one list_items row through raw SQL. id has no database default (the app generates UUIDs
 * client-side), so gen_random_uuid() supplies one; checked and created_at use their defaults;
 * updated_at has none (Prisma's @updatedAt is client-side), so it is set explicitly.
 */
function insertListItem(quantity: number | null, unit: string | null) {
  return db.$executeRaw`
    INSERT INTO "list_items" ("id", "list_id", "catalog_item_id", "quantity", "unit", "sort_index", "updated_at")
    VALUES (gen_random_uuid(), ${listId}::uuid, ${catalogItemId}::uuid, ${quantity}, ${unit}, 1, now())`;
}

/** The recipe_items counterpart of insertListItem; `article` defaults to the Butter article. */
function insertRecipeItem(quantity: number | null, unit: string | null, article = catalogItemId) {
  return db.$executeRaw`
    INSERT INTO "recipe_items" ("id", "recipe_id", "catalog_item_id", "quantity", "unit", "sort_index")
    VALUES (gen_random_uuid(), ${recipeId}::uuid, ${article}::uuid, ${quantity}, ${unit}, 0)`;
}

describe("migration unit_requires_quantity_check (Slice 22a phase 2)", () => {
  it("rejects a list row with a unit but no quantity", async () => {
    expect(await sqlStateOf(() => insertListItem(null, "g"))).toBe(CHECK_VIOLATION);
  });

  it("rejects a recipe line with a unit but no quantity", async () => {
    expect(await sqlStateOf(() => insertRecipeItem(null, "Prise"))).toBe(CHECK_VIOLATION);
  });

  it("accepts rows with a quantity and a unit, and bare rows without either", async () => {
    expect(await sqlStateOf(() => insertListItem(2, "g"))).toBeNull();
    expect(await sqlStateOf(() => insertListItem(null, null))).toBeNull();
    expect(await sqlStateOf(() => insertRecipeItem(2, "g"))).toBeNull();
    expect(await sqlStateOf(() => insertRecipeItem(null, null, otherCatalogItemId))).toBeNull();
  });

  it("rejects an update that clears the quantity but keeps the unit", async () => {
    // The UPDATE path matters as much as INSERT: a writer that forgets Q4 (clear the unit with
    // the quantity) must fail instead of leaving a unit behind.
    const row = await db.listItem.create({
      data: { listId, catalogItemId, quantity: 250, unit: "g", sortIndex: 1 },
    });
    expect(
      await sqlStateOf(() => db.$executeRaw`UPDATE "list_items" SET "quantity" = NULL WHERE "id" = ${row.id}::uuid`),
    ).toBe(CHECK_VIOLATION);
  });

  it("sweeps rows the old code left behind, then adds both constraints", async () => {
    // Production's path: between phase 1 and the Slice 22a deploy the old code could still store
    // a unit without a quantity. Recreate that database (constraints dropped), seed such rows, and
    // run the real phase 2 file. It must not fail on them; it clears them and then adds the CHECKs.
    // runMigration re-creates the constraints itself, so no separate restore is needed here.
    await dropUnitChecks(db);
    const bare = await db.listItem.create({
      data: { listId, catalogItemId, quantity: null, unit: "g", sortIndex: 1 },
    });
    const line = await db.recipeItem.create({
      data: { recipeId, catalogItemId, quantity: null, unit: "Prise", sortIndex: 0 },
    });

    await runMigration(db, CHECK_MIGRATION);

    expect((await db.listItem.findUniqueOrThrow({ where: { id: bare.id } })).unit).toBeNull();
    expect((await db.recipeItem.findUniqueOrThrow({ where: { id: line.id } })).unit).toBeNull();
    // And the constraints are live again: the same bad write is now rejected.
    expect(await sqlStateOf(() => insertListItem(null, "g"))).toBe(CHECK_VIOLATION);
  });
});
