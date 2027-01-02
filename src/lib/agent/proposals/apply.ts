import type { List, PrismaClient } from "@prisma/client";
import { getOrCreateCatalogItem, MAX_ITEM_NAME_LENGTH } from "@/lib/catalog/catalog";
import { setFavorite } from "@/lib/favorites/favorites";
import { mergeCatalogArticles } from "@/lib/catalog/mergeArticles";
import { updateCatalogArticle } from "@/lib/catalog/manage";
import { ApiError } from "@/lib/http/errors";
import { normalizeName } from "@/lib/catalog/normalize";
import { requireListAccess } from "@/lib/lists/access";
import { createList } from "@/lib/lists/lists";
import { applyOperation } from "@/lib/lists/operations";
import { requireMembership } from "@/lib/projects/guard";
import { applyRecipesToList } from "@/lib/recipes/apply";
import { recipeLabels, type RecipeLabels } from "@/lib/recipes/labels";
import { addRecipeItem, createRecipe } from "@/lib/recipes/recipes";
import { unitForQuantity } from "@/lib/units/requireQuantity";
import { MAX_APPLY_REQUEST_BYTES } from "../config";
import { parseApplyRequest } from "./parseApply";
import { loadCatalogIndex, resolveUnit, type CatalogIndex } from "./resolve";
import type { ApplyEntry, ApplyRequest, ApplyResult, CatalogChangeRequest } from "./types";

/**
 * The apply core: turns a CONFIRMED proposal card into real rows (spec §2.3, §5.2).
 *
 * Why it re-validates and re-resolves everything (A1): the body comes from the device. The apply
 * path is allowed to do no more than the user could do by hand, so every id is project-scoped
 * again, every name is looked up again, and every write goes through the existing domain functions
 * (the same ones the screens use) — never through Prisma directly, except for the compensating
 * deletes of rows THIS call created.
 *
 * Why there is no transaction (same reasoning as `applyRecipesToList`): the domain functions take a
 * PrismaClient, not a transaction client, and the ids are server-assigned at proposal time, so a
 * retry after a half-applied card replays the finished steps as no-ops (idempotency) and completes
 * the rest. The compensating delete only covers a list/recipe that this very call created.
 */

const LIST_NOT_FOUND = "Liste nicht gefunden";
const WRONG_PROJECT = "Vorschlag passt nicht zu diesem Projekt";
const NOTHING_TO_APPLY = "Nichts zu übernehmen";
const RECIPES_OFF = "Rezepte sind in diesem Projekt ausgeschaltet";

/** Who applies and where: both come from the session and the URL, never from the body. */
export interface ApplyContext {
  projectId: string;
  userId: string;
}

/** The project facts apply needs in one narrow read: the recipe switch and the recipe wording. */
async function loadRecipeSettings(
  db: PrismaClient,
  projectId: string,
): Promise<{ enabled: boolean; labels: RecipeLabels }> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { recipesEnabled: true, recipeLabelSingular: true, recipeLabelPlural: true },
  });
  if (!project) throw new ApiError(404, "Projekt nicht gefunden");
  return { enabled: project.recipesEnabled, labels: recipeLabels(project) };
}

/**
 * Adds confirmed entries to a list, one add_item after the other.
 *
 * Sequential on purpose: add_item derives the next sortIndex from the current maximum and may merge
 * into a row a previous add just wrote. The entry's item id is the server-assigned one from the
 * card, which makes a replay a no-op (add_item's replay rules, incl. the merge ledger).
 */
