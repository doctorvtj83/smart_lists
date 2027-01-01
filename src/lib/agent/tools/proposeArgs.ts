import { MAX_ITEM_NAME_LENGTH } from "@/lib/catalog/catalog";
import { MAX_TEXT_FIELD_LENGTH } from "@/lib/lists/operations";
import { round3 } from "@/lib/units/round";
import { isUuid } from "@/lib/validate";
import { MAX_PROPOSAL_LINES } from "../config";
import type { LineInput } from "../proposals/resolve";
import type { ProposalLine } from "../proposals/types";
import { requiredString } from "./args";
import { ToolArgumentError } from "./types";

/**
 * Shared argument validation of the proposal tools (model output is untrusted, spec §3).
 * Every failure is a ToolArgumentError: the model reads the message and corrects itself.
 */

/**
 * An optional string of bounded length; absent/null → null, empty after trim → null.
 *
 * Why: unit and category are free text from the model. An empty string must mean „not given" so it
 * inherits the catalog default instead of storing a blank, and the length cap keeps a runaway
 * value from reaching the database columns.
 */
function optionalText(obj: Record<string, unknown>, key: string, where: string): string | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > MAX_TEXT_FIELD_LENGTH) {
    throw new ToolArgumentError(`${where}.${key} must be a string of at most ${MAX_TEXT_FIELD_LENGTH} characters`);
  }
  return value.trim() || null;
}

/**
 * Parses the `entries` / `lines` array: `min` ≤ length ≤ MAX_PROPOSAL_LINES (min 0 allows the
 * empty array: propose_new_list with recipes only).
 *
 * `quantity` must be a real number > 0 (a numeric STRING is rejected, not coerced — same rule as
 * optionalInt), rounded to 3 decimals like every stored quantity.
 */
export function parseLineInputs(
  obj: Record<string, unknown>,
  key: "entries" | "lines",
  opts: { withCategory: boolean; min: number },
): LineInput[] {
  const raw = obj[key];
  if (!Array.isArray(raw)) throw new ToolArgumentError(`${key} must be an array`);
  if (raw.length < opts.min) throw new ToolArgumentError(`${key} must contain at least ${opts.min} item(s)`);
  if (raw.length > MAX_PROPOSAL_LINES) {
    // German and actionable: the model relays it to the user and must not silently drop items.
    throw new ToolArgumentError(
      `Eine Karte fasst höchstens ${MAX_PROPOSAL_LINES} Einträge, ${key} enthält ${raw.length}. ` +
        `Schlage die ersten ${MAX_PROPOSAL_LINES} auf dieser Karte vor und den Rest mit einer Folgekarte ` +
        `(nach dem Übernehmen). Sage dem Nutzer, wie viele (${raw.length - MAX_PROPOSAL_LINES}) noch übrig sind. ` +
        `Lass keine Einträge stillschweigend weg.`,
    );
  }
  return raw.map((item, i) => {
    const where = `${key}[${i}]`;
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new ToolArgumentError(`${where} must be an object`);
    }
    const line = item as Record<string, unknown>;
    // requiredString names the bare key; re-wrap so the model learns WHICH element failed.
    let name: string;
    try {
      name = requiredString(line, "name", { maxLength: MAX_ITEM_NAME_LENGTH });
    } catch (error) {
      throw new ToolArgumentError(`${where}.${(error as Error).message}`);
    }
    let quantity: number | null = null;
    if (line.quantity !== undefined && line.quantity !== null) {
      if (typeof line.quantity !== "number" || !Number.isFinite(line.quantity) || line.quantity <= 0) {
        throw new ToolArgumentError(`${where}.quantity must be a number greater than 0`);
      }
      quantity = round3(line.quantity);
      // Re-check AFTER rounding: round3 scales by 1000 first, so a finite 1e308 becomes Infinity
      // there (JSON would later turn it into null). Rounding can also collapse a tiny value to 0,
      // which the database refuses.
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new ToolArgumentError(`${where}.quantity must be a number greater than 0`);
      }
    }
    return {
      name,
      quantity,
      unit: optionalText(line, "unit", where),
      category: opts.withCategory ? optionalText(line, "category", where) : null,
    };
  });
}

/**
 * `replacesProposalId`: a uuid naming the card this one supersedes, or absent (plan decision 1).
 *
 * Why it is validated as a uuid: the client later looks the id up among its own cards; an
 * arbitrary string from the model has no business in that lookup or in the stored history.
 */
export function optionalReplaces(obj: Record<string, unknown>): string | null {
  const value = obj.replacesProposalId;
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !isUuid(value)) {
    throw new ToolArgumentError("replacesProposalId must be a uuid");
  }
  return value;
}

/** The compact per-line summary the MODEL sees: status words, no ids, no member data. */
export interface ModelLine {
  name: string;
  status: "vorhanden" | "neu" | "ähnlich";
  similarTo?: string;
}

/**
 * Builds the `forModel` result shared by the proposal tools. Every byte is resent on later rounds
 * (spec §6), so it carries only the proposal id, a title, per-line status and notes.
 */
export function modelSummary(
  proposalId: string,
  title: string,
  lines: ProposalLine[],
  notes: string[] = [],
) {
  return {
    proposalId,
    title,
    lines: lines.map((line): ModelLine => {
      if (line.badge.kind === "similar") return { name: line.name, status: "ähnlich", similarTo: line.badge.name };
      return { name: line.name, status: line.badge.kind === "existing" ? "vorhanden" : "neu" };
    }),
    notes,
  };
}

/** The shared `marker` text of all proposal tools (spec §6.2: a large result becomes one line). */
export function proposalMarker(result: { forModel: { proposalId: string; title: string; lines: unknown[] } }): string {
  return `Vorschlag ${result.forModel.proposalId}: ${result.forModel.title}, ${result.forModel.lines.length} Zeilen`;
}
