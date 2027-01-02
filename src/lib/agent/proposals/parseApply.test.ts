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
  it("refuses 51 recipe references and accepts 50", () => {
    expect(parseApplyRequest(body(1, MAX_PROPOSAL_RECIPES))).toMatchObject({ kind: "new_list" });
    expect(() => parseApplyRequest(body(1, MAX_PROPOSAL_RECIPES + 1))).toThrow();
  });
  // The byte cap is an abuse guard and must never reject a legal card, whatever the script of its text.
  it.each([
    ["ASCII", "n"],
    ["CJK (3 bytes per char)", "漢"],
    ["JSON-escaped control chars (6 bytes per char)", "\u0001"],
  ])("a worst-case %s card fits MAX_APPLY_REQUEST_BYTES and parses", (_label, ch) => {
    const b = body(MAX_PROPOSAL_LINES, MAX_PROPOSAL_RECIPES);
    b.entries = b.entries.map((e) => ({ ...e, name: ch.repeat(200), unit: ch.repeat(100), category: ch.repeat(100) }));
    const raw = JSON.stringify(b);
    expect(Buffer.byteLength(raw)).toBeLessThan(MAX_APPLY_REQUEST_BYTES);
    expect(() => parseApplyRequest(JSON.parse(raw))).not.toThrow();
  });
  it("a maximal 100-line card with 50 recipes stays within MAX_APPLY_REQUEST_BYTES", () => {
    const raw = JSON.stringify(body(MAX_PROPOSAL_LINES, MAX_PROPOSAL_RECIPES));
    expect(Buffer.byteLength(raw)).toBeLessThan(MAX_APPLY_REQUEST_BYTES);
    expect(() => parseApplyRequest(JSON.parse(raw))).not.toThrow();
  });
});

describe("parseApplyRequest: favorites", () => {
  /** A favorites body with one well-formed entry; overrides let each test break exactly one field. */
  const fav = (over: Record<string, unknown> = {}) => ({
    kind: "favorites",
    proposalId: randomUUID(),
    action: "add",
    entries: [{ name: "Milch", catalogItemId: randomUUID() }],
    ...over,
  });
  it("accepts a valid body (null id allowed) and keeps only name + id", () => {
    const parsed = parseApplyRequest(fav({ entries: [{ name: " Milch ", catalogItemId: null, junk: 1 }] }));
    expect(parsed).toMatchObject({ kind: "favorites", action: "add", entries: [{ name: "Milch", catalogItemId: null }] });
    expect((parsed as { entries: object[] }).entries[0]).not.toHaveProperty("junk");
  });
  it("rejects an unknown action", () => {
    expect(() => parseApplyRequest(fav({ action: "toggle" }))).toThrow();
  });
  it("rejects a non-uuid catalogItemId", () => {
    expect(() => parseApplyRequest(fav({ entries: [{ name: "a", catalogItemId: "nope" }] }))).toThrow();
  });
  it("rejects more than MAX_PROPOSAL_LINES entries", () => {
    const many = (n: number) => Array.from({ length: n }, () => ({ name: "a", catalogItemId: null }));
    expect(parseApplyRequest(fav({ entries: many(MAX_PROPOSAL_LINES) }))).toMatchObject({ kind: "favorites" });
    expect(() => parseApplyRequest(fav({ entries: many(MAX_PROPOSAL_LINES + 1) }))).toThrow();
  });
  it("rejects an over-long or empty name", () => {
    expect(() => parseApplyRequest(fav({ entries: [{ name: "n".repeat(201), catalogItemId: null }] }))).toThrow();
    expect(() => parseApplyRequest(fav({ entries: [{ name: "  ", catalogItemId: null }] }))).toThrow();
  });
  it("accepts an empty entries array", () => {
    expect(parseApplyRequest(fav({ entries: [] }))).toMatchObject({ entries: [] });
  });
});
