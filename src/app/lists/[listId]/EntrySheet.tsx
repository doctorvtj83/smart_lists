"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Sheet } from "@/components/ui/Sheet";
import { TextField } from "@/components/ui/TextField";
import { formatGermanNumber } from "@/lib/format/date";
import { parseGermanDecimal } from "@/lib/format/quantity";
import { convertQuantity, sameScaleGroup } from "@/lib/units/scale";
import type { ListEntry } from "./EntryRow";
import styles from "./EntrySheet.module.css";

/**
 * The fields the user actually changed. A key that is ABSENT means "do not touch
 * this field"; a key set to null means "clear it". That distinction is the whole
 * point of the type — see the comment on `collectChanges`.
 */
export interface EntryChanges {
  quantity?: number | null;
  unit?: string | null;
  category?: string | null;
}

type EntrySheetProps = {
  /** The entry being edited. The sheet is only rendered when there is one. */
  entry: ListEntry;
  /** Every category the project knows, for the chip row. */
  categories: string[];
  /** German error from the last save attempt, e.g. an invalid quantity. */
  error: string | null;
  onClose: () => void;
  onSave: (changes: EntryChanges) => void;
  onDelete: () => void;
};

/**
 * The entry detail bottom sheet (handoff §10) — where Menge, Einheit and
 * Kategorie live now that the list screen has no add form.
 *
 * IMPORTANT for the caller: this component seeds its draft state from `entry`
 * once. Render it with `key={entry.id}` so switching entries remounts it — that
 * is the React idiom for "derive state from props on identity change", and it is
 * far more robust than syncing with an effect.
 */
