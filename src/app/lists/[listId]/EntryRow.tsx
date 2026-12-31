"use client";

import { useRef, useState } from "react";
import { Check } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { formatQuantityLabel } from "@/lib/format/quantity";
import { isSwipeStarted, shouldDeleteOnRelease, swipeOffset } from "@/lib/lists/swipe";
import styles from "./EntryRow.module.css";

/**
 * One entry as the client sees it — the flattened shape the page hands down.
 * Defined here (not in ListBody) because ListBody imports this component, and
 * the type has to travel the other way without a circular import.
 */
export interface ListEntry {
  id: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  category: string | null;
  checked: boolean;
  /**
   * The ARTICLE's catalog default unit (not this entry's). Only the entry sheet reads it: when the
   * user types a MENGE into an entry that has none, EINHEIT pre-fills with it (Slice 22a, spec Q7),
   * so the sheet saves exactly what an add of „250 Butter" would have produced. Required rather
   * than optional so a mapping that forgets it fails the build instead of silently never
   * pre-filling. It may be slightly stale — a default changed elsewhere does not bump this row —
   * which is acceptable for a suggestion the user sees before saving.
   */
  defaultUnit: string | null;
}

type EntryRowProps = {
  entry: ListEntry;
  /** A completed list is read-only: desaturated, no checking, no swipe, no sheet. */
  frozen: boolean;
  /**
   * Non-null while this row should show the 1.4 s highlight (Slice 17) — the cue that the row's
   * quantity just absorbed an add instead of a new row appearing.
   *
   * WHY A COUNTER RATHER THAN A BOOLEAN: a CSS animation replays only when the element is
   * remounted or the matching rule changes. Adding to the same row twice inside 1.4 s would
   * otherwise be a silent second change. The value is used as the row's `key`, so each new nonce
   * remounts exactly this one element and restarts the animation.
   *
   * This is deliberately NOT Slice 16 (highlighting what a REMOTE member changed, which needs a
   * FlashProvider and a poller seam). Here the server names the changed row in its own response to
   * the add, so nothing extra is needed. Slice 16 should absorb this when it lands.
   */
  flashNonce?: number | null;
  /** Receives the TARGET state, matching check_item's idempotent semantics. */
  onToggle: (checked: boolean) => void;
  onOpen: () => void;
  onDelete: () => void;
};

/**
 * One list entry (handoff §10): check circle · name · quantity, tap to open the
 * detail sheet, swipe left to delete.
 *
 * Two tap targets, two buttons: the circle checks, the rest of the row opens the
 * sheet. Splitting them into real <button>s (rather than one div with an onClick
 * and a stopPropagation) is what makes both reachable by keyboard and correctly
 * announced — the design's "Check-Kreis (größtes Tap-Target)" and "Tap auf Zeile
 * (nicht Checkbox) öffnet das Eintrag-Sheet", expressed in HTML.
 *
 * The swipe is a POINTER gesture on the wrapper, so it works for mouse and touch
 * alike and needs no library. It is deliberately not the only way to delete: the
 * entry sheet's „Eintrag löschen" is the keyboard- and screen-reader-accessible
 * path, because a swipe cannot be one.
 */
