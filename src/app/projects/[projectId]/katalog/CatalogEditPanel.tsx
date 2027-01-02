"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ConfirmSheet } from "@/components/ui/ConfirmSheet";
import { TextField } from "@/components/ui/TextField";
import { Toggle } from "@/components/ui/Toggle";
import { MergeArticleSheet } from "./MergeArticleSheet";
import type { CatalogArticle } from "@/lib/catalog/manage";
import { formatUsedInLists, formatUsedInRecipes } from "@/lib/format/plural";
import type { RecipeLabels } from "@/lib/recipes/labels";
import styles from "./CatalogEditPanel.module.css";

type CatalogEditPanelProps = {
  article: CatalogArticle;
  /** Project-owned wording used when recipe usage is the delete blocker. */
  labels: RecipeLabels;
  /** German inline error from the last save attempt; sits on the NAME field. */
  error: string | null;
  /** The edit action's dispatch, owned by CatalogBrowser (useActionState). */
  formAction: (formData: FormData) => void;
  /** Fires the same action imperatively once the deletion is confirmed. */
  onConfirmDelete: () => void;
  /** Every OTHER article — the targets „Zusammenführen mit…" can offer. Empty hides the action. */
  mergeCandidates: CatalogArticle[];
  /** Fires the merge action once the user confirmed the chosen survivor. */
  onConfirmMerge: (intoId: string) => void;
  onCancel: () => void;
  /**
   * Slice 27: flips the article's favorite flag. Its own action, fired immediately — the panel's
   * save form never carries the flag, so renaming and starring cannot interfere (spec §2.1).
   * The caller (CatalogBrowser) computes the next value from its optimistic state.
   */
  onToggleFavorite: () => void;
};

/**
 * The inline edit panel that replaces a tapped catalog row (handoff § 8).
 *
 * Presentational on purpose: the only state it owns is whether the confirmation
 * sheet is open. The form's action and the delete callback are props, so the page
 * keeps ownership of the mutations (and of their membership re-checks) — the same
 * split Slice 14's RevokeSheet uses.
 *
 * The fields are UNCONTROLLED (defaultValue): the values are only read on submit,
 * and typing must not cost a re-render of the surrounding list. The panel is
 * mounted fresh whenever a different row opens, which is what re-seeds them.
 */
export function CatalogEditPanel({
  article,
  labels,
  error,
  formAction,
  onConfirmDelete,
  mergeCandidates,
  onConfirmMerge,
  onCancel,
  onToggleFavorite,
}: CatalogEditPanelProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  // The merge picker's visibility; the picker/confirmation steps are its own state.
  const [mergeOpen, setMergeOpen] = useState(false);

  // BOTH usages block deletion: a list, because the N-of-M suggestion statistic reads past lists
  // (Slice 10), and a recipe, because the cascade would quietly leave the recipe an article short.
  const deletable = article.usedInListCount === 0 && article.usedInRecipeCount === 0;

  return (
    // NOT the Card primitive: the design gives this panel an accent-tinted border
    // and its own shadow, and overriding Card's border across two CSS Modules
    // depends on stylesheet injection order, which Next.js does not guarantee.
    // The surface is therefore drawn here, deliberately and once.
    <div className={styles.panel}>
      {/* The „Favorit" row sits ABOVE (outside) the <form>: a switch is a type="button", so it
          would not submit anyway, but keeping it outside also guarantees it never lands in the
          FormData — the save action must not learn about favorites at all. */}
      <div className={styles.favoriteRow}>
        <span className={styles.favoriteLabel} aria-hidden="true">
          Favorit
        </span>
        <Toggle
          checked={article.isFavorite}
          // The Toggle hands over the next value, but the caller owns the flip (it reads the
          // optimistic state), so the value is deliberately ignored here.
          onChange={() => onToggleFavorite()}
          label="Favorit"
        />
      </div>
      <form action={formAction} className={styles.form}>
        {/* The action is a POST endpoint of its own — it must learn its target
            from the payload, never from component state. */}
        <input type="hidden" name="catalogItemId" value={article.id} />
        <TextField
          label="Name"
          name="name"
          defaultValue={article.name}
          error={error}
          fieldSize="sm"
        />
        <div className={styles.defaults}>
          <TextField
            label="Standard-Kategorie"
            name="category"
            defaultValue={article.defaultCategory ?? ""}
            fieldSize="sm"
          />
          <div className={styles.unitField}>
            <TextField
              label="Einheit"
              name="unit"
              defaultValue={article.defaultUnit ?? ""}
              fieldSize="sm"
            />
          </div>
        </div>
        <div className={styles.actions}>
          {/* name/value ride along in the FormData, which is how one action
              serves both intents without a second form. */}
          <Button type="submit" name="intent" value="save">
            Speichern
          </Button>
          <Button variant="text" onClick={onCancel}>
            Abbrechen
          </Button>
          <span className={styles.spacer} />
          {/* Offered even for an article in use: merging is exactly the way out for a duplicate
              that cannot be deleted. Absent (not disabled) when there is nobody to merge into,
              per the handoff's destructive-action rule. */}
          {mergeCandidates.length > 0 && (
            <Button variant="text" onClick={() => setMergeOpen(true)}>
              Zusammenführen mit…
            </Button>
          )}
          {deletable && (
            <Button variant="danger" onClick={() => setConfirmOpen(true)}>
              Löschen
            </Button>
          )}
        </div>
      </form>

      {/* Not disabled — absent, per the handoff's destructive-action pattern. The
          note takes the button's place so the absence is explained. */}
      {!deletable && (
        <p className={styles.note}>
          Löschen nicht möglich —{" "}
          {article.usedInListCount > 0
            ? formatUsedInLists(article.usedInListCount)
            : formatUsedInRecipes(article.usedInRecipeCount, labels)}
          .
        </p>
      )}

      {/* A favourite is not a usage, so the delete goes through — but it takes the
          favourite with it (FK cascade), and that must never be a surprise. */}
      {deletable && article.isFavorite && (
        <p className={styles.note}>
          Ist ein Favorit — wird beim Löschen auch aus den Favoriten entfernt.
        </p>
      )}

      <MergeArticleSheet
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        source={article}
        candidates={mergeCandidates}
        labels={labels}
        onConfirm={onConfirmMerge}
      />

      <ConfirmSheet
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={`Artikel löschen: ${article.name}`}
        options={[
          {
            label: "Artikel löschen",
            description: article.isFavorite
              ? "Der Artikel verschwindet aus dem Katalog und aus den Favoriten."
              : "Der Artikel verschwindet aus dem Katalog.",
            tone: "danger",
            // ConfirmSheet does not close itself on select — same Gallery pattern:
            // fire the mutation, then drop the sheet so it cannot stay open over
            // a panel that the parent is about to unmount on a successful delete.
            onSelect: () => {
              onConfirmDelete();
              setConfirmOpen(false);
            },
          },
        ]}
      />
    </div>
  );
}
