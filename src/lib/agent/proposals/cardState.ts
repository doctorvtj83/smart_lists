import { cardTitle } from "./describe";
import type { ApplyEntry, ApplyRequest, ApplyResult, CardEvent, CatalogChangeRequest, Proposal, ProposalLine } from "./types";

/**
 * Client-side state of a proposal card (spec §5.1) — pure functions, no React, no browser globals.
 *
 * Why pure and separate from the component: the card's edits (toggles, „ähnlich"-switch, rename)
 * must be turned into an exact apply request, and that mapping is the part that can silently write
 * the wrong thing. As plain functions it is unit-tested without a DOM, and the state is plain JSON,
 * so the device store can persist it with the chat bubble (a reload keeps „Übernommen").
 */

/** Lifecycle of a card. `applying` is transient: a reload loses the request, see sanitizeCards. */
export type CardStatus = "open" | "applying" | "applied" | "discarded" | "replaced";

const STATUSES: readonly CardStatus[] = ["open", "applying", "applied", "discarded", "replaced"];

/** Everything the user changed on a card, plus where it stands. */
export interface CardState {
  status: CardStatus;
  /** Ids of lines (or catalog changes) the user switched OFF. Ids, not indices: stable under edits. */
  disabled: string[];
  /** Ids of lines switched to their „ähnlich: X" article. */
  switched: string[];
  /** The edited name (new list / recipe), or null = keep the proposal's own. */
  name: string | null;
  /** Set once applied: where to go next. */
  result: ApplyResult | null;
  /** A German error of the last failed apply; the card stays usable. */
  error: string | null;
  /** True once the model was told about the outcome (card event), so it is sent only once. */
  reported: boolean;
}

/** What a chat bubble stores per card: the immutable proposal and its mutable state. */
export interface StoredCard {
  proposal: Proposal;
  state: CardState;
}

/** The state of a freshly received card: open, everything on, nothing switched, name untouched. */
export function initialCardState(p: Proposal): CardState {
  // `p` is unused today, but taking it keeps the signature stable if a kind ever starts with
  // something pre-disabled (e.g. lines the proposer flagged as doubtful).
  void p;
  return { status: "open", disabled: [], switched: [], name: null, result: null, error: null, reported: false };
}

