// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer } from "./Composer";

// Slice 25's composer slot (new file; Composer.test.tsx stays unchanged).
const photo = (attached: string | null) => ({ attached, error: null, onChoose: vi.fn(), onRemove: vi.fn() });

describe("Composer photo slot", () => {
  it("renders no photo button without the prop", () => {
    render(<Composer value="" onChange={() => {}} onSend={() => {}} disabled={false} />);
    expect(screen.queryByRole("button", { name: "Foto hinzufügen" })).toBeNull();
  });

  it("puts the photo button before the text field", () => {
    render(<Composer value="" onChange={() => {}} onSend={() => {}} disabled={false} photo={photo(null)} />);
    const button = screen.getByRole("button", { name: "Foto hinzufügen" });
    const field = screen.getByRole("textbox", { name: "Nachricht" });
    expect(button.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("lets a photo alone be sent, by button and by Enter", async () => {
    const onSend = vi.fn();
    render(<Composer value="" onChange={() => {}} onSend={onSend} disabled={false} photo={photo("data:image/jpeg;base64,AA")} />);
    expect(screen.getByRole("button", { name: "Senden" })).toBeEnabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Nachricht" }), "{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("keeps Senden disabled for empty text without a photo", () => {
    render(<Composer value="" onChange={() => {}} onSend={() => {}} disabled={false} photo={photo(null)} />);
    expect(screen.getByRole("button", { name: "Senden" })).toBeDisabled();
  });
});
