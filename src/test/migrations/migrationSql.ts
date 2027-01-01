import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";

/**
 * Test helpers that run a committed migration's SQL against the test branch.
 *
 * Why they exist: global-setup applies every migration while the tables are empty, so a DATA
 * migration has nothing to act on there and could be wrong without any test noticing. Tests seed
 * rows first and then run the migration's own statements, read from the committed file, so a test
 * can never drift from what production will run.
 *
 * Extracted from the Slice 22a phase 1 test when phase 2 needed the same reader.
 */

/**
 * The statements of the committed migration.sql whose folder ends in `_<suffix>`, in file order.
 * Found by suffix because the timestamp prefix is generated.
 */
export function migrationStatements(suffix: string): string[] {
  const dir = path.join(process.cwd(), "prisma", "migrations");
  const folder = readdirSync(dir).find((name) => name.endsWith(`_${suffix}`));
  if (!folder) throw new Error(`${suffix} migration not found`);
  const sql = readFileSync(path.join(dir, folder, "migration.sql"), "utf8");
  // Strip comment lines first (they contain no ';' the splitter could trip over, but they would
  // leave comment-only fragments), then split into single statements: $executeRawUnsafe runs one
  // statement per call over the Neon pooler.
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

/** Runs every statement of the migration `suffix`, one call per statement (see above). */
export async function runMigration(db: PrismaClient, suffix: string): Promise<void> {
  for (const statement of migrationStatements(suffix)) {
    await db.$executeRawUnsafe(statement);
  }
}

/** The phase 2 migration's folder suffix: it adds the two CHECK constraints. */
export const CHECK_MIGRATION = "unit_requires_quantity_check";

/**
 * Drops the Slice 22a phase 2 CHECK constraints, putting the test branch back into the state
 * production was in before phase 2 (where a unit without a quantity could still be stored).
 *
 * Why: tests of phase 1, and of phase 2's own sweep, must seed exactly the rows the constraints
 * reject. Every such test must call restoreUnitChecks afterwards (in a `finally` or afterEach), which
 * re-runs the real phase 2 migration. Safe on the shared test branch only because vitest runs files
 * one at a time (fileParallelism: false) and test runs take the shared flock.
 */
export async function dropUnitChecks(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(
    `ALTER TABLE "list_items" DROP CONSTRAINT IF EXISTS "list_items_unit_requires_quantity"`,
  );
  await db.$executeRawUnsafe(
    `ALTER TABLE "recipe_items" DROP CONSTRAINT IF EXISTS "recipe_items_unit_requires_quantity"`,
  );
}

/**
 * Re-creates the constraints by running the committed phase 2 migration (sweep + ADD CONSTRAINT),
 * so the restored state is exactly what global-setup built. Idempotent-safe: it first drops any
 * constraint a test left in place, because ADD CONSTRAINT fails on a name that already exists.
 */
export async function restoreUnitChecks(db: PrismaClient): Promise<void> {
  await dropUnitChecks(db);
  await runMigration(db, CHECK_MIGRATION);
}