/** Adds the id to `list` when absent, removes it when present (immutable). */
function toggleId(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** Flips one line (or catalog change) on/off. */
export function toggleLine(s: CardState, lineId: string): CardState {
  return { ...s, disabled: toggleId(s.disabled, lineId), error: null };
}

/**
 * Switches a line to its „ähnlich: X" article. Idempotent (not a toggle): after the switch the
 * badge is gone, so there is nothing left to tap to switch back.
 */
export function switchToSimilar(s: CardState, lineId: string): CardState {
  return s.switched.includes(lineId) ? s : { ...s, switched: [...s.switched, lineId], error: null };
}

/**
 * Whether „Übernehmen" may be enabled. An entries card or a catalog card with every row switched
 * off would apply nothing (the server answers „Nichts zu übernehmen"), so the button waits.
 * A new list may be created empty and a recipe is its own thing, so they are always applicable.
 */
export function hasSomethingToApply(p: Proposal, s: CardState): boolean {
  switch (p.kind) {
    case "add_entries":
      return p.lines.some((l) => !s.disabled.includes(l.id));
    case "catalog":
      return p.changes.some((c) => !s.disabled.includes(c.id));
    case "new_list":
    case "recipe":
      return true;
  }
}

/**
 * Builds the apply request from the proposal plus the user's edits.
 *
 * A disabled line is dropped. A switched line takes the similar article's name and catalog id, so
 * the server reuses that article instead of creating a near-duplicate. The result is UNTRUSTED
 * input for the server, which re-validates everything (plan Global Constraints).
 */
export function toApplyRequest(p: Proposal, s: CardState): ApplyRequest {
  /** One line after the edits; `null` when the user switched it off. */
  const lineToEntry = (line: ProposalLine): ApplyEntry | null => {
    if (s.disabled.includes(line.id)) return null;
    // Narrowing through `badge` lets TypeScript see that `name`/`catalogItemId` exist on it.
    const similar = s.switched.includes(line.id) && line.badge.kind === "similar" ? line.badge : null;
    return {
      itemId: line.id,
      name: similar ? similar.name : line.name,
      catalogItemId: similar ? similar.catalogItemId : line.catalogItemId,
      quantity: line.quantity,
      unit: line.unit,
      category: line.category,
    };
  };

  switch (p.kind) {
    case "new_list":
      return {
        kind: "new_list",
        proposalId: p.id,
        listId: p.listId,
        name: s.name ?? p.name,
        entries: p.lines.map(lineToEntry).filter((e): e is ApplyEntry => e !== null),
        recipes: p.recipes.map((r) => ({ recipeId: r.recipeId, count: r.count })),
      };
    case "add_entries":
      return {
        kind: "add_entries",
        proposalId: p.id,
        listId: p.listId,
        entries: p.lines.map(lineToEntry).filter((e): e is ApplyEntry => e !== null),
      };
    case "recipe":
      return {
        kind: "recipe",
        proposalId: p.id,
        recipeId: p.recipeId,
        name: s.name ?? p.name,
        // Recipe lines carry no item id and no category (a recipe line has neither).
        lines: p.lines
          .map(lineToEntry)
          .filter((e): e is ApplyEntry => e !== null)
          .map((e) => ({ name: e.name, catalogItemId: e.catalogItemId, quantity: e.quantity, unit: e.unit })),
      };
    case "catalog": {
      const changes: CatalogChangeRequest[] = [];
      for (const c of p.changes) {
        if (s.disabled.includes(c.id)) continue;
        if (c.kind === "rename") {
          changes.push({ kind: "rename", catalogItemId: c.catalogItemId, newName: c.newName });
        } else if (c.kind === "merge") {
          changes.push({ kind: "merge", fromId: c.fromId, intoId: c.intoId });
        } else {
          // Only send the fields the proposal actually sets: `undefined` means „leave as is".
          const req: CatalogChangeRequest = { kind: "update_defaults", catalogItemId: c.catalogItemId };
          if (c.unit !== undefined) req.unit = c.unit;
          if (c.category !== undefined) req.category = c.category;
          changes.push(req);
        }
      }
      return { kind: "catalog", proposalId: p.id, changes };
    }
  }
}

/**
 * Marks every OPEN card that an incoming proposal supersedes as „replaced" (plan decision 1).
 * An applied or discarded card is history and stays as it was — you cannot un-apply by replacing.
 */
export function applyReplacements(cards: StoredCard[], incoming: Proposal[]): StoredCard[] {
  const replacedIds = new Set(incoming.map((p) => p.replaces).filter((id): id is string => id !== null));
  if (replacedIds.size === 0) return cards;
  return cards.map((c) =>
    replacedIds.has(c.proposal.id) && c.state.status === "open"
      ? { ...c, state: { ...c.state, status: "replaced" as const } }
      : c,
  );
}

/** Outcomes the model has not been told about yet (it learns them with the next user message). */
export function unreportedEvents(cards: StoredCard[]): CardEvent[] {
  const events: CardEvent[] = [];
  for (const { proposal, state } of cards) {
    if ((state.status === "applied" || state.status === "discarded") && !state.reported) {
      events.push({ proposalId: proposal.id, status: state.status, title: cardTitle(proposal) });
    }
  }
  return events;
}

/** Flags the given cards as reported, after the turn that carried their events succeeded. */
export function markReported(cards: StoredCard[], ids: string[]): StoredCard[] {
  return cards.map((c) => (ids.includes(c.proposal.id) ? { ...c, state: { ...c.state, reported: true } } : c));
}

/** Plain-object check shared by the sanitizers. */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** An array of strings, or [] — a damaged list must not crash rendering. */
function stringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Minimal structural check of one proposal line: enough for the card to render without throwing. */
function isLine(v: unknown): boolean {
  return (
    isRecord(v) &&
    typeof v.id === "string" &&
    typeof v.name === "string" &&
    isRecord(v.badge) &&
    (v.badge.kind === "existing" || v.badge.kind === "new" || v.badge.kind === "similar")
  );
}

/** Minimal structural check of a proposal: id, kind and the arrays that kind renders. */
function isProposal(v: unknown): v is Proposal {
  if (!isRecord(v) || typeof v.id !== "string") return false;
  switch (v.kind) {
    case "new_list":
      return Array.isArray(v.lines) && v.lines.every(isLine) && Array.isArray(v.recipes);
    case "add_entries":
    case "recipe":
      return Array.isArray(v.lines) && v.lines.every(isLine);
    case "catalog":
      return Array.isArray(v.changes) && v.changes.every((c) => isRecord(c) && typeof c.id === "string");
    default:
      return false;
  }
}

/**
 * Cleans cards read back from the device store (plan decision 8: no `v1` bump, the loader copes).
 *
 * Localstorage content is untrusted — older builds, manual edits, partial writes. A malformed card
 * is DROPPED (never the bubble, never a throw). `applying` becomes `open`: the fetch died with the
 * page, and the server's idempotent apply makes a second tap safe. Returns undefined when nothing
 * usable remains, so a bubble has no empty `cards` array.
 */
export function sanitizeCards(raw: unknown): StoredCard[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cards: StoredCard[] = [];
  for (const item of raw) {
    if (!isRecord(item) || !isProposal(item.proposal) || !isRecord(item.state)) continue;
    const s = item.state;
    if (!STATUSES.includes(s.status as CardStatus)) continue;
    const result =
      isRecord(s.result) && (typeof s.result.href === "string" || s.result.href === null)
        ? {
            href: s.result.href as string | null,
            linkLabel: typeof s.result.linkLabel === "string" ? s.result.linkLabel : null,
          }
        : null;
    cards.push({
      proposal: item.proposal,
      state: {
        status: s.status === "applying" ? "open" : (s.status as CardStatus),
        disabled: stringArray(s.disabled),
        switched: stringArray(s.switched),
        name: typeof s.name === "string" ? s.name : null,
        result,
        error: typeof s.error === "string" ? s.error : null,
        reported: s.reported === true,
      },
    });
  }
  return cards.length > 0 ? cards : undefined;
}
