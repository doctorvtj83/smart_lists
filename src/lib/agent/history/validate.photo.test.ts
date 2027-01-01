import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { PHOTO_MAX_DATA_URL_CHARS } from "../config";
import {
  INVALID_HISTORY_MESSAGE,
  INVALID_PHOTO_MESSAGE,
  PHOTO_TOO_LARGE_MESSAGE,
  parseTurnRequest,
} from "./validate";

// Slice 25: the optional `message.image` (new file; validate.test.ts stays unchanged).
const JPEG = "data:image/jpeg;base64,/9j/4AAQ";

/** The ApiError a call throws, for asserting status and message together. */
function apiError(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("expected an ApiError");
}

const body = (message: unknown, history: unknown[] = []) => ({ history, message });

describe("parseTurnRequest with an image", () => {
  it("returns text and image", () => {
    expect(parseTurnRequest(body({ text: "Liste", image: { dataUrl: JPEG } }))).toEqual({
      history: [],
      text: "Liste",
      image: { dataUrl: JPEG },
    });
  });

  it("accepts an empty or blank text when an image is present", () => {
    for (const text of ["", "   "]) {
      const result = parseTurnRequest(body({ text, image: { dataUrl: JPEG } }));
      expect(result.text).toBe("");
      expect(result.image).toEqual({ dataUrl: JPEG });
    }
  });

  it("still refuses an empty text without an image", () => {
    const error = apiError(() => parseTurnRequest(body({ text: "" })));
    expect([error.status, error.message]).toEqual([400, "Nachricht darf nicht leer sein"]);
  });

  it.each([
    ["a PNG", { dataUrl: "data:image/png;base64,AAAA" }],
    ["non-base64 characters", { dataUrl: "data:image/jpeg;base64,@@@" }],
    ["an empty payload", { dataUrl: "data:image/jpeg;base64," }],
    ["a string instead of an object", "x"],
    ["a non-string dataUrl", { dataUrl: 5 }],
  ])("rejects %s with 400 Foto ungültig", (_name, image) => {
    const error = apiError(() => parseTurnRequest(body({ text: "Liste", image })));
    expect([error.status, error.message]).toEqual([400, INVALID_PHOTO_MESSAGE]);
    expect(INVALID_PHOTO_MESSAGE).toBe("Foto ungültig");
  });

  it("drops extra keys instead of rejecting them", () => {
    const result = parseTurnRequest(body({ text: "x", image: { dataUrl: JPEG, extra: "evil" } }));
    expect(result.image).toEqual({ dataUrl: JPEG });
  });

  it("rejects a data URL above the cap with 413 Foto zu groß", () => {
    const prefix = "data:image/jpeg;base64,";
    const dataUrl = prefix + "A".repeat(PHOTO_MAX_DATA_URL_CHARS + 1 - prefix.length);
    expect(dataUrl.length).toBe(PHOTO_MAX_DATA_URL_CHARS + 1);
    const error = apiError(() => parseTurnRequest(body({ text: "x", image: { dataUrl } })));
    expect([error.status, error.message]).toEqual([413, PHOTO_TOO_LARGE_MESSAGE]);
    expect(PHOTO_TOO_LARGE_MESSAGE).toBe("Foto zu groß");
  });

  it("accepts a data URL exactly at the cap", () => {
    const prefix = "data:image/jpeg;base64,";
    const dataUrl = prefix + "A".repeat(PHOTO_MAX_DATA_URL_CHARS - prefix.length);
    expect(parseTurnRequest(body({ text: "x", image: { dataUrl } })).image?.dataUrl).toBe(dataUrl);
  });

  it("leaves `image` out when it is null or missing", () => {
    expect("image" in parseTurnRequest(body({ text: "x", image: null }))).toBe(false);
    expect("image" in parseTurnRequest(body({ text: "x" }))).toBe(false);
  });

  it("refuses an image part inside the history as an invalid history", () => {
    const history = [{ role: "user", content: [{ type: "image", dataUrl: JPEG }] }];
    const error = apiError(() => parseTurnRequest(body({ text: "x" }, history)));
    expect([error.status, error.message]).toEqual([400, INVALID_HISTORY_MESSAGE]);
  });
});
