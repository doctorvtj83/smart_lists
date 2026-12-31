// @vitest-environment jsdom
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer } from "./Composer";

/** Renders the composer with real state, as AssistantChat would, and records sends. */
function renderComposer({ disabled = false, initial = "" } = {}) {
  const onSend = vi.fn();
  function Harness() {
    const [value, setValue] = useState(initial);
    return <Composer value={value} onChange={setValue} onSend={onSend} disabled={disabled} />;
  }
  render(<Harness />);
  return { onSend, field: screen.getByRole("textbox", { name: "Nachricht" }) };
}

describe("Composer", () => {
  it("shows the neutral placeholder", () => {
    const { field } = renderComposer();
    expect(field).toHaveAttribute("placeholder", "Nachricht an den Assistenten");
    expect(field).toHaveAttribute("maxLength", "4000");
  });

  it("sends on Enter and inserts a newline on Shift+Enter", async () => {
    const { onSend, field } = renderComposer();
    await userEvent.type(field, "Hallo{Shift>}{Enter}{/Shift}Welt");
    expect(field).toHaveValue("Hallo\nWelt");
    expect(onSend).not.toHaveBeenCalled();
    await userEvent.type(field, "{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("sends with the Senden button", async () => {
    const { onSend } = renderComposer({ initial: "Hallo" });
    await userEvent.click(screen.getByRole("button", { name: "Senden" }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("disables Senden for blank text", async () => {
    const { onSend, field } = renderComposer({ initial: "   " });
    expect(screen.getByRole("button", { name: "Senden" })).toBeDisabled();
    await userEvent.type(field, "{Enter}");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("disables Senden while a request is in flight", async () => {
    const { onSend, field } = renderComposer({ initial: "Hallo", disabled: true });
    expect(screen.getByRole("button", { name: "Senden" })).toBeDisabled();
    await userEvent.type(field, "{Enter}");
    expect(onSend).not.toHaveBeenCalled();
  });
});
