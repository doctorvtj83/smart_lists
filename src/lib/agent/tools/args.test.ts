import { describe, expect, it } from "vitest";
import { expectObject, optionalInt, requiredString, requiredUuid } from "./args";
import { ToolArgumentError } from "./types";

describe("optionalInt", () => {
  const bounds = { min: 1, max: 10 };

  it("accepts the bounds and treats a missing key as undefined", () => {
    expect(optionalInt({ limit: 1 }, "limit", bounds)).toBe(1);
    expect(optionalInt({ limit: 10 }, "limit", bounds)).toBe(10);
    expect(optionalInt({}, "limit", bounds)).toBeUndefined();
  });

  it('rejects 0, 11, 2.5 and "3"', () => {
    for (const limit of [0, 11, 2.5, "3"]) {
      expect(() => optionalInt({ limit }, "limit", bounds)).toThrow(
        new ToolArgumentError("limit must be an integer between 1 and 10"),
      );
    }
  });
});

describe("requiredString", () => {
  it("trims and returns the value", () => {
    expect(requiredString({ query: "  milch " }, "query", { maxLength: 100 })).toBe("milch");
  });

  it("rejects missing, blank, non-string and too long values", () => {
    for (const query of [undefined, "  ", 5, "x".repeat(101)]) {
      expect(() => requiredString({ query }, "query", { maxLength: 100 })).toThrow(ToolArgumentError);
    }
  });
});

describe("requiredUuid", () => {
  it("accepts a uuid", () => {
    const id = "6f1c1f8e-8a54-4d5e-9b3c-2f9a7c1d0e11";
    expect(requiredUuid({ listId: id }, "listId")).toBe(id);
  });

  it("rejects a non-uuid with a ToolArgumentError naming the key", () => {
    expect(() => requiredUuid({ listId: "abc" }, "listId")).toThrow(
      new ToolArgumentError("listId must be a uuid"),
    );
  });
});

describe("expectObject", () => {
  it("treats undefined and null as {}", () => {
    expect(expectObject(undefined)).toEqual({});
    expect(expectObject(null)).toEqual({});
  });

  it("rejects an array and a primitive", () => {
    expect(() => expectObject([])).toThrow(new ToolArgumentError("arguments must be an object"));
    expect(() => expectObject("x")).toThrow(ToolArgumentError);
  });
});
