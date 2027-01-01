import { randomUUID } from "node:crypto";
import { ApiError } from "@/lib/http/errors";
import { requireListAccess } from "@/lib/lists/access";
import { loadCatalogIndex, resolveLines } from "../proposals/resolve";
import type { Proposal } from "../proposals/types";
import { expectObject, requiredUuid } from "./args";
import { modelSummary, optionalReplaces, parseLineInputs, proposalMarker } from "./proposeArgs";
import type { ProposalToolResult } from "./proposeNewList";
import type { AgentTool } from "./types";

/** One answer for every „you cannot use this list" case, so none of them leaks existence. */
const LIST_NOT_FOUND = "Liste nicht gefunden";

interface AddEntriesArgs {
  listId: string;
  entries: ReturnType<typeof parseLineInputs>;
  replaces: string | null;
}

/**
 * propose_add_entries — proposes entries for an EXISTING open list as a card (writes nothing).
 *
 * The list id is untrusted model output: the same access rule as get_list applies (membership
 * proven by requireListAccess, same project compared explicitly, every 404 one sentence).
 */
export const proposeAddEntriesTool: AgentTool<AddEntriesArgs, ProposalToolResult> = {
  definition: {
    name: "propose_add_entries",
    description:
      "Proposes entries to add to an existing open list as a CARD in the chat that the user confirms with „Übernehmen“. Nothing is written by this call. The listId is not the list's name: for an existing list it comes from get_project_overview; for a list from an earlier propose_new_list card it comes from the [Karten: …] note („übernommen als Liste „…“ (listId)“), which exists only AFTER the user took that card over, so wait until the first card is übernommen before proposing the follow-up. A card holds at most 100 entries; for more, put the first 100 here, say how many remain and propose the rest with a further propose_add_entries card. Never drop entries silently.",
    parameters: {
      type: "object",
      properties: {
        listId: { type: "string", description: "The list's id (a UUID), not its name." },
        entries: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              quantity: { type: "number", description: "A number greater than 0." },
              unit: { type: "string" },
              category: { type: "string" },
            },
            required: ["name"],
            additionalProperties: false,
          },
        },
        replacesProposalId: {
          type: "string",
          description: "The proposalId of an earlier card this one replaces, if any.",
        },
      },
      required: ["listId", "entries"],
      additionalProperties: false,
    },
  },
  parseArgs(raw) {
    const obj = expectObject(raw);
    return {
      listId: requiredUuid(obj, "listId"),
      entries: parseLineInputs(obj, "entries", { withCategory: true, min: 1 }),
      replaces: optionalReplaces(obj),
    };
  },
  async run(ctx, args) {
    let list;
    try {
      ({ list } = await requireListAccess(ctx.db, args.listId, ctx.userId));
      if (list.projectId !== ctx.projectId) throw new ApiError(404, LIST_NOT_FOUND);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) throw new ApiError(404, LIST_NOT_FOUND);
      throw error;
    }
    // Same refusal as applyRecipesToList; checking it here saves the user a card that cannot apply.
    if (list.status === "completed") throw new ApiError(409, "Die Liste ist bereits abgeschlossen");

    const index = await loadCatalogIndex(ctx.db, ctx.projectId);
    const lines = resolveLines(args.entries, index, { withCategory: true, newId: randomUUID });
    const proposal: Proposal = {
      id: randomUUID(),
      replaces: args.replaces,
      kind: "add_entries",
      listId: list.id,
      listName: list.name,
      lines,
    };
    return { proposal, forModel: modelSummary(proposal.id, `Einträge für ${list.name}`, lines) };
  },
  marker: proposalMarker,
  // Splits the card (for the client) from the compact summary (for the model), see AgentTool.toProposal.
  toProposal: (result) => ({ modelResult: result.forModel, proposal: result.proposal }),
};
