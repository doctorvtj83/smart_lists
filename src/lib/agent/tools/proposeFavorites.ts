import { randomUUID } from "node:crypto";
import { MAX_ITEM_NAME_LENGTH } from "@/lib/catalog/catalog";
import { MAX_PROPOSAL_LINES } from "../config";
import { loadCatalogIndex, resolveFavoriteLines } from "../proposals/resolve";
import type { FavoriteLine, Proposal } from "../proposals/types";
import { expectObject } from "./args";
import { modelSummary, optionalReplaces } from "./proposeArgs";
import { ToolArgumentError, type AgentTool } from "./types";

interface FavoritesArgs {
  action: "add" | "remove";
  names: string[];
  replaces: string | null;
}

/**
 * The favorites tool's result. Unlike the other proposal tools `proposal` may be null: when every
 * wanted change is already in place (or a removal names no catalog article) there is nothing for
 * the user to confirm, so NO card is made and `forModel` says so in plain words (`proposalId` null).
 */
export interface FavoritesToolResult {
  proposal: Proposal | null;
  forModel: Omit<ReturnType<typeof modelSummary>, "proposalId" | "lines"> & {
    proposalId: string | null;
    lines: FavoriteModelLine[];
  };
}

/** A per-line summary for the model with favorites-specific status words (free text, not ModelLine's union). */
export interface FavoriteModelLine {
  name: string;
  status: string;
  similarTo?: string;
}

/**
 * The model-facing status of one favorites line. modelSummary's generic „vorhanden“ means „exists
 * in the catalog“, which on a favorites card reads as „is already a favorite“ — a real-model slip.
 * So this tool words the status by what the card WILL DO to the favorite flag. Only used here, so
 * the other proposal tools keep the generic summary.
 */
function favoriteStatus(line: FavoriteLine, action: "add" | "remove"): FavoriteModelLine {
  // A pre-disabled line: the article is already in the wanted state; keep the note semantics.
  if (line.note === "already_favorite") return { name: line.name, status: "schon Favorit" };
  if (line.note === "not_favorite") return { name: line.name, status: "kein Favorit" };
  if (line.badge.kind === "similar") return { name: line.name, status: "ähnlich", similarTo: line.badge.name };
  if (action === "remove") return { name: line.name, status: "Favorit, wird entfernt" };
  return {
    name: line.name,
    status: line.badge.kind === "existing" ? "im Katalog, wird Favorit" : "neu, wird angelegt und Favorit",
  };
}

/** Model-facing sentence for a pre-disabled line; plain English like the rest of the notes. */
function lineNote(line: FavoriteLine): string | null {
  if (line.note === "already_favorite") return `„${line.name}“ is already a favorite`;
  if (line.note === "not_favorite") return `„${line.name}“ is not a favorite`;
  return null;
}

/**
 * propose_favorites — proposes adding or removing project favorites as ONE card (writes nothing).
 *
 * Why a card and not a direct write: every change the assistant wants goes through the user's
 * „Übernehmen“ (design A2). The favorite ids are read with one narrow query so the resolver can
 * pre-disable lines that are already in the wanted state.
 */
export const proposeFavoritesTool: AgentTool<FavoritesArgs, FavoritesToolResult> = {
  definition: {
    name: "propose_favorites",
    description:
      `Proposes to add articles to the project's favorites (or remove them, action "remove") as ONE card in the chat that the user confirms with „Übernehmen“. Use it ONLY when the user asked for it. Names may be existing or new articles; look them up first with search_catalog or get_catalog and reuse existing names exactly. A removal works only for existing articles. Articles that are already in the wanted state are marked and need nothing. If every name is already in the wanted state no card is made and the result says so. At most ${MAX_PROPOSAL_LINES} names per call. Nothing is written by this call.`,
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["add", "remove"], description: 'Defaults to "add".' },
        names: {
          type: "array",
          items: { type: "string" },
          description: `1 to ${MAX_PROPOSAL_LINES} article names.`,
        },
        replacesProposalId: {
          type: "string",
          description: "The proposalId of an earlier card this one replaces, if any.",
        },
      },
      required: ["names"],
      additionalProperties: false,
    },
  },
  parseArgs(raw) {
    const obj = expectObject(raw);
    const action = obj.action === undefined || obj.action === null ? "add" : obj.action;
    if (action !== "add" && action !== "remove") throw new ToolArgumentError("action must be add or remove");
    if (!Array.isArray(obj.names)) throw new ToolArgumentError("names must be an array");
    if (obj.names.length < 1) throw new ToolArgumentError("names must contain at least 1 name");
    if (obj.names.length > MAX_PROPOSAL_LINES) {
      throw new ToolArgumentError(
        `names may contain at most ${MAX_PROPOSAL_LINES} names, got ${obj.names.length}. Propose the first ${MAX_PROPOSAL_LINES} now and the rest in a follow-up call after the user has answered.`,
      );
    }
    const names = obj.names.map((item, i) => {
      if (typeof item !== "string" || !item.trim()) throw new ToolArgumentError(`names[${i}] must be a non-empty string`);
      if (item.length > MAX_ITEM_NAME_LENGTH) {
        throw new ToolArgumentError(`names[${i}] must be at most ${MAX_ITEM_NAME_LENGTH} characters`);
      }
      return item;
    });
    return { action, names, replaces: optionalReplaces(obj) };
  },
  async run(ctx, args) {
    const index = await loadCatalogIndex(ctx.db, ctx.projectId);
    // One narrow query: only the ids are needed to decide which lines are already favorites.
    const favorites = await ctx.db.favorite.findMany({
      where: { projectId: ctx.projectId },
      select: { catalogItemId: true },
    });
    const { lines, dropped } = resolveFavoriteLines(
      args.names,
      args.action,
      index,
      new Set(favorites.map((f) => f.catalogItemId)),
      { newId: randomUUID },
    );

    const notes = [
      ...lines.map(lineNote).filter((n): n is string => n !== null),
      ...dropped.map((name) => `„${name}“ is not in the catalog, so it cannot be removed from favorites`),
    ];
    // Nothing for the user to confirm: no lines, or every line already in the wanted state.
    if (lines.every((line) => line.note !== null)) {
      return {
        proposal: null,
        forModel: {
          proposalId: null,
          title: "Favoriten",
          lines: [],
          notes: ["Nothing to do: no card was made. Tell the user that nothing needs to change.", ...notes],
        },
      };
    }
    const proposal: Proposal = {
      id: randomUUID(),
      replaces: args.replaces,
      kind: "favorites",
      action: args.action,
      lines,
    };
    // modelSummary supplies id/title/notes; the lines get favorites-specific status words instead
    // of its generic „vorhanden“ (see favoriteStatus).
    const summary = modelSummary(proposal.id, "Favoriten", lines, notes);
    return { proposal, forModel: { ...summary, lines: lines.map((line) => favoriteStatus(line, args.action)) } };
  },
  marker(result) {
    if (!result.proposal) return "Keine Favoriten-Karte: nichts zu tun";
    return `Vorschlag ${result.forModel.proposalId}: ${result.forModel.title}, ${result.forModel.lines.length} Zeilen`;
  },
  // `proposal` null means „no card": the model still gets the result, the client gets nothing.
  toProposal: (result) => ({ modelResult: result.forModel, proposal: result.proposal }),
};
