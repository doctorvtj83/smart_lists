/**
 * The Slice 22a invariant: a list entry or recipe line carries a unit ONLY when it carries a
 * quantity (spec Q1, `unit IS NULL OR quantity IS NOT NULL`).
 *
 * Why a module of its own: the rule is enforced on several write paths — `add_item` step 5,
 * `update_item`, the recipe writers' `toStoredUnit` — and keeping ONE definition means those paths
 * cannot drift apart. It is pure (no Prisma, no React), so server and client code can both import it.
 *
 * The catalog is deliberately NOT subject to this rule: an article keeps its `defaultUnit` whether
 * or not any row currently uses it. The default is only *applied* when there is an amount.
 */

/**
 * The unit a row may store: its own unit when it has a quantity, otherwise null.
 *
 * Why: a unit describes an amount. „Butter · g" without a number reads as if a number were missing,
 * and it also puts a bare wish into a different merge bucket (D1) than a bare „Butter" — so two
 * identical wishes would stay two rows. No trimming here: callers have already normalized the text.
 */
export function unitForQuantity(quantity: number | null, unit: string | null): string | null {
  return quantity === null ? null : unit;
}