async function addEntries(
  db: PrismaClient,
  list: List,
  entries: ApplyEntry[],
  index: CatalogIndex,
): Promise<void> {
  const byId = new Map(index.all.map((article) => [article.id, article]));
  for (const entry of entries) {
    // Review Focus 2: the card's name can be stale. The article's CURRENT name wins when it still
    // exists; a deleted or foreign id silently falls back to the typed name (get-or-create).
    const current = entry.catalogItemId ? byId.get(entry.catalogItemId) : undefined;
    const quantity = entry.quantity;
    // Slice 22a: a unit only ever travels with a quantity (CHECK 23514), and it goes through the
    // vocabulary again so a tampered „Gramm“ is stored as „g“.
    const unit = unitForQuantity(quantity, resolveUnit(entry.unit, index));
    await applyOperation(db, list, {
      op: "add_item",
      itemId: entry.itemId,
      name: current ? current.name : entry.name,
      // `undefined` = „not supplied“ → inherit the catalog default, exactly like manual input.
      quantity: quantity ?? undefined,
      unit: unit ?? undefined,
      category: entry.category ?? undefined,
    });
  }
}

/** Applies a new_list card: list, then recipes, then entries. */
async function applyNewList(
  db: PrismaClient,
  ctx: ApplyContext,
  request: Extract<ApplyRequest, { kind: "new_list" }>,
): Promise<ApplyResult> {
  // No „nothing to apply“ check here, on purpose: only PROPOSING an empty list is refused (Task 5).
  // The user may have switched every line off, and an empty named list is a legal result.
  const settings = request.recipes.length > 0 ? await loadRecipeSettings(db, ctx.projectId) : null;
  // Before anything is written: recipes that cannot apply must not leave an empty list behind.
  if (settings && !settings.enabled) throw new ApiError(409, RECIPES_OFF);

  const existing = await db.list.findUnique({ where: { id: request.listId } });
  // The id is server-assigned, so an existing list under it means „a replay“ — unless it sits in
  // another project, which only a tampered body can cause.
  if (existing && existing.projectId !== ctx.projectId) throw new ApiError(409, WRONG_PROJECT);
  if (existing?.status === "completed") throw new ApiError(409, "Die Liste ist bereits abgeschlossen");

  let created = !existing;
  let list = existing;
  if (!list) {
    try {
      list = await createList(db, { projectId: ctx.projectId, name: request.name, id: request.listId });
    } catch (error) {
      // CHECK-THEN-CREATE RACE (spec §5.2): two overlapping requests (double tap plus retry) can
      // both pass the lookup above; the primary key then refuses the loser (P2002). Re-read by
      // id: if the winner's list is there, this request is a replay and simply continues with it
      // (every entry id is idempotent). Anything else is a real failure and surfaces unchanged.
      const winner = await db.list.findUnique({ where: { id: request.listId } });
      if (!winner) throw error;
      if (winner.projectId !== ctx.projectId) throw new ApiError(409, WRONG_PROJECT);
      if (winner.status === "completed") throw new ApiError(409, "Die Liste ist bereits abgeschlossen");
      list = winner;
      // We did not create it, so the compensating delete below must never remove it.
      created = false;
    }
  }
  try {
    if (settings) {
      // The proposal id is the apply token: every operation id derives from it, so a retry
      // re-derives the same ids (see operationIds.ts).
      await applyRecipesToList(db, list, request.recipes, request.proposalId, settings.labels);
    }
    await addEntries(db, list, request.entries, await loadCatalogIndex(db, ctx.projectId));
  } catch (error) {
    // Pattern: COMPENSATING ACTION (as in createListWithArticles). A half-filled list the user
    // never asked for would sit under „Aktive Listen“. Only a list THIS call created is removed;
    // a replayed list keeps what it has. .catch(): best-effort, the original cause must surface.
    if (created) await db.list.delete({ where: { id: list.id } }).catch(() => undefined);
    throw error;
  }
  // `list.name` is what is STORED (a replayed list keeps its name), so it is authoritative even
  // when the user renamed the card; the model is told this name, not the proposal's (Slice 24 fix).
  return { href: `/lists/${list.id}`, linkLabel: "Liste öffnen", name: list.name, entityId: list.id };
}

