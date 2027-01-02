import { describe, expect, it } from "vitest";
import {
  applyReplacements,
  cardsForTurn,
  hasSomethingToApply,
  initialCardState,
  markReported,
  sanitizeCards,
  switchToSimilar,
  toApplyRequest,
  toggleLine,
  unreportedEvents,
  type StoredCard,
} from "./cardState";
import { formatCardEventsNote } from "./events";
import type { Proposal, ProposalLine } from "./types";

/** A proposal line with sensible defaults; tests override what they care about. */
function line(id: string, over: Partial<ProposalLine> = {}): ProposalLine {
  return { id, name: id, catalogItemId: null, quantity: null, unit: null, category: null, badge: { kind: "new" }, ...over };
}

const newList: Proposal = {
  id: "p1",
  replaces: null,
  kind: "new_list",
  listId: "l1",
  name: "Wochenende",
  lines: [
    line("i1", { name: "Milch", catalogItemId: "c1", quantity: 2, unit: "l", category: "Kühlregal", badge: { kind: "existing" } }),
    line("i2", { name: "Brot" }),
    line("i3", { name: "Quack", badge: { kind: "similar", catalogItemId: "c9", name: "Quark" } }),
  ],
  recipes: [{ recipeId: "r1", name: "Pasta", count: 2 }],
};

const catalog: Proposal = {
  id: "p2",
  replaces: null,
  kind: "catalog",
  recipeLabelSingular: "Rezept",
  recipeLabelPlural: "Rezepte",
  changes: [
    { id: "k1", kind: "rename", catalogItemId: "c1", fromName: "Joghurd", newName: "Joghurt", lists: 1, recipes: 0 },
    { id: "k2", kind: "merge", fromId: "c2", fromName: "Quack", intoId: "c3", intoName: "Quark", lists: 0, recipes: 0, favorite: false },
    { id: "k3", kind: "update_defaults", catalogItemId: "c4", name: "Milch", unit: "l" },
  ],
};

const card = (proposal: Proposal, over: Partial<StoredCard["state"]> = {}): StoredCard => ({
  proposal,
  state: { ...initialCardState(proposal), ...over },
});

describe("initialCardState / toggleLine / switchToSimilar", () => {
  it("starts open with nothing disabled or switched", () => {
    expect(initialCardState(newList)).toEqual({
      status: "open", disabled: [], switched: [], name: null, result: null, error: null, reported: false,
    });
  });
  it("toggles a line off and on again, without mutating the input", () => {
    const s = initialCardState(newList);
    const off = toggleLine(s, "i1");
    expect(off.disabled).toEqual(["i1"]);
    expect(s.disabled).toEqual([]);
    expect(toggleLine(off, "i1").disabled).toEqual([]);
  });
  it("switches to the similar article idempotently", () => {
    const once = switchToSimilar(initialCardState(newList), "i3");
    expect(once.switched).toEqual(["i3"]);
    expect(switchToSimilar(once, "i3")).toBe(once);
  });
});

describe("hasSomethingToApply", () => {
  it("is false for an entries card with every line off", () => {
    const p: Proposal = { id: "p", replaces: null, kind: "add_entries", listId: "l", listName: "X", lines: [line("a"), line("b")] };
    expect(hasSomethingToApply(p, initialCardState(p))).toBe(true);
    expect(hasSomethingToApply(p, { ...initialCardState(p), disabled: ["a", "b"] })).toBe(false);
  });
  it("is false for a catalog card with every change off", () => {
    expect(hasSomethingToApply(catalog, { ...initialCardState(catalog), disabled: ["k1", "k2", "k3"] })).toBe(false);
    expect(hasSomethingToApply(catalog, { ...initialCardState(catalog), disabled: ["k1"] })).toBe(true);
  });
  it("is false for a recipe card with every line off (the server refuses an empty recipe)", () => {
    const r: Proposal = {
      id: "p5", replaces: null, kind: "recipe", recipeId: "r9", name: "Pasta", label: "Rezept", nameTaken: false,
      lines: [line("a")],
    };
    expect(hasSomethingToApply(r, initialCardState(r))).toBe(true);
    expect(hasSomethingToApply(r, { ...initialCardState(r), disabled: ["a"] })).toBe(false);
  });
});

