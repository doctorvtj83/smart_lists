-- Slice 22a, phase 1 (spec docs/superpowers/specs/2026-12-31-unit-requires-quantity-design.md §6).
-- Data only: no schema change. Safe to run before the code deploy — the old code tolerates rows
-- without a unit; rows it writes in the window before the deploy are swept again in phase 2.

-- A unit describes an amount; rows without a quantity drop it (Slice 22a, Q1).
-- updated_at is bumped so polling clients refetch the row (Prisma's @updatedAt does not fire for raw SQL).
-- The column is TIMESTAMP(3) WITHOUT time zone holding UTC (Prisma's convention), so now() is
-- converted explicitly instead of relying on the session time zone being UTC.
UPDATE "list_items"   SET "unit" = NULL, "updated_at" = now() AT TIME ZONE 'UTC' WHERE "quantity" IS NULL AND "unit" IS NOT NULL;
UPDATE "recipe_items" SET "unit" = NULL                     WHERE "quantity" IS NULL AND "unit" IS NOT NULL;