/** Applies an add_entries card to an existing open list of this project. */
async function applyAddEntries(
  db: PrismaClient,
  ctx: ApplyContext,
  request: Extract<ApplyRequest, { kind: "add_entries" }>,
): Promise<ApplyResult> {
  if (request.entries.length === 0) throw new ApiError(400, NOTHING_TO_APPLY);
  let list: List;
  try {
    ({ list } = await requireListAccess(db, request.listId, ctx.userId));
    // requireListAccess proves membership of the list's OWN project; the list must also be THIS one.
    if (list.projectId !== ctx.projectId) throw new ApiError(404, LIST_NOT_FOUND);
  } catch (error) {
    // Missing, foreign and not-yours are one answer: none of them may reveal that the list exists.
    if (error instanceof ApiError && error.status === 404) throw new ApiError(404, LIST_NOT_FOUND);
    throw error;
  }
  if (list.status === "completed") throw new ApiError(409, "Die Liste ist bereits abgeschlossen");
  await addEntries(db, list, request.entries, await loadCatalogIndex(db, ctx.projectId));
  return { href: `/lists/${list.id}`, linkLabel: "Liste öffnen", name: list.name, entityId: list.id };
}

/** Applies a recipe card: the recipe, then its lines (an upsert per article, so replay-safe). */
async function applyRecipe(
  db: PrismaClient,
  ctx: ApplyContext,
  request: Extract<ApplyRequest, { kind: "recipe" }>,
): Promise<ApplyResult> {
  if (request.lines.length === 0) throw new ApiError(400, NOTHING_TO_APPLY);
  const { enabled, labels } = await loadRecipeSettings(db, ctx.projectId);
  if (!enabled) throw new ApiError(409, RECIPES_OFF);

  const existing = await db.recipe.findUnique({ where: { id: request.recipeId } });
  if (existing && existing.projectId !== ctx.projectId) throw new ApiError(409, WRONG_PROJECT);
  let created = !existing;
  // The name the recipe is stored under: a replay keeps the stored one, a fresh create uses the
  // request's (createRecipe trims it, so re-read after creating).
  let persistedName = existing ? existing.name : request.name;
  // createRecipe throws its own 409 when the NAME is taken; the card shows that message.
  if (!existing) {
    try {
      const made = await createRecipe(db, { projectId: ctx.projectId, name: request.name, id: request.recipeId }, labels);
      persistedName = made.name;
    } catch (error) {
      // CHECK-THEN-CREATE RACE (spec §5.2): createRecipe maps the unique-constraint error (P2002)
      // to its „name taken“ 409, so the error alone cannot tell a lost race from a real name clash.
      // The recipe ID can: if a recipe with OUR id now exists in this project, the winner is this
      // very card and we continue as a replay; otherwise the name really belongs to someone else.
      const winner = await db.recipe.findUnique({ where: { id: request.recipeId } });
      if (!winner) throw error;
      if (winner.projectId !== ctx.projectId) throw new ApiError(409, WRONG_PROJECT);
      created = false;
      persistedName = winner.name;
    }
  }

  try {
    const index = await loadCatalogIndex(db, ctx.projectId);
    const byId = new Map(index.all.map((article) => [article.id, article]));
    for (const line of request.lines) {
      const current = line.catalogItemId ? byId.get(line.catalogItemId) : undefined;
      // Get-or-create with the apply-time name: reuses an article another member created meanwhile.
      const article = await getOrCreateCatalogItem(db, {
        projectId: ctx.projectId,
        name: current ? current.name : line.name,
      });
      await addRecipeItem(
        db,
        {
          projectId: ctx.projectId,
          recipeId: request.recipeId,
          catalogItemId: article.id,
          quantity: line.quantity,
          unit: unitForQuantity(line.quantity, resolveUnit(line.unit, index)),
        },
        labels,
      );
    }
  } catch (error) {
    // Compensating delete, only for a recipe this call created (its lines cascade).
    if (created) await db.recipe.delete({ where: { id: request.recipeId } }).catch(() => undefined);
    throw error;
  }
  return {
    href: `/projects/${ctx.projectId}/rezepte/${request.recipeId}`,
    linkLabel: `${labels.singular} öffnen`,
    name: persistedName,
    entityId: request.recipeId,
  };
}

