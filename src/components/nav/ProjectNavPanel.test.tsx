// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { usePathname } from "next/navigation";
import { ProjectNavPanel } from "./ProjectNavPanel";

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(),
}));

const noop = async () => {};

function renderPanel(overrides: Partial<Parameters<typeof ProjectNavPanel>[0]> = {}) {
  const props = {
    projectId: "p1",
    projectName: "Haushalt",
    projects: [
      { id: "p1", name: "Haushalt" },
      { id: "p2", name: "Camping" },
    ],
    activeListCount: 3,
    memberCount: 4,
    isAdmin: false,
    recipesEnabled: false,
    recipeLabelPlural: "Rezepte",
    isOwner: false,
    agentEnabled: false,
    signOutAction: noop,
    ...overrides,
  };
  return { ...render(<ProjectNavPanel {...props} />), props };
}

describe("ProjectNavPanel", () => {
  beforeEach(() => {
    vi.mocked(usePathname).mockReturnValue("/projects/p1");
  });

  it("links to all five project screens with their counts", () => {
    renderPanel();

    expect(screen.getByRole("link", { name: /Listen/ })).toHaveAttribute("href", "/projects/p1");
    expect(screen.getByRole("link", { name: /Archiv/ })).toHaveAttribute(
      "href",
      "/projects/p1/archiv",
    );
    expect(screen.getByRole("link", { name: /Favoriten/ })).toHaveAttribute(
      "href",
      "/projects/p1/favoriten",
    );
    expect(screen.getByRole("link", { name: /Katalog/ })).toHaveAttribute(
      "href",
      "/projects/p1/katalog",
    );
    expect(screen.getByRole("link", { name: /Mitglieder/ })).toHaveAttribute(
      "href",
      "/projects/p1/mitglieder",
    );
    // The two counts the design puts on the right of a nav row.
    expect(screen.getByRole("link", { name: /Listen/ })).toHaveTextContent("3");
    expect(screen.getByRole("link", { name: /Mitglieder/ })).toHaveTextContent("4");
  });

  // aria-current is how the "white pill" active state is exposed to assistive
  // tech — the class name itself is never asserted.
  it("marks the current screen, and only that one", () => {
    vi.mocked(usePathname).mockReturnValue("/projects/p1/katalog");
    renderPanel();

    expect(screen.getByRole("link", { name: /Katalog/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /Listen/ })).not.toHaveAttribute("aria-current");
  });

  it("treats the bare project path as Listen, not as a prefix of every screen", () => {
    vi.mocked(usePathname).mockReturnValue("/projects/p1");
    renderPanel();

    expect(screen.getByRole("link", { name: /Listen/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /Archiv/ })).not.toHaveAttribute("aria-current");
  });

  it("opens the project switcher and lists every project, ticking the active one", async () => {
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: /Projekt wechseln/ }));

    const camping = screen.getByRole("link", { name: /Camping/ });
    expect(camping).toHaveAttribute("href", "/projects/p2");
    // The ✓ is on the project you are already in.
    expect(screen.getByRole("link", { name: /Haushalt/ })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("link", { name: "Neues Projekt…" })).toHaveAttribute(
      "href",
      "/projects",
    );
  });

  // F2: opening the switcher was the only place a user inside a project could
  // reach a project list at all, and even that only pointed at /projects, never
  // at Home ("/") itself — a dead end for the "Weitermachen" card and Home's own
  // admin/sign-out row. The switcher gets an explicit Startseite entry.
  it("offers a way back to Home from inside the project switcher", async () => {
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: /Projekt wechseln/ }));

    expect(screen.getByRole("link", { name: "Startseite" })).toHaveAttribute("href", "/");
  });

  it("hides Verwaltung from non-admins and shows it to admins", () => {
    const { unmount } = renderPanel({ isAdmin: false });
    expect(screen.queryByRole("link", { name: "Verwaltung" })).not.toBeInTheDocument();
    unmount();

    renderPanel({ isAdmin: true });
    expect(screen.getByRole("link", { name: "Verwaltung" })).toHaveAttribute("href", "/admin");
  });

  it("hides the recipes entry when the feature is off", () => {
    renderPanel({ recipesEnabled: false });

    expect(screen.queryByRole("link", { name: "Rezepte" })).not.toBeInTheDocument();
  });

  it("shows the recipes entry under the project's own name when enabled", () => {
    renderPanel({ recipesEnabled: true, recipeLabelPlural: "Sets" });

    expect(screen.getByRole("link", { name: "Sets" })).toHaveAttribute(
      "href",
      "/projects/p1/rezepte",
    );
  });

  it("shows the settings entry only to the owner", () => {
    renderPanel({ isOwner: false });
    expect(screen.queryByRole("link", { name: "Einstellungen" })).not.toBeInTheDocument();

    renderPanel({ isOwner: true });
    expect(screen.getByRole("link", { name: "Einstellungen" })).toHaveAttribute(
      "href",
      "/projects/p1/einstellungen",
    );
  });

  // Slice 23: the assistant exists only when it is configured (spec §2.2, §8).
  it("shows „Assistent“ right below Katalog when the assistant is configured", () => {
    renderPanel({ agentEnabled: true });
    const labels = within(screen.getByRole("navigation")).getAllByRole("link").map((l) => l.textContent);
    expect(labels.indexOf("Assistent")).toBe(labels.indexOf("Katalog") + 1);
    expect(screen.getByRole("link", { name: /Assistent/ })).toHaveAttribute("href", "/projects/p1/assistent");
  });

  it("hides „Assistent“ when it is not configured", () => {
    renderPanel({ agentEnabled: false });
    expect(screen.queryByRole("link", { name: /Assistent/ })).toBeNull();
  });

  it("always offers Abmelden", () => {
    renderPanel();

    expect(screen.getByRole("button", { name: "Abmelden" })).toBeInTheDocument();
  });

  // Slice 23, decision A4: signing out discards the assistant's conversation on this device at once.
  it("discards stored assistant conversations on Abmelden", async () => {
    localStorage.setItem("smartlists.agent.v1.u1.p1", "{}");
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Abmelden" }));

    expect(localStorage.getItem("smartlists.agent.v1.u1.p1")).toBeNull();
  });

  // The mobile drawer must close behind a tapped link; the desktop sidebar passes
  // no callback and therefore stays put.
  it("reports a navigation so the drawer can close itself", async () => {
    const onNavigate = vi.fn();
    renderPanel({ onNavigate });

    await userEvent.click(screen.getByRole("link", { name: /Archiv/ }));

    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});
