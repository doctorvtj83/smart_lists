// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialCardState, type CardState, type StoredCard } from "@/lib/agent/proposals/cardState";
import type { Proposal, ProposalLine } from "@/lib/agent/proposals/types";
import { ProposalCard } from "./ProposalCard";

afterEach(cleanup);

/** A line with defaults; tests override what they care about. */
function line(id: string, over: Partial<ProposalLine> = {}): ProposalLine {
  return { id, name: id, catalogItemId: null, quantity: null, unit: null, category: null, badge: { kind: "new" }, ...over };
}

const base = { id: "p1", replaces: null };

const newList: Proposal = {
  ...base,
  kind: "new_list",
  listId: "l1",
  name: "Wochenende",
  lines: [
    line("i1", { name: "Milch", quantity: 1.5, unit: "l", badge: { kind: "existing" } }),
    line("i2", { name: "Quack", badge: { kind: "similar", catalogItemId: "c9", name: "Quark" } }),
    line("i3", { name: "Brot" }),
  ],
  recipes: [{ recipeId: "r1", name: "Pasta", count: 2 }],
};

/** Wraps a proposal into a card with an optional state override. */
function cardOf(proposal: Proposal, state: Partial<CardState> = {}): StoredCard {
  return { proposal, state: { ...initialCardState(proposal), ...state } };
}

/** Renders a card and returns the spies. */
function setup(card: StoredCard) {
  const onChange = vi.fn();
  const onApply = vi.fn();
  const view = render(<ProposalCard card={card} onChange={onChange} onApply={onApply} />);
  return { onChange, onApply, ...view };
}