/** Does an article with this id exist in this project? (project-scoped: a foreign id is „missing“) */
async function articleExists(db: PrismaClient, projectId: string, id: string): Promise<boolean> {
  return (await db.catalogItem.findFirst({ where: { id, projectId }, select: { id: true } })) !== null;
}

/**
 * RULING — when may a MISSING article count as „already applied“ on a whole-card retry?
 *
 * The guarantee (spec §5.2): a double tap or a retry after a dropped connection changes nothing and
 * does not turn a card that DID succeed into an error. A merge leaves no tombstone, so the state
 * alone cannot tell „merged away by my own earlier attempt“ from „never existed“ — and it must not
 * try: every lookup here is scoped to THIS project, so an id that lives in another project is
 * absent, exactly like a never-existing one. No unscoped read exists, hence no answer can reveal
 * whether an id exists elsewhere (no cross-project existence oracle), and a foreign row is never
 * read or written.
 *
 * A source id that is missing from this project counts as applied only when the CARD itself
 * accounts for it, i.e. a step of this card at position `from` or later removes it:
 *  - merge(id → T): T exists here, or T is itself accounted for by a later step (chain A→B, B→C);
 *  - rename(id → name): a rename onto an existing name IS a merge (open decision 4) and is analysed
 *    as one: the article with that name exists here. If it does not, the destination article may
 *    have been consumed by a LATER step of this card (it was merged away, or renamed: „Quark“ was
 *    B, and B is now „Quarg“ or gone). Evidence is then a later step — a merge or a rename — that
 *    is itself demonstrably done: its missing source is accounted for (recursively), or (rename
 *    only) its source exists and already carries the new name.
 * Later steps are evidence only through steps of this card; nothing outside the card is consulted.
 * Positions strictly increase in every recursion, so the analysis terminates on any card.
 *
 * KNOWN LIMIT, accepted on purpose (owner decision 5): a never-existing or foreign id whose
 * destination exists, or is explained by such a later step, looks exactly like a finished replay.
 * It is accepted: nothing is written, and the user's intent („this name exists, this duplicate is
 * gone“) already holds. Everything else — an unexplained id, a destination that does not exist and
 * is not consumed by the card — stays a 404.
 */
async function isAccountedFor(
  db: PrismaClient,
  projectId: string,
  changes: CatalogChangeRequest[],
  id: string,
  from: number,
): Promise<boolean> {
  // An article that still exists here is not „missing“: nothing to account for.
  if (await articleExists(db, projectId, id)) return false;
  for (let j = from; j < changes.length; j += 1) {
    const step = changes[j];
    if (step.kind === "merge" && step.fromId === id) {
      if (await articleExists(db, projectId, step.intoId)) return true;
      if (await isAccountedFor(db, projectId, changes, step.intoId, j + 1)) return true;
    }
    if (step.kind === "rename" && step.catalogItemId === id) {
      const destination = await db.catalogItem.findUnique({
        where: { projectId_normalizedName: { projectId, normalizedName: normalizeName(step.newName) } },
        select: { id: true },
      });
      if (destination) return true;
      // The destination article may have been consumed by a later step of this card.
      for (let k = j + 1; k < changes.length; k += 1) {
        if (await laterStepIsDone(db, projectId, changes, k)) return true;
      }
    }
  }
  return false;
}

/**
 * Is the step at `k` demonstrably done already? Used as evidence that it consumed an article an
 * earlier step pointed at by NAME. Merge/rename with a missing source: that source is accounted
 * for. Rename with an existing source: the source already carries the new name.
 */
async function laterStepIsDone(
  db: PrismaClient,
  projectId: string,
  changes: CatalogChangeRequest[],
  k: number,
): Promise<boolean> {
  const step = changes[k];
  if (step.kind === "update_defaults") return false;
  const sourceId = step.kind === "merge" ? step.fromId : step.catalogItemId;
  if (await isAccountedFor(db, projectId, changes, sourceId, k)) return true;
  if (step.kind !== "rename") return false;
  const source = await db.catalogItem.findFirst({
    where: { id: sourceId, projectId },
    select: { normalizedName: true },
  });
  return source !== null && source.normalizedName === normalizeName(step.newName);
}

