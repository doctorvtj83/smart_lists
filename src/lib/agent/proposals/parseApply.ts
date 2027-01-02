import { ApiError } from "@/lib/http/errors";
import { MAX_ITEM_NAME_LENGTH } from "@/lib/catalog/catalog";
import { MAX_TEXT_FIELD_LENGTH } from "@/lib/lists/operations";
import { MAX_LIST_NAME_LENGTH } from "@/lib/lists/lists";
import { MAX_RECIPE_COUNT } from "@/lib/recipes/expand";
import { MAX_RECIPE_NAME_LENGTH } from "@/lib/recipes/recipes";
import { isUuid } from "@/lib/validate";
import { MAX_CATALOG_CHANGES, MAX_PROPOSAL_LINES, MAX_PROPOSAL_RECIPES } from "../config";
import { parseLineInputs } from "../tools/proposeArgs";
import { ToolArgumentError } from "../tools/types";
import type { ApplyEntry, ApplyRequest, CatalogChangeRequest } from "./types";

/**
 * Validation of the apply body (spec §2.3, Review Focus 3).
 *
 * Why this exists although the card produced the body: the body travels through the device, so it
 * is untrusted input like any other. Every id must be a well-formed uuid (a malformed one would
 * make Prisma answer P2023, a fake 500), every list is length-capped, and every number is checked,
 * so a tampered or stale body ends as a German 400 — never as a 500 or a CHECK violation (23514).
 * Whether an id BELONGS to the project is a database question; the apply core answers it.
 */

/** The one sentence every malformed body gets: it says nothing about WHAT was wrong (no oracle). */
const INVALID = "Ungültiger Vorschlag";

/** Shorthand: a 400 with the shared sentence. */
function invalid(): never {
  throw new ApiError(400, INVALID);
}

/** A uuid-valued field, or invalid(). */
function uuidField(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (typeof value !== "string" || !isUuid(value)) invalid();
  return value as string;
}

/** A plain JSON object (not null, not an array), or invalid(). */
function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

/** A non-empty trimmed string of bounded length, or invalid(). */
function boundedName(obj: Record<string, unknown>, key: string, max: number): string {
  const value = obj[key];
  if (typeof value !== "string" || !value.trim() || value.length > max) invalid();
  return (value as string).trim();
}

/** An optional text default: undefined stays undefined (= „unchanged“), null stays null (= „clear“). */
function optionalDefault(obj: Record<string, unknown>, key: string): string | null | undefined {
  const value = obj[key];
  if (value === undefined || value === null) return value;
  if (typeof value !== "string" || value.length > MAX_TEXT_FIELD_LENGTH) invalid();
  return (value as string).trim() || null;
}

/**
 * Parses the `entries` / `lines` array of a card. The text and number rules are shared with the
 * proposal tools (parseLineInputs) so the card and its apply can never disagree on what is legal;
 * this function adds what only apply has: the ids.
 */
function parseEntries(
  obj: Record<string, unknown>,
  key: "entries" | "lines",
  withCategory: boolean,
): ApplyEntry[] {
  let inputs;
  try {
    // min 0: an empty selection is a well-formed body; the apply core answers it with its own
    // „Nichts zu übernehmen“ (the user unticked everything).
    inputs = parseLineInputs(obj, key, { withCategory, min: 0 });
  } catch (error) {
    // The tool-facing message helps a model, but an apply failure has no model to correct.
    if (error instanceof ToolArgumentError) invalid();
    throw error;
  }
  const raw = obj[key] as Record<string, unknown>[]; // an array: parseLineInputs proved it
  return inputs.map((input, i) => {
    const source = raw[i];
    const catalogItemId = source.catalogItemId;
    if (catalogItemId !== undefined && catalogItemId !== null && (typeof catalogItemId !== "string" || !isUuid(catalogItemId))) {
      invalid();
    }
    return {
      // Recipe lines carry no item id: the recipe line key is not persisted, so a fresh uuid keeps
      // the ApplyEntry shape uniform without a client-supplied value.
      itemId: key === "entries" ? uuidField(source, "itemId") : "",
      name: input.name,
      catalogItemId: (catalogItemId as string | null | undefined) ?? null,
      quantity: input.quantity,
      unit: input.unit,
      category: input.category,
    };
  });
}

