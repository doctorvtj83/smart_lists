// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CatalogArticle } from "@/lib/catalog/manage";
import { recipeLabels } from "@/lib/recipes/labels";
import { MergeArticleSheet } from "./MergeArticleSheet";

const quack: CatalogArticle = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Quack",
  defaultCategory: null,
  defaultUnit: null,
  usedInListCount: 3,
  usedInRecipeCount: 1,
  isFavorite: true,
};
const quark: CatalogArticle = {
  ...quack,
  id: "22222222-2222-4222-8222-222222222222",
  name: "Quark",
  defaultCategory: "Molkerei",
  defaultUnit: "g",
};
const milch: CatalogArticle = {
  ...quack,
  id: "33333333-3333-4333-8333-333333333333",
  name: "Milch",
};

// Renders the sheet open with Quark and Milch as candidates and returns the callback mocks, so each
// test can assert what the user's choice sent upward (why: the sheet is purely presentational —
// its only observable effects are the DOM and these two callbacks).
function renderSheet(source: CatalogArticle = quack) {
  const props = {
    open: true,
    onClose: vi.fn(),
    source,
    candidates: [quark, milch],
    labels: recipeLabels({ recipeLabelSingular: "Rezept", recipeLabelPlural: "Rezepte" }),
    onConfirm: vi.fn(),
  };
  return { ...render(<MergeArticleSheet {...props} />), props };
}

describe("MergeArticleSheet", () => {
  it("lists every candidate and filters them as the user types", async () => {
    renderSheet();
    expect(screen.getByRole("dialog", { name: "„Quack“ zusammenführen mit…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Quark/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Milch/ })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Artikel suchen"), "qua");

    expect(screen.getByRole("button", { name: /Quark/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Milch/ })).not.toBeInTheDocument();
  });

  it("says so when the search matches no candidate", async () => {
    renderSheet();
    await userEvent.type(screen.getByLabelText("Artikel suchen"), "zelt");
    expect(screen.getByText("Keine Treffer für „zelt“.")).toBeInTheDocument();
  });

  it("asks for confirmation with the effect spelled out", async () => {
    renderSheet();
    await userEvent.click(screen.getByRole("button", { name: /Quark/ }));

    expect(screen.getByRole("dialog", { name: "In „Quark“ zusammenführen" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /„Quack“ verschwindet aus dem Katalog; 3 Listen, 1 Rezept, Favorit gehen auf „Quark“ über\. Das lässt sich nicht rückgängig machen\./,
      }),
    ).toBeInTheDocument();
  });

  it("leaves the effect out when nothing uses the duplicate", async () => {
    renderSheet({ ...quack, usedInListCount: 0, usedInRecipeCount: 0, isFavorite: false });
    await userEvent.click(screen.getByRole("button", { name: /Quark/ }));
    expect(
      screen.getByRole("button", {
        name: /„Quack“ verschwindet aus dem Katalog\. Das lässt sich nicht rückgängig machen\./,
      }),
    ).toBeInTheDocument();
  });

  it("calls onConfirm with the chosen article's id and closes", async () => {
    const { props } = renderSheet();
    await userEvent.click(screen.getByRole("button", { name: /Quark/ }));
    await userEvent.click(screen.getByRole("button", { name: /verschwindet aus dem Katalog/ }));

    expect(props.onConfirm).toHaveBeenCalledWith(quark.id);
    expect(props.onClose).toHaveBeenCalled();
  });

  it("does not call onConfirm when cancelled", async () => {
    const { props } = renderSheet();
    await userEvent.click(screen.getByRole("button", { name: /Quark/ }));
    await userEvent.click(screen.getByRole("button", { name: "Abbrechen" }));

    expect(props.onConfirm).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });

  it("renders nothing while closed", () => {
    const { container } = render(
      <MergeArticleSheet
        open={false}
        onClose={vi.fn()}
        source={quack}
        candidates={[quark]}
        labels={recipeLabels({ recipeLabelSingular: "Rezept", recipeLabelPlural: "Rezepte" })}
        onConfirm={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
