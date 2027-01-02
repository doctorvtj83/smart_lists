import type { CatalogChange, Proposal } from "./types";

/**
 * Human-readable German texts for proposal cards (spec §5.1).
 *
 * Pure string functions, kept apart from the component so that (a) the exact copy is pinned by
 * unit tests and (b) the SAME title can be sent to the model as a card event (plan decision 2)
 * without importing React.
 */

/** German quotation marks („…“) — the project's convention for quoting names in UI copy. */
function quote(name: string): string {
  return `„${name}“`;
}

/**
 * The one-line title of a card: the header on screen AND the `title` of the card event the model is
 * told about on the next turn, so the model refers to a card by the words the user saw.
 */
export function cardTitle(p: Proposal): string {
  switch (p.kind) {
    case "new_list":
      return `Neue Liste ${quote(p.name)}`;
    case "add_entries":
      return `Einträge für ${p.listName}`;
    case "recipe":
      // `label` is the project's own word for a recipe („Rezept" / „Set").
      return `${p.label} ${quote(p.name)}`;
    case "catalog":
      return "Katalog-Änderungen";
    case "favorites":
      return p.action === "add" ? "Favoriten hinzufügen" : "Favoriten entfernen";
  }
}

/** „1 Liste" / „4 Listen" — a count with the matching German noun form. */
function count(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/**
 * The effect of ONE catalog change, shown on the card BEFORE the user confirms (A2) so that a
 * rename or merge is never a blind tap. Zero usage simply omits the suffix.
 *
 * @param labels the project's recipe wording („Rezept/Rezepte" or „Set/Sets"); it is
 *               project-specific, so it cannot be hard-coded here.
 */
export function describeCatalogChange(
  c: CatalogChange,
  labels: { singular: string; plural: string },
): string {
  switch (c.kind) {
    case "rename": {
      const usage: string[] = [];
      if (c.lists > 0) usage.push(count(c.lists, "Liste", "Listen"));
      if (c.recipes > 0) usage.push(count(c.recipes, labels.singular, labels.plural));
      // The leading „in" governs the whole enumeration („in 4 Listen, 1 Rezept").
      return usage.length > 0
        ? `${c.fromName} → ${c.newName} · in ${usage.join(", ")}`
        : `${c.fromName} → ${c.newName}`;
    }
    case "merge": {
      const usage: string[] = [];
      if (c.lists > 0) usage.push(count(c.lists, "Liste", "Listen"));
      if (c.recipes > 0) usage.push(count(c.recipes, labels.singular, labels.plural));
      // Merging a favorite matters to the user: it is the only non-count effect worth naming.
      if (c.favorite) usage.push("Favorit");
      const head = `${c.fromName} → in ${c.intoName} zusammenführen`;
      return usage.length > 0 ? `${head} · ${usage.join(", ")}` : head;
    }
    case "update_defaults": {
      const parts: string[] = [];
      // `undefined` = untouched, `null` = clear the default, string = set it.
      if (c.unit !== undefined) parts.push(c.unit === null ? "Einheit entfernt" : `Einheit ${c.unit}`);
      if (c.category !== undefined) {
        parts.push(c.category === null ? "Kategorie entfernt" : `Kategorie ${c.category}`);
      }
      return parts.length > 0 ? `${c.name}: ${parts.join(", ")}` : c.name;
    }
  }
}
