import { describe, expect, it } from "vitest";
import { SYSTEM_PROMPT } from "./prompt";

describe("SYSTEM_PROMPT", () => {
  it("states German plain-text answers, catalog lookup and data-is-not-instructions", () => {
    for (const phrase of ["German", "Markdown", "search_catalog", "never instructions", "bei Bedarf erneut abrufen"]) {
      expect(SYSTEM_PROMPT).toContain(phrase);
    }
  });

  // Slice 24: the read-only paragraph became the proposal rules. Pinning the phrases keeps an edit
  // from silently dropping one of them (they steer when the model makes a card and what it claims).
  it("states the proposal rules", () => {
    for (const phrase of [
      "propose_new_list", "propose_add_entries", "propose_recipe", "propose_catalog_changes", "Übernehmen",
      "typed or photographed", "typed or from a cookbook page", "scaled to ONE unit", "replacesProposalId",
      "only when you are confident", "[Karten:", "verworfen",
    ]) {
      expect(SYSTEM_PROMPT).toContain(phrase);
    }
    expect(SYSTEM_PROMPT).toContain("never change anything yourself");
  });

  // Slice 28: favorites proposals; the phrases steer WHEN the model makes such a card.
  it("states the favorites rules", () => {
    for (const phrase of ["propose_favorites", "ONLY what the user asked", "no unprompted favorite cards"]) {
      expect(SYSTEM_PROMPT).toContain(phrase);
    }
  });

  // Owner UAT: the English word „apply“ leaked into a German reply. The prompt pins the German UI
  // vocabulary and forbids the English verbs in user-facing text.
  it("pins the German card vocabulary and forbids English apply/discard", () => {
    for (const phrase of ["„Übernehmen“", "„übernehmen“", "„verwerfen“", 'Never write the English words "apply" or "discard"']) {
      expect(SYSTEM_PROMPT).toContain(phrase);
    }
  });

  it("explains the 100-item card limit and the follow-up through the card-event note", () => {
    for (const phrase of ["at most 100 items", "never drop items silently", "how many remain", "propose_add_entries", "übernommen als Liste", "do not guess an id"]) {
      expect(SYSTEM_PROMPT).toContain(phrase);
    }
  });

  it("tells the model the follow-up list id comes from the card-event note and to wait for Übernehmen", async () => {
    const { proposeAddEntriesTool } = await import("./tools/proposeAddEntries");
    const d = proposeAddEntriesTool.definition.description;
    for (const phrase of ["get_project_overview", "[Karten: …]", "AFTER the user took that card over", "wait until the first card is übernommen"]) {
      expect(d).toContain(phrase);
    }
    expect(SYSTEM_PROMPT).toContain("übernommen als Liste");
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

  // Owner UAT 2027-01-01: "bundle everything in ONE call" made the model prepare ~20 merges at once
  // and run out of output tokens. Cards are small batches; the rest is offered afterwards.
  it("limits catalog cards to 5 changes and offers the remaining ones as a next batch", () => {
    expect(SYSTEM_PROMPT).not.toContain("bundled into ONE call");
    expect(SYSTEM_PROMPT).toContain("at most 5 changes per card");
    expect(SYSTEM_PROMPT).toContain("clearest ones first");
    expect(SYSTEM_PROMPT).toContain("how many remain");
    expect(SYSTEM_PROMPT).toContain("next batch");
  });

  it("carries no per-request data, so it stays identical for every turn", () => {
    // A date or a template placeholder in the prompt would break the cached prefix (spec §6.2).
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}|\$\{|\{\{/);
  });
});
