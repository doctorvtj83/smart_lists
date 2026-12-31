// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { agentStorageKey } from "@/lib/agent/history/deviceStore";
import { SignOutForm } from "./SignOutForm";

describe("SignOutForm", () => {
  it("clears stored conversations when submitted", async () => {
    localStorage.setItem(agentStorageKey("u1", "p1"), "{}");
    localStorage.setItem("unrelated", "keep");
    // jsdom does not run Server Actions; a plain async function stands in for the action prop.
    render(
      <SignOutForm action={async () => {}}>
        <button type="submit">Abmelden</button>
      </SignOutForm>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Abmelden" }));
    expect(localStorage.getItem(agentStorageKey("u1", "p1"))).toBeNull();
    expect(localStorage.getItem("unrelated")).toBe("keep");
  });
});
