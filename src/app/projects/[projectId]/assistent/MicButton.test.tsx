// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FakeVoiceInput } from "@/lib/agent/voice/fake";
import type { VoiceHandlers, VoiceInput } from "@/lib/agent/voice/types";
import { MicButton } from "./MicButton";

/** Renders the button on a fake backend and returns the fake plus the transcript spy. */
function setup(over: { supported?: boolean; disabled?: boolean } = {}) {
  const fake = new FakeVoiceInput(over.supported ?? true);
  const onTranscript = vi.fn();
  const ui = (disabled: boolean) => <MicButton voice={{ input: fake, onTranscript }} disabled={disabled} />;
  const view = render(ui(over.disabled ?? false));
  return { fake, onTranscript, view, ui };
}

describe("MicButton", () => {
  it("renders nothing when voice is unsupported", () => {
    setup({ supported: false });
    expect(screen.queryByRole("button", { name: "Spracheingabe" })).not.toBeInTheDocument();
  });

  it("starts listening on tap and hands the transcript over", async () => {
    const { fake, onTranscript } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    expect(screen.getByRole("button", { name: "Aufnahme beenden" })).toHaveAttribute("aria-pressed", "true");
    act(() => fake.emitTranscript("Milch"));
    expect(onTranscript).toHaveBeenCalledWith("Milch");
    expect(screen.getByRole("button", { name: "Spracheingabe" })).toBeInTheDocument();
  });

  it("stops on the second tap", async () => {
    const { fake } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    await userEvent.click(screen.getByRole("button", { name: "Aufnahme beenden" }));
    expect(fake.stops).toBe(1);
  });

  it("starts one session for a double tap", async () => {
    const { fake } = setup();
    await userEvent.dblClick(screen.getByRole("button", { name: "Spracheingabe" }));
    expect(fake.started).toBe(1);
  });

  it("shows the permission message and stays usable", async () => {
    const { fake } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    act(() => fake.emitError("not-allowed"));
    expect(screen.getByRole("alert")).toHaveTextContent("Kein Zugriff aufs Mikrofon — bitte in den Einstellungen erlauben.");
    expect(screen.getByRole("button", { name: "Spracheingabe" })).toBeEnabled();
  });

  it("clears the message on the next tap", async () => {
    const { fake } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    act(() => fake.emitError("no-speech"));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("clears the error message when the composer becomes disabled (a message is being sent)", async () => {
    const { fake, view, ui } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    act(() => fake.emitError("no-speech"));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    view.rerender(ui(true));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("is disabled while transcribing", async () => {
    const { fake } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    act(() => fake.emitState("transcribing"));
    expect(screen.getByRole("button", { name: "Wird erkannt…" })).toBeDisabled();
  });

  it("cancels the session when disabled turns true and on unmount, delivering nothing afterwards", async () => {
    const { fake, onTranscript, view, ui } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    view.rerender(ui(true));
    expect(fake.cancels).toBe(1);
    // A late transcript after the cancel must not reach the draft.
    act(() => fake.emitTranscript("zu spät"));
    expect(onTranscript).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Spracheingabe" })).toBeDisabled();

    // Unmounting a running session cancels it too.
    view.rerender(ui(false));
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    expect(fake.started).toBe(2);
    view.unmount();
    expect(fake.cancels).toBe(2);
  });

  it("does not keep a session that ended synchronously inside start()", async () => {
    // A backend that fails immediately (e.g. no recorder API): error + idle fire BEFORE start returns.
    let started = 0;
    const input: VoiceInput = {
      isSupported: () => true,
      start(handlers: VoiceHandlers) {
        started += 1;
        handlers.onError("unavailable");
        handlers.onState("idle");
        return { stop: vi.fn(), cancel: vi.fn() };
      },
    };
    render(<MicButton voice={{ input, onTranscript: vi.fn() }} disabled={false} />);
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Spracheingabe gerade nicht verfügbar.");
    // The dead session must not linger: the next tap starts a fresh one instead of "stopping" it.
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    expect(started).toBe(2);
  });
});
