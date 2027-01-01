/**
 * Rejects a declared oversized body before authentication and body buffering allocate more work.
 * This is only a fast path: missing or malformed headers still reach the core's actual byte check.
 */
export function contentLengthExceeds(request: Request, maxBytes: number): boolean {
  const length = request.headers.get("content-length");
  // HTTP Content-Length is decimal digits, not JS numeric syntax (hex, exponents or Infinity).
  return length !== null && /^\d+$/.test(length) && Number(length) > maxBytes;
}
