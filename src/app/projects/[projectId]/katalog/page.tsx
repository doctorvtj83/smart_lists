import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/http/errors";
import { requireMembership } from "@/lib/projects/guard";
import {
  createCatalogArticle,
  deleteCatalogArticle,
  listCatalog,
  updateCatalogArticle,
} from "@/lib/catalog/manage";
import { mergeCatalogArticles } from "@/lib/catalog/mergeArticles";
import { addArticleToList } from "@/lib/catalog/addToList";
import {
  addToListErrorResult,
  addToListSuccessResult,
  favoriteErrorResult,
} from "@/lib/catalog/actionResults";
import { setFavorite } from "@/lib/favorites/favorites";
import { listActiveListSummaries } from "@/lib/lists/summaries";
import { formatArticleCount } from "@/lib/format/plural";
import { DrawerTrigger } from "@/components/nav/DrawerTrigger";
import { PageHeader } from "@/components/ui/PageHeader";
import { recipeLabels } from "@/lib/recipes/labels";
import { CatalogBrowser } from "./CatalogBrowser";
import {
  CATALOG_FORM_IDLE,
  type AddToListResult,
  type CatalogFormState,
  type FavoriteActionResult,
} from "./formState";
import styles from "./page.module.css";

// Next.js 16: dynamic route params are a Promise in server components.
type Props = { params: Promise<{ projectId: string }> };

/**
 * Turns a thrown domain error into the inline form state the screen renders.
 *
 * Only ApiError carries user-facing German copy. Anything else is a real bug and
 * is re-thrown on purpose: a crash disguised as a validation message next to a
 * text field is the worst of both worlds.
 */
function toFormState(error: unknown, articleId: string | null): CatalogFormState {
  if (error instanceof ApiError) {
    return { error: error.message, ok: false, createdId: null, articleId };
  }
  throw error;
}

/**
 * The Katalog screen (handoff § 8) — the project's memory, made visible.
 *
 * Server Component: it reads the session and calls the domain layer directly, no
 * HTTP round-trip (the pattern from every other screen in this app). This slice
 * ships NO REST endpoints for catalog management: the catalog screen is never
 * polled and never merged offline, so the reason lists have an operations API
 * does not apply. src/lib/catalog/manage.ts stays the seam if one is ever needed.
 */
