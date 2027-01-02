import type { PrismaClient } from "@prisma/client";
import { normalizeName } from "@/lib/catalog/normalize";
import { canonicalUnit } from "@/lib/units/aliases";
import { unitForQuantity } from "@/lib/units/requireQuantity";
import { countListsUsingArticle, countRecipesUsingArticle } from "@/lib/catalog/manage";
import { ApiError } from "@/lib/http/errors";
import { ToolArgumentError } from "../tools/types";
import { bestSimilar } from "./similarity";
import type { CatalogChange, CatalogChangeRequest, FavoriteLine, ProposalLine } from "./types";

/**
 * Resolution: turns the model's free-text lines into catalog-aware proposal lines (spec §4, A9).
 *
 * Why a separate module: all four proposal tools (and, later, the apply core) need the same
 * question answered — „does this name exist, is it new, or is it close to something?" — and the
 * answer must be identical everywhere, so the card and the apply step never disagree.
 */

/** The few catalog columns resolution needs: a narrow select keeps the read cheap. */
export interface CatalogIndexEntry {
  id: string;
  name: string;
  normalizedName: string;
  defaultUnit: string | null;
  defaultCategory: string | null;
}

/** The catalog of one project, indexed for exact lookup, similarity scan and unit vocabulary. */
export interface CatalogIndex {
  byNormalized: Map<string, CatalogIndexEntry>;
  all: CatalogIndexEntry[];
  /** The project's own distinct default units (e.g. „Becher"), beyond the base vocabulary. */
  units: string[];
}

/**
 * Reads the project's catalog ONCE, project-scoped.
 *
 * Why it is re-read on every tool call instead of cached: the model may propose after a long
 * pause, and another member may have edited the catalog meanwhile. Freshness costs one indexed read.
 */
export async function loadCatalogIndex(db: PrismaClient, projectId: string): Promise<CatalogIndex> {
  const all = await db.catalogItem.findMany({
    // projectId in the where is the tenant boundary: a foreign project's „Tofu" never shows up.
    where: { projectId },
    select: { id: true, name: true, normalizedName: true, defaultUnit: true, defaultCategory: true },
  });
  const byNormalized = new Map(all.map((entry) => [entry.normalizedName, entry]));
  const units = [...new Set(all.map((e) => e.defaultUnit).filter((u): u is string => !!u))];
  return { byNormalized, all, units };
}

/** A line as the model (or the user) typed it, before resolution. */
export interface LineInput {
  name: string;
  quantity: number | null;
  unit: string | null;
  category: string | null;
}

/**
 * Normalises a raw unit: base vocabulary first („Gramm" → „g"), then the project's own units
 * matched case-insensitively („becher" → „Becher"), else the trimmed text as typed. Empty → null.
 *
 * Why: the model writes „Gramm" or „becher", but stored units must match the vocabulary the rest
 * of the app uses (merge buckets key on the unit, D1), otherwise the same amount would land in a
 * different row than a hand-typed one. Unknown units are kept, not dropped: losing information the
 * user asked for would be worse than a new vocabulary entry.
 */
export function resolveUnit(raw: string | null, index: CatalogIndex): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const canonical = canonicalUnit(trimmed);
  if (canonical) return canonical;
  const lower = trimmed.toLowerCase();
  const known = index.units.find((unit) => unit.toLowerCase() === lower);
  return known ?? trimmed;
}

/**
 * Resolves every input line against the catalog.
 *
 * - exact normalised match → „existing": catalog name + id, missing unit/category inherit defaults
 * - otherwise the closest similar name → „similar" (NOT linked: the user decides by tapping)
 * - otherwise „new"
 * `newId` is injected so tests can pin ids while production passes randomUUID (server-assigned ids,
 * see types.ts). The unit always goes through `unitForQuantity` last (Slice 22a, CHECK 23514).
 */
export function resolveLines(
  inputs: LineInput[],
  index: CatalogIndex,
  opts: { withCategory: boolean; newId: () => string },
): ProposalLine[] {
  return inputs.map((input) => {
    // Display form of the typed name: trimmed and inner whitespace collapsed, case kept.
    const typedName = input.name.trim().replace(/\s+/g, " ");
    const normalized = normalizeName(input.name);
    const match = index.byNormalized.get(normalized);

    // Unit: the typed one (normalised), else the article's default. Category likewise.
    const typedUnit = resolveUnit(input.unit, index);
    const unit = typedUnit ?? (match ? match.defaultUnit : null);
    const category = input.category?.trim() || (match ? match.defaultCategory : null) || null;

    const similar = match ? null : bestSimilar(normalized, index.all);
    return {
      id: opts.newId(),
      name: match ? match.name : typedName,
      catalogItemId: match ? match.id : null,
      quantity: input.quantity,
      // A unit without a quantity would violate the CHECK constraint (Slice 22a).
      unit: unitForQuantity(input.quantity, unit),
      category: opts.withCategory ? category : null,
      badge: match
        ? { kind: "existing" }
        : similar
          ? { kind: "similar", catalogItemId: similar.id, name: similar.name }
          : { kind: "new" },
    };
  });
}