describe("toApplyRequest", () => {
  it("applies disabled lines, a switched line and an edited name to a new list", () => {
    const s = { ...initialCardState(newList), disabled: ["i2"], switched: ["i3"], name: "Samstag" };
    expect(toApplyRequest(newList, s)).toEqual({
      kind: "new_list",
      proposalId: "p1",
      listId: "l1",
      name: "Samstag",
      entries: [
        { itemId: "i1", name: "Milch", catalogItemId: "c1", quantity: 2, unit: "l", category: "Kühlregal" },
        { itemId: "i3", name: "Quark", catalogItemId: "c9", quantity: null, unit: null, category: null },
      ],
      recipes: [{ recipeId: "r1", count: 2 }],
    });
  });
  it("keeps the model's name for an un-switched similar line and the proposal's name when unedited", () => {
    const req = toApplyRequest(newList, initialCardState(newList));
    expect(req.kind === "new_list" && req.name).toBe("Wochenende");
    expect(req.kind === "new_list" && req.entries.map((e) => e.name)).toEqual(["Milch", "Brot", "Quack"]);
  });
  it("maps add_entries and recipe kinds (recipe lines have no item id or category)", () => {
    const add: Proposal = { id: "p3", replaces: null, kind: "add_entries", listId: "l2", listName: "X", lines: [line("a", { name: "Eier" })] };
    expect(toApplyRequest(add, initialCardState(add))).toMatchObject({ kind: "add_entries", listId: "l2", entries: [{ itemId: "a", name: "Eier" }] });
    const rec: Proposal = {
      id: "p4", replaces: null, kind: "recipe", recipeId: "r9", name: "Pasta", label: "Rezept", nameTaken: false,
      lines: [line("a", { name: "Nudeln", quantity: 500, unit: "g" })],
    };
    expect(toApplyRequest(rec, { ...initialCardState(rec), name: "Pasta 2" })).toEqual({
      kind: "recipe",
      proposalId: "p4",
      recipeId: "r9",
      name: "Pasta 2",
      lines: [{ name: "Nudeln", catalogItemId: null, quantity: 500, unit: "g" }],
    });
  });
  it("drops disabled catalog changes and sends only the fields a default change sets", () => {
    expect(toApplyRequest(catalog, { ...initialCardState(catalog), disabled: ["k1"] })).toEqual({
      kind: "catalog",
      proposalId: "p2",
      changes: [
        { kind: "merge", fromId: "c2", intoId: "c3" },
        { kind: "update_defaults", catalogItemId: "c4", unit: "l" },
      ],
    });
  });
});

describe("applyReplacements", () => {
  const replacement: Proposal = { ...catalog, id: "p9", replaces: "p2" };
  it("marks an open replaced card", () => {
    const out = applyReplacements([card(catalog)], [replacement]);
    expect(out[0].state.status).toBe("replaced");
  });
  it("leaves an applied card alone", () => {
    const applied = card(catalog, { status: "applied" });
    expect(applyReplacements([applied], [replacement])[0].state.status).toBe("applied");
  });
  it("leaves unrelated cards alone", () => {
    expect(applyReplacements([card(newList)], [replacement])[0].state.status).toBe("open");
  });
});

describe("unreportedEvents / markReported", () => {
  it("reports applied and discarded cards once", () => {
    const cards = [
      card(newList, { status: "applied" }),
      card(catalog, { status: "discarded" }),
      card({ ...catalog, id: "p5" }, { status: "open" }),
      card({ ...catalog, id: "p6" }, { status: "applied", reported: true }),
    ];
    expect(unreportedEvents(cards)).toEqual([
      { proposalId: "p1", status: "applied", title: "Neue Liste „Wochenende“" },
      { proposalId: "p2", status: "discarded", title: "Katalog-Änderungen" },
    ]);
    const marked = markReported(cards, ["p1", "p2"]);
    expect(unreportedEvents(marked)).toEqual([]);
  });
});

