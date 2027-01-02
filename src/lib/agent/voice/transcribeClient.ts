/**
 * Browser-side client of the transcription route (Slice 26, path B).
 *
 * Why a separate module: the recorder backend only needs "audio in, text out" (a function it gets
 * injected), so the fetch details live here and tests can fake `fetch` without a server.
 */

/**
 * POSTs the recorded audio, as the raw request body, to the project's transcription route and
 * returns the transcript (possibly empty: silence is not an error here, the recorder maps it).
 *
 * Why raw body + the blob's own content type: the route reads the bytes and the content type
 * directly, with no multipart parsing, which keeps the size check (by content-length) cheap.
 *
 * Throws on a non-ok status and on a redirect: an expired session makes the proxy redirect the
 * request to /login, fetch follows it and gets a 200 HTML page, which would otherwise look like
 * success. `fetchImpl` is injectable (dependency injection) so tests never touch the network.
 */
export async function postTranscription(
  projectId: string,
  audio: Blob,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const response = await fetchImpl(
    `/api/projects/${projectId}/agent/transcribe`,
    {
      method: "POST",
      headers: { "content-type": audio.type },
      body: audio,
    },
  );
  if (!response.ok || response.redirected) {
    throw new Error(`transcription failed (${response.status})`);
  }
  const body = (await response.json()) as { text?: unknown };
  // Defensive: a malformed answer is a failure, not an empty transcript.
  if (typeof body.text !== "string") {
    throw new Error("transcription answer has no text");
  }
  return body.text;
}
