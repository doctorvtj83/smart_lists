// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ListEntry } from "./EntryRow";
import { EntrySheet } from "./EntrySheet";

const milch: ListEntry = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Milch",
  quantity: 1.5,
  unit: "l",
  category: "Molkerei",
  checked: false,
  defaultUnit: "l",
};

// Slice 22a: a bare entry whose article knows a default unit — the screenshot case.
const butter: ListEntry = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Butter",
  quantity: null,
  unit: null,
  category: "Molkerei",
  checked: false,
  defaultUnit: "g",
};

function renderSheet(overrides: Partial<Parameters<typeof EntrySheet>[0]> = {}) {
  const props = {
    entry: milch,
    categories: ["Backwaren", "Molkerei", "Obst & Gemüse"],
    error: null,
    onClose: vi.fn(),
    onSave: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
  return { ...render(<EntrySheet {...props} />), props };
}

describe("EntrySheet", () => {
  it("is titled with the article name", () => {
    renderSheet();
    expect(screen.getByRole("dialog", { name: "Milch" })).toBeInTheDocument();
  });

  it("prefills the three fields from the entry, quantity with a German comma", () => {
    renderSheet();
    expect(screen.getByLabelText("Menge")).toHaveValue("1,5");
    expect(screen.getByLabelText("Einheit")).toHaveValue("l");
    expect(screen.getByLabelText("Kategorie")).toHaveValue("Molkerei");
  });

  it("marks the entry's category chip as selected", () => {
    renderSheet();
    expect(screen.getByRole("button", { name: "Molkerei" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Backwaren" })).toHaveAttribute("aria-pressed", "false");
  });

  it("names the catalog flow-back explicitly", () => {
    renderSheet();
    expect(
      screen.getByText("Kategorie und Einheit werden als neuer Standard im Katalog gemerkt."),
    ).toBeInTheDocument();
  });

  // THE load-bearing test of this slice's merge behaviour: an unchanged field must
  // not be sent, or it would overwrite a concurrent remote edit (LWW).
  it("saves only the fields that actually changed", async () => {
    const onSave = vi.fn();
    renderSheet({ onSave });

    await userEvent.clear(screen.getByLabelText("Menge"));
    await userEvent.type(screen.getByLabelText("Menge"), "2");
    await userEvent.click(screen.getByRole("button", { name: "Fertig" }));

    expect(onSave).toHaveBeenCalledWith({ quantity: 2 });
  });

  it("saves nothing at all when nothing changed", async () => {
    const onSave = vi.fn();
    renderSheet({ onSave });

    await userEvent.click(screen.getByRole("button", { name: "Fertig" }));

    expect(onSave).toHaveBeenCalledWith({});
  });

  it("clears a field with null rather than an empty string", async () => {
    const onSave = vi.fn();
    renderSheet({ onSave });

    await userEvent.clear(screen.getByLabelText("Einheit"));
    await userEvent.click(screen.getByRole("button", { name: "Fertig" }));

    expect(onSave).toHaveBeenCalledWith({ unit: null });
  });

  it("writes a tapped chip into the category field", async () => {
    const onSave = vi.fn();
    renderSheet({ onSave });

    await userEvent.click(screen.getByRole("button", { name: "Backwaren" }));

    expect(screen.getByLabelText("Kategorie")).toHaveValue("Backwaren");

    await userEvent.click(screen.getByRole("button", { name: "Fertig" }));
    expect(onSave).toHaveBeenCalledWith({ category: "Backwaren" });
  });

  it("clears the category when the selected chip is tapped again", async () => {
    const onSave = vi.fn();
    renderSheet({ onSave });

    await userEvent.click(screen.getByRole("button", { name: "Molkerei" }));
    await userEvent.click(screen.getByRole("button", { name: "Fertig" }));

    expect(onSave).toHaveBeenCalledWith({ category: null });
  });

  it("deletes the entry from the sheet", async () => {
    const onDelete = vi.fn();
    renderSheet({ onDelete });

    await userEvent.click(screen.getByRole("button", { name: "Eintrag löschen" }));

    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("shows a German error next to the quantity field", () => {
    renderSheet({ error: "Menge muss eine positive Zahl sein" });
    expect(screen.getByText("Menge muss eine positive Zahl sein")).toBeInTheDocument();
  });

  it("renders no chip row when the project knows no categories yet", () => {
    renderSheet({ categories: [] });
    expect(screen.queryByRole("button", { name: "Molkerei" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Kategorie")).toBeInTheDocument();
  });

  // --- Live MENGE conversion (Slice 20, spec §4) ---------------------------------

  it("converts MENGE live when EINHEIT changes within a scale group", async () => {
    renderSheet();
    const unit = screen.getByLabelText("Einheit");
    await userEvent.clear(unit);
    await userEvent.type(unit, "ml");
    expect(screen.getByLabelText("Menge")).toHaveValue("1500");
    await userEvent.clear(unit);
    await userEvent.type(unit, "dl");
    expect(screen.getByLabelText("Menge")).toHaveValue("15");
  });

  it("converts from the anchor, not step by step (cm → m → mm)", async () => {
    renderSheet({ entry: { ...milch, quantity: 0.5, unit: "mm" } });
    const unit = screen.getByLabelText("Einheit");
    await userEvent.clear(unit);
    await userEvent.type(unit, "m"); // passes through a valid length unit
    await userEvent.type(unit, "m"); // now "mm" again
    expect(screen.getByLabelText("Menge")).toHaveValue("0,5");
  });

  it("shows the anchor quantity for a half-typed or other-group unit", async () => {
    renderSheet();
    const unit = screen.getByLabelText("Einheit");
    await userEvent.clear(unit);
    expect(screen.getByLabelText("Menge")).toHaveValue("1,5");
    await userEvent.type(unit, "kg");
    expect(screen.getByLabelText("Menge")).toHaveValue("1,5");
  });

  it("re-anchors on a typed MENGE", async () => {
    renderSheet();
    await userEvent.clear(screen.getByLabelText("Einheit"));
    await userEvent.type(screen.getByLabelText("Einheit"), "ml");
    // Replace the selected text instead of clear-then-type: since Slice 22a an EMPTY MENGE also
    // clears EINHEIT (spec Q7), which would hide what this test is about (re-anchoring in "ml").
    await userEvent.type(screen.getByLabelText("Menge"), "2000", {
      initialSelectionStart: 0,
      initialSelectionEnd: (screen.getByLabelText("Menge") as HTMLInputElement).value.length,
    });
    await userEvent.clear(screen.getByLabelText("Einheit"));
    await userEvent.type(screen.getByLabelText("Einheit"), "l");
    expect(screen.getByLabelText("Menge")).toHaveValue("2");
  });

  // Slice 22a: with an empty MENGE there is nothing to convert because EINHEIT cannot even be
  // edited (spec Q7). This used to type "ml" and check that MENGE stayed empty.
  it("does not convert an empty MENGE — EINHEIT is not editable without one", () => {
    renderSheet({ entry: { ...milch, quantity: null, unit: null } });
    expect(screen.getByLabelText("Einheit")).toBeDisabled();
    expect(screen.getByLabelText("Menge")).toHaveValue("");
  });

  it("saves a converted quantity and the new unit as separate changes", async () => {
    const onSave = vi.fn();
    renderSheet({ onSave });
    await userEvent.clear(screen.getByLabelText("Einheit"));
    await userEvent.type(screen.getByLabelText("Einheit"), "ml");
    await userEvent.click(screen.getByRole("button", { name: "Fertig" }));
    expect(onSave).toHaveBeenCalledWith({ quantity: 1500, unit: "ml" });
  });

  it("sends no quantity change after a round trip back to the original unit", async () => {
    const onSave = vi.fn();
    renderSheet({ onSave });
    const unit = screen.getByLabelText("Einheit");
    await userEvent.clear(unit);
    await userEvent.type(unit, "ml");
    await userEvent.clear(unit);
    await userEvent.type(unit, "l");
    await userEvent.click(screen.getByRole("button", { name: "Fertig" }));
    expect(onSave).toHaveBeenCalledWith({});
  });

  // ---- Slice 22a: EINHEIT follows MENGE (spec Q7) ----

  it("disables EINHEIT while MENGE is empty", () => {
    renderSheet({ entry: butter });
    expect(screen.getByLabelText("Einheit")).toBeDisabled();
  });

  it("pre-fills the catalog default when MENGE is typed", async () => {
    renderSheet({ entry: butter });
    await userEvent.type(screen.getByLabelText("Menge"), "250");
    expect(screen.getByLabelText("Einheit")).toBeEnabled();
    expect(screen.getByLabelText("Einheit")).toHaveValue("g");
  });

  // Review Focus 1: the pre-fill must move the U9 anchor, or „kg" would find no unit to convert from.
  it("converts from a pre-filled unit", async () => {
    renderSheet({ entry: butter });
    await userEvent.type(screen.getByLabelText("Menge"), "1500");
    await userEvent.clear(screen.getByLabelText("Einheit"));
    await userEvent.type(screen.getByLabelText("Einheit"), "kg");
    expect(screen.getByLabelText("Menge")).toHaveValue("1,5");
  });

  // Review Focus 2 (revised by the final review): clearing MENGE empties and disables EINHEIT, but
  // a retype brings back the unit the clear took away — the user's „Becher", not the default.
  it("clears EINHEIT with MENGE and restores the cleared unit on retype", async () => {
    renderSheet({ entry: butter });
    const menge = screen.getByLabelText("Menge");
    const einheit = screen.getByLabelText("Einheit");
    await userEvent.type(menge, "2");
    await userEvent.clear(einheit);
    await userEvent.type(einheit, "Becher");

    await userEvent.clear(menge);
    expect(einheit).toHaveValue("");
    expect(einheit).toBeDisabled();

    await userEvent.type(menge, "3");
    expect(einheit).toHaveValue("Becher");
  });

  // Final review, Important 1: the iPhone way to change „2" to „3" is backspace + type. That passes
  // through an empty MENGE, and must not swap the entry's own unit for the catalog default.
  it("keeps the entry's own unit when its number is backspaced and retyped", async () => {
    const onSave = vi.fn();
    renderSheet({ entry: { ...butter, quantity: 2, unit: "Becher" }, onSave });
    const menge = screen.getByLabelText("Menge");

    await userEvent.type(menge, "{backspace}3");
    expect(screen.getByLabelText("Einheit")).toHaveValue("Becher");

    await userEvent.click(screen.getByRole("button", { name: "Fertig" }));
    expect(onSave).toHaveBeenCalledWith({ quantity: 3 });
  });

  // Review Focus 3: no default → nothing to pre-fill, and certainly not "" or "null" as text.
  it("leaves EINHEIT empty for an article without a default", async () => {
    renderSheet({ entry: { ...butter, defaultUnit: null } });
    await userEvent.type(screen.getByLabelText("Menge"), "2");
    expect(screen.getByLabelText("Einheit")).toHaveValue("");
    expect(screen.getByLabelText("Einheit")).toBeEnabled();
  });

  it("saves a cleared MENGE as quantity null and unit null", async () => {
    const onSave = vi.fn();
    renderSheet({ onSave });
    await userEvent.clear(screen.getByLabelText("Menge"));
    await userEvent.click(screen.getByRole("button", { name: "Fertig" }));
    expect(onSave).toHaveBeenCalledWith({ quantity: null, unit: null });
  });

  // An entry that deliberately has a number but no unit („3 Zitronen") keeps it that way when its
  // number is edited: the pre-fill is only for the step from „no amount" to „an amount".
  it("does not pre-fill when editing an existing quantity", async () => {
    renderSheet({ entry: { ...milch, unit: null } });
    await userEvent.type(screen.getByLabelText("Menge"), "2"); // "1,5" -> "1,52"
    expect(screen.getByLabelText("Einheit")).toHaveValue("");
  });
});
