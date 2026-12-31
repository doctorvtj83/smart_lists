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

  it("carries no per-request data, so it stays identical for every turn", () => {
    // A date or a template placeholder in the prompt would break the cached prefix (spec §6.2).
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}|\$\{|\{\{/);
  });
});
