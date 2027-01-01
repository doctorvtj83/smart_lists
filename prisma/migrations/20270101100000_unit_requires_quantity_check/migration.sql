-- Slice 22a, phase 2 (spec docs/superpowers/specs/2026-12-31-unit-requires-quantity-design.md §6).
-- Only safe once the Slice 22a code runs in production: the pre-22a code inherits units on bare
-- adds, and every such write would now be rejected (SQLSTATE 23514, check_violation).
-- Rollback note: a Vercel rollback to pre-22a code needs these two constraints dropped first.

-- Sweep rows the old code wrote between phase 1 and the Slice 22a deploy.
-- Same statements as phase 1 (see there for why updated_at is bumped and converted to UTC).
UPDATE "list_items"   SET "unit" = NULL, "updated_at" = now() AT TIME ZONE 'UTC' WHERE "quantity" IS NULL AND "unit" IS NOT NULL;
UPDATE "recipe_items" SET "unit" = NULL                     WHERE "quantity" IS NULL AND "unit" IS NOT NULL;

-- The invariant, enforced for every writer, including ones that do not exist yet (Slice 24's agent apply).
-- Validated inline (not NOT VALID + VALIDATE): both tables are small and were just swept.
-- Prisma does not model CHECK constraints; schema.prisma names them in comments on the two unit columns.
ALTER TABLE "list_items"   ADD CONSTRAINT "list_items_unit_requires_quantity"   CHECK ("unit" IS NULL OR "quantity" IS NOT NULL);
ALTER TABLE "recipe_items" ADD CONSTRAINT "recipe_items_unit_requires_quantity" CHECK ("unit" IS NULL OR "quantity" IS NOT NULL);
