import { describe, expect, it } from "vitest";
import { unitForQuantity } from "./requireQuantity";

// The Slice 22a invariant in one table: a unit survives only next to a quantity (spec Q1).
describe("unitForQuantity", () => {
  it.each([
    [null, "g", null], // the bug from the screenshot: „Butter · g" without an amount
    [null, null, null],
    [250, "g", "g"],
    [2, null, null], // a quantified row without a unit stays unit-less — nothing is invented
  ])("unitForQuantity(%s, %s) → %s", (quantity, unit, expected) => {
    expect(unitForQuantity(quantity, unit)).toBe(expected);
  });
});