/** Parses the catalog changes of a catalog card. */
function parseChanges(obj: Record<string, unknown>): CatalogChangeRequest[] {
  const raw = obj.changes;
  if (!Array.isArray(raw) || raw.length > MAX_CATALOG_CHANGES) invalid();
  return (raw as unknown[]).map((item): CatalogChangeRequest => {
    const change = asObject(item);
    switch (change.kind) {
      case "rename":
        return {
          kind: "rename",
          catalogItemId: uuidField(change, "catalogItemId"),
          newName: boundedName(change, "newName", MAX_ITEM_NAME_LENGTH),
        };
      case "update_defaults": {
        const unit = optionalDefault(change, "unit");
        const category = optionalDefault(change, "category");
        return {
          kind: "update_defaults",
          catalogItemId: uuidField(change, "catalogItemId"),
          // Spread only what was sent: `undefined` (unchanged) must stay distinguishable from null (clear).
          ...(unit !== undefined ? { unit } : {}),
          ...(category !== undefined ? { category } : {}),
        };
      }
      case "merge":
        return { kind: "merge", fromId: uuidField(change, "fromId"), intoId: uuidField(change, "intoId") };
      default:
        return invalid();
    }
  });
}

/**
 * Parses the untrusted apply body into an ApplyRequest, or throws ApiError(400, „Ungültiger Vorschlag“).
 * Unknown extra fields are ignored (the result is rebuilt field by field), so they cannot smuggle
 * anything into the apply core.
 */
export function parseApplyRequest(body: unknown): ApplyRequest {
  const obj = asObject(body);
  const proposalId = uuidField(obj, "proposalId");
  switch (obj.kind) {
    case "new_list": {
      const rawRecipes = obj.recipes ?? [];
      if (!Array.isArray(rawRecipes) || rawRecipes.length > MAX_PROPOSAL_RECIPES) invalid();
      const recipes = (rawRecipes as unknown[]).map((item) => {
        const recipe = asObject(item);
        const count = recipe.count;
        // A whole number: the apply multiplier is never fractional (expandRecipe would refuse it).
        if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_RECIPE_COUNT) invalid();
        return { recipeId: uuidField(recipe, "recipeId"), count: count as number };
      });
      return {
        kind: "new_list",
        proposalId,
        listId: uuidField(obj, "listId"),
        name: boundedName(obj, "name", MAX_LIST_NAME_LENGTH),
        entries: parseEntries(obj, "entries", true),
        recipes,
      };
    }
    case "add_entries":
      return {
        kind: "add_entries",
        proposalId,
        listId: uuidField(obj, "listId"),
        entries: parseEntries(obj, "entries", true),
      };
    case "recipe": {
      const lines = parseEntries(obj, "lines", false).map(({ name, catalogItemId, quantity, unit }) => ({
        name,
        catalogItemId,
        quantity,
        unit,
      }));
      return {
        kind: "recipe",
        proposalId,
        recipeId: uuidField(obj, "recipeId"),
        name: boundedName(obj, "name", MAX_RECIPE_NAME_LENGTH),
        lines,
      };
    }
    case "catalog":
      return { kind: "catalog", proposalId, changes: parseChanges(obj) };
    case "favorites": {
      // Only two verbs exist; anything else is a tampered or stale body.
      if (obj.action !== "add" && obj.action !== "remove") invalid();
      const raw = obj.entries;
      // An empty array is well-formed (the user unticked everything): the apply core answers it
      // with „Nichts zu übernehmen“. The cap mirrors the other cards' line limit.
      if (!Array.isArray(raw) || raw.length > MAX_PROPOSAL_LINES) invalid();
      const entries = (raw as unknown[]).map((item) => {
        const entry = asObject(item);
        const id = entry.catalogItemId;
        // null/undefined = „no known article" (a new name); anything else must be a real uuid.
        if (id !== undefined && id !== null && (typeof id !== "string" || !isUuid(id))) invalid();
        return {
          name: boundedName(entry, "name", MAX_ITEM_NAME_LENGTH),
          catalogItemId: (id as string | null | undefined) ?? null,
        };
      });
      return { kind: "favorites", proposalId, action: obj.action as "add" | "remove", entries };
    }
    default:
      return invalid();
  }
}
