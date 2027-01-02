// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CatalogArticle } from "@/lib/catalog/manage";
import { recipeLabels } from "@/lib/recipes/labels";
import { CatalogBrowser } from "./CatalogBrowser";
import {
  CATALOG_FORM_IDLE,
  type AddToListResult,
  type CatalogFormState,
  type FavoriteActionResult,
} from "./formState";

const milch: CatalogArticle = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Milch",
  defaultCategory: "Molkerei",
  defaultUnit: "l",
  usedInListCount: 0,
  usedInRecipeCount: 0,
  isFavorite: false,
};

const nudeln: CatalogArticle = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Nudeln",
  defaultCategory: "Trockenwaren",
  defaultUnit: null,
  usedInListCount: 2,
  usedInRecipeCount: 0,
  isFavorite: false,
};

const idle = async (): Promise<CatalogFormState> => CATALOG_FORM_IDLE;

const PROJECT_ID = "99999999-9999-4999-8999-999999999999";

// Two open lists for the add-to-list sheet, in the order the server hands them over (newest first).
const openLists = [
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Wocheneinkauf", openCount: 5 },
  { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Grillparty", openCount: 1 },
];

/** A stand-in star action that succeeds; individual tests replace it to control timing. */
const favoriteOk = async (): Promise<FavoriteActionResult> => ({ ok: true });

/** A stand-in add action that reports a plain add to Wocheneinkauf. */
const addOk = async (): Promise<AddToListResult> => ({
  ok: true,
  listId: openLists[0].id,
  listName: "Wocheneinkauf",
  outcome: "added",
  mergeMessage: null,
});

/**
 * A promise the test resolves by hand — how "before the action resolves" is observable at all.
 * Returns the promise plus its resolve function.
 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function renderBrowser(overrides: Partial<Parameters<typeof CatalogBrowser>[0]> = {}) {
  const props = {
    articles: [milch, nudeln],
    labels: recipeLabels({ recipeLabelSingular: "Rezept", recipeLabelPlural: "Rezepte" }),
    createAction: idle,
    editAction: idle,
    setFavoriteAction: favoriteOk,
    addToListAction: addOk,
    openLists,
    projectId: PROJECT_ID,
    ...overrides,
  };
  return { ...render(<CatalogBrowser {...props} />), props };
}

describe("CatalogBrowser", () => {
  it("lists every article with its defaults sub line", () => {
    renderBrowser();

    expect(screen.getByRole("button", { name: "Milch bearbeiten" })).toBeInTheDocument();
    expect(screen.getByText("Molkerei · l")).toBeInTheDocument();
    // Only the category is set on Nudeln, so the middle dot must not appear.
    expect(screen.getByText("Trockenwaren")).toBeInTheDocument();
  });

  // Filtering reuses normalizeName, so casing and stray whitespace never matter —
  // the same identity rule the catalog itself uses.
  it("filters the list as the user types, ignoring case", async () => {
    renderBrowser();

    await userEvent.type(screen.getByLabelText("Artikel suchen"), "mil");

    expect(screen.getByRole("button", { name: "Milch bearbeiten" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Nudeln bearbeiten" })).not.toBeInTheDocument();
  });

  // Substring, not prefix: on a management screen "nudel" should find "Vollkorn-
  // nudeln". The server-side catalog search follows the same find-anywhere rule.
  it("matches anywhere in the name, not only at the start", async () => {
    renderBrowser();

    await userEvent.type(screen.getByLabelText("Artikel suchen"), "udel");

    expect(screen.getByRole("button", { name: "Nudeln bearbeiten" })).toBeInTheDocument();
  });

  it("says so when the search matches nothing", async () => {
    renderBrowser();

    await userEvent.type(screen.getByLabelText("Artikel suchen"), "Zelt");

    expect(screen.getByText("Keine Treffer für „Zelt“.")).toBeInTheDocument();
  });

  it("opens the edit panel when a row is tapped", async () => {
    renderBrowser();

    await userEvent.click(screen.getByRole("button", { name: "Milch bearbeiten" }));

    expect(screen.getByLabelText("Name")).toHaveValue("Milch");
    expect(screen.getByRole("button", { name: "Speichern" })).toBeInTheDocument();
  });

  it("forwards the project's recipe wording into the edit panel", async () => {
    const setLabels = recipeLabels({ recipeLabelSingular: "Set", recipeLabelPlural: "Sets" });
    renderBrowser({
      articles: [{ ...milch, usedInRecipeCount: 2 }],
      labels: setLabels,
    });

    await userEvent.click(screen.getByRole("button", { name: "Milch bearbeiten" }));

    expect(screen.getByText("Löschen nicht möglich — wird in 2 Sets verwendet.")).toBeInTheDocument();
  });

  it("closes the panel again on Abbrechen", async () => {
    renderBrowser();

    await userEvent.click(screen.getByRole("button", { name: "Milch bearbeiten" }));
    await userEvent.click(screen.getByRole("button", { name: "Abbrechen" }));

    expect(screen.queryByRole("button", { name: "Speichern" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Milch bearbeiten" })).toBeInTheDocument();
  });

  it("dispatches the edit action with the delete intent once deletion is confirmed", async () => {
    // The stub need not use parameters; its action type still records React's previous state and
    // FormData in mock.calls[0][1], so the submitted payload can be checked without a cast.
    const editAction = vi.fn<Parameters<typeof CatalogBrowser>[0]["editAction"]>(async (): Promise<CatalogFormState> => CATALOG_FORM_IDLE);
    renderBrowser({ editAction });

    await userEvent.click(screen.getByRole("button", { name: "Milch bearbeiten" }));
    await userEvent.click(screen.getByRole("button", { name: "Löschen" }));
    await userEvent.click(screen.getByRole("button", { name: /^Artikel löschen/ }));

    expect(editAction).toHaveBeenCalledTimes(1);
    const formData = editAction.mock.calls[0][1];
    expect(formData.get("intent")).toBe("delete");
    expect(formData.get("catalogItemId")).toBe(milch.id);
  });

  it("dispatches the edit action with the merge intent and the target id", async () => {
    const editAction = vi.fn<Parameters<typeof CatalogBrowser>[0]["editAction"]>(async (): Promise<CatalogFormState> => CATALOG_FORM_IDLE);
    renderBrowser({ editAction });

    await userEvent.click(screen.getByRole("button", { name: "Milch bearbeiten" }));
    await userEvent.click(screen.getByRole("button", { name: "Zusammenführen mit…" }));
    // The picker lists the OTHER articles only; the source itself is never a candidate.
    // Scoped to the dialog: the Nudeln row of the list is still in the DOM behind the sheet.
    const picker = screen.getByRole("dialog");
    expect(within(picker).queryByRole("button", { name: /^Milch/ })).not.toBeInTheDocument();
    await userEvent.click(within(picker).getByRole("button", { name: /Nudeln/ }));
    await userEvent.click(screen.getByRole("button", { name: /verschwindet aus dem Katalog/ }));

    expect(editAction).toHaveBeenCalledTimes(1);
    const formData = editAction.mock.calls[0][1];
    expect(formData.get("intent")).toBe("merge");
    expect(formData.get("catalogItemId")).toBe(milch.id);
    expect(formData.get("intoId")).toBe(nudeln.id);
  });

  it("shows the create error next to the create field", async () => {
    const createAction = async (): Promise<CatalogFormState> => ({
      error: "Artikel existiert bereits",
      ok: false,
      createdId: null,
      articleId: null,
    });
    renderBrowser({ createAction });

    await userEvent.type(screen.getByLabelText("Neuen Artikel anlegen"), "Milch");
    await userEvent.click(screen.getByRole("button", { name: "Artikel anlegen" }));

    expect(await screen.findByText("Artikel existiert bereits")).toBeInTheDocument();
  });

  // Handoff: creating „legt an und öffnet direkt das Bearbeiten-Panel".
  // The stub returns the id of an article ALREADY in `articles`, standing in for
  // the revalidated props a real create would produce — otherwise there would be
  // no row for the returned id to open.
  it("opens the panel of a freshly created article", async () => {
    const createAction = async (): Promise<CatalogFormState> => ({
      error: null,
      ok: true,
      createdId: nudeln.id,
      articleId: nudeln.id,
    });
    renderBrowser({ createAction });

    await userEvent.type(screen.getByLabelText("Neuen Artikel anlegen"), "Nudeln");
    await userEvent.click(screen.getByRole("button", { name: "Artikel anlegen" }));

    // The panel's presence is the assertion — not a display value, which would
    // also match the text still sitting in the create field.
    expect(await screen.findByRole("button", { name: "Speichern" })).toBeInTheDocument();
  });

  // Mirrors the edit-action wrapper: `next.ok` must clear `openId` so Speichern
  // leaves the list, not a stuck panel. Failures keep the panel open (covered
  // elsewhere via scoped error painting); this pins the success path only.
  it("closes the panel when the edit action returns ok", async () => {
    const editAction = async (): Promise<CatalogFormState> => ({
      error: null,
      ok: true,
      createdId: null,
      articleId: milch.id,
    });
    renderBrowser({ editAction });

    await userEvent.click(screen.getByRole("button", { name: "Milch bearbeiten" }));
    expect(screen.getByRole("button", { name: "Speichern" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Speichern" }));

    expect(await screen.findByRole("button", { name: "Milch bearbeiten" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Speichern" })).not.toBeInTheDocument();
  });

  it("shows the empty state and no search field for an empty catalog", () => {
    renderBrowser({ articles: [] });

    expect(screen.getByText("Der Katalog füllt sich von selbst")).toBeInTheDocument();
    expect(screen.getByLabelText("Neuen Artikel anlegen")).toBeInTheDocument();
    expect(screen.queryByLabelText("Artikel suchen")).not.toBeInTheDocument();
  });
});

describe("CatalogBrowser — favorite star (Slice 27)", () => {
  it("renders an unpressed star per row, named after the article", () => {
    renderBrowser();
    expect(screen.getByRole("button", { name: "Milch als Favorit markieren" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("names a favorite's star „Favorit entfernen: …“ and shows it pressed", () => {
    renderBrowser({ articles: [{ ...milch, isFavorite: true }, nudeln] });
    expect(screen.getByRole("button", { name: "Favorit entfernen: Milch" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  // Optimistic UI: the star flips on tap, long before the server answered.
  it("flips the star before the action resolves and sends the new value", async () => {
    const pending = deferred<FavoriteActionResult>();
    const setFavoriteAction = vi.fn(() => pending.promise);
    renderBrowser({ setFavoriteAction });

    await userEvent.click(screen.getByRole("button", { name: "Milch als Favorit markieren" }));

    expect(screen.getByRole("button", { name: "Favorit entfernen: Milch" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(setFavoriteAction).toHaveBeenCalledTimes(1);
    expect(setFavoriteAction).toHaveBeenCalledWith(milch.id, true);
    // The star is a sibling of the row button, so it must not open the edit panel.
    expect(screen.queryByRole("button", { name: "Speichern" })).not.toBeInTheDocument();

    await act(async () => pending.resolve({ ok: true }));
  });

  it("rolls the star back and shows the error when the action fails", async () => {
    const setFavoriteAction = vi.fn(
      async (): Promise<FavoriteActionResult> => ({ ok: false, error: "Artikel nicht gefunden" }),
    );
    renderBrowser({ setFavoriteAction });

    await userEvent.click(screen.getByRole("button", { name: "Milch als Favorit markieren" }));

    expect(await screen.findByText("Artikel nicht gefunden")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Milch als Favorit markieren" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("rolls the star back and shows a generic error when the action throws", async () => {
    const setFavoriteAction = vi.fn(async (): Promise<FavoriteActionResult> => {
      throw new Error("network down");
    });
    renderBrowser({ setFavoriteAction });

    await userEvent.click(screen.getByRole("button", { name: "Milch als Favorit markieren" }));

    expect(await screen.findByText(/fehlgeschlagen/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Milch als Favorit markieren" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  // The optimistic state covers the WHOLE catalog, not only the filtered slice on screen.
  it("keeps the star right across a search filter", async () => {
    const pending = deferred<FavoriteActionResult>();
    renderBrowser({ setFavoriteAction: () => pending.promise });

    const search = screen.getByLabelText("Artikel suchen");
    await userEvent.type(search, "mil");
    await userEvent.click(screen.getByRole("button", { name: "Milch als Favorit markieren" }));
    await userEvent.clear(search);

    expect(screen.getByRole("button", { name: "Favorit entfernen: Milch" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Nudeln als Favorit markieren" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await act(async () => pending.resolve({ ok: true }));
  });

  it("offers the same favorite switch inside the open edit panel", async () => {
    const setFavoriteAction = vi.fn(favoriteOk);
    renderBrowser({ setFavoriteAction });

    await userEvent.click(screen.getByRole("button", { name: "Milch bearbeiten" }));
    await userEvent.click(screen.getByRole("switch", { name: "Favorit" }));

    expect(setFavoriteAction).toHaveBeenCalledWith(milch.id, true);
  });
});

describe("CatalogBrowser — add to list (Slice 27)", () => {
  it("opens the picker sheet with every open list and its open count", async () => {
    renderBrowser();

    await userEvent.click(screen.getByRole("button", { name: "Milch zu einer Liste hinzufügen" }));

    const sheet = screen.getByRole("dialog", { name: "Zu Liste hinzufügen" });
    expect(within(sheet).getByText("Milch")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: /Wocheneinkauf/ })).toHaveTextContent("5 offen");
    expect(within(sheet).getByRole("button", { name: /Grillparty/ })).toHaveTextContent("1 offen");
    // The add button is a sibling: the edit panel stays shut.
    expect(screen.queryByRole("button", { name: "Speichern" })).not.toBeInTheDocument();
  });

  it("still opens the edit panel from the row's main button", async () => {
    renderBrowser();
    await userEvent.click(screen.getByRole("button", { name: "Milch bearbeiten" }));
    expect(screen.getByRole("button", { name: "Speichern" })).toBeInTheDocument();
  });

  it("adds, closes the sheet and confirms with a link to the list", async () => {
    const addToListAction = vi.fn(addOk);
    renderBrowser({ addToListAction });

    await userEvent.click(screen.getByRole("button", { name: "Milch zu einer Liste hinzufügen" }));
    await userEvent.click(screen.getByRole("button", { name: /Wocheneinkauf/ }));

    expect(addToListAction).toHaveBeenCalledTimes(1);
    const [catalogItemId, listId, itemId] = addToListAction.mock.calls[0] as unknown as [
      string,
      string,
      string,
    ];
    expect(catalogItemId).toBe(milch.id);
    expect(listId).toBe(openLists[0].id);
    expect(itemId).toMatch(/^[0-9a-f-]{36}$/);

    expect(await screen.findByText("Milch zu Wocheneinkauf hinzugefügt")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Liste öffnen" })).toHaveAttribute(
      "href",
      `/lists/${openLists[0].id}`,
    );
  });

  it("keeps another article's sheet open when a cancelled add succeeds late", async () => {
    const pending = deferred<AddToListResult>();
    renderBrowser({ addToListAction: () => pending.promise });

    // Start an add for Milch, then cancel while it is still pending.
    await userEvent.click(screen.getByRole("button", { name: "Milch zu einer Liste hinzufügen" }));
    await userEvent.click(screen.getByRole("button", { name: /Wocheneinkauf/ }));
    await userEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
    // Open Nudeln's sheet, then let Milch's add finish.
    await userEvent.click(screen.getByRole("button", { name: "Nudeln zu einer Liste hinzufügen" }));
    await act(async () =>
      pending.resolve({
        ok: true,
        listId: openLists[0].id,
        listName: "Wocheneinkauf",
        outcome: "added",
        mergeMessage: null,
      }),
    );

    const sheet = screen.getByRole("dialog", { name: "Zu Liste hinzufügen" });
    expect(within(sheet).getByText("Nudeln")).toBeInTheDocument();
  });

  it("tells a merge apart from a fresh add", async () => {
    const addToListAction = async (): Promise<AddToListResult> => ({
      ok: true,
      listId: openLists[0].id,
      listName: "Wocheneinkauf",
      outcome: "merged",
      mergeMessage: "Zu Milch addiert → 2 l",
    });
    renderBrowser({ addToListAction });

    await userEvent.click(screen.getByRole("button", { name: "Milch zu einer Liste hinzufügen" }));
    await userEvent.click(screen.getByRole("button", { name: /Wocheneinkauf/ }));

    expect(await screen.findByText("Milch war schon auf Wocheneinkauf")).toBeInTheDocument();
    expect(screen.getByText("Zu Milch addiert → 2 l")).toBeInTheDocument();
  });

  // The banner is a confirmation, not a fixture: it leaves on its own.
  it("dismisses the confirmation banner after a while", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderBrowser();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(screen.getByRole("button", { name: "Milch zu einer Liste hinzufügen" }));
      await user.click(screen.getByRole("button", { name: /Wocheneinkauf/ }));
      expect(await screen.findByText("Milch zu Wocheneinkauf hinzugefügt")).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });

      expect(screen.queryByText("Milch zu Wocheneinkauf hinzugefügt")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers to create a list when there is no open one", async () => {
    renderBrowser({ openLists: [] });

    await userEvent.click(screen.getByRole("button", { name: "Milch zu einer Liste hinzufügen" }));

    const sheet = screen.getByRole("dialog", { name: "Zu Liste hinzufügen" });
    expect(within(sheet).getByText("Noch keine offene Liste")).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: "Liste anlegen" })).toHaveAttribute(
      "href",
      `/projects/${PROJECT_ID}`,
    );
  });
});