describe("cardsForTurn", () => {
  it("marks a card replaced by a later card of the SAME turn as „ersetzt“", () => {
    const first: Proposal = { ...catalog, id: "a1" };
    const second: Proposal = { ...catalog, id: "a2", replaces: "a1" };
    const cards = cardsForTurn([first, second]);
    expect(cards.map((c) => [c.proposal.id, c.state.status])).toEqual([["a1", "replaced"], ["a2", "open"]]);
  });
  it("leaves unrelated cards open", () => {
    expect(cardsForTurn([newList, catalog]).map((c) => c.state.status)).toEqual(["open", "open"]);
  });
});

describe("unreportedEvents — authoritative outcome of an applied card", () => {
  const result = { href: "/lists/l1", linkLabel: "Liste öffnen", name: "Rewe 02.01.", entityId: "l1" };

  it("adds the persisted name and id of a renamed new list", () => {
    const [event] = unreportedEvents([card({ ...newList, name: "Käse & Pizza" }, { status: "applied", name: "Rewe 02.01.", result })]);
    // The historical title stays; the outcome is appended.
    expect(event.title).toBe("Neue Liste „Käse & Pizza“");
    expect(event.outcome).toEqual({ phrase: "als Liste", name: "Rewe 02.01.", id: "l1" });
  });
  it("uses „in Liste“ for add_entries and the project's label for recipes", () => {
    const add: Proposal = { id: "p4", replaces: null, kind: "add_entries", listId: "l", listName: "X", lines: [] };
    const recipe: Proposal = { id: "p3", replaces: null, kind: "recipe", recipeId: "r", name: "n", label: "Set", nameTaken: false, lines: [] };
    const out = unreportedEvents([
      card(add, { status: "applied", result: { ...result, name: "X", entityId: "l" } }),
      card(recipe, { status: "applied", result: { ...result, name: "Pasta", entityId: "r" } }),
    ]);
    expect(out[0].outcome).toEqual({ phrase: "in Liste", name: "X", id: "l" });
    expect(out[1].outcome).toEqual({ phrase: "als Set", name: "Pasta", id: "r" });
  });
  it("omits the outcome for old results without name/id, discarded and catalog cards", () => {
    const events = unreportedEvents([
      card(newList, { status: "applied", result: { href: "/lists/l1", linkLabel: "Liste öffnen" } }),
      card({ ...newList, id: "p7" }, { status: "discarded", result }),
      card(catalog, { status: "applied", result: { href: null, linkLabel: null } }),
    ]);
    for (const e of events) expect(e).not.toHaveProperty("outcome");
  });
});

