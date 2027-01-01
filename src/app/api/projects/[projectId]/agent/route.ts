/**
 * Route handler for /api/projects/[projectId]/agent — one turn of the project assistant
 * (spec §2.3). Member-level; non-members get 404 from the guard inside handleAgentTurn.
 *
 * Pattern: thin HTTP adapter — configuration gate → identity → core function → response. All the
 * logic (body validation, membership, the tool loop, logging) lives in handleAgentTurn.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId } from "@/lib/auth/session";
import { toErrorResponse } from "@/lib/http/errors";
import { contentLengthExceeds } from "@/lib/agent/bodyLimit";
import { MAX_REQUEST_BYTES, readAgentEnv } from "@/lib/agent/config";
import { createOpenRouterLlm } from "@/lib/agent/llm/openrouter";
import { handleAgentTurn } from "@/lib/agent/turn";

// A turn may make up to MAX_TOOL_ROUNDS model calls. 120 s covers a slow multi-round turn and is
// within Vercel's Fluid-compute limit on every plan (docs/agent/slice-23-spike.md). The loop's
// TURN_DEADLINE_MS keeps a turn inside it (config.ts). Must be a literal: Next reads route segment
// config statically.
export const maxDuration = 120;

// Next.js 16 App Router: a dynamic route's `params` is a Promise and MUST be awaited.
type Context = { params: Promise<{ projectId: string }> };

/**
 * POST /api/projects/:projectId/agent
 * Body: { history: ChatMessage[], message: { text: string }, cardEvents?: CardEvent[] }
 * Response: 200 { reply, proposals, history } · 400 invalid body/history · 404 not a member or assistant off ·
 * 413 body too large · 502 provider unreachable
 */
export async function POST(request: Request, { params }: Context) {
  // Checked FIRST, before identity: without a key the feature does not exist (spec §2.2), and a
  // preview deployment must not reveal anything about it.
  const env = readAgentEnv();
  if (!env) return NextResponse.json({ error: "Nicht gefunden" }, { status: 404 });

  // Reject a known oversized body before identity work or request.text() buffers it into memory.
  // The core still measures actual bytes when Content-Length is missing or invalid.
  if (contentLengthExceeds(request, MAX_REQUEST_BYTES)) {
    return NextResponse.json({ error: "Nachricht zu groß" }, { status: 413 });
  }

  try {
    const userId = await requireUserId();
    const { projectId } = await params;
    const llm = createOpenRouterLlm(env);
    // Read as text, not request.json(): handleAgentTurn checks the byte size before parsing.
    const result = await handleAgentTurn({ db: prisma, llm, userId }, projectId, await request.text());
    return NextResponse.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
}
