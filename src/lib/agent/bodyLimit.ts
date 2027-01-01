/**
 * Early request-size rejection (Slice 23 carry-over 3).
 *
 * Why: the route cores check the body's size AFTER `request.text()` has buffered it, so an
 * oversized upload is already in memory by then. The `content-length` header lets the route refuse
 * before reading a single byte. The header is advisory (a client can omit or lie about it), so the
 * byte check inside the core stays as the authoritative guard; this only saves the work.
 */

/**
 * True only when the request announces a numeric `content-length` greater than `maxBytes`.
 * A missing or non-numeric header returns false: the core's own byte check still catches it.
 */
export function contentLengthExceeds(request: Request, maxBytes: number): boolean {
  const header = request.headers.get("content-length");
  // Strict digits-only match: Number("") is 0 and Number("1e9") parses, neither is a real length.
  if (header === null || !/^\d+$/.test(header.trim())) return false;
  return Number(header) > maxBytes;
}
