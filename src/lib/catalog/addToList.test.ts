// DB test
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { getOrCreateCatalogItem } from "./catalog";
import { addArticleToList } from "./addToList";

// One shared client for the file (same pattern as the other core tests); resetDb isolates tests.
const db = new PrismaClient();
let projectId: string;
let listId: string;

beforeEach(async () => {
  await resetDb(db);
  const user = await db.user.create({ data: { googleSub: "g-u", email: "u@example.com" } });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: user.id } });
  projectId = project.id;
  const list = await db.list.create({ data: { projectId, name: "Einkauf" } });
  listId = list.id;
});

afterAll(async () => {
  await db.$disconnect();
});

describe("addArticleToList", () => {
  it("adds an entry named like the article, with its category default and no quantity", async () => {
    const article = await getOrCreateCatalogItem(db, { projectId, name: "Milch" });
    await db.catalogItem.update({
      where: { id: article.id },
      data: { defaultUnit: "l", defaultCategory: "Milchprodukte" },
    });
    const res = await addArticleToList(db, {
      projectId, catalogItemId: article.id, listId, itemId: randomUUID(),
    });
    expect(res).toMatchObject({ listName: "Einkauf", outcome: "added", merge: null });
    const items = await db.listItem.findMany({ where: { listId }, include: { catalogItem: true } });
    expect(items).toHaveLength(1);
    expect(items[0].catalogItem.name).toBe("Milch");
    expect(items[0].catalogItemId).toBe(article.id);
    expect(items[0].quantity).toBeNull();
    // Since Slice 22a a unit only survives together with a quantity, so the article's default
    // unit „l" is (correctly) NOT carried onto a quantity-less entry; the category default is.
    expect(items[0].unit).toBeNull();
    expect(items[0].category).toBe("Milchprodukte");
  });

  it("keeps a leading number in the name and leaves quantity null („2 Eier“)", async () => {
    const article = await getOrCreateCatalogItem(db, { projectId, name: "2 Eier" });
    await addArticleToList(db, { projectId, catalogItemId: article.id, listId, itemId: randomUUID() });
    const items = await db.listItem.findMany({ where: { listId }, include: { catalogItem: true } });
    expect(items).toHaveLength(1);
    expect(items[0].catalogItem.name).toBe("2 Eier");
    expect(items[0].quantity).toBeNull();
  });

  it("merges a second add of the same article (new itemId) into one row", async () => {
    const article = await getOrCreateCatalogItem(db, { projectId, name: "Milch" });
    await addArticleToList(db, { projectId, catalogItemId: article.id, listId, itemId: randomUUID() });
    const res = await addArticleToList(db, {
      projectId, catalogItemId: article.id, listId, itemId: randomUUID(),
    });
    expect(res.outcome).toBe("merged");
    expect(res.merge).not.toBeNull();
    expect(await db.listItem.count({ where: { listId } })).toBe(1);
  });

  it("is idempotent for the same itemId (replay does not throw, one row)", async () => {
    const article = await getOrCreateCatalogItem(db, { projectId, name: "Milch" });
    const itemId = randomUUID();
    await addArticleToList(db, { projectId, catalogItemId: article.id, listId, itemId });
    const again = await addArticleToList(db, { projectId, catalogItemId: article.id, listId, itemId });
    expect(again.outcome).toBe("added");
    expect(await db.listItem.count({ where: { listId } })).toBe(1);
  });

  it("rejects a list of another project with the same 404 as a missing list", async () => {
    const article = await getOrCreateCatalogItem(db, { projectId, name: "Milch" });
    const otherUser = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com" } });
    const other = await db.project.create({ data: { name: "Ferien", ownerId: otherUser.id } });
    const foreignList = await db.list.create({ data: { projectId: other.id, name: "Fremd" } });
    for (const id of [foreignList.id, randomUUID(), "not-a-uuid"]) {
      await expect(
        addArticleToList(db, { projectId, catalogItemId: article.id, listId: id, itemId: randomUUID() }),
      ).rejects.toMatchObject({ status: 404, message: "Liste nicht gefunden" });
    }
    expect(await db.listItem.count()).toBe(0);
  });

  it("rejects a completed list with 409", async () => {
    const article = await getOrCreateCatalogItem(db, { projectId, name: "Milch" });
    await db.list.update({ where: { id: listId }, data: { status: "completed", completedAt: new Date() } });
    await expect(
      addArticleToList(db, { projectId, catalogItemId: article.id, listId, itemId: randomUUID() }),
    ).rejects.toMatchObject({ status: 409, message: "Die Liste ist nicht mehr offen" });
    expect(await db.listItem.count()).toBe(0);
  });

  it("rejects foreign, missing, malformed and deleted articles with 404 and creates nothing", async () => {
    const otherUser = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com" } });
    const other = await db.project.create({ data: { name: "Ferien", ownerId: otherUser.id } });
    const foreign = await getOrCreateCatalogItem(db, { projectId: other.id, name: "Milch" });
    const gone = await getOrCreateCatalogItem(db, { projectId, name: "Weg" });
    await db.catalogItem.delete({ where: { id: gone.id } });
    for (const id of [foreign.id, randomUUID(), "not-a-uuid", gone.id]) {
      await expect(
        addArticleToList(db, { projectId, catalogItemId: id, listId, itemId: randomUUID() }),
      ).rejects.toMatchObject({ status: 404, message: "Artikel nicht gefunden" });
    }
    expect(await db.listItem.count()).toBe(0);
  });
});
