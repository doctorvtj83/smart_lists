/**
 * Route handler for /api/projects/[projectId]/agent/transcribe — speech-to-text for the assistant
 * composer (Slice 26, path B). Member-level; non-members get 404 from the guard in handleTranscribe.
 *
 * Pattern: thin HTTP adapter, like the agent route: configuration gate -> size fast path ->
 * identity -> core function -> response. All logic lives in handleTranscribe.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId } from "@/lib/auth/session";
import { toErrorResponse } from "@/lib/http/errors";
import { contentLengthExceeds } from "@/lib/agent/bodyLimit";
import { MAX_AUDIO_BYTES, readAgentEnv } from "@/lib/agent/config";
import { createOpenRouterTranscriber } from "@/lib/agent/voice/openrouterTranscriber";
import { handleTranscribe } from "@/lib/agent/voice/transcribe";

// TRANSCRIBE_TIMEOUT_MS is 20 s; 30 s leaves headroom for auth, the DB check and the upload. Must
// be a literal: Next reads route segment config statically.
export const maxDuration = 30;

// Next.js 16 App Router: a dynamic route's `params` is a Promise and MUST be awaited.
type Context = { params: Promise<{ projectId: string }> };

/**
 * POST /api/projects/:projectId/agent/transcribe
 * Body: the raw recording (Content-Type audio/mp4, audio/webm, ...)
 * Response: 200 { text } (text may be "") · 400 empty · 404 not a member or assistant off ·
 * 413 too large · 415 wrong format · 502 provider unreachable
 */
export async function POST(request: Request, { params }: Context) {
  // Checked FIRST: without a key the feature does not exist (spec §2.2).
  const env = readAgentEnv();
  if (!env) return NextResponse.json({ error: "Nicht gefunden" }, { status: 404 });

  // Reject a declared oversized upload before identity work or arrayBuffer() buffers it. The core
  // still measures actual bytes when Content-Length is missing or wrong.
  if (contentLengthExceeds(request, MAX_AUDIO_BYTES)) {
    return NextResponse.json({ error: "Aufnahme zu lang" }, { status: 413 });
  }

  try {
    const userId = await requireUserId();
    const { projectId } = await params;
    const audio = new Uint8Array(await request.arrayBuffer());
    const result = await handleTranscribe(
      { db: prisma, transcriber: createOpenRouterTranscriber(env), userId },
      projectId,
      audio,
      request.headers.get("content-type"),
    );
    return NextResponse.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
}
