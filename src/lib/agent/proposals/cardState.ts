import { cardTitle } from "./describe";
import type { ApplyEntry, ApplyRequest, ApplyResult, CardEvent, CardEventOutcome, CatalogChangeRequest, Proposal, ProposalLine } from "./types";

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
  // A favorites card starts with every line that has nothing to do (already a favorite / not a
  // favorite) switched off; all other kinds start fully enabled.
  const disabled = p.kind === "favorites" ? p.lines.filter((l) => l.note !== null).map((l) => l.id) : [];
  return { status: "open", disabled, switched: [], name: null, result: null, error: null, reported: false };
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
 * A new list may be created empty, so it is always applicable. A recipe needs at least one line left.
 */
export function hasSomethingToApply(p: Proposal, s: CardState): boolean {
  switch (p.kind) {
    case "add_entries":
      return p.lines.some((l) => !s.disabled.includes(l.id));
    case "catalog":
      return p.changes.some((c) => !s.disabled.includes(c.id));
    case "favorites":
      return p.lines.some((l) => !s.disabled.includes(l.id));
    case "recipe":
      // Disabled recipe lines are dropped by toApplyRequest and the server refuses an empty
      // recipe („Nichts zu übernehmen“), so the button must wait when none is left.
      return p.lines.some((l) => !s.disabled.includes(l.id));
    case "new_list":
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
    case "favorites":
      return {
        kind: "favorites",
        proposalId: p.id,
        action: p.action,
        // Reuse lineToEntry so a switched „ähnlich" line sends the similar article; a favorite
        // needs only name + catalog id.
        entries: p.lines
          .map(lineToEntry)
          .filter((e): e is ApplyEntry => e !== null)
          .map((e) => ({ name: e.name, catalogItemId: e.catalogItemId })),
      };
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

/**
 * The authoritative outcome of an applied card, or null when it is unknown (catalog cards have no
 * entity; results stored before this fix have no name/id).
 */
function outcomeOf(p: Proposal, result: ApplyResult | null): CardEventOutcome | null {
  if (!result?.name || !result.entityId) return null;
  switch (p.kind) {
    case "new_list":
      return { phrase: "als Liste", name: result.name, id: result.entityId };
    case "add_entries":
      // Entries went INTO an existing list; the list's own name is what the model can look up.
      return { phrase: "in Liste", name: result.name, id: result.entityId };
    case "recipe":
      // The project's own word („Rezept“ / „Set“).
      return { phrase: `als ${p.label}`, name: result.name, id: result.entityId };
    case "catalog":
      return null;
    case "favorites":
      // The apply result names ALL applied articles (comma-joined) and `entityId` is the proposal id,
      // not a catalog id. The phrase depends on the action: the composed note reads
      // „übernommen <phrase> „<name>" (<id>)“, so a removal must never say „als Favoriten“ or the
      // model (which treats the outcome as authoritative) would call the article a favorite.
      return {
        phrase: p.action === "add" ? "als Favoriten" : "als Entfernung aus den Favoriten",
        name: result.name,
        id: result.entityId,
      };
  }
}

/**
 * The stored cards of ONE assistant turn: each proposal in its initial state, with in-turn
 * replacements already resolved (a card whose id a LATER card of the same turn names in `replaces`
 * is „ersetzt“). applyReplacements on the EARLIER bubbles alone would miss this case, because the
 * replaced card is not in them yet; without it both cards stay open and can both be applied.
 */
export function cardsForTurn(proposals: Proposal[]): StoredCard[] {
  return applyReplacements(
    proposals.map((proposal) => ({ proposal, state: initialCardState(proposal) })),
    proposals,
  );
}

/** Outcomes the model has not been told about yet (it learns them with the next user message). */
export function unreportedEvents(cards: StoredCard[]): CardEvent[] {
  const events: CardEvent[] = [];
  for (const { proposal, state } of cards) {
    if ((state.status === "applied" || state.status === "discarded") && !state.reported) {
      const event: CardEvent = { proposalId: proposal.id, status: state.status, title: cardTitle(proposal) };
      // The title is the HISTORICAL proposal text (the user may have renamed the card since). For an
      // applied card the model also gets what was actually persisted, so it can find the entity by
      // its real name and id. Old stored results lack both fields and simply report no outcome.
      const outcome = state.status === "applied" ? outcomeOf(proposal, state.result) : null;
      if (outcome) event.outcome = outcome;
      events.push(event);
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

/** string | null — the shape of every optional text field (unit, category, catalog id). */
function isStringOrNull(v: unknown): boolean {
  return v === null || typeof v === "string";
}

/** string | null | undefined — a catalog default change where `undefined` means „leave as is". */
function isOptionalStringOrNull(v: unknown): boolean {
  return v === undefined || isStringOrNull(v);
}

/** A finite number (NaN/Infinity cannot come out of JSON, but a hand-edited entry is not JSON-checked). */
function isNumber(v: unknown): boolean {
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Deep check of one proposal line: EVERY field ProposalCard or toApplyRequest reads, including the
 * badge's own payload. A „similar" badge without a name would render „ähnlich: undefined" and
 * send a nameless article to the server, so it is malformed, not merely incomplete.
 */
function isLine(v: unknown): boolean {
  if (!isRecord(v) || typeof v.id !== "string" || typeof v.name !== "string") return false;
  if (!isStringOrNull(v.catalogItemId) || !isStringOrNull(v.unit) || !isStringOrNull(v.category)) return false;
  if (v.quantity !== null && !isNumber(v.quantity)) return false;
  if (!isRecord(v.badge)) return false;
  switch (v.badge.kind) {
    case "existing":
    case "new":
      return true;
    case "similar":
      return typeof v.badge.catalogItemId === "string" && typeof v.badge.name === "string";
    default:
      return false;
  }
}

/** Deep check of one catalog change: the fields describeCatalogChange and toApplyRequest read. */
function isCatalogChange(v: unknown): boolean {
  if (!isRecord(v) || typeof v.id !== "string") return false;
  switch (v.kind) {
    case "rename":
      return (
        typeof v.catalogItemId === "string" &&
        typeof v.fromName === "string" &&
        typeof v.newName === "string" &&
        isNumber(v.lists) &&
        isNumber(v.recipes)
      );
    case "update_defaults":
      return (
        typeof v.catalogItemId === "string" &&
        typeof v.name === "string" &&
        isOptionalStringOrNull(v.unit) &&
        isOptionalStringOrNull(v.category)
      );
    case "merge":
      return (
        typeof v.fromId === "string" &&
        typeof v.fromName === "string" &&
        typeof v.intoId === "string" &&
        typeof v.intoName === "string" &&
        isNumber(v.lists) &&
        isNumber(v.recipes) &&
        typeof v.favorite === "boolean"
      );
    default:
      return false;
  }
}

/** Deep check of a new list's attached recipe: shown as „{name} ×{count}" and sent as id + count. */
function isListRecipe(v: unknown): boolean {
  return isRecord(v) && typeof v.recipeId === "string" && typeof v.name === "string" && isNumber(v.count);
}

/**
 * Deep structural check of a whole proposal: everything ProposalCard and toApplyRequest dereference,
 * per kind. Why deep: a card that passes a shallow check but holds `recipes: [null]` would throw
 * during render and take the whole chat down on every reload. Anything not provably safe is
 * rejected, so the caller drops the CARD and keeps the bubble.
 */
function isProposal(v: unknown): v is Proposal {
  if (!isRecord(v) || typeof v.id !== "string" || !isStringOrNull(v.replaces)) return false;
  const lines = Array.isArray(v.lines) && v.lines.every(isLine);
  switch (v.kind) {
    case "new_list":
      return (
        typeof v.listId === "string" &&
        typeof v.name === "string" &&
        lines &&
        Array.isArray(v.recipes) &&
        v.recipes.every(isListRecipe)
      );
    case "add_entries":
      return typeof v.listId === "string" && typeof v.listName === "string" && lines;
    case "recipe":
      return (
        typeof v.recipeId === "string" &&
        typeof v.name === "string" &&
        typeof v.label === "string" &&
        typeof v.nameTaken === "boolean" &&
        lines
      );
    case "catalog":
      return (
        typeof v.recipeLabelSingular === "string" &&
        typeof v.recipeLabelPlural === "string" &&
        Array.isArray(v.changes) &&
        v.changes.every(isCatalogChange)
      );
    case "favorites":
      return (
        (v.action === "add" || v.action === "remove") &&
        lines &&
        // Every line must also carry a valid note (isLine does not know about it).
        (v.lines as Record<string, unknown>[]).every(
          (l) => l.note === null || l.note === "already_favorite" || l.note === "not_favorite",
        )
      );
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
            // Absent in results stored by older builds (the device store stays v1): only keep
            // well-typed values, and leave the keys out otherwise.
            ...(typeof s.result.name === "string" ? { name: s.result.name } : {}),
            ...(typeof s.result.entityId === "string" ? { entityId: s.result.entityId } : {}),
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