export function EntrySheet({ entry, categories, error, onClose, onSave, onDelete }: EntrySheetProps) {
  // Drafts are strings, because that is what a text input holds. Converting only
  // on save keeps "1," mid-typing from being interpreted as a number.
  const [quantity, setQuantity] = useState(
    entry.quantity === null ? "" : formatGermanNumber(entry.quantity),
  );
  const [unit, setUnit] = useState(entry.unit ?? "");
  /**
   * Has the user typed into EINHEIT since MENGE was last empty? (Slice 22a, spec Q7)
   *
   * Why it exists: the catalog default is pre-filled only into an EINHEIT the user has not
   * touched — otherwise typing the first digit of MENGE could overwrite a unit they chose. It is
   * reset whenever MENGE is cleared, because clearing MENGE also clears EINHEIT: after that there
   * is no user choice left to protect, and a retyped MENGE pre-fills again (Review Focus 2).
   */
  const [unitTouched, setUnitTouched] = useState(false);
  /**
   * The unit that clearing MENGE took away, kept for the rest of this sheet session.
   *
   * Why it exists (final review of Slice 22a): the iPhone way to change „2 Becher" to „3" is to
   * backspace the 2 and type the 3. That passes through an EMPTY MENGE, which clears EINHEIT (Q7).
   * Without this memory the retyped number would pre-fill the catalog default and „Becher" would be
   * lost silently on save. So a retype restores the cleared unit first; the catalog default is only
   * the fallback for an entry that never had one. EINHEIT still shows empty and disabled while
   * MENGE is empty, so the sheet never displays a unit without an amount.
   */
  const [clearedUnit, setClearedUnit] = useState("");
  const [category, setCategory] = useState(entry.category ?? "");

  /**
   * The conversion ANCHOR: the last quantity the user actually committed (initial
   * value or a typed MENGE) together with the unit it was expressed in.
   *
   * Why it exists: EINHEIT is free text, so typing "mm" passes through the valid
   * intermediate unit "m" on the way. If each keystroke converted the *currently
   * displayed* MENGE, the conversions would chain (mm → m → mm) and every step
   * would apply `round3`, compounding rounding error and corrupting the number
   * (0,5 mm → 0,001 m → 1 mm). Converting always from the anchor means any unit
   * the user lands on yields exactly one conversion of the original quantity, and
   * returning to the anchor's unit restores the original text untouched.
   *
   * Only a typed MENGE re-anchors it; EINHEIT edits never do (spec §4).
   */
  const [anchor, setAnchor] = useState({
    quantity: entry.quantity === null ? "" : formatGermanNumber(entry.quantity),
    unit: entry.unit ?? "",
  });

  /**
   * MENGE edit: store the draft AND re-anchor. The user's typed number becomes the
   * new source of truth, expressed in whatever unit is currently in the EINHEIT field.
   */
  const changeQuantity = (text: string) => {
    setQuantity(text);

    // Slice 22a (spec Q7) — EINHEIT FOLLOWS MENGE.
    // 1. An emptied MENGE takes the unit with it: a unit without an amount is not stored anyway
    //    (update_item clears it, Q4), so the sheet shows what will be saved. The flag resets so a
    //    retyped MENGE pre-fills again.
    if (text.trim() === "") {
      // Remember what is being cleared — but never overwrite a remembered unit with "" when MENGE
      // is emptied a second time in a row (e.g. a select-all + delete after a backspace).
      if (unit !== "") setClearedUnit(unit);
      setUnit("");
      setUnitTouched(false);
      setAnchor({ quantity: text, unit: "" });
      return;
    }
    // 2. The step from „no amount" to „an amount" pre-fills a unit — the one a clear took away, else
    //    the article's catalog default (the same unit an add of „250 Butter" would have inherited)
    //    — into an empty, untouched EINHEIT. The anchor takes the pre-filled unit too, so a
    //    following EINHEIT edit converts from it (U9, Review Focus 1). Editing an existing number
    //    never pre-fills: an entry that deliberately has a number but no unit („3 Zitronen") stays
    //    that way. A unit that clearing MENGE took away comes back first (see clearedUnit).
    const refill = clearedUnit !== "" ? clearedUnit : entry.defaultUnit;
    if (quantity.trim() === "" && unit === "" && !unitTouched && refill !== null) {
      setUnit(refill);
      setAnchor({ quantity: text, unit: refill });
      return;
    }
    // 3. Otherwise unchanged: the typed number re-anchors in the current unit.
    setAnchor({ quantity: text, unit });
  };

  /**
   * EINHEIT edit: store the draft, then derive MENGE from the anchor.
   *
   * - Anchor quantity a finite number > 0, same scale group, conversion non-null
   *   → show the converted quantity in German format.
   * - Anything else (empty/invalid MENGE, half-typed or other-group unit, a
   *   conversion that rounds to zero) → show the anchor text verbatim, so the
   *   quantity snaps back instead of keeping a stale intermediate conversion.
   *
   * `collectChanges` is untouched: it still diffs quantity and unit separately,
   * so a round trip back to the original unit yields no quantity change.
   */
  const changeUnit = (newUnit: string) => {
    setUnit(newUnit);
    // The user made a choice; a later MENGE keystroke must not overwrite it with the default.
    setUnitTouched(true);
    const anchorValue = parseGermanDecimal(anchor.quantity);
    if (
      anchorValue !== null &&
      Number.isFinite(anchorValue) &&
      anchorValue > 0 &&
      sameScaleGroup(anchor.unit, newUnit)
    ) {
      const converted = convertQuantity(anchorValue, anchor.unit, newUnit);
      if (converted !== null) {
        setQuantity(formatGermanNumber(converted));
        return;
      }
    }
    setQuantity(anchor.quantity);
  };

  /**
   * Diffs the drafts against the entry and returns ONLY what changed.
   *
   * Why not just send all three: each field becomes its own `update_item`
   * operation, and the merge rule is per-field last-writer-wins. Sending an
   * untouched field would overwrite whatever another member changed on it while
   * this sheet was open — the exact conflict the field-granular operation model
   * exists to avoid (MVP design §4.5).
   */
  const collectChanges = (): EntryChanges => {
    const changes: EntryChanges = {};

    // NaN never equals the stored value, so invalid text is always "changed" and
    // travels to the server, which answers with the German validation message.
    const nextQuantity = parseGermanDecimal(quantity);
    if (!Object.is(nextQuantity, entry.quantity)) changes.quantity = nextQuantity;

    // Empty input means "clear", which is null on the column — never "".
    const nextUnit = unit.trim() || null;
    if (nextUnit !== entry.unit) changes.unit = nextUnit;

    const nextCategory = category.trim() || null;
    if (nextCategory !== entry.category) changes.category = nextCategory;

    return changes;
  };

  // Tapping the selected chip clears the category — the prototype's toggle
  // behaviour, and the only way to un-categorize an entry from the sheet.
  const pickCategory = (name: string) => {
    setCategory((current) => (current.trim() === name ? "" : name));
  };

  return (
    <Sheet open onClose={onClose} title={entry.name}>
      <div className={styles.fields}>
        <div className={styles.quantityField}>
          <TextField
            label="Menge"
            aria-label="Menge"
            placeholder="1,5"
            // Brings up the numeric keypad on iPhone; the comma still arrives as text.
            inputMode="decimal"
            fieldSize="sm"
            value={quantity}
            error={error}
            onChange={(event) => changeQuantity(event.target.value)}
          />
        </div>
        <div className={styles.unitField}>
          <TextField
            label="Einheit"
            aria-label="Einheit"
            placeholder="l"
            fieldSize="sm"
            value={unit}
            // Slice 22a (spec Q7): no unit without an amount. Disabled rather than hidden, so the
            // three-field layout of the handoff stays put while MENGE is empty.
            disabled={quantity.trim() === ""}
            onChange={(event) => changeUnit(event.target.value)}
          />
        </div>
        <div className={styles.categoryField}>
          <TextField
            label="Kategorie"
            aria-label="Kategorie"
            placeholder="Ohne Kategorie"
            fieldSize="sm"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          />
        </div>
      </div>

      {/* No chips at all in a young project: an empty row would just be a gap. */}
      {categories.length > 0 && (
        <div className={styles.chips}>
          {categories.map((name) => (
            <Chip
              key={name}
              tone="neutral"
              selected={category.trim() === name}
              onClick={() => pickCategory(name)}
            >
              {name}
            </Chip>
          ))}
        </div>
      )}

      {/* Naming the flow-back is a deliberate design choice: the user is editing
          shared project memory, not just this one entry. */}
      <p className={styles.hint}>
        Kategorie und Einheit werden als neuer Standard im Katalog gemerkt.
      </p>

      <div className={styles.actions}>
        <Button fullWidth onClick={() => onSave(collectChanges())}>
          Fertig
        </Button>
        {/* No second confirmation: the sheet IS the deliberate surface, and this
            is the accessible counterpart of the swipe gesture. */}
        <Button variant="danger" onClick={onDelete}>
          Eintrag löschen
        </Button>
      </div>
    </Sheet>
  );
}
