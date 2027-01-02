import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import {
  addToListErrorResult,
  addToListSuccessResult,
  favoriteErrorResult,
} from "./actionResults";

describe("catalog action result mapping", () => {
  it("turns an ApiError into an error result and rethrows anything else", () => {
    expect(favoriteErrorResult(new ApiError(404, "Artikel nicht gefunden"))).toEqual({
      ok: false,
      error: "Artikel nicht gefunden",
    });
    expect(() => favoriteErrorResult(new Error("boom"))).toThrow("boom");
    expect(() => addToListErrorResult(new Error("boom"))).toThrow("boom");
  });

  it("flags the list 404/409 as listGone, but not an article error", () => {
    expect(addToListErrorResult(new ApiError(404, "Liste nicht gefunden"))).toMatchObject({ listGone: true });
    expect(addToListErrorResult(new ApiError(409, "Die Liste ist nicht mehr offen"))).toMatchObject({ listGone: true });
    expect(addToListErrorResult(new ApiError(404, "Artikel nicht gefunden"))).toMatchObject({ listGone: false });
  });

  it("maps success; mergeMessage is null without a merge", () => {
    expect(addToListSuccessResult("l1", { listName: "Einkauf", outcome: "added", merge: null })).toEqual({
      ok: true,
      listId: "l1",
      listName: "Einkauf",
      outcome: "added",
      mergeMessage: null,
    });
  });

  it("formats the merge message for a summed quantity and nulls an empty one", () => {
    const sum = { name: "Milch", unit: null, previousQuantity: 1, quantity: 3 } as never;
    const res = addToListSuccessResult("l1", { listName: "E", outcome: "merged", merge: sum });
    expect(res).toMatchObject({ ok: true, mergeMessage: expect.stringContaining("Milch") });
    const presence = { name: "Salz", unit: null, previousQuantity: null, quantity: null } as never;
    expect(addToListSuccessResult("l1", { listName: "E", outcome: "merged", merge: presence })).toMatchObject({
      mergeMessage: null,
    });
  });
});
