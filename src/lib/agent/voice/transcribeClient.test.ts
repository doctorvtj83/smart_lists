import { describe, expect, it, vi } from "vitest";
import { postTranscription } from "./transcribeClient";

// Builds a fake fetch answering with the given Response-like pieces; never touches the network.
function fakeFetch(init: { ok?: boolean; status?: number; redirected?: boolean; body?: unknown }) {
  return vi.fn(async () => ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    redirected: init.redirected ?? false,
    json: async () => init.body,
  })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe("postTranscription", () => {
  it("posts the raw audio with its content type and returns the text", async () => {
    const f = fakeFetch({ body: { text: "Milch kaufen" } });
    const audio = new Blob(["abc"], { type: "audio/mp4" });
    await expect(postTranscription("p1", audio, f)).resolves.toBe("Milch kaufen");
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/projects/p1/agent/transcribe");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(audio);
    expect((init.headers as Record<string, string>)["content-type"]).toBe("audio/mp4");
  });

  it("throws on a non-ok status and on a redirect to /login", async () => {
    const audio = new Blob(["abc"], { type: "audio/webm" });
    await expect(postTranscription("p1", audio, fakeFetch({ ok: false, status: 502, body: { error: "x" } }))).rejects.toThrow();
    await expect(postTranscription("p1", audio, fakeFetch({ redirected: true, body: {} }))).rejects.toThrow();
  });

  it("throws when the body carries no text string", async () => {
    const audio = new Blob(["abc"], { type: "audio/webm" });
    await expect(postTranscription("p1", audio, fakeFetch({ body: {} }))).rejects.toThrow();
  });
});
