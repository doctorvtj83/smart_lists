"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmSheet } from "@/components/ui/ConfirmSheet";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import type { CatalogArticle } from "@/lib/catalog/manage";
import { normalizeName } from "@/lib/catalog/normalize";
import { formatArticleDefaults, formatMergeEffect } from "@/lib/format/plural";
import type { RecipeLabels } from "@/lib/recipes/labels";
import styles from "./MergeArticleSheet.module.css";

type MergeArticleSheetProps = {
  open: boolean;
  onClose: () => void;
  /** The duplicate: the article the user opened. It disappears on confirm. */
  source: CatalogArticle;
  /** Possible survivors. Never contains `source` (the caller filters it out). */
  candidates: CatalogArticle[];
  /** Project-owned recipe wording for the effect line. */
  labels: RecipeLabels;
  /** Fires with the chosen survivor's id once the user confirmed. */
  onConfirm: (intoId: string) => void;
};

/**
 * „Zusammenführen mit…": a two-step sheet — pick the survivor, then confirm.
 *
 * Why two steps in one component: the merge is irreversible, so choosing a target must never be
 * the final act. The confirmation spells out what moves over (formatMergeEffect) so the user sees
 * the consequence before it happens.
 *
 * Why the wrapper/inner split: the picker's state (search text, chosen candidate) must start empty
 * every time the sheet opens. Rendering the inner component only while `open` means React remounts
 * it on each opening, which resets that state without a setState-in-effect (the React Compiler
 * lint forbids that).
 */
export function MergeArticleSheet(props: MergeArticleSheetProps) {
  if (!props.open) return null;
  return <MergeArticleSheetBody {...props} />;
}

/**
 * The sheet's actual content, mounted fresh on every opening (see MergeArticleSheet's note).
 *
 * What: renders step 1 (searchable candidate picker) until a candidate is chosen, then step 2 (the
 * danger confirmation). Why two steps here and not two components: they share one piece of state,
 * `chosen`, and swapping which sheet is shown from it avoids lifting that state or syncing it with
 * an effect.
 */
function MergeArticleSheetBody({
  onClose,
  source,
  candidates,
  labels,
  onConfirm,
}: MergeArticleSheetProps) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<CatalogArticle | null>(null);

  // Step 2: the confirmation for the chosen survivor.
  if (chosen) {
    const effect = formatMergeEffect(source, labels);
    // With nothing to move the clause is dropped rather than printed as an empty „; gehen…".
    const description = effect
      ? `„${source.name}“ verschwindet aus dem Katalog; ${effect} gehen auf „${chosen.name}“ über. Das lässt sich nicht rückgängig machen.`
      : `„${source.name}“ verschwindet aus dem Katalog. Das lässt sich nicht rückgängig machen.`;
    return (
      <ConfirmSheet
        open
        onClose={onClose}
        title={`In „${chosen.name}“ zusammenführen`}
        options={[
          {
            label: "Zusammenführen",
            description,
            tone: "danger",
            // ConfirmSheet does not close itself: fire the mutation, then drop the sheet.
            onSelect: () => {
              onConfirm(chosen.id);
              onClose();
            },
          },
        ]}
      />
    );
  }

  // Step 1: the picker. The same identity rule as the Katalog's own filter (normalizeName
  // substring), so „qua" finds „Quark" regardless of case.
  const needle = normalizeName(query);
  const visible = needle
    ? candidates.filter((candidate) => normalizeName(candidate.name).includes(needle))
    : candidates;

  return (
    <Sheet open onClose={onClose} title={`„${source.name}“ zusammenführen mit…`}>
      <div className={styles.search}>
        <Icon icon={Search} size={15} className={styles.searchIcon} />
        <input
          type="search"
          className={styles.searchInput}
          placeholder="Artikel suchen…"
          aria-label="Artikel suchen"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {visible.length === 0 ? (
        <p className={styles.noHits}>Keine Treffer für „{query.trim()}“.</p>
      ) : (
        <ul className={styles.candidates}>
          {visible.map((candidate) => (
            <li key={candidate.id}>
              <button type="button" className={styles.candidate} onClick={() => setChosen(candidate)}>
                <span className={styles.candidateName}>{candidate.name}</span>
                <span className={styles.candidateMeta}>
                  {formatArticleDefaults(candidate.defaultCategory, candidate.defaultUnit)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Button variant="text" className={styles.cancel} onClick={onClose}>
        Abbrechen
      </Button>
    </Sheet>
  );
}