/** Applies ONE catalog change against the article's CURRENT state (other members may have edited it). */
async function applyCatalogChange(
  db: PrismaClient,
  ctx: ApplyContext,
  change: CatalogChangeRequest,
  index: CatalogIndex,
  all: CatalogChangeRequest[],
  position: number,
): Promise<void> {
  if (change.kind === "merge") {
    const from = await articleExists(db, ctx.projectId, change.fromId);
    // Open decision 5: the duplicate is gone but its survivor is (or was consumed by a later
    // merge of this card) → an earlier attempt already merged them; the replay must succeed.
    // A foreign id is NOT a replay (see isAccountedFor) and falls through to the 404.
    if (!from && (await isAccountedFor(db, ctx.projectId, all, change.fromId, position))) return;
    await mergeCatalogArticles(db, { projectId: ctx.projectId, fromId: change.fromId, intoId: change.intoId });
    return;
  }

  const current = await db.catalogItem.findFirst({ where: { id: change.catalogItemId, projectId: ctx.projectId } });
  if (!current) {
    // Already consumed by this card on an earlier attempt → success; otherwise the real 404.
    if (await isAccountedFor(db, ctx.projectId, all, change.catalogItemId, position)) return;
    throw new ApiError(404, "Artikel nicht gefunden");
  }

  if (change.kind === "rename") {
    // Open decision 4 / spec §4.2: a rename onto a name that another article already carries is a
    // MERGE, decided HERE and not only when proposing — another member may have created the
    // target name between proposal and apply. The survivor keeps its own name and defaults.
    const normalizedName = normalizeName(change.newName);
    if (normalizedName !== current.normalizedName) {
      const collision = await db.catalogItem.findUnique({
        where: { projectId_normalizedName: { projectId: ctx.projectId, normalizedName } },
        select: { id: true },
      });
      if (collision) {
        await mergeCatalogArticles(db, { projectId: ctx.projectId, fromId: current.id, intoId: collision.id });
        return;
      }
    }
    // updateCatalogArticle writes name AND both defaults, so the current defaults are passed back
    // unchanged — a rename must not wipe them.
    await updateCatalogArticle(db, {
      projectId: ctx.projectId,
      catalogItemId: current.id,
      name: change.newName,
      category: current.defaultCategory,
      unit: current.defaultUnit,
    });
    return;
  }

  // update_defaults: a field that was not sent keeps its current value; null clears it.
  await updateCatalogArticle(db, {
    projectId: ctx.projectId,
    catalogItemId: current.id,
    name: current.name,
    category: change.category !== undefined ? change.category : current.defaultCategory,
    unit: change.unit !== undefined ? resolveUnit(change.unit, index) : current.defaultUnit,
  });
}

/** Applies a catalog card: the changes in order, stopping at the first error. */
async function applyCatalog(
  db: PrismaClient,
  ctx: ApplyContext,
  request: Extract<ApplyRequest, { kind: "catalog" }>,
): Promise<ApplyResult> {
  if (request.changes.length === 0) throw new ApiError(400, NOTHING_TO_APPLY);
  const index = await loadCatalogIndex(db, ctx.projectId);
  // Sequential: a later change may depend on an earlier one (rename, then merge into it). Each
  // change is idempotent, so a retry replays the finished ones and continues at the failed one.
  for (const [position, change] of request.changes.entries()) {
    await applyCatalogChange(db, ctx, change, index, request.changes, position);
  }
  return { href: null, linkLabel: null };
}

/**
 * Applies a favorites card: switches each confirmed article to favorite (`add`) or back (`remove`).
 *
 * Why it re-resolves every line: the body is untrusted (A1). An id only counts when the article
 * lives in THIS project; otherwise the name decides. `add` resolves by get-or-create, so the
 * normalised-name unique constraint picks the row (an article another member created since the
 * proposal is reused, „ milch " never creates a second „Milch"). `remove` only LOOKS UP — removing
 * a favorite must never create an article — and silently skips misses.
 *
 * Why de-duplication and no transaction: two lines can resolve to the same article (a line
 * switched to a similar one), so ids are collected in a Set first. setFavorite is idempotent in
 * both directions, so a retry after a half-applied card replays finished steps as no-ops.
 */