describe("ProposalCard", () => {
  it("shows header, name, lines with German numbers and badges, and the recipes", () => {
    setup(cardOf(newList));
    expect(screen.getByText("Neue Liste")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Wochenende" })).toBeTruthy();
    expect(screen.getByText("1,5 l")).toBeTruthy();
    expect(screen.getByText("neu")).toBeTruthy();
    expect(screen.getByRole("button", { name: "ähnlich: Quark" })).toBeTruthy();
    expect(screen.getByText("Pasta ×2")).toBeTruthy();
  });

  it("reports a toggled line as disabled", () => {
    const { onChange } = setup(cardOf(newList));
    fireEvent.click(screen.getByRole("switch", { name: "Milch" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].disabled).toEqual(["i1"]);
  });

  it("switches a similar line and, once switched, shows the article without the badge", () => {
    const { onChange, rerender } = setup(cardOf(newList));
    fireEvent.click(screen.getByRole("button", { name: "ähnlich: Quark" }));
    expect(onChange.mock.calls[0][0].switched).toEqual(["i2"]);
    // The parent would store the next state; simulate that by rerendering with it.
    rerender(<ProposalCard card={cardOf(newList, { switched: ["i2"] })} onChange={onChange} onApply={vi.fn()} />);
    expect(screen.getByText("Quark")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "ähnlich: Quark" })).toBeNull();
  });

  it("calls onApply from Übernehmen and reports Verwerfen as discarded", () => {
    const { onApply, onChange } = setup(cardOf(newList));
    fireEvent.click(screen.getByRole("button", { name: "Übernehmen" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Verwerfen" }));
    expect(onChange.mock.calls[0][0].status).toBe("discarded");
  });

  it("shows Übernommen and the result link once applied", () => {
    setup(cardOf(newList, { status: "applied", result: { href: "/lists/l1", linkLabel: "Liste öffnen" } }));
    expect(screen.getByText(/Übernommen/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Liste öffnen" }).getAttribute("href")).toBe("/lists/l1");
    expect(screen.queryByRole("button", { name: "Übernehmen" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("shows Verworfen for a discarded card", () => {
    setup(cardOf(newList, { status: "discarded" }));
    expect(screen.getByText("Verworfen")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Übernehmen" })).toBeNull();
  });

  it("shows ersetzt without buttons or toggles for a replaced card", () => {
    setup(cardOf(newList, { status: "replaced" }));
    expect(screen.getByText("ersetzt")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Übernehmen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Verwerfen" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("disables the buttons and says wird übernommen… while applying", () => {
    setup(cardOf(newList, { status: "applying" }));
    expect(screen.getByText("wird übernommen…")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Übernehmen" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Verwerfen" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows an error as an alert and keeps Übernehmen enabled", () => {
    setup(cardOf(newList, { error: "Die Liste ist bereits abgeschlossen" }));
    expect(screen.getByRole("alert").textContent).toBe("Die Liste ist bereits abgeschlossen");
    expect((screen.getByRole("button", { name: "Übernehmen" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows catalog changes with their effect and toggles them", () => {
    const catalog: Proposal = {
      ...base,
      kind: "catalog",
      recipeLabelSingular: "Rezept",
      recipeLabelPlural: "Rezepte",
      changes: [{ id: "k1", kind: "rename", catalogItemId: "c1", fromName: "Joghurd", newName: "Joghurt", lists: 4, recipes: 1 }],
    };
    const { onChange } = setup(cardOf(catalog));
    expect(screen.getByText("Katalog-Änderungen")).toBeTruthy();
    expect(screen.getByText("Joghurd → Joghurt · in 4 Listen, 1 Rezept")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange.mock.calls[0][0].disabled).toEqual(["k1"]);
  });

  it("disables Übernehmen when every entry of an add_entries card is off", () => {
    const add: Proposal = { ...base, kind: "add_entries", listId: "l1", listName: "Einkauf", lines: [line("a"), line("b")] };
    setup(cardOf(add, { disabled: ["a", "b"] }));
    expect(screen.getByText("Einträge für Einkauf")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Übernehmen" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables Übernehmen on a recipe card whose only line is switched off", () => {
    const recipe: Proposal = { ...base, kind: "recipe", recipeId: "r1", name: "Pasta", label: "Rezept", nameTaken: false, lines: [line("a")] };
    setup(cardOf(recipe, { disabled: ["a"] }));
    expect((screen.getByRole("button", { name: "Übernehmen" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("flags a taken recipe name until it is edited", () => {
    const recipe: Proposal = { ...base, kind: "recipe", recipeId: "r1", name: "Pasta", label: "Set", nameTaken: true, lines: [line("a")] };
    const { rerender, onChange } = setup(cardOf(recipe));
    expect(screen.getByText("Set")).toBeTruthy();
    expect(screen.getByText("Name bereits vergeben")).toBeTruthy();
    // Editing the name stores it; the flag disappears because `name` is no longer the proposal's.
    rerender(<ProposalCard card={cardOf(recipe, { name: "Pasta 2" })} onChange={onChange} onApply={vi.fn()} />);
    expect(screen.queryByText("Name bereits vergeben")).toBeNull();
  });

  it("stores an edited name", () => {
    const { onChange } = setup(cardOf(newList));
    fireEvent.click(screen.getByRole("button", { name: "Wochenende" }));
    const input = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(input, { target: { value: "Samstag" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange.mock.calls[0][0].name).toBe("Samstag");
  });

  it("labels the toggle with the switched-to article after the switch", () => {
    setup(cardOf(newList, { switched: ["i2"] }));
    expect(screen.getByRole("switch", { name: "Quark" })).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Quack" })).toBeNull();
  });

  it.each([
    ["applying", "wird übernommen…"],
    ["applied", "Übernommen"],
    ["discarded", "Verworfen"],
    ["replaced", "ersetzt"],
  ] as const)("announces the %s status through role=status", (status, text) => {
    setup(cardOf(newList, { status }));
    expect(screen.getByRole("status").textContent).toContain(text);
  });

  // --- favorites card (Slice 28) ---
  const favorites: Proposal = {
    ...base,
    kind: "favorites",
    action: "add",
    lines: [
      { ...line("f1", { name: "Hafermilch" }), note: null },
      { ...line("f2", { name: "Quack", badge: { kind: "similar", catalogItemId: "c9", name: "Quark" } }), note: null },
      { ...line("f3", { name: "Milch", catalogItemId: "c1", badge: { kind: "existing" } }), note: "already_favorite" },
    ],
  };

  it("renders a favorites card: header, a toggle per line, badges and the pre-disabled note", () => {
    setup(cardOf(favorites));
    expect(screen.getByText("Favoriten hinzufügen")).toBeTruthy();
    expect(screen.getAllByRole("switch")).toHaveLength(3);
    expect(screen.getByText("neu")).toBeTruthy();
    expect(screen.getByRole("button", { name: "ähnlich: Quark" })).toBeTruthy();
    // The already-favorite line starts switched off and says why.
    expect(screen.getByText("schon Favorit")).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Milch" }) as HTMLInputElement).checked ?? false).toBe(false);
  });

  it("shows „kein Favorit“ for a not_favorite line of a removal card", () => {
    const removal: Proposal = {
      ...base,
      kind: "favorites",
      action: "remove",
      lines: [{ ...line("f1", { name: "Milch", badge: { kind: "existing" } }), note: "not_favorite" }],
    };
    setup(cardOf(removal));
    expect(screen.getByText("Favoriten entfernen")).toBeTruthy();
    expect(screen.getByText("kein Favorit")).toBeTruthy();
  });

  it("switches a similar favorites line and disables Übernehmen when nothing is left", () => {
    const { onChange } = setup(cardOf(favorites));
    fireEvent.click(screen.getByRole("button", { name: "ähnlich: Quark" }));
    expect(onChange.mock.calls[0][0].switched).toEqual(["f2"]);
    cleanup();
    setup(cardOf(favorites, { disabled: ["f1", "f2", "f3"] }));
    expect((screen.getByRole("button", { name: "Übernehmen" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("links to the favorites page after applying", () => {
    setup(
      cardOf(favorites, {
        status: "applied",
        result: { message: "ok", href: "/projects/pr1/favoriten", linkLabel: "Favoriten öffnen" },
      } as Partial<CardState>),
    );
    expect(screen.getByRole("link", { name: "Favoriten öffnen" }).getAttribute("href")).toBe("/projects/pr1/favoriten");
  });
});