export default async function CatalogPage({ params }: Props) {
  const { projectId } = await params;
  const session = await auth();
  // proxy.ts guarantees a session on this route, so user.id is safe.
  const userId = session!.user.id;

  // A non-member must not learn that this project exists — same redirect as the
  // project detail page rather than an error screen.
  try {
    await requireMembership(prisma, projectId, userId);
  } catch {
    redirect("/projects");
  }

  // openLists feeds the „zur Liste hinzufügen" sheet: only active lists can take an article.
  const [articles, openLists] = await Promise.all([
    listCatalog(prisma, projectId),
    listActiveListSummaries(prisma, projectId),
  ]);
  // The delete guard's reason line names the feature the way this project names it, so the screen
  // needs the labels even when recipes are switched off — a disabled feature's recipes still block.
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { recipeLabelSingular: true, recipeLabelPlural: true },
  });

  // --- Server Actions ---------------------------------------------------------
  // Both re-derive identity and re-check membership: a Server Action is an
  // individually addressable POST endpoint, so a crafted request could reach it
  // without ever rendering this page. Catalog upkeep is member-level (MVP design
  // § 6), so requireMembership — not requireOwner — is the right guard.
  // Both RETURN their error instead of throwing, because useActionState is what
  // puts the message inline on the field that caused it.

  async function createArticleAction(
    _prev: CatalogFormState,
    formData: FormData,
  ): Promise<CatalogFormState> {
    "use server";
    const s = await auth();
    await requireMembership(prisma, projectId, s!.user.id);

    const name = String(formData.get("name") ?? "").trim();
    // Empty submission: silent no-op, the convention every other form here uses.
    if (!name) return CATALOG_FORM_IDLE;

    try {
      const created = await createCatalogArticle(prisma, { projectId, name });
      revalidatePath(`/projects/${projectId}/katalog`);
      // createdId is what makes the browser open the new article's panel.
      return { error: null, ok: true, createdId: created.id, articleId: created.id };
    } catch (error) {
      return toFormState(error, null);
    }
  }

  async function editArticleAction(
    _prev: CatalogFormState,
    formData: FormData,
  ): Promise<CatalogFormState> {
    "use server";
    const s = await auth();
    await requireMembership(prisma, projectId, s!.user.id);

    const catalogItemId = String(formData.get("catalogItemId") ?? "");
    if (!catalogItemId) return CATALOG_FORM_IDLE;

    try {
      // One action, three intents — the submit button's name/value (or the hand-built
      // FormData of a confirmation sheet) decides. All hit the same article, so they share
      // the guard and the result shape.
      const intent = formData.get("intent");
      if (intent === "delete") {
        await deleteCatalogArticle(prisma, { projectId, catalogItemId });
      } else if (intent === "merge") {
        // Slice 22: members may merge (same right as delete), so the requireMembership above is
        // the right guard. The catalogItemId is the DUPLICATE (it disappears); intoId survives.
        // mergeCatalogArticles re-validates both ids against the project.
        await mergeCatalogArticles(prisma, {
          projectId,
          fromId: catalogItemId,
          intoId: String(formData.get("intoId") ?? ""),
        });
      } else {
        await updateCatalogArticle(prisma, {
          projectId,
          catalogItemId,
          name: String(formData.get("name") ?? ""),
          // Empty strings are meaningful here: they CLEAR the default (see
          // updateCatalogArticle), which is why they are not filtered out.
          category: String(formData.get("category") ?? ""),
          unit: String(formData.get("unit") ?? ""),
        });
      }
      revalidatePath(`/projects/${projectId}/katalog`);
      return { error: null, ok: true, createdId: null, articleId: catalogItemId };
    } catch (error) {
      return toFormState(error, catalogItemId);
    }
  }

  /**
   * Star tap: marks/unmarks a catalog article as project favorite. Called directly (not via
   * useActionState) because the star has no form; it returns its error instead of throwing so
   * the browser can show it and roll back its optimistic star. Same guard as the actions above.
   */
  async function setFavoriteAction(
    catalogItemId: string,
    favorite: boolean,
  ): Promise<FavoriteActionResult> {
    "use server";
    const s = await auth();
    await requireMembership(prisma, projectId, s!.user.id);
    try {
      await setFavorite(prisma, { projectId, catalogItemId, favorite });
    } catch (error) {
      return favoriteErrorResult(error);
    }
    // The Favoriten screen lists the same flag, so both screens must re-read.
    revalidatePath(`/projects/${projectId}/katalog`);
    revalidatePath(`/projects/${projectId}/favoriten`);
    return { ok: true };
  }

  /**
   * Adds a catalog article to an open list. `itemId` is client-generated (stable-UUID
   * principle) so a retried request stays idempotent. A vanished/completed list comes back as
   * listGone so the sheet can drop the row.
   */
  async function addToListAction(
    catalogItemId: string,
    listId: string,
    itemId: string,
  ): Promise<AddToListResult> {
    "use server";
    const s = await auth();
    await requireMembership(prisma, projectId, s!.user.id);
    let result: AddToListResult;
    try {
      const done = await addArticleToList(prisma, { projectId, catalogItemId, listId, itemId });
      result = addToListSuccessResult(listId, done);
    } catch (error) {
      // Revalidate on the error path too: after `listGone` the cached openLists still contains
      // the dead list and it would reappear when the sheet is reopened.
      revalidatePath(`/projects/${projectId}/katalog`);
      return addToListErrorResult(error);
    }
    revalidatePath(`/projects/${projectId}/katalog`);
    revalidatePath(`/lists/${listId}`);
    return result;
  }

  return (
    <>
      <PageHeader
        title="Katalog"
        // Slice 11: the ☰ drawer trigger replaces Slice 10's back link — the
        // project layout now supplies navigation on every project screen.
        leading={<DrawerTrigger />}
        trailing={<span className={styles.count}>{formatArticleCount(articles.length)}</span>}
      />
      <main className={styles.content}>
        <CatalogBrowser
          articles={articles}
          labels={recipeLabels(project!)}
          createAction={createArticleAction}
          editAction={editArticleAction}
          setFavoriteAction={setFavoriteAction}
          addToListAction={addToListAction}
          openLists={openLists}
          projectId={projectId}
        />
      </main>
    </>
  );
}
