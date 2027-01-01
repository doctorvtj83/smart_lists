import { randomUUID } from "node:crypto";
import { MAX_ITEM_NAME_LENGTH } from "@/lib/catalog/catalog";
// MAX_TEXT_FIELD_LENGTH bounds unit/category exactly like the entry tools do.
import { MAX_TEXT_FIELD_LENGTH } from "@/lib/lists/operations";
import { ApiError } from "@/lib/http/errors";
import { recipeLabels } from "@/lib/recipes/labels";
import { MAX_CATALOG_CHANGES_PER_CARD } from "../config";
import { resolveCatalogChanges } from "../proposals/resolve";
import type { CatalogChangeRequest, Proposal } from "../proposals/types";
import { expectObject, requiredString, requiredUuid } from "./args";
import { optionalReplaces, type ModelLine } from "./proposeArgs";
import { ToolArgumentError, type AgentTool } from "./types";

interface CatalogArgs {
  changes: CatalogChangeRequest[];
  replaces: string | null;
}

/** The catalog tool's result: the same card/model split as the other proposal tools. */
export interface CatalogToolResult {
  proposal: Proposal;
  forModel: { proposalId: string; title: string; lines: ModelLine[]; notes: string[] };
}

/** An optional bounded string for update_defaults: undefined = leave alone, "" or null = clear. */
function optionalDefault(item: Record<string, unknown>, key: "unit" | "category", where: string): string | null | undefined {
  const value = item[key];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string" || value.length > MAX_TEXT_FIELD_LENGTH) {
    throw new ToolArgumentError(`${where}.${key} must be a string of at most ${MAX_TEXT_FIELD_LENGTH} characters`);
  }
  return value.trim() || null;
}

/** Validates one change object of the model's `changes` array. */
function parseChange(item: unknown, i: number): CatalogChangeRequest {
  const where = `changes[${i}]`;
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    throw new ToolArgumentError(`${where} must be an object`);
  }
  const obj = item as Record<string, unknown>;
  // requiredString/requiredUuid name the bare key; re-wrap so the model learns WHICH element failed.
  const wrap = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (error) {
      if (error instanceof ToolArgumentError) throw new ToolArgumentError(`${where}.${error.message}`);
      throw error;
    }
  };
  switch (obj.type) {
    case "rename":
      return wrap(() => ({
        kind: "rename" as const,
        catalogItemId: requiredUuid(obj, "catalogItemId"),
        newName: requiredString(obj, "newName", { maxLength: MAX_ITEM_NAME_LENGTH }),
      }));
    case "update_defaults": {
      const unit = optionalDefault(obj, "unit", where);
      const category = optionalDefault(obj, "category", where);
      if (unit === undefined && category === undefined) {
        throw new ToolArgumentError(`${where} needs a unit or a category`);
      }
      const change: CatalogChangeRequest = wrap(() => ({
        kind: "update_defaults" as const,
        catalogItemId: requiredUuid(obj, "catalogItemId"),
      }));
      if (unit !== undefined) (change as { unit?: string | null }).unit = unit;
      if (category !== undefined) (change as { category?: string | null }).category = category;
      return change;
    }
    case "merge":
      return wrap(() => ({
        kind: "merge" as const,
        fromId: requiredUuid(obj, "fromId"),
        intoId: requiredUuid(obj, "intoId"),
      }));
    default:
      throw new ToolArgumentError(`${where}.type must be rename, update_defaults or merge`);
  }
}

/**
 * propose_catalog_changes — proposes corrections of existing articles as ONE card (A2: writes
 * nothing). Renames, default changes and merges are applied only after „Übernehmen".
 */
export const proposeCatalogChangesTool: AgentTool<CatalogArgs, CatalogToolResult> = {
  definition: {
    name: "propose_catalog_changes",
    description:
      "Proposes corrections of EXISTING catalog articles (fixing a misspelling, changing default unit or category, merging duplicates) as ONE card the user confirms with „Übernehmen“. Propose at most 5 changes per call, the clearest ones first; if more are needed, say how many remain and offer the next batch after the user has answered. Use it only when you are confident, and keep it separate from what the user actually asked for. If the correct spelling already exists as an article, propose a merge. Nothing is written by this call.",
    parameters: {
      type: "object",
      properties: {
        changes: {
          type: "array",
          description: `1 to ${MAX_CATALOG_CHANGES_PER_CARD} changes. Article ids come from search_catalog or get_catalog.`,
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["rename", "update_defaults", "merge"] },
              catalogItemId: { type: "string", description: "rename / update_defaults: the article's id (UUID)." },
              newName: { type: "string", description: "rename: the corrected name." },
              unit: { type: "string", description: "update_defaults: the new default unit." },
              category: { type: "string", description: "update_defaults: the new default category." },
              fromId: { type: "string", description: "merge: the article that disappears (UUID)." },
              intoId: { type: "string", description: "merge: the article that stays (UUID)." },
            },
            required: ["type"],
            additionalProperties: false,
          },
        },
        replacesProposalId: {
          type: "string",
          description: "The proposalId of an earlier card this one replaces, if any.",
        },
      },
      required: ["changes"],
      additionalProperties: false,
    },
  },
  parseArgs(raw) {
    const obj = expectObject(raw);
    if (!Array.isArray(obj.changes)) throw new ToolArgumentError("changes must be an array");
    if (obj.changes.length < 1) throw new ToolArgumentError("changes must contain at least 1 item");
    if (obj.changes.length > MAX_CATALOG_CHANGES_PER_CARD) {
      // German and correctable: the model reads this and retries with a smaller first batch.
      throw new ToolArgumentError(
        `Eine Karte darf höchstens ${MAX_CATALOG_CHANGES_PER_CARD} Änderungen enthalten. Teile die Änderungen in Stapel (Batches) von höchstens ${MAX_CATALOG_CHANGES_PER_CARD}, schlage zuerst die eindeutigsten vor und biete die restlichen danach an.`,
      );
    }
    return { changes: obj.changes.map(parseChange), replaces: optionalReplaces(obj) };
  },
  async run(ctx, args) {
    // Narrow select: only the label columns are needed for the card's wording.
    const project = await ctx.db.project.findUnique({
      where: { id: ctx.projectId },
      select: { recipeLabelSingular: true, recipeLabelPlural: true },
    });
    if (!project) throw new ApiError(404, "Projekt nicht gefunden");
    const labels = recipeLabels(project);

    const changes = await resolveCatalogChanges(ctx.db, ctx.projectId, args.changes, randomUUID);
    const proposal: Proposal = {
      id: randomUUID(),
      replaces: args.replaces,
      kind: "catalog",
      changes,
      recipeLabelSingular: labels.singular,
      recipeLabelPlural: labels.plural,
    };
    // A compact, id-free description per change: the model needs to know WHAT it proposed (e.g.
    // that a rename turned into a merge), not the card's internals.
    const notes = changes.map((change) => {
      if (change.kind === "rename") return `„${change.fromName}“ → „${change.newName}“ umbenennen`;
      if (change.kind === "merge") return `„${change.fromName}“ mit „${change.intoName}“ zusammenführen`;
      return `Standardwerte von „${change.name}“ ändern`;
    });
    return { proposal, forModel: { proposalId: proposal.id, title: "Katalog-Änderungen", lines: [], notes } };
  },
  marker(result) {
    return `Vorschlag ${result.forModel.proposalId}: ${result.forModel.title}, ${result.forModel.notes.length} Änderungen`;
  },
  toProposal: (result) => ({ modelResult: result.forModel, proposal: result.proposal }),
};
