import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MAX_APPLY_REQUEST_BYTES, MAX_PROPOSAL_LINES, MAX_PROPOSAL_RECIPES } from "../config";
import { parseApplyRequest } from "./parseApply";

/** A new-list body with `n` entries whose text fields are as long as the limits allow (worst case). */
function body(n: number, recipes: number) {
  return {
    kind: "new_list",
    proposalId: randomUUID(),
    listId: randomUUID(),
    name: "Wochenende",
    entries: Array.from({ length: n }, () => ({
      itemId: randomUUID(),
      name: "n".repeat(200),
      catalogItemId: randomUUID(),
      quantity: 1234.567,
      unit: "u".repeat(100),
      category: "c".repeat(100),
    })),
    recipes: Array.from({ length: recipes }, () => ({ recipeId: randomUUID(), count: 2 })),
  };
}

describe("parseApplyRequest line limit", () => {
  it("accepts MAX_PROPOSAL_LINES entries and refuses one more", () => {
    expect(parseApplyRequest(body(MAX_PROPOSAL_LINES, 0))).toMatchObject({ kind: "new_list" });
    expect(() => parseApplyRequest(body(MAX_PROPOSAL_LINES + 1, 0))).toThrow();
  });
  it("a maximal 100-line card with 50 recipes stays within MAX_APPLY_REQUEST_BYTES", () => {
    const raw = JSON.stringify(body(MAX_PROPOSAL_LINES, MAX_PROPOSAL_RECIPES));
    expect(Buffer.byteLength(raw)).toBeLessThan(MAX_APPLY_REQUEST_BYTES);
    expect(() => parseApplyRequest(JSON.parse(raw))).not.toThrow();
  });
});
