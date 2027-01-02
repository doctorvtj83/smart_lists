"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import { InlineEdit } from "@/components/ui/InlineEdit";
import { Toggle } from "@/components/ui/Toggle";
import { formatGermanNumber } from "@/lib/format/date";
import {
  hasSomethingToApply,
  switchToSimilar,
  toggleLine,
  type CardState,
  type StoredCard,
} from "@/lib/agent/proposals/cardState";
import { cardTitle, describeCatalogChange } from "@/lib/agent/proposals/describe";
import type { Proposal, ProposalLine } from "@/lib/agent/proposals/types";
import styles from "./ProposalCard.module.css";

/** Props of the card. The card owns NO state: the chat keeps it (and persists it) per bubble. */
interface ProposalCardProps {
  card: StoredCard;
  /** Every local edit (toggle, „ähnlich"-switch, rename, discard) reports the next state here. */
  onChange: (next: CardState) => void;
  /** „Übernehmen": the parent performs the fetch, because it also owns the in-flight guard (Task 11). */
  onApply: () => void;
}

/** The small header above the card's content: the kind's label, or the whole title where no name follows. */
function headerText(p: Proposal): string {
  switch (p.kind) {
    case "new_list":
      return "Neue Liste";
    case "recipe":
      return p.label;
    default:
      // add_entries / catalog: the title already is the header and there is no editable name.
      return cardTitle(p);
  }
}

/**
 * The muted hint of a favorites line that needs no action (`note` only exists on `FavoriteLine`).
 * Why a helper: `renderLine` serves every kind, so the note is read through a narrowed cast (other kinds have none).
 */
function favoriteNote(line: ProposalLine): string | null {
  const note = (line as { note?: "already_favorite" | "not_favorite" | null }).note;
  if (note === "already_favorite") return "schon Favorit";
  if (note === "not_favorite") return "kein Favorit";
  return null;
}

/** „2 l" / „500 g" / „3" / „" — quantity and unit the way the list rows print them. */
function formatAmount(line: ProposalLine): string {
  if (line.quantity === null) return "";
  return line.unit ? `${formatGermanNumber(line.quantity)} ${line.unit}` : formatGermanNumber(line.quantity);
}

/**
 * A proposal the assistant made, rendered as a card the user can edit before confirming (spec §5.1).
 *
 * Why a card and not chat text: the assistant never writes (decision A2). Everything it suggests
 * lands here first; only „Übernehmen" sends an apply request. The card is a controlled component
 * (state in, `onChange` out) so that the chat can persist every edit with the bubble and survive a
 * reload.
 */
