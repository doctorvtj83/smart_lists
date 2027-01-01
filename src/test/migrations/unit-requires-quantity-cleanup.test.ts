import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { dropUnitChecks, restoreUnitChecks, runMigration } from "./migrationSql";

/**
 * Tests the Slice 22a phase 1 DATA migration (spec §6) against real rows.
 *
 * Why this shape: global-setup applies every migration to the test branch while its tables are
 * empty, so an UPDATE-only migration has nothing to act on there and could be wrong without any
 * test noticing. This test seeds violating and compliant rows first, then runs the migration's own
 * SQL — read from the committed file, so the test can never drift from what production will run.
 *
 * Since phase 2 the test branch carries the CHECK constraints, which reject exactly the rows this
 * test must seed. So each test first drops them (the database as production had it between
 * phase 1 and phase 2) and afterEach restores them by running the real phase 2 migration.
 * The statement reader lives in ./migrationSql (shared with the phase 2 test).
 */
const db = new PrismaClient();

let listId: string;
let catalogItemId: string;
let recipeId: string;

beforeEach(async () => {
  await resetDb(db);
  await dropUnitChecks(db);
  const user = await db.user.create({ data: { googleSub: "g-u", email: "u@example.com" } });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: user.id } });
  listId = (await db.list.create({ data: { projectId: project.id, name: "Einkauf" } })).id;
  catalogItemId = (
    await db.catalogItem.create({
      data: { projectId: project.id, name: "Butter", normalizedName: "butter", defaultUnit: "g" },
    })
  ).id;
  recipeId = (
    await db.recipe.create({ data: { projectId: project.id, name: "Kuchen", normalizedName: "kuchen" } })
  ).id;
});

afterEach(async () => {
  // Leave the test branch as global-setup built it, with both constraints in place.
  await restoreUnitChecks(db);
});

afterAll(async () => {
  await db.$disconnect();
});

describe("migration unit_requires_quantity_cleanup (Slice 22a phase 1)", () => {
  it("clears units on quantity-less rows, bumps their updatedAt, and leaves the rest alone", async () => {
    const old = new Date("2026-01-01T00:00:00.000Z");
    // The screenshot's row: a unit without an amount, last touched long ago.
    const bare = await db.listItem.create({
      data: { listId, catalogItemId, quantity: null, unit: "g", sortIndex: 1, updatedAt: old },
    });
    const measured = await db.listItem.create({
      data: { listId, catalogItemId, quantity: 250, unit: "g", sortIndex: 2, updatedAt: old },
    });
    const line = await db.recipeItem.create({
      data: { recipeId, catalogItemId, quantity: null, unit: "Prise", sortIndex: 0 },
    });

    await runMigration(db, "unit_requires_quantity_cleanup");

    const bareAfter = await db.listItem.findUniqueOrThrow({ where: { id: bare.id } });
    expect(bareAfter.unit).toBeNull();
    // Bumped to "now", so the sync cursor of an open list moves past it and pollers refetch.
    expect(bareAfter.updatedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);

    const measuredAfter = await db.listItem.findUniqueOrThrow({ where: { id: measured.id } });
    expect(measuredAfter).toMatchObject({ quantity: 250, unit: "g" });
    expect(measuredAfter.updatedAt.getTime()).toBe(old.getTime());

    expect((await db.recipeItem.findUniqueOrThrow({ where: { id: line.id } })).unit).toBeNull();
  });
});
