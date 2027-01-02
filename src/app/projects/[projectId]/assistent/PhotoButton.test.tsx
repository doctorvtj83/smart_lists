// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PhotoButton, PhotoThumbnail } from "./PhotoButton";

const slot = (over = {}) => ({ attached: null, error: null, onChoose: vi.fn(), onRemove: vi.fn(), ...over });

describe("PhotoButton", () => {
  it("offers 'Foto hinzufügen' with a plain image file input (camera AND library on iOS)", async () => {
    const props = slot();
    const { container } = render(<PhotoButton {...props} disabled={false} />);
    expect(screen.getByRole("button", { name: "Foto hinzufügen" })).toBeInTheDocument();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toHaveAttribute("accept", "image/*");
    // No `capture`: that would force the camera and hide the library on iOS (spec §8).
    expect(input).not.toHaveAttribute("capture");
    const file = new File(["x"], "a.jpg", { type: "image/jpeg" });
    await userEvent.upload(input, file);
    expect(props.onChoose).toHaveBeenCalledWith(file);
  });

  it("shows a removable thumbnail when a photo is attached", async () => {
    const props = slot({ attached: "data:image/jpeg;base64,AAAA" });
    render(<PhotoButton {...props} disabled={false} />);
    expect(screen.getByRole("img", { name: "Foto" })).toHaveAttribute("src", "data:image/jpeg;base64,AAAA");
    await userEvent.click(screen.getByRole("button", { name: "Foto entfernen" }));
    expect(props.onRemove).toHaveBeenCalledTimes(1);
  });

  it("shows an error as an alert", () => {
    render(<PhotoButton {...slot({ error: "Foto ist zu groß" })} disabled={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Foto ist zu groß");
  });

  it("disables the button while a request is in flight", () => {
    render(<PhotoButton {...slot()} disabled />);
    expect(screen.getByRole("button", { name: "Foto hinzufügen" })).toBeDisabled();
  });

  // The touch-target pin: a control that is 44px by its own size is not in touch-targets.test.ts.
  it("is a 44px control", () => {
    const css = readFileSync(join(__dirname, "PhotoButton.module.css"), "utf8");
    const rule = css.match(/\.button\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("width: 44px");
    expect(rule).toContain("height: 44px");
  });
});

describe("PhotoThumbnail", () => {
  it("renders the in-flight thumbnail", () => {
    render(<PhotoThumbnail src="data:image/jpeg;base64,AAAA" />);
    expect(screen.getByRole("img", { name: "Foto" })).toBeInTheDocument();
  });
});