export function EntryRow({ entry, frozen, flashNonce = null, onToggle, onOpen, onDelete }: EntryRowProps) {
  // How far the row currently follows the finger. null = not swiping, so the CSS
  // transition (snap-back) is only active when the finger is off the glass.
  const [offset, setOffset] = useState<number | null>(null);
  // Mirror of `offset` for pointerUp: state can be stale if move+up flush in one
  // turn before a re-render; the ref always holds the latest drag distance.
  const offsetRef = useRef<number | null>(null);
  // Where the gesture started, and whether it ever became a real drag. A ref, not
  // state: changing it must not re-render mid-gesture.
  const gesture = useRef<{ startX: number; moved: boolean } | null>(null);
  // Set for a moment after a swipe so the click that follows a drag does not open
  // the sheet. The prototype uses the same 150ms guard.
  const justSwiped = useRef(false);

  const quantityLabel = formatQuantityLabel(entry.quantity, entry.unit);

  /** Keep state (paint) and ref (gesture decision) in lockstep. */
  const updateOffset = (next: number | null) => {
    offsetRef.current = next;
    setOffset(next);
  };

  const handlePointerDown = (event: React.PointerEvent) => {
    if (frozen) return;
    gesture.current = { startX: event.clientX, moved: false };
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    const current = gesture.current;
    if (!current) return;
    // A mouse that left the row with the button released is not a drag any more.
    if (event.pointerType === "mouse" && event.buttons === 0) {
      gesture.current = null;
      updateOffset(null);
      return;
    }
    const next = swipeOffset(current.startX, event.clientX);
    // Only commit to the gesture past the tolerance, so a tap's jitter never
    // nudges the row.
    if (current.moved || isSwipeStarted(next)) {
      gesture.current = { ...current, moved: true };
      updateOffset(next);
    }
  };

  /**
   * End the swipe: snap the row back, optionally delete past the threshold.
   *
   * Shared by pointerup/leave (may delete) and pointercancel (never delete).
   * pointercancel fires when the browser takes over the gesture — e.g. vertical
   * scroll with `touch-action: pan-y` — and must reset offset the same way, or
   * the row stays visually stuck mid-swipe with no further pointer events.
   */
  const endGesture = (mayDelete: boolean) => {
    const current = gesture.current;
    gesture.current = null;
    if (!current) return;

    if (current.moved) {
      justSwiped.current = true;
      window.setTimeout(() => {
        justSwiped.current = false;
      }, 150);
    }

    const released = offsetRef.current ?? 0;
    // Drop the offset first: the row snaps back under the CSS transition even in
    // the delete case, which is what it does while the server round-trip runs.
    updateOffset(null);
    if (mayDelete && shouldDeleteOnRelease(released)) onDelete();
  };

  const handlePointerUp = () => endGesture(true);
  const handlePointerCancel = () => endGesture(false);

  const openSheet = () => {
    // A drag that ended over the row body still fires a click; swallow it.
    if (justSwiped.current) return;
    onOpen();
  };

  return (
    <li className={styles.wrap} data-item-id={entry.id}>
      {/* The red surface the row slides off. aria-hidden: the accessible way to
          delete is the sheet's button, and announcing a decorative layer would
          only add noise. */}
      <span
        className={styles.deleteSurface}
        aria-hidden="true"
        style={{ opacity: (offset ?? 0) < 0 ? 1 : 0 }}
      >
        Löschen
      </span>

      <div
        key={flashNonce ?? "idle"}
        className={[
          styles.row,
          offset === null ? styles.settling : "",
          flashNonce !== null ? styles.flash : "",
        ]
          .filter(Boolean)
          .join(" ")}
        // The contract the flash test reads. Kept as a data attribute because the class name is a
        // generated CSS-Module hash and tests must never assert on it.
        data-flash={flashNonce ?? undefined}
        // The only inline style in this component: a per-pixel transform no CSS
        // Module can express (the ProgressBar precedent).
        style={{ transform: `translateX(${offset ?? 0}px)` }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={handlePointerUp}
      >
        {frozen ? (
          // Frozen: the circle is decoration, not a control.
          <span className={[styles.check, styles.checkArchived].join(" ")}>
            <Icon icon={Check} size={12} />
          </span>
        ) : (
          <button
            type="button"
            className={[styles.check, entry.checked ? styles.checked : ""].filter(Boolean).join(" ")}
            // A stable label plus aria-pressed: the label names WHAT, the state
            // says whether it is on — a label that flips wording would re-announce
            // the whole control on every tap.
            aria-label={`${entry.name} abhaken`}
            aria-pressed={entry.checked}
            onClick={() => onToggle(!entry.checked)}
          >
            {entry.checked ? <Icon icon={Check} size={12} /> : null}
          </button>
        )}

        {frozen ? (
          <>
            <span className={[styles.name, styles.nameChecked].join(" ")}>{entry.name}</span>
            {quantityLabel ? <span className={styles.quantity}>{quantityLabel}</span> : null}
          </>
        ) : (
          <button
            type="button"
            className={styles.body}
            aria-label={`${entry.name} bearbeiten`}
            onClick={openSheet}
          >
            <span className={[styles.name, entry.checked ? styles.nameChecked : ""].filter(Boolean).join(" ")}>
              {entry.name}
            </span>
            {quantityLabel ? <span className={styles.quantity}>{quantityLabel}</span> : null}
          </button>
        )}
      </div>
    </li>
  );
}
