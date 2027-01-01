import { describe, expect, it } from "vitest";
import { bestSimilar, isSimilarName, osaDistance } from "./similarity";

// The spec fixes the similarity rule "by its test table": this table IS the rule.
describe("isSimilarName", () => {
  it.each<[string, string, boolean]>([
    ["quack", "quark", true],
    ["joghurd", "joghurt", true],
    ["äpfel", "apfel", true],
    ["tomate", "tomaten", true],
    ["butter", "mutter", true], // accepted false positive: it is only a badge
    ["spaghetti", "spagetti", true],
    ["mozzarela", "mozzarella", true],
    ["reis", "eis", false],
    ["salz", "malz", false],
    ["milch", "milch", false], // equal is an exact match, not "similar"
    ["paprika", "paprika rot", false],
    ["brot", "brötchen", false],
    ["joghurt", "jogurt", true],
    ["ei", "eis", false],
  ])("%s / %s → %s", (a, b, expected) => {
    expect(isSimilarName(a, b)).toBe(expected);
    // Symmetric: the rule must not depend on which side is the typed name.
    expect(isSimilarName(b, a)).toBe(expected);
  });
});

describe("osaDistance", () => {
  it("counts an adjacent transposition as one edit", () => {
    expect(osaDistance("ab", "ba")).toBe(1);
  });
  it("handles empty strings and plain edits", () => {
    expect(osaDistance("", "abc")).toBe(3);
    expect(osaDistance("kitten", "sitting")).toBe(3);
  });
});

describe("bestSimilar", () => {
  /** A catalog-like candidate: display name plus its lowercase identity key. */
  const c = (name: string) => ({ name, normalizedName: name.toLowerCase() });
  it("returns the closest similar candidate", () => {
    expect(bestSimilar("quack", [c("Quader"), c("Quark")])?.name).toBe("Quark");
  });
  it("returns null without a similar candidate", () => {
    expect(bestSimilar("tofu", [c("Quark")])).toBeNull();
  });
  it("breaks ties with the German article order", () => {
    // Both are distance 1 from "tomate"; "Tomatee" sorts first in German order.
    expect(bestSimilar("tomate", [c("Tomaten"), c("Tomatee")])?.name).toBe("Tomatee");
  });
});
