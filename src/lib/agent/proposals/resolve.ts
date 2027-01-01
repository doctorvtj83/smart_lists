import type { PrismaClient } from "@prisma/client";
import { normalizeName } from "@/lib/catalog/normalize";
import { canonicalUnit } from "@/lib/units/aliases";
import { unitForQuantity } from "@/lib/units/requireQuantity";
import { bestSimilar } from "./similarity";
import type { ProposalLine } from "./types";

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
