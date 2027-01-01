import { describe, expect, it } from "vitest";
import {
  HISTORY_TRIM_BYTES,
  IMAGE_MAX_EDGE_PX,
  MAX_APPLY_REQUEST_BYTES,
  MAX_REQUEST_BYTES,
  MAX_USER_MESSAGE_CHARS,
  PHOTO_JPEG_QUALITIES,
  PHOTO_MAX_DATA_URL_CHARS,
} from "../config";

// Slice 25's size budget and its pins, in a new file so no existing test file needs to change.
describe("photo size budget", () => {
  it("fits a trimmed history, a maximal text and a maximal photo in one request", () => {
    expect(MAX_REQUEST_BYTES).toBeGreaterThanOrEqual(
      HISTORY_TRIM_BYTES + PHOTO_MAX_DATA_URL_CHARS + MAX_USER_MESSAGE_CHARS * 4 + 16 * 1024,
    );
  });

  it("stays below Vercel's 4.5 MB request-body limit", () => {
    expect(MAX_REQUEST_BYTES).toBeLessThan(4.5 * 1000 * 1000);
  });

  it("keeps the apply cap at 512 KiB (it must not follow the photo raise)", () => {
    expect(MAX_APPLY_REQUEST_BYTES).toBe(512 * 1024);
  });

  it("has a non-empty, strictly descending quality ladder within (0, 1]", () => {
    expect(PHOTO_JPEG_QUALITIES.length).toBeGreaterThan(0);
    for (const q of PHOTO_JPEG_QUALITIES) {
      expect(q).toBeGreaterThan(0);
      expect(q).toBeLessThanOrEqual(1);
    }
    for (let i = 1; i < PHOTO_JPEG_QUALITIES.length; i++) {
      expect(PHOTO_JPEG_QUALITIES[i]).toBeLessThan(PHOTO_JPEG_QUALITIES[i - 1]);
    }
  });

  it("keeps the longest edge at 1500 px", () => {
    expect(IMAGE_MAX_EDGE_PX).toBe(1500);
  });
});
