import { describe, expect, it } from "vitest";
import { cardTitle, describeCatalogChange } from "./describe";
import type { CatalogChange, Proposal } from "./types";

const labels = { singular: "Rezept", plural: "Rezepte" };
const base = { id: "p1", replaces: null };

describe("cardTitle", () => {
  it("names each card kind with the exact German header", () => {
    const newList: Proposal = { ...base, kind: "new_list", listId: "l", name: "Samstag", lines: [], recipes: [] };
    const entries: Proposal = { ...base, kind: "add_entries", listId: "l", listName: "Wocheneinkauf", lines: [] };
    const recipe: Proposal = { ...base, kind: "recipe", recipeId: "r", name: "Pasta", label: "Set", nameTaken: false, lines: [] };
    const catalog: Proposal = { ...base, kind: "catalog", changes: [], recipeLabelSingular: "Set", recipeLabelPlural: "Sets" };
    expect(cardTitle(newList)).toBe("Neue Liste „Samstag“");
    expect(cardTitle(entries)).toBe("Einträge für Wocheneinkauf");
    expect(cardTitle(recipe)).toBe("Set „Pasta“");
    expect(cardTitle(catalog)).toBe("Katalog-Änderungen");
  });
});

describe("describeCatalogChange", () => {
  const rename = (lists: number, recipes: number): CatalogChange => ({
    id: "c", kind: "rename", catalogItemId: "a", fromName: "Joghurd", newName: "Joghurt", lists, recipes,
  });
  const merge = (lists: number, recipes: number, favorite: boolean): CatalogChange => ({
    id: "c", kind: "merge", fromId: "a", fromName: "Quack", intoId: "b", intoName: "Quark", lists, recipes, favorite,
  });

  it("describes a rename with its usage", () => {
    expect(describeCatalogChange(rename(4, 1), labels)).toBe("Joghurd → Joghurt · in 4 Listen, 1 Rezept");
  });
  it("omits the usage of an unused rename", () => {
    expect(describeCatalogChange(rename(0, 0), labels)).toBe("Joghurd → Joghurt");
  });
  it("describes a merge with lists, recipes and favorite", () => {
    expect(describeCatalogChange(merge(3, 1, true), labels)).toBe(
      "Quack → in Quark zusammenführen · 3 Listen, 1 Rezept, Favorit",
    );
  });
  it("uses singular forms and omits empty parts", () => {
    expect(describeCatalogChange(merge(1, 0, false), labels)).toBe("Quack → in Quark zusammenführen · 1 Liste");
  });
  it("uses the project's own recipe wording", () => {
    expect(describeCatalogChange(merge(0, 2, false), { singular: "Set", plural: "Sets" })).toBe(
      "Quack → in Quark zusammenführen · 2 Sets",
    );
    expect(describeCatalogChange(rename(0, 1), { singular: "Set", plural: "Sets" })).toBe(
      "Joghurd → Joghurt · in 1 Set",
    );
  });
  it("describes default changes, with null meaning removed", () => {
    expect(
      describeCatalogChange({ id: "c", kind: "update_defaults", catalogItemId: "a", name: "Milch", unit: "l", category: "Kühlregal" }, labels),
    ).toBe("Milch: Einheit l, Kategorie Kühlregal");
    expect(
      describeCatalogChange({ id: "c", kind: "update_defaults", catalogItemId: "a", name: "Milch", unit: null }, labels),
    ).toBe("Milch: Einheit entfernt");
  });
});

describe("cardTitle — favorites", () => {
  it("names add and remove cards", () => {
    const base = { id: "p1", replaces: null, kind: "favorites" as const, lines: [] };
    expect(cardTitle({ ...base, action: "add" })).toBe("Favoriten hinzufügen");
    expect(cardTitle({ ...base, action: "remove" })).toBe("Favoriten entfernen");
  });
});
