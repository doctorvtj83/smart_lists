import { describe, expect, it } from "vitest";
import { appendTranscript } from "./text";

// appendTranscript merges a dictated transcript into the composer draft (Slice 26).
describe("appendTranscript", () => {
  it.each([
    ["", "Milch und Quark", "Milch und Quark"],
    ["Setz ", "Milch", "Setz Milch"], // no double space
    ["Setz", "  Milch  ", "Setz Milch"], // one separating space, transcript trimmed
    ["Hallo", "zwei\n  Packungen", "Hallo zwei Packungen"], // inner whitespace collapsed
    ["   ", "Milch", "Milch"], // a blank draft counts as empty
  ])("%j + %j -> %j", (draft, t, expected) => {
    expect(appendTranscript(draft, t)).toBe(expected);
  });

  it("leaves the draft untouched for an empty transcript", () => {
    expect(appendTranscript("Hallo", "  ")).toBe("Hallo");
  });

  it("caps the result at MAX_USER_MESSAGE_CHARS", () => {
    expect(appendTranscript("a".repeat(3_990), "b".repeat(50))).toHaveLength(4_000);
    expect(appendTranscript("", "x".repeat(5_000), 10)).toBe("x".repeat(10));
  });
});