describe("sanitizeCards", () => {
  it("keeps name/entityId of a stored result and tolerates their absence", () => {
    const withIds = card(newList, { status: "applied", result: { href: "/lists/l1", linkLabel: "Liste öffnen", name: "Rewe", entityId: "l1" } });
    const old = card({ ...newList, id: "p8" }, { status: "applied", result: { href: "/lists/l1", linkLabel: "Liste öffnen" } });
    const out = sanitizeCards(JSON.parse(JSON.stringify([withIds, old])));
    expect(out?.[0].state.result).toEqual({ href: "/lists/l1", linkLabel: "Liste öffnen", name: "Rewe", entityId: "l1" });
    expect(out?.[1].state.result).toEqual({ href: "/lists/l1", linkLabel: "Liste öffnen" });
  });
  it("drops a non-string name/entityId instead of crashing", () => {
    const bad = { proposal: newList, state: { ...initialCardState(newList), status: "applied", result: { href: null, linkLabel: null, name: 5, entityId: {} } } };
    expect(sanitizeCards([bad])?.[0].state.result).toEqual({ href: null, linkLabel: null });
  });
  it("keeps a valid card and turns applying back into open", () => {
    const raw = JSON.parse(JSON.stringify([card(newList, { status: "applying" })]));
    const out = sanitizeCards(raw);
    expect(out).toHaveLength(1);
    expect(out?.[0].state.status).toBe("open");
  });
  it("drops malformed cards and returns undefined when none remain", () => {
    expect(sanitizeCards("nope")).toBeUndefined();
    expect(sanitizeCards([null, {}, { proposal: { id: "x" }, state: {} }])).toBeUndefined();
    const badStatus = { proposal: newList, state: { ...initialCardState(newList), status: "weird" } };
    const noKind = { proposal: { id: "x" }, state: initialCardState(newList) };
    const damagedLines = { proposal: { ...newList, lines: [{ id: 1 }] }, state: initialCardState(newList) };
    const good = card(catalog);
    const out = sanitizeCards([badStatus, noKind, damagedLines, good]);
    expect(out).toHaveLength(1);
    expect(out?.[0].proposal.id).toBe("p2");
  });
  it("repairs damaged state fields instead of crashing", () => {
    const out = sanitizeCards([{ proposal: catalog, state: { status: "open", disabled: "x", switched: [1, "a"], name: 5 } }]);
    expect(out?.[0].state).toEqual({
      status: "open", disabled: [], switched: ["a"], name: null, result: null, error: null, reported: false,
    });
  });
});

describe("sanitizeCards — nested content ProposalCard reads", () => {
  /** Wraps a (possibly broken) proposal with a valid state, the way damaged storage would hold it. */
  const wrap = (proposal: unknown) => ({ proposal, state: initialCardState(newList) });
  const ok = wrap(catalog);

  it.each([
    ["a null recipe of a new list", { ...newList, recipes: [null] }],
    ["a recipe without a name", { ...newList, recipes: [{ recipeId: "r", count: 1 }] }],
    ["a recipe with a non-numeric count", { ...newList, recipes: [{ recipeId: "r", name: "x", count: "2" }] }],
    ["a similar badge without a name", { ...newList, lines: [{ ...line("a"), badge: { kind: "similar", catalogItemId: "c" } }] }],
    ["a similar badge without a catalog id", { ...newList, lines: [{ ...line("a"), badge: { kind: "similar", name: "Quark" } }] }],
    ["a null line", { ...newList, lines: [null] }],
    ["a line with a string quantity", { ...newList, lines: [{ ...line("a"), quantity: "2" }] }],
    ["a line with a numeric unit", { ...newList, lines: [{ ...line("a"), unit: 5 }] }],
    ["a new list without a name", { ...newList, name: undefined }],
    ["an add_entries card without a list name", { id: "p", replaces: null, kind: "add_entries", listId: "l", lines: [] }],
    ["a recipe card without a label", { id: "p", replaces: null, kind: "recipe", recipeId: "r", name: "n", nameTaken: false, lines: [] }],
    ["a catalog card without recipe labels", { ...catalog, recipeLabelSingular: undefined }],
    ["a null catalog change", { ...catalog, changes: [null] }],
    ["a rename without numbers", { ...catalog, changes: [{ id: "k", kind: "rename", catalogItemId: "c", fromName: "a", newName: "b" }] }],
    ["a merge without names", { ...catalog, changes: [{ id: "k", kind: "merge", fromId: "a", intoId: "b", lists: 0, recipes: 0, favorite: false }] }],
    ["an update_defaults with a numeric unit", { ...catalog, changes: [{ id: "k", kind: "update_defaults", catalogItemId: "c", name: "M", unit: 3 }] }],
    ["an unknown change kind", { ...catalog, changes: [{ id: "k", kind: "explode" }] }],
  ])("drops a card with %s but keeps its valid sibling", (_label, proposal) => {
    const out = sanitizeCards([wrap(proposal), ok]);
    expect(out).toHaveLength(1);
    expect(out?.[0].proposal.id).toBe("p2");
  });

  it("keeps a fully valid card of every kind", () => {
    const recipe: Proposal = { id: "p3", replaces: "p1", kind: "recipe", recipeId: "r", name: "n", label: "Set", nameTaken: true, lines: [line("a", { quantity: 1, unit: "l" })] };
    const add: Proposal = { id: "p4", replaces: null, kind: "add_entries", listId: "l", listName: "X", lines: [] };
    expect(sanitizeCards([wrap(newList), wrap(catalog), wrap(recipe), wrap(add)])).toHaveLength(4);
  });
});

