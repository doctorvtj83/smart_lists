/**
 * Route handler for /api/projects/[projectId]/agent/apply — applies ONE confirmed proposal card
 * (spec §2.3, A2: this is the only place where the assistant's ideas become rows). Member-level;
 * non-members get 404 from the guard inside handleApply.
 *
 * Pattern: thin HTTP adapter — configuration gate → cheap size reject → identity → core function →
 * response. All the logic (body validation, membership, the writes) lives in handleApply.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId } from "@/lib/auth/session";
import { toErrorResponse } from "@/lib/http/errors";
import { contentLengthExceeds } from "@/lib/agent/bodyLimit";
import { MAX_APPLY_REQUEST_BYTES, readAgentEnv } from "@/lib/agent/config";
import { handleApply } from "@/lib/agent/proposals/apply";

// A 100-entry card is 100 SEQUENTIAL add_item calls (each derives the next sortIndex) plus catalog
// lookups and upserts: roughly 600-800 queries, which can exceed 60 s on a cold Neon connection.
// 120 matches the agent route. Must be a literal: Next reads route segment config statically.
export const maxDuration = 120;

// Next.js 16 App Router: a dynamic route's `params` is a Promise and MUST be awaited.
type Context = { params: Promise<{ projectId: string }> };

/**
 * POST /api/projects/:projectId/agent/apply
 * Body: an ApplyRequest (see proposals/types.ts)
 * Response: 200 { href, linkLabel } · 400 invalid body · 404 not a member or assistant off ·
 * 409 conflict (completed list, wrong project, name taken …) · 413 body too large
 */
export async function POST(request: Request, { params }: Context) {
  // Checked FIRST, before identity: without a key the feature does not exist (spec §2.2), and a
  // preview deployment must not reveal anything about it.
  if (!readAgentEnv()) return NextResponse.json({ error: "Nicht gefunden" }, { status: 404 });

  // Refuse an announced oversized body before reading a single byte of it. The byte check inside
  // handleApply stays authoritative (the header can be missing or wrong).
  if (contentLengthExceeds(request, MAX_APPLY_REQUEST_BYTES)) {
    return NextResponse.json({ error: "Vorschlag zu groß" }, { status: 413 });
  }

  try {
    const userId = await requireUserId();
    const { projectId } = await params;
    // Read as text, not request.json(): handleApply checks the byte size before parsing.
    const result = await handleApply({ db: prisma, userId }, projectId, await request.text());
    return NextResponse.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
}
