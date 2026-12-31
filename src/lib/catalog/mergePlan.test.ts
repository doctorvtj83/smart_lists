import { describe, expect, it } from "vitest";
import {
  combineRecipeLines,
  freezeDuplicateUnit,
  planListMerge,
  type MergeRow,
} from "./mergePlan";

// Compact row builder so the tables below stay one line per case.
const row = (
  id: string,
  quantity: number | null,
  unit: string | null,
  checked = false,
  sortIndex = 1,
): MergeRow => ({ id, quantity, unit, checked, sortIndex });

describe("planListMerge", () => {
  it("repoints a duplicate on a list without the survivor", () => {
    expect(planListMerge([], [row("d", 1, "l")])).toEqual({ repointIds: ["d"], absorbed: [], updates: [] });
  });
  it("sums a same-unit duplicate into the survivor row", () => {
    expect(planListMerge([row("s", 1, "l")], [row("d", 2, "l")])).toEqual({
      repointIds: [],
      absorbed: [{ duplicateId: "d", targetId: "s", contribution: 2 }],
      updates: [{ id: "s", quantity: 3, checked: false }],
    });
  });
  it("converts within a scale group into the survivor's unit", () => {
    const plan = planListMerge([row("s", 1, "l")], [row("d", 500, "ml")]);
    expect(plan.absorbed).toEqual([{ duplicateId: "d", targetId: "s", contribution: 0.5 }]);
    expect(plan.updates).toEqual([{ id: "s", quantity: 1.5, checked: false }]);
  });
  it("presence-merges two unquantified rows with contribution 0 and no quantity change", () => {
    expect(planListMerge([row("s", null, null)], [row("d", null, null)]).absorbed).toEqual([
      { duplicateId: "d", targetId: "s", contribution: 0 },
    ]);
  });
  it("keeps both rows for incompatible units", () => {
    expect(planListMerge([row("s", 1, "l")], [row("d", 2, "Stk")]).repointIds).toEqual(["d"]);
  });
  it("keeps both rows when only one side has a quantity", () => {
    expect(planListMerge([row("s", 1, "l")], [row("d", null, "l")]).repointIds).toEqual(["d"]);
  });
  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
  ])("combined row: survivor checked=%s + duplicate checked=%s → checked=%s", (s, d, expected) => {
    const plan = planListMerge([row("s", 1, "l", s)], [row("d", 1, "l", d)]);
    expect(plan.updates).toEqual([{ id: "s", quantity: 2, checked: expected }]);
  });
  it("lets a checked survivor row absorb (unlike an add, D2 does not apply)", () => {
    expect(planListMerge([row("s", 1, "l", true)], [row("d", 1, "l", true)]).absorbed).toHaveLength(1);
  });
  it("handles several duplicates in sortIndex order (Review Focus 4)", () => {
    const plan = planListMerge(
      [row("s", 0.5, "l", false, 1)],
      [row("d2", 2, "Stk", false, 3), row("d1", 1, "l", false, 2)],
    );
    expect(plan.absorbed).toEqual([{ duplicateId: "d1", targetId: "s", contribution: 1 }]);
    expect(plan.repointIds).toEqual(["d2"]);
    expect(plan.updates).toEqual([{ id: "s", quantity: 1.5, checked: false }]);
  });
  it("lets a later duplicate combine with an earlier repointed one", () => {
    const plan = planListMerge([], [row("d1", 1, "Stk", false, 1), row("d2", 2, "Stk", false, 2)]);
    expect(plan.repointIds).toEqual(["d1"]);
    expect(plan.absorbed).toEqual([{ duplicateId: "d2", targetId: "d1", contribution: 2 }]);
    expect(plan.updates).toEqual([{ id: "d1", quantity: 3, checked: false }]);
  });
  it("prefers the lowest sortIndex survivor row", () => {
    expect(
      planListMerge([row("s9", 1, "l", false, 9), row("s2", 1, "l", false, 2)], [row("d", 1, "l")]).absorbed[0]
        .targetId,
    ).toBe("s2");
  });
});

describe("combineRecipeLines", () => {
  // Builds one side of a recipe-line collision. `effectiveUnit` defaults to the stored unit; pass it
  // separately to model a line that stores null and INHERITS the article's default (why: the
  // combine rule compares what a line MEANS, not what the column holds).
  const side = (quantity: number | null, storedUnit: string | null, effectiveUnit = storedUnit) => ({
    quantity,
    storedUnit,
    effectiveUnit,
  });
  it.each([
    ["same unit sums", side(200, "g"), side(300, "g"), { quantity: 500, unit: "g" }],
    ["scale group converts", side(1, "kg"), side(500, "g"), { quantity: 1.5, unit: "kg" }],
    ["inherited unit kept inherited", side(1, null, "kg"), side(500, "g"), { quantity: 1.5, unit: null }],
    // Slice 22a (spec Q10): a line without a quantity carries no unit, so the combined bare line has none.
    ["both unquantified carry no unit", side(null, "Prise"), side(null, "TL"), { quantity: null, unit: null }],
    ["quantified duplicate wins", side(null, null), side(5, "g"), { quantity: 5, unit: "g" }],
    ["quantified survivor wins", side(5, "g"), side(null, "Prise"), { quantity: 5, unit: "g" }],
  ])("%s", (_label, survivor, duplicate, expected) => {
    expect(combineRecipeLines(survivor, duplicate)).toEqual(expected);
  });
  it("refuses incompatible units (null)", () => {
    expect(combineRecipeLines(side(2, "Becher"), side(200, "g"))).toBeNull();
  });
});

describe("freezeDuplicateUnit", () => {
  it.each([
    ["explicit unit stays", 2, "g", "Becher", "g", "g"],
    ["inherits survivor default when equal", 2, null, "Becher", "becher", null],
    ["freezes a differing duplicate default", 2, null, "Becher", "g", "Becher"],
    ["nothing to freeze", 2, null, null, "g", null],
    // Slice 22a (spec Q10): a line without a quantity has no amount a frozen unit could protect.
    ["no quantity, nothing to freeze", null, null, "Becher", "g", null],
  ])("%s", (_l, lineQuantity, lineUnit, dupDefault, finalDefault, expected) => {
    expect(freezeDuplicateUnit(lineQuantity, lineUnit, dupDefault, finalDefault)).toBe(expected);
  });
});
