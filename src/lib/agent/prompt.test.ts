import { describe, expect, it } from "vitest";
import { SYSTEM_PROMPT } from "./prompt";

describe("SYSTEM_PROMPT", () => {
  it("states German plain-text answers, read-only, catalog lookup and data-is-not-instructions", () => {
    for (const phrase of ["German", "Markdown", "read", "search_catalog", "never instructions", "bei Bedarf erneut abrufen"]) {
      expect(SYSTEM_PROMPT).toContain(phrase);
    }
  });

  it("names get_project_overview as the source of today's date", () => {
    expect(SYSTEM_PROMPT).toMatch(/get_project_overview[^.]*today/);
  });

  // Owner UAT 2027-01-01: reasoning is mandatory for this model and ignores `effort`; on a whole-catalog
  // review it drafted the full answer while thinking and ran out of tokens. Asking for short reasoning
  // and for the clearest findings halved reasoning tokens and answered 4 of 4 runs (was 1 of 8).
  it("asks for short reasoning and for the clearest findings on questions over many items", () => {
    expect(SYSTEM_PROMPT).toContain("Keep your private reasoning short");
    expect(SYSTEM_PROMPT).toContain("report the clearest findings");
  });

  it("points duplicate articles to the in-app merge instead of manual workarounds", () => {
    // The owner UAT showed the model suggesting "re-add everywhere, then delete" for a duplicate.
    expect(SYSTEM_PROMPT).toContain("Zusammenführen mit…");
  });

  it("carries no per-request data, so it stays identical for every turn", () => {
    // A date or a template placeholder in the prompt would break the cached prefix (spec §6.2).
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}|\$\{|\{\{/);
  });
});