describe("favorites cards", () => {
  const fav = (over: Partial<Extract<Proposal, { kind: "favorites" }>> = {}): Proposal => ({
    id: "pf", replaces: null, kind: "favorites", action: "add",
    lines: [
      { ...line("f1", { name: "Milch", catalogItemId: "c1", badge: { kind: "existing" } }), note: null },
      { ...line("f2", { name: "Brot", catalogItemId: "c2", badge: { kind: "existing" } }), note: "already_favorite" },
      { ...line("f3", { name: "Quack", badge: { kind: "similar", catalogItemId: "c9", name: "Quark" } }), note: null },
    ],
    ...over,
  } as Proposal);

  it("initialCardState pre-disables lines with a note", () => {
    expect(initialCardState(fav()).disabled).toEqual(["f2"]);
  });
  it("hasSomethingToApply is false when every line is disabled", () => {
    const p = fav();
    expect(hasSomethingToApply(p, { ...initialCardState(p), disabled: ["f1", "f2", "f3"] })).toBe(false);
    expect(hasSomethingToApply(p, initialCardState(p))).toBe(true);
  });
  it("toApplyRequest drops disabled lines and honours the similar switch", () => {
    const p = fav();
    const s = switchToSimilar(initialCardState(p), "f3");
    expect(toApplyRequest(p, s)).toEqual({
      kind: "favorites", proposalId: "pf", action: "add",
      entries: [
        { name: "Milch", catalogItemId: "c1" },
        { name: "Quark", catalogItemId: "c9" },
      ],
    });
  });
  it("reports the outcome of an applied card as „als Favoriten“", () => {
    const p = fav();
    // entityId is the PROPOSAL id (apply.ts), not a catalog id.
    const [event] = unreportedEvents([card(p, { status: "applied", result: { href: null, linkLabel: null, name: "Milch, Quark", entityId: "pf" } })]);
    expect(event.outcome).toEqual({ phrase: "als Favoriten", name: "Milch, Quark", id: "pf" });
  });
  it("reports an applied REMOVAL card as a removal, never as „als Favoriten“", () => {
    const p = fav({ action: "remove" });
    const [event] = unreportedEvents([card(p, { status: "applied", result: { href: null, linkLabel: null, name: "Milch", entityId: "pf" } })]);
    expect(event.outcome).toEqual({ phrase: "als Entfernung aus den Favoriten", name: "Milch", id: "pf" });
    // The composed sentence the model reads must not say the article became a favorite.
    expect(formatCardEventsNote([event])).toContain('übernommen als Entfernung aus den Favoriten „Milch" (pf)');
  });
  it("sanitizeCards keeps a well-formed card and drops malformed ones", () => {
    const good = card(fav());
    const nullLine = { proposal: { ...fav(), lines: [null] }, state: initialCardState(fav()) };
    const badAction = { proposal: { ...fav(), action: "toggle" }, state: initialCardState(fav()) };
    const badNote = { proposal: { ...fav(), lines: [{ ...line("x"), note: "weird" }] }, state: initialCardState(fav()) };
    const out = sanitizeCards(JSON.parse(JSON.stringify([nullLine, badAction, badNote, good])));
    expect(out).toHaveLength(1);
    expect(out?.[0].proposal.kind).toBe("favorites");
  });
});
