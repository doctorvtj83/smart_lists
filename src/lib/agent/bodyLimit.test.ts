import { afterEach, describe, expect, it, vi } from "vitest";
import { contentLengthExceeds } from "./bodyLimit";

// Headers are only an early hint: malformed or absent values must reach the core byte check.
describe("contentLengthExceeds", () => {
  it.each([
    ["600000", true], ["100", false], [undefined, false], ["abc", false],
    ["524288", false], ["", false], ["-600000", false], ["Infinity", false],
    ["0x90000", false], ["6e5", false], ["600000.5", false],
  ])("checks the declared length %s", (value, expected) => {
    const request = new Request("https://example.test", { headers: value === undefined ? {} : { "content-length": value } });
    expect(contentLengthExceeds(request, 512 * 1024)).toBe(expected);
  });
});

// Keep route checks local: dependency injection via module mocks proves the reject precedes auth
// and body reading, without requiring a session, provider request or database read.
vi.mock("@/lib/auth/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/agent/llm/openrouter", () => ({ createOpenRouterLlm: vi.fn() }));
vi.mock("@/lib/agent/turn", () => ({ handleAgentTurn: vi.fn() }));

import { requireUserId } from "@/lib/auth/session";
import { POST } from "@/app/api/projects/[projectId]/agent/route";

// Environment changes must not leak into the following route test or other test files.
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("agent route early size check", () => {
  it("rejects oversized content-length before authentication or reading the body", async () => {
    vi.stubEnv("OPENROUTER_APP_API_KEY", "test-key");
    // Slice 25 raised MAX_REQUEST_BYTES to 2 MiB (photos), so the declared length must exceed THAT
    // now; 600000 is still the apply route's rejection case (its cap stays 512 KiB).
    const request = new Request("https://example.test", { method: "POST", headers: { "content-length": "2200000" } });
    const read = vi.spyOn(request, "text");
    const response = await POST(request, { params: Promise.resolve({ projectId: "p" }) });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "Nachricht zu groß" });
    expect(requireUserId).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps the environment gate before the early size check", async () => {
    vi.stubEnv("OPENROUTER_APP_API_KEY", "");
    const request = new Request("https://example.test", { headers: { "content-length": "600000" } });
    const response = await POST(request, { params: Promise.resolve({ projectId: "p" }) });
    expect(response.status).toBe(404);
    expect(requireUserId).not.toHaveBeenCalled();
  });
});
