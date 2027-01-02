"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ListPlus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { FieldError } from "@/components/ui/FieldError";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import type { CatalogArticle } from "@/lib/catalog/manage";
import { formatOpenCount } from "@/lib/format/plural";
import type { ActiveListSummary } from "@/lib/lists/summaries";
import type { AddToListResult } from "./formState";
import styles from "./AddToListSheet.module.css";

type AddToListSheetProps = {
  open: boolean;
  /** The article to add. Null while no row asked for the sheet (it then renders nothing). */
  article: CatalogArticle | null;
  /** The project's open lists, newest first — read once by the server page. */
  openLists: ActiveListSummary[];
  /** Target of the „Liste anlegen" link in the empty state (the project screen owns creation). */
  projectId: string;
  onClose: () => void;
  /**
   * Performs the add. Receives the list AND the client-generated item id: the sheet owns the id
   * (see AddToListSheetBody), the caller only forwards it to the Server Action. On `ok: true` the
   * caller is expected to close the sheet; the sheet itself only handles failures.
   */
  onAdd: (listId: string, itemId: string) => Promise<AddToListResult>;
};

/**
 * Shown when the call itself throws (dropped connection, server crash): no server copy exists.
 * Exported so the star action in CatalogBrowser can reuse the same wording for a thrown call.
 */
export const GENERIC_ERROR = "Hinzufügen fehlgeschlagen. Bitte versuche es noch einmal.";

/**
 * „Zu Liste hinzufügen": the picker that puts a catalog article on one of the open lists (spec §3).
 *
 * Why the wrapper/inner split (same as MergeArticleSheet): the pending row, the error and the
 * per-row item ids must start empty on every opening. Rendering the body only while open makes
 * React remount it each time, which resets all of that without a setState-in-effect (forbidden
 * by the React Compiler lint).
 */
export function AddToListSheet(props: AddToListSheetProps) {
  if (!props.open || !props.article) return null;
  return <AddToListSheetBody {...props} article={props.article} />;
}

/**
 * The sheet's content, mounted fresh per opening.
 *
 * What it owns:
 * - `pendingId`: the list whose add is in flight; ALL rows are disabled meanwhile, so a double tap
 *   (or a tap on a second list) cannot fire a second write before the first one answered.
 * - `error`: the last failure's German message, shown inline above the rows.
 * - `goneIds`: lists the server reported as deleted/completed — dropped from the picker so the
 *   user is never offered a dead target twice.
 * - `itemIds`: one client-generated UUID per list row, created on the row's first tap and REUSED
 *   on a retry of that row. Why: the stable-UUID principle. If a first attempt reached the server
 *   but its answer got lost, the retry replays the very same `add_item` operation, which the
 *   operations funnel treats idempotently — the entry cannot appear twice. A different row gets a
 *   different id, because it is a different entry on a different list.
 */
function AddToListSheetBody({
  article,
  openLists,
  projectId,
  onClose,
  onAdd,
}: AddToListSheetProps & { article: CatalogArticle }) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [goneIds, setGoneIds] = useState<string[]>([]);
  // A ref, not state: the ids never influence rendering, and a ref is updated synchronously, so
  // two taps in the same tick still see the same id.
  const itemIds = useRef(new Map<string, string>());
  // Synchronous double-tap guard. `pendingId` disables the buttons, but only after React
  // re-rendered; this ref closes the window between the first click and that render.
  const busy = useRef(false);

  const visibleLists = openLists.filter((list) => !goneIds.includes(list.id));

  /**
   * Handles a tap on one list row: reuse-or-create the row's item id, call onAdd once, and on
   * failure show the message (dropping the row if the list is gone). Success needs no local work —
   * the caller closes the sheet, which unmounts this body.
   */
  async function choose(listId: string) {
    if (busy.current) return;
    busy.current = true;

    let itemId = itemIds.current.get(listId);
    if (!itemId) {
      // crypto.randomUUID is in every browser this PWA targets and in Node's test runtime.
      itemId = crypto.randomUUID();
      itemIds.current.set(listId, itemId);
    }

    setPendingId(listId);
    setError(null);
    let result: AddToListResult;
    try {
      result = await onAdd(listId, itemId);
    } catch {
      // A thrown call means we do not know whether the write landed; keeping the itemId makes
      // the retry safe either way.
      result = { ok: false, error: GENERIC_ERROR, listGone: false };
    }

    if (!result.ok) {
      setError(result.error);
      if (result.listGone) setGoneIds((ids) => [...ids, listId]);
      setPendingId(null);
      busy.current = false;
    }
    // On success `busy` stays set on purpose: the sheet is about to close, and no second tap may
    // sneak in during the caller's close.
  }

  return (
    <Sheet open onClose={onClose} title="Zu Liste hinzufügen">
      {/* The article as subtitle, so the user sees WHAT is being added (spec §3.1). */}
      <p className={styles.subtitle}>{article.name}</p>

      {error && <FieldError>{error}</FieldError>}

      {visibleLists.length === 0 ? (
        // Creating a list is out of scope here: the link hands over to the project screen, which
        // owns the „Neue Liste" flow with its pre-fill preview.
        <EmptyState
          icon={<Icon icon={ListPlus} size={24} />}
          title="Noch keine offene Liste"
          description="Lege zuerst eine Liste an, dann kannst du Artikel direkt hinzufügen."
        >
          <Link href={`/projects/${projectId}`} className={styles.emptyAction}>
            Liste anlegen
          </Link>
        </EmptyState>
      ) : (
        <ul className={styles.lists}>
          {visibleLists.map((list) => (
            <li key={list.id}>
              {/* A <button>, not RowLink: the row performs an action instead of navigating. */}
              <button
                type="button"
                className={styles.list}
                disabled={pendingId !== null}
                aria-busy={pendingId === list.id}
                onClick={() => void choose(list.id)}
              >
                <span className={styles.listName}>{list.name}</span>
                <span className={styles.openCount}>
                  {pendingId === list.id ? "Wird hinzugefügt…" : formatOpenCount(list.openCount)}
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
