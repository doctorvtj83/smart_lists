import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { isAgentConfigured } from "@/lib/agent/config";
import { requireMembership } from "@/lib/projects/guard";
import { AssistantChat } from "./AssistantChat";

// Next.js 16: dynamic route params are a Promise in server components.
type Props = { params: Promise<{ projectId: string }> };

/**
 * The Assistent screen (spec §8) — a thin Server Component around the client chat.
 *
 * All the conversation state lives on the device (AssistantChat + deviceStore), so this page only
 * guards and hands over the two ids. Each turn re-checks membership in the agent route anyway; the
 * check here keeps a non-member from even seeing the screen.
 */
export default async function AssistantPage({ params }: Props) {
  const { projectId } = await params;
  const session = await auth();
  // proxy.ts guarantees a session on this route, so user.id is safe.
  const userId = session!.user.id;

  // A non-member must not learn that this project exists — same redirect as every project screen.
  try {
    await requireMembership(prisma, projectId, userId);
  } catch {
    redirect("/projects");
  }

  // Without the app's OpenRouter key the feature does not exist on this deployment (spec §2.2).
  if (!isAgentConfigured()) notFound();

  return <AssistantChat projectId={projectId} userId={userId} />;
}
