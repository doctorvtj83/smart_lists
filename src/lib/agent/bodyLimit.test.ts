import { describe, expect, it } from "vitest";
import { contentLengthExceeds } from "./bodyLimit";

/** A request whose only interesting part is the content-length header. */
function requestWith(headers: Record<string, string>): Request {
  return new Request("http://localhost/x", { method: "POST", headers });
}

describe("contentLengthExceeds", () => {
  const max = 512 * 1024;

  it("is true for a numeric header above the limit", () => {
    expect(contentLengthExceeds(requestWith({ "content-length": "600000" }), max)).toBe(true);
  });
  it("is false for a header within the limit", () => {
    expect(contentLengthExceeds(requestWith({ "content-length": "100" }), max)).toBe(false);
  });
  it("is false when the header is missing (the core's byte check still applies)", () => {
    expect(contentLengthExceeds(requestWith({}), max)).toBe(false);
  });
  it("is false for a non-numeric header", () => {
    expect(contentLengthExceeds(requestWith({ "content-length": "abc" }), max)).toBe(false);
  });
});
