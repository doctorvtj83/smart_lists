// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EntryRow, type ListEntry } from "./EntryRow";

const milch: ListEntry = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Milch",
  quantity: 1.5,
  unit: "l",
  defaultUnit: "l",
  category: "Molkerei",
  checked: false,
};

function renderRow(overrides: Partial<Parameters<typeof EntryRow>[0]> = {}) {
  const props = {
    entry: milch,
    frozen: false,
    onToggle: vi.fn(),
    onOpen: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
  return { ...render(<ul>{<EntryRow {...props} />}</ul>), props };
}

// The swipe is a pointer gesture; jsdom needs the coordinates supplied explicitly.
// fireEvent.pointer* can fail to deliver clientX in jsdom — MouseEvents with the
// pointer* type names still reach React's onPointer* handlers.
function swipe(row: HTMLElement, distance: number) {
  // Structure of the wrap: [delete affordance (aria-hidden), row surface with
  // pointer handlers]. Prefer the sibling of the delete layer so frozen rows
  // (no buttons) still exercise the frozen guard — not a silent no-op on <li>.
  const deleteSurface = row.querySelector('[aria-hidden="true"]');
  const surface =
    (deleteSurface?.nextElementSibling as HTMLElement | null) ??
    (row.children[1] as HTMLElement | undefined) ??
    row;

  fireEvent(surface, new MouseEvent("pointerdown", { clientX: 200, bubbles: true }));
  fireEvent(
    surface,
    new MouseEvent("pointermove", { clientX: 200 + distance, bubbles: true, buttons: 1 }),
  );
  fireEvent(
    surface,
    new MouseEvent("pointerup", { clientX: 200 + distance, bubbles: true }),
  );
}

describe("EntryRow", () => {
  it("shows the name and the German quantity label", () => {
    renderRow();
    expect(screen.getByText("Milch")).toBeInTheDocument();
    expect(screen.getByText("1,5 l")).toBeInTheDocument();
  });

  it("carries the entry id for tests and the future row flash", () => {
    const { container } = renderRow();
    expect(container.querySelector(`[data-item-id="${milch.id}"]`)).not.toBeNull();
  });

  it("reports the TARGET checked state, not a toggle", async () => {
    const onToggle = vi.fn();
    renderRow({ onToggle });

    await userEvent.click(screen.getByRole("button", { name: "Milch abhaken" }));

    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("reports unchecking a checked entry", async () => {
    const onToggle = vi.fn();
    renderRow({ entry: { ...milch, checked: true }, onToggle });

    await userEvent.click(screen.getByRole("button", { name: "Milch abhaken" }));

    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it("marks a checked entry as pressed", () => {
    renderRow({ entry: { ...milch, checked: true } });
    expect(screen.getByRole("button", { name: "Milch abhaken" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("opens the entry sheet when the row body is tapped", async () => {
    const onOpen = vi.fn();
    renderRow({ onOpen });

    await userEvent.click(screen.getByRole("button", { name: /Milch bearbeiten/ }));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("deletes when a swipe passes the threshold", () => {
    const { props, container } = renderRow();
    const row = container.querySelector(`[data-item-id="${milch.id}"]`) as HTMLElement;

    swipe(row, -120);

    expect(props.onDelete).toHaveBeenCalledTimes(1);
  });

  it("snaps back instead of deleting on a short swipe", () => {
    const { props, container } = renderRow();
    const row = container.querySelector(`[data-item-id="${milch.id}"]`) as HTMLElement;

    swipe(row, -30);

    expect(props.onDelete).not.toHaveBeenCalled();
  });

  // pointercancel (scroll takeover with touch-action: pan-y) must reset the row
  // without delete — otherwise the translate sticks with no further pointer events.
  it("snaps back on pointercancel without deleting", () => {
    const { props, container } = renderRow();
    const row = container.querySelector(`[data-item-id="${milch.id}"]`) as HTMLElement;
    const deleteSurface = row.querySelector('[aria-hidden="true"]');
    const surface =
      (deleteSurface?.nextElementSibling as HTMLElement | null) ??
      (row.children[1] as HTMLElement | undefined) ??
      row;

    fireEvent(surface, new MouseEvent("pointerdown", { clientX: 200, bubbles: true }));
    fireEvent(
      surface,
      new MouseEvent("pointermove", { clientX: 80, bubbles: true, buttons: 1 }),
    );
    expect(surface.style.transform).toBe("translateX(-120px)");

    fireEvent(surface, new MouseEvent("pointercancel", { clientX: 80, bubbles: true }));

    expect(props.onDelete).not.toHaveBeenCalled();
    expect(surface.style.transform).toBe("translateX(0px)");
  });

  it("does not open the sheet when the gesture was a swipe", () => {
    const { props, container } = renderRow();
    const row = container.querySelector(`[data-item-id="${milch.id}"]`) as HTMLElement;

    swipe(row, -120);
    fireEvent.click(screen.getByRole("button", { name: /Milch bearbeiten/ }));

    expect(props.onOpen).not.toHaveBeenCalled();
  });

  // A completed list is read-only (handoff §10: "kein Abhaken", no input row).
  it("renders a frozen entry without any controls", () => {
    renderRow({ entry: { ...milch, checked: true }, frozen: true });

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Milch")).toBeInTheDocument();
  });

  it("does not delete a frozen entry on swipe", () => {
    const { props, container } = renderRow({ frozen: true });
    const row = container.querySelector(`[data-item-id="${milch.id}"]`) as HTMLElement;

    swipe(row, -200);

    expect(props.onDelete).not.toHaveBeenCalled();
  });
});

describe("EntryRow — merge flash (Slice 17)", () => {
  it("marks the row as flashing when a nonce is supplied", () => {
    const { container } = renderRow({ flashNonce: 1 });

    // A data attribute, not a CSS-Module class: the class name is a generated hash and meaningless
    // to a test, while the attribute is the contract this component promises.
    expect(container.querySelector("[data-flash]")).not.toBeNull();
  });

  it("does not mark a row that did not change", () => {
    const { container } = renderRow();

    expect(container.querySelector("[data-flash]")).toBeNull();
  });
});