export function ProposalCard({ card, onChange, onApply }: ProposalCardProps) {
  const { proposal: p, state: s } = card;
  // Toggles and the switch only make sense while the card can still be applied. Every other status
  // is a record of what happened, so it renders read-only (no toggles, no buttons).
  const editable = s.status === "open";
  const dimmed = s.status === "discarded" || s.status === "replaced";

  /** One proposal line: toggle, name (or the switched article), amount, badge. */
  function renderLine(line: ProposalLine) {
    const off = s.disabled.includes(line.id);
    const switched = s.switched.includes(line.id) && line.badge.kind === "similar";
    // After the switch the line IS the similar article, so the badge has done its job and goes away.
    const shownName = switched && line.badge.kind === "similar" ? line.badge.name : line.name;
    const amount = formatAmount(line);
    return (
      <li key={line.id} className={styles.line} data-off={off ? "true" : undefined}>
        {editable ? (
          <span className={styles.lineToggle}>
            {/* The accessible name follows what the line NOW says (the switched-to article). */}
            <Toggle checked={!off} onChange={() => onChange(toggleLine(s, line.id))} label={shownName} />
          </span>
        ) : null}
        <span className={styles.lineText}>
          <span className={styles.lineName}>{shownName}</span>
          {amount ? <span className={styles.amount}>{amount}</span> : null}
        </span>
        {/* Favorites only: why the line starts switched off (spec §4.2). Muted, it is information, not an action. */}
        {favoriteNote(line) ? <span className={styles.note}>{favoriteNote(line)}</span> : null}
        {/* Badge logic (A9): existing articles show nothing, new ones „neu", near-misses a tap target. */}
        {switched || line.badge.kind === "existing" ? null : line.badge.kind === "new" ? (
          <Badge>neu</Badge>
        ) : editable ? (
          <button type="button" className={styles.similar} onClick={() => onChange(switchToSimilar(s, line.id))}>
            ähnlich: {line.badge.name}
          </button>
        ) : (
          <Badge>ähnlich: {line.badge.name}</Badge>
        )}
      </li>
    );
  }

  /** The body under the header, by kind. */
  function renderBody() {
    if (p.kind === "catalog") {
      const labels = { singular: p.recipeLabelSingular, plural: p.recipeLabelPlural };
      return (
        <ul className={styles.lines}>
          {p.changes.map((change) => {
            const off = s.disabled.includes(change.id);
            const text = describeCatalogChange(change, labels);
            return (
              <li key={change.id} className={styles.line} data-off={off ? "true" : undefined}>
                {editable ? (
                  <span className={styles.lineToggle}>
                    <Toggle checked={!off} onChange={() => onChange(toggleLine(s, change.id))} label={text} />
                  </span>
                ) : null}
                <span className={styles.lineText}>
                  <span className={styles.lineName}>{text}</span>
                </span>
              </li>
            );
          })}
        </ul>
      );
    }
    return (
      <>
        {/* new_list and recipe carry an editable name; add_entries' name is its list's, not ours to edit. */}
        {p.kind === "new_list" || p.kind === "recipe" ? (
          <div className={styles.name}>
            <InlineEdit
              value={s.name ?? p.name}
              label="Name"
              editable={editable}
              onSave={(next) => onChange({ ...s, name: next, error: null })}
              // A taken recipe name stays flagged until the user edits it (then `s.name` is set).
              error={p.kind === "recipe" && p.nameTaken && s.name === null ? "Name bereits vergeben" : null}
            />
          </div>
        ) : null}
        <ul className={styles.lines}>{p.lines.map(renderLine)}</ul>
        {p.kind === "new_list" && p.recipes.length > 0 ? (
          <ul className={styles.recipes}>
            {p.recipes.map((r) => (
              <li key={r.recipeId}>
                {r.name} ×{r.count}
              </li>
            ))}
          </ul>
        ) : null}
      </>
    );
  }

  return (
    <Card className={[styles.card, dimmed ? styles.dimmed : ""].filter(Boolean).join(" ")}>
      <div className={styles.header}>{headerText(p)}</div>
      {renderBody()}

      {/* Actions while the card can still be used; `applying` keeps them visible but inert. */}
      {editable || s.status === "applying" ? (
        <div className={styles.actions}>
          <Button
            className={styles.action}
            disabled={!editable || !hasSomethingToApply(p, s)}
            onClick={onApply}
          >
            Übernehmen
          </Button>
          <Button
            variant="text"
            className={styles.action}
            disabled={!editable}
            onClick={() => onChange({ ...s, status: "discarded", error: null })}
          >
            Verwerfen
          </Button>
        </div>
      ) : null}

      {s.status === "applying" ? <p role="status" className={styles.status}>wird übernommen…</p> : null}
      {s.status === "applied" ? (
        <p role="status" className={styles.status}>
          <span className={styles.done}>
            <Icon icon={Check} size={15} /> Übernommen
          </span>
          {s.result?.href && s.result.linkLabel ? (
            <Link href={s.result.href} className={styles.resultLink}>
              {s.result.linkLabel}
            </Link>
          ) : null}
        </p>
      ) : null}
      {s.status === "discarded" ? <p role="status" className={styles.status}>Verworfen</p> : null}
      {s.status === "replaced" ? <p role="status" className={styles.status}>ersetzt</p> : null}

      {/* The card stays usable after an error: the user can retry or adjust. */}
      {s.error ? (
        <p role="alert" className={styles.error}>
          {s.error}
        </p>
      ) : null}
    </Card>
  );
}
