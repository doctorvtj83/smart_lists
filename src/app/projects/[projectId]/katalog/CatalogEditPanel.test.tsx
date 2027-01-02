// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CatalogArticle } from "@/lib/catalog/manage";
import { recipeLabels } from "@/lib/recipes/labels";
import { CatalogEditPanel } from "./CatalogEditPanel";

const article: CatalogArticle = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Milch",
  defaultCategory: "Molkerei",
  defaultUnit: "l",
  usedInListCount: 0,
  usedInRecipeCount: 0,
  isFavorite: false,
};

// A second article, so the panel has someone to merge into.
const other: CatalogArticle = {
  ...article,
  id: "22222222-2222-4222-8222-222222222222",
  name: "Quark",
};

function renderPanel(overrides: Partial<Parameters<typeof CatalogEditPanel>[0]> = {}) {
  const props = {
    article,
    error: null,
    formAction: vi.fn(),
    onConfirmDelete: vi.fn(),
    mergeCandidates: [other],
    onConfirmMerge: vi.fn(),
    onCancel: vi.fn(),
    onToggleFavorite: vi.fn(),
    labels: recipeLabels({ recipeLabelSingular: "Rezept", recipeLabelPlural: "Rezepte" }),
    ...overrides,
  };
  return { ...render(<CatalogEditPanel {...props} />), props };
}

describe("CatalogEditPanel", () => {
  it("shows the article's current name and defaults in editable fields", () => {
    renderPanel();

    expect(screen.getByLabelText("Name")).toHaveValue("Milch");
    expect(screen.getByLabelText("Standard-Kategorie")).toHaveValue("Molkerei");
    expect(screen.getByLabelText("Einheit")).toHaveValue("l");
  });

  it("renders empty fields for an article without defaults", () => {
    renderPanel({ article: { ...article, defaultCategory: null, defaultUnit: null } });

    expect(screen.getByLabelText("Standard-Kategorie")).toHaveValue("");
    expect(screen.getByLabelText("Einheit")).toHaveValue("");
  });

  it("puts the collision error on the name field", () => {
    renderPanel({ error: "Artikel existiert bereits" });

    expect(screen.getByText("Artikel existiert bereits")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
  });

  it("carries the article id into the form so the action knows its target", () => {
    const { container } = renderPanel();
    expect(container.querySelector('input[name="catalogItemId"]')).toHaveValue(article.id);
  });

  it("offers Löschen for an article no list uses", () => {
    renderPanel();
    expect(screen.getByRole("button", { name: "Löschen" })).toBeInTheDocument();
  });

  // The handoff forbids disabling a forbidden control — it must not be rendered,
  // and the reason is stated instead.
  it("hides Löschen and states the reason for an article that is in use", () => {
    renderPanel({ article: { ...article, usedInListCount: 3 } });

    expect(screen.queryByRole("button", { name: "Löschen" })).not.toBeInTheDocument();
    expect(
      screen.getByText("Löschen nicht möglich — wird in 3 Listen verwendet."),
    ).toBeInTheDocument();
  });

  it("blocks deletion and names the reason when a recipe uses the article", () => {
    renderPanel({
      article: { ...article, usedInListCount: 0, usedInRecipeCount: 2 },
    });

    expect(screen.queryByRole("button", { name: "Löschen" })).not.toBeInTheDocument();
    expect(
      screen.getByText("Löschen nicht möglich — wird in 2 Rezepten verwendet."),
    ).toBeInTheDocument();
  });

  it("warns that deleting a favourite also drops it from the favourites", () => {
    renderPanel({ article: { ...article, isFavorite: true } });

    expect(
      screen.getByText("Ist ein Favorit — wird beim Löschen auch aus den Favoriten entfernt."),
    ).toBeInTheDocument();
  });

  it("asks for confirmation before deleting", async () => {
    const { props } = renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Löschen" }));
    expect(screen.getByRole("dialog", { name: "Artikel löschen: Milch" })).toBeInTheDocument();
    expect(props.onConfirmDelete).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /^Artikel löschen/ }));
    expect(props.onConfirmDelete).toHaveBeenCalledTimes(1);
    // Sheet must not linger after the danger option — matches Gallery's
    // onSelect → setConfirmOpen(false) pattern.
    expect(screen.queryByRole("dialog", { name: "Artikel löschen: Milch" })).not.toBeInTheDocument();
  });

  it("calls onCancel when Abbrechen is clicked", async () => {
    const { props } = renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Abbrechen" }));

    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it("offers Zusammenführen mit… when another article exists", () => {
    renderPanel();
    expect(screen.getByRole("button", { name: "Zusammenführen mit…" })).toBeInTheDocument();
  });

  // Handoff rule: a control that cannot work is absent, not disabled.
  it("hides it when the catalog has no other article", () => {
    renderPanel({ mergeCandidates: [] });
    expect(screen.queryByRole("button", { name: "Zusammenführen mit…" })).not.toBeInTheDocument();
  });

  // Merging is exactly the way out for a duplicate that cannot be deleted.
  it("offers it even when the article is in use", () => {
    renderPanel({ article: { ...article, usedInListCount: 3 } });
    expect(screen.getByRole("button", { name: "Zusammenführen mit…" })).toBeInTheDocument();
    expect(screen.getByText(/Löschen nicht möglich/)).toBeInTheDocument();
  });

  it("opens the picker sheet and forwards the confirmed target", async () => {
    const { props } = renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Zusammenführen mit…" }));
    await userEvent.click(screen.getByRole("button", { name: /Quark/ }));
    await userEvent.click(screen.getByRole("button", { name: /verschwindet aus dem Katalog/ }));
    expect(props.onConfirmMerge).toHaveBeenCalledWith(other.id);
  });

  // Slice 27: the star lives in the panel too, as a switch independent of the save form.
  it("shows the favorite state as a switch and reports a tap", async () => {
    const { props } = renderPanel({ article: { ...article, isFavorite: true } });

    const toggle = screen.getByRole("switch", { name: "Favorit" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await userEvent.click(toggle);

    expect(props.onToggleFavorite).toHaveBeenCalledTimes(1);
    // A switch tap is its own action: it must not submit the edit form.
    expect(props.formAction).not.toHaveBeenCalled();
  });

  it("does not carry the favorite state in the saved form", async () => {
    const formAction = vi.fn();
    renderPanel({ formAction });

    await userEvent.click(screen.getByRole("button", { name: "Speichern" }));

    expect(formAction).toHaveBeenCalledTimes(1);
    const formData = formAction.mock.calls[0][0] as FormData;
    expect([...formData.keys()].sort()).toEqual(["catalogItemId", "category", "intent", "name", "unit"]);
  });
});