/**
 * Resolves the model's favorite names into favorites-card lines (spec §4.2).
 *
 * Why a dedicated function and not resolveLines: favorites carry no quantity/unit/category, need a
 * `note` for lines that are already in the wanted state, and „remove" must never invent articles.
 * - names are de-duplicated on their normalised form (first wins), so „Milch"/„milch" is one line;
 * - add: exact match → existing, else closest similar → „ähnlich" (NOT linked), else „neu";
 * - remove: only existing articles become lines; everything else goes to `dropped` so the model
 *   can be told why the name vanished. A near-miss is dropped too — a removal must be explicit.
 * `favoriteIds` are the catalog ids that are favorites now; `newId` is injected like in resolveLines.
 */
export function resolveFavoriteLines(
  names: string[],
  action: "add" | "remove",
  index: CatalogIndex,
  favoriteIds: ReadonlySet<string>,
  opts: { newId: () => string },
): { lines: FavoriteLine[]; dropped: string[] } {
  const lines: FavoriteLine[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const normalized = normalizeName(raw);
    // Empty after normalising, or the same article typed twice: skip silently.
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    const typedName = raw.trim().replace(/\s+/g, " ");
    const match = index.byNormalized.get(normalized);

    if (action === "remove" && !match) {
      dropped.push(typedName);
      continue;
    }
    // Nothing to do when the article is already in the wanted state; the card pre-disables it.
    const isFavorite = match ? favoriteIds.has(match.id) : false;
    const note: FavoriteLine["note"] = !match
      ? null
      : action === "add"
        ? isFavorite ? "already_favorite" : null
        : isFavorite ? null : "not_favorite";
    const similar = match ? null : bestSimilar(normalized, index.all);
    lines.push({
      id: opts.newId(),
      name: match ? match.name : typedName,
      catalogItemId: match ? match.id : null,
      quantity: null,
      unit: null,
      category: null,
      badge: match
        ? { kind: "existing" }
        : similar
          ? { kind: "similar", catalogItemId: similar.id, name: similar.name }
          : { kind: "new" },
      note,
    });
  }
  return { lines, dropped };
}

/**
 * Resolves the model's catalog corrections into cards the user can judge (A2: reads only).
 *
 * Why it counts lists/recipes/favorite HERE: the card must show the EFFECT of a correction
 * („3 Listen, 1 Rezept") before the user confirms — a rename is cheap, a merge is not reversible.
 *
 * Rules (plan, open decision 4):
 * - every article is looked up in the PROJECT's catalog index; a foreign or missing id answers
 *   „Artikel nicht gefunden" (a foreign id must not reveal that it exists elsewhere);
 * - a rename whose normalised new name equals ANOTHER article's becomes a merge into that one,
 *   because the catalog's unique (project, normalizedName) index would refuse a plain rename;
 * - a rename to the article's OWN normalised name (a case fix) stays a rename;
 * - update_defaults units go through resolveUnit so „Gramm" becomes „g" like everywhere else.
 * `newId` is injected like in resolveLines (production passes randomUUID).
 */
export async function resolveCatalogChanges(
  db: PrismaClient,
  projectId: string,
  inputs: CatalogChangeRequest[],
  newId: () => string,
): Promise<CatalogChange[]> {
  // One catalog read for the whole batch instead of one query per article.
  const index = await loadCatalogIndex(db, projectId);
  const byId = new Map(index.all.map((entry) => [entry.id, entry]));
  const find = (id: string): CatalogIndexEntry => {
    const entry = byId.get(id);
    if (!entry) throw new ApiError(404, "Artikel nicht gefunden");
    return entry;
  };

  // Builds a merge card; shared by explicit merges and renames that collide with another article.
  const mergeChange = async (from: CatalogIndexEntry, into: CatalogIndexEntry): Promise<CatalogChange> => {
    if (from.id === into.id) throw new ToolArgumentError("merge: fromId and intoId must differ");
    const [lists, recipes, favorite] = await Promise.all([
      countListsUsingArticle(db, projectId, from.id),
      countRecipesUsingArticle(db, projectId, from.id),
      // Favorite identity is (project, article); a row for `from` moves onto `into` on merge.
      db.favorite.findFirst({ where: { projectId, catalogItemId: from.id }, select: { id: true } }),
    ]);
    return {
      id: newId(), kind: "merge", fromId: from.id, fromName: from.name, intoId: into.id, intoName: into.name,
      lists, recipes, favorite: favorite !== null,
    };
  };

  const changes: CatalogChange[] = [];
  // Sequential on purpose: it keeps the card's order equal to the model's order.
  for (const input of inputs) {
    if (input.kind === "merge") {
      changes.push(await mergeChange(find(input.fromId), find(input.intoId)));
    } else if (input.kind === "update_defaults") {
      const article = find(input.catalogItemId);
      const change: CatalogChange = { id: newId(), kind: "update_defaults", catalogItemId: article.id, name: article.name };
      if (input.unit !== undefined) change.unit = resolveUnit(input.unit, index);
      if (input.category !== undefined) change.category = input.category?.trim() || null;
      changes.push(change);
    } else {
      const article = find(input.catalogItemId);
      const newName = input.newName.trim().replace(/\s+/g, " ");
      const other = index.byNormalized.get(normalizeName(newName));
      if (other && other.id !== article.id) {
        changes.push(await mergeChange(article, other));
      } else {
        const [lists, recipes] = await Promise.all([
          countListsUsingArticle(db, projectId, article.id),
          countRecipesUsingArticle(db, projectId, article.id),
        ]);
        changes.push({ id: newId(), kind: "rename", catalogItemId: article.id, fromName: article.name, newName, lists, recipes });
      }
    }
  }
  return changes;
}
