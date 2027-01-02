/**
 * Proposal types (spec §4, §5.2) — PURE TYPES, importable from client code.
 *
 * Why ids are assigned at RESOLUTION time (when the tool runs), not at apply time: the apply route
 * reuses the very same ids (list id, ListItem ids, recipe id). Applying a card twice — a double tap
 * or a retry after a dropped connection — therefore hits the same primary keys and is a no-op
 * instead of creating a second list (idempotent apply, spec §4.1/§5.2).
 */

/** How a proposed line relates to the project's catalog (A9). */
export type LineBadge =
  | { kind: "existing" } // exact catalog match: no badge shown
  | { kind: "new" } // „neu": apply will create the article
  | { kind: "similar"; catalogItemId: string; name: string }; // „ähnlich: X", tappable to switch

/** One proposed entry (list entries) or recipe line, already resolved against the catalog. */
export interface ProposalLine {
  /** Server-assigned uuid: the ListItem id (entries) or a line key (recipe). */
  id: string;
  /** Display name: the catalog's name when existing, else the model's (trimmed, collapsed). */
  name: string;
  /** Set when the line matched an existing article. */
  catalogItemId: string | null;
  quantity: number | null;
  /** Already passed through unitForQuantity (Slice 22a): never a unit without a quantity. */
  unit: string | null;
  /** Entries only; null for recipe lines. */
  category: string | null;
  badge: LineBadge;
}

/** Why a favorites line is pre-switched off: nothing to do for it (spec §4.2). */
export type FavoriteNote = "already_favorite" | "not_favorite" | null;

/**
 * One line of a favorites card: a ProposalLine whose quantity/unit/category are always null
 * (a favorite is just an article), plus the reason it is pre-disabled, if any.
 */
export type FavoriteLine = ProposalLine & { note: FavoriteNote };

/** One proposed catalog correction; the card shows its effect before the user confirms (A2). */
export type CatalogChange =
  | { id: string; kind: "rename"; catalogItemId: string; fromName: string; newName: string; lists: number; recipes: number }
  | { id: string; kind: "update_defaults"; catalogItemId: string; name: string; unit?: string | null; category?: string | null }
  | { id: string; kind: "merge"; fromId: string; fromName: string; intoId: string; intoName: string; lists: number; recipes: number; favorite: boolean };

/** Fields every proposal shares: its own id and the card it supersedes (plan decision 1). */
interface ProposalBase {
  id: string;
  /** The proposal this one replaces („ersetzt"), or null. */
  replaces: string | null;
}

/** A card the client renders; the server writes nothing until the user taps Übernehmen. */
export type Proposal =
  | (ProposalBase & {
      kind: "new_list";
      listId: string;
      name: string;
      lines: ProposalLine[];
      recipes: { recipeId: string; name: string; count: number }[];
    })
  | (ProposalBase & { kind: "add_entries"; listId: string; listName: string; lines: ProposalLine[] })
  | (ProposalBase & {
      kind: "recipe";
      recipeId: string;
      name: string;
      label: string;
      nameTaken: boolean;
      lines: ProposalLine[];
    })
  | (ProposalBase & {
      kind: "catalog";
      changes: CatalogChange[];
      recipeLabelSingular: string;
      recipeLabelPlural: string;
    })
  // Why a separate kind and not a `catalog` change: a favorites card has per-line toggles and
  // „neu"/„ähnlich" badges like an entries card, and catalog cards are capped at 5 changes.
  | (ProposalBase & { kind: "favorites"; action: "add" | "remove"; lines: FavoriteLine[] });

/** One entry of an apply request: the proposal line after the user's edits. */
export interface ApplyEntry {
  itemId: string;
  name: string;
  catalogItemId: string | null;
  quantity: number | null;
  unit: string | null;
  category: string | null;
}

/** One catalog change in an apply request (untrusted: the server re-resolves names and ids). */
export type CatalogChangeRequest =
  | { kind: "rename"; catalogItemId: string; newName: string }
  | { kind: "update_defaults"; catalogItemId: string; unit?: string | null; category?: string | null }
  | { kind: "merge"; fromId: string; intoId: string };

/** The body of POST /agent/apply. Untrusted input; the apply core validates it again. */
export type ApplyRequest =
  | { kind: "new_list"; proposalId: string; listId: string; name: string; entries: ApplyEntry[]; recipes: { recipeId: string; count: number }[] }
  | { kind: "add_entries"; proposalId: string; listId: string; entries: ApplyEntry[] }
  | { kind: "recipe"; proposalId: string; recipeId: string; name: string; lines: Omit<ApplyEntry, "itemId" | "category">[] }
  | { kind: "catalog"; proposalId: string; changes: CatalogChangeRequest[] }
  | { kind: "favorites"; proposalId: string; action: "add" | "remove"; entries: { name: string; catalogItemId: string | null }[] };

/** What a successful apply tells the card: where to go next (null for catalog cards). */
export interface ApplyResult {
  href: string | null;
  linkLabel: string | null;
  /**
   * The name the entity was PERSISTED under (the user may have renamed the card before applying).
   * Absent for catalog cards and for results stored by older builds (device store stays v1).
   */
  name?: string;
  /** The stable id of the created/extended list or recipe; same absence rules as `name`. */
  entityId?: string;
}

/** A card outcome reported back to the model with the next user message (plan decision 2). */
export interface CardEvent {
  proposalId: string;
  status: "applied" | "discarded";
  title: string;
  /**
   * The authoritative outcome of an APPLIED card (optional: absent for discarded cards, catalog
   * cards and results from older builds). `title` keeps the historical proposal text; this says
   * what actually exists now, e.g. { phrase: "als Liste", name: "Rewe 02.01.", id: <list id> }.
   */
  outcome?: CardEventOutcome;
}

/** Where an applied card ended up: a German connecting phrase, the persisted name and the id. */
export interface CardEventOutcome {
  /** „als Liste“ / „in Liste“ / „als Rezept“ — read between „übernommen“ and the name. */
  phrase: string;
  name: string;
  id: string;
}
