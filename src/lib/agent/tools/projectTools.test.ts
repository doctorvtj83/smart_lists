import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { computeSuggestions } from "@/lib/suggestions/suggestions";
import { runToolCall } from "./registry";
import { projectOverviewTool } from "./projectOverview";
import { recentListsTool } from "./recentLists";
import { suggestionsTool } from "./suggestions";
import type { ToolContext } from "./types";

const db = new PrismaClient();
let ctx: ToolContext;
let ownerEmail: string;

beforeEach(async () => {
  await resetDb(db);
  ownerEmail = "anna@example.com";
  const owner = await db.user.create({
    data: { googleSub: "g-o", email: ownerEmail, displayName: "Anna Beispiel" },
  });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: owner.id } });
  await db.membership.create({ data: { projectId: project.id, userId: owner.id, role: "owner" } });
  ctx = {
    db,
    projectId: project.id,
    userId: owner.id,
    recipesEnabled: false,
    now: new Date("2026-12-31T10:00:00Z"),
  };
});

afterAll(async () => {
  await db.$disconnect();
});

// Fixtures straight on Prisma, so a failure points at the tool and not at the operations funnel.
async function article(name: string, projectId = ctx.projectId) {
  return db.catalogItem.create({
    data: { projectId, name, normalizedName: name.toLowerCase(), defaultUnit: "l", defaultCategory: "Kühlregal" },
  });
}

async function list(name: string, o: { completedAt?: Date; projectId?: string } = {}) {
  return db.list.create({
    data: {
      projectId: o.projectId ?? ctx.projectId,
      name,
      status: o.completedAt ? "completed" : "active",
      completedAt: o.completedAt ?? null,
    },
  });
}

async function entry(listId: string, catalogItemId: string, o: { checked?: boolean; sortIndex?: number } = {}) {
  return db.listItem.create({
    data: { listId, catalogItemId, quantity: 2, unit: "l", category: "Kühlregal", checked: o.checked ?? false, sortIndex: o.sortIndex ?? 0 },
  });
}

/** Runs a tool through the dispatcher, as the loop does, and parses its result. */
async function run(name: string, args: unknown = {}) {
  const out = await runToolCall(ctx, { id: "c1", name, arguments: JSON.stringify(args) });
  return JSON.parse(out.content);
}

describe("get_project_overview", () => {
  it("returns today, the name, recipe labels and active lists with open counts", async () => {
    const milch = await article("Milch");
    const brot = await article("Brot");
    const butter = await article("Butter");
    const week = await list("Wocheneinkauf");
    await entry(week.id, milch.id);
    await entry(week.id, brot.id, { sortIndex: 1 });
    await entry(week.id, butter.id, { checked: true, sortIndex: 2 });
    await list("Alt", { completedAt: new Date("2026-12-01") });

    expect(await run("get_project_overview")).toEqual({
      today: "2026-12-31",
      projectName: "Haushalt",
      recipes: { enabled: false, labelSingular: "Rezept", labelPlural: "Rezepte" },
      activeLists: [{ id: week.id, name: "Wocheneinkauf", openCount: 2 }],
    });
  });

  it("dates today in German time, not UTC", async () => {
    // 23:30 UTC on Dec 31 is already Jan 1 in Berlin.
    ctx.now = new Date("2026-12-31T23:30:00Z");
    expect((await run("get_project_overview")).today).toBe("2027-01-01");
  });

  it("contains no member names or emails", async () => {
    const text = JSON.stringify(await run("get_project_overview"));
    expect(text).not.toContain(ownerEmail);
    expect(text).not.toContain("Anna Beispiel");
  });
});

describe("get_recent_completed_lists", () => {
  it("returns newest-completed first, capped by limit", async () => {
    const milch = await article("Milch");
    const oldest = await list("Nov", { completedAt: new Date("2026-11-01") });
    const middle = await list("Dez 1", { completedAt: new Date("2026-12-01") });
    const newest = await list("Dez 2", { completedAt: new Date("2026-12-20") });
    for (const l of [oldest, middle, newest]) await entry(l.id, milch.id, { checked: true });

    const result = await run("get_recent_completed_lists", { limit: 2 });
    expect(result.lists.map((l: { name: string }) => l.name)).toEqual(["Dez 2", "Dez 1"]);
    expect(result.lists[0]).toEqual({
      id: newest.id,
      name: "Dez 2",
      completedAt: "2026-12-20",
      entries: [{ name: "Milch", quantity: 2, unit: "l", category: "Kühlregal", checked: true }],
    });
  });

  it("defaults to five lists", async () => {
    for (let i = 1; i <= 7; i++) await list(`L${i}`, { completedAt: new Date(`2026-12-0${i}`) });
    expect((await run("get_recent_completed_lists")).lists).toHaveLength(5);
  });

  it("excludes active lists and other projects' lists", async () => {
    await list("Offen");
    const other = await db.project.create({ data: { name: "Fremd", ownerId: ctx.userId } });
    await list("Fremde Liste", { projectId: other.id, completedAt: new Date("2026-12-30") });
    await list("Meine", { completedAt: new Date("2026-12-01") });
    const names = (await run("get_recent_completed_lists")).lists.map((l: { name: string }) => l.name);
    expect(names).toEqual(["Meine"]);
  });
});

describe("get_suggestions", () => {
  it("mirrors computeSuggestions", async () => {
    const milch = await article("Milch");
    await db.favorite.create({ data: { projectId: ctx.projectId, catalogItemId: milch.id } });
    const expected = (await computeSuggestions(db, ctx.projectId)).map((s) => ({
      catalogItemId: s.catalogItemId,
      name: s.name,
      unit: s.defaultUnit,
      category: s.defaultCategory,
    }));
    expect(expected).toHaveLength(1);
    expect((await run("get_suggestions")).articles).toEqual(expected);
  });
});

describe("markers", () => {
  it("summarise the result", () => {
    expect(recentListsTool.marker({ lists: [{}, {}] } as never)).toBe("2 Listen gelesen");
    expect(recentListsTool.marker({ lists: [{}] } as never)).toBe("1 Liste gelesen");
    expect(suggestionsTool.marker({ articles: [{}, {}, {}] } as never)).toBe("3 Vorschläge gelesen");
    expect(projectOverviewTool.marker({} as never)).toBe("Projektübersicht gelesen");
  });
});
