// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CatalogArticle } from "@/lib/catalog/manage";
import { AddToListSheet } from "./AddToListSheet";
import type { AddToListResult } from "./formState";

const milch: CatalogArticle = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Milch",
  defaultCategory: "Molkerei",
  defaultUnit: "l",
  usedInListCount: 0,
  usedInRecipeCount: 0,
  isFavorite: false,
};

const openLists = [
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Wocheneinkauf", openCount: 5 },
  { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Grillparty", openCount: 1 },
];

/** A promise resolved by hand, so a test can look at the sheet while a tap is in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

type SheetProps = Parameters<typeof AddToListSheet>[0];

/** Renders an OPEN sheet for Milch; `onAdd` defaults to a never-settling call. */
function renderSheet(overrides: Partial<SheetProps> = {}) {
  const props: SheetProps = {
    open: true,
    article: milch,
    openLists,
    projectId: "99999999-9999-4999-8999-999999999999",
    onClose: vi.fn(),
    onAdd: vi.fn(() => new Promise<AddToListResult>(() => {})),
    ...overrides,
  };
  return { ...render(<AddToListSheet {...props} />), props };
}

describe("AddToListSheet", () => {
  it("renders nothing while closed", () => {
    renderSheet({ open: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // Review focus 3: a double tap must never write the article twice.
  it("calls onAdd exactly once on a double click and disables every row meanwhile", async () => {
    const onAdd = vi.fn(() => new Promise<AddToListResult>(() => {}));
    renderSheet({ onAdd });

    await userEvent.dblClick(screen.getByRole("button", { name: /Wocheneinkauf/ }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Wocheneinkauf/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Grillparty/ })).toBeDisabled();
  });

  // Review focus 2: a list that vanished must not stay on offer.
  it("keeps the sheet open, shows the error and drops a list that is gone", async () => {
    const onAdd = vi.fn(
      async (): Promise<AddToListResult> => ({
        ok: false,
        error: "Die Liste ist nicht mehr offen",
        listGone: true,
      }),
    );
    const { props } = renderSheet({ onAdd });

    await userEvent.click(screen.getByRole("button", { name: /Wocheneinkauf/ }));

    const sheet = screen.getByRole("dialog", { name: "Zu Liste hinzufügen" });
    expect(await within(sheet).findByText("Die Liste ist nicht mehr offen")).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: /Wocheneinkauf/ })).not.toBeInTheDocument();
    // The other list is still usable.
    const other = within(sheet).getByRole("button", { name: /Grillparty/ });
    expect(other).toBeEnabled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  // Stable-UUID principle: a retry replays the SAME operation, so the server's
  // idempotent add_item cannot double the entry if the first try did land.
  it("reuses the item id when the same row is retried, but not across rows", async () => {
    const onAdd = vi.fn(
      async (): Promise<AddToListResult> => ({
        ok: false,
        error: "Netzwerkfehler",
        listGone: false,
      }),
    );
    renderSheet({ onAdd });

    await userEvent.click(screen.getByRole("button", { name: /Wocheneinkauf/ }));
    await screen.findByText("Netzwerkfehler");
    await userEvent.click(screen.getByRole("button", { name: /Wocheneinkauf/ }));
    await userEvent.click(screen.getByRole("button", { name: /Grillparty/ }));

    const calls = onAdd.mock.calls as unknown as Array<[string, string]>;
    expect(calls).toHaveLength(3);
    expect(calls[0][0]).toBe(openLists[0].id);
    expect(calls[0][1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[1][1]).toBe(calls[0][1]);
    expect(calls[2][0]).toBe(openLists[1].id);
    expect(calls[2][1]).not.toBe(calls[0][1]);
  });

  it("shows a generic error and re-enables the rows when the call throws", async () => {
    const onAdd = vi.fn(async (): Promise<AddToListResult> => {
      throw new Error("offline");
    });
    renderSheet({ onAdd });

    await userEvent.click(screen.getByRole("button", { name: /Wocheneinkauf/ }));

    expect(
      await screen.findByText("Hinzufügen fehlgeschlagen. Bitte versuche es noch einmal."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Wocheneinkauf/ })).toBeEnabled();
  });

  it("leaves closing to the caller on success", async () => {
    const pending = deferred<AddToListResult>();
    const onAdd = vi.fn(() => pending.promise);
    const { props } = renderSheet({ onAdd });

    await userEvent.click(screen.getByRole("button", { name: /Wocheneinkauf/ }));
    await act(async () =>
      pending.resolve({
        ok: true,
        listId: openLists[0].id,
        listName: "Wocheneinkauf",
        outcome: "added",
        mergeMessage: null,
      }),
    );

    // No error paint on success; the caller (CatalogBrowser) closes the sheet.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("closes on Abbrechen", async () => {
    const { props } = renderSheet();
    await userEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state with a link to the project screen without open lists", () => {
    renderSheet({ openLists: [] });
    expect(screen.getByText("Noch keine offene Liste")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Liste anlegen" })).toHaveAttribute(
      "href",
      "/projects/99999999-9999-4999-8999-999999999999",
    );
  });
});