async function applyFavorites(
  db: PrismaClient,
  ctx: ApplyContext,
  request: Extract<ApplyRequest, { kind: "favorites" }>,
): Promise<ApplyResult> {
  if (request.entries.length === 0) throw new ApiError(400, NOTHING_TO_APPLY);
  const favorite = request.action === "add";
  // Map (not array): insertion-ordered AND keyed by article id, which is the de-duplication.
  const resolved = new Map<string, string>();
  for (const entry of request.entries) {
    // Defense in depth: the parser bounds names already, the core is callable without it.
    if (entry.name.length > MAX_ITEM_NAME_LENGTH) throw new ApiError(400, "Ungültiger Vorschlag");
    let article: { id: string; name: string } | null = null;
    if (entry.catalogItemId) {
      // Project-scoped: a foreign id is simply „not found" and falls through to the name.
      article = await db.catalogItem.findFirst({
        where: { id: entry.catalogItemId, projectId: ctx.projectId },
        select: { id: true, name: true },
      });
    }
    if (!article) {
      if (favorite) {
        article = await getOrCreateCatalogItem(db, { projectId: ctx.projectId, name: entry.name });
      } else {
        article = await db.catalogItem.findUnique({
          where: {
            projectId_normalizedName: { projectId: ctx.projectId, normalizedName: normalizeName(entry.name) },
          },
          select: { id: true, name: true },
        });
      }
    }
    if (article) resolved.set(article.id, article.name);
  }
  // Sequential, like the other apply branches: simple failure semantics, idempotent per step.
  for (const catalogItemId of resolved.keys()) {
    await setFavorite(db, { projectId: ctx.projectId, catalogItemId, favorite });
  }
  return {
    href: `/projects/${ctx.projectId}/favoriten`,
    linkLabel: "Favoriten öffnen",
    // The names as persisted; the card-event layer truncates titles itself (events.ts).
    name: [...resolved.values()].join(", "),
    // cardState.outcomeOf needs an entity id to report the outcome to the model.
    entityId: request.proposalId,
  };
}

/**
 * Applies an already-parsed, already-authorised request. Membership is the CALLER's job
 * (handleApply); this function trusts `ctx` and distrusts everything in `request`.
 */
export async function applyProposal(
  db: PrismaClient,
  ctx: ApplyContext,
  request: ApplyRequest,
): Promise<ApplyResult> {
  switch (request.kind) {
    case "new_list":
      return applyNewList(db, ctx, request);
    case "add_entries":
      return applyAddEntries(db, ctx, request);
    case "recipe":
      return applyRecipe(db, ctx, request);
    case "catalog":
      return applyCatalog(db, ctx, request);
    case "favorites":
      return applyFavorites(db, ctx, request);
  }
}

/** What the route injects: the db and the caller from the SESSION. */
export interface ApplyDeps {
  db: PrismaClient;
  userId: string;
}

/**
 * The apply route's whole logic (kept out of the route file so it is testable, like handleAgentTurn).
 *
 * Order: cheap checks of the untrusted body first (bytes → JSON → shape), then membership, then
 * the writes. Bytes, not characters: the limit protects server memory, and „ä“ is two bytes.
 */
export async function handleApply(deps: ApplyDeps, projectId: string, rawBody: string): Promise<ApplyResult> {
  if (Buffer.byteLength(rawBody) > MAX_APPLY_REQUEST_BYTES) throw new ApiError(413, "Vorschlag zu groß");
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new ApiError(400, "Ungültiger Vorschlag");
  }
  const request = parseApplyRequest(body);
  await requireMembership(deps.db, projectId, deps.userId);
  return applyProposal(deps.db, { projectId, userId: deps.userId }, request);
}
