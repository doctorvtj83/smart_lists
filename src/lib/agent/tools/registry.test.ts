import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/reset-db";
import { ApiError } from "@/lib/http/errors";
import { ALL_TOOLS, runToolCall, toolDefinitions } from "./registry";
import type { ToolContext } from "./types";

const db = new PrismaClient();
let ctx: ToolContext;

beforeEach(async () => {
  await resetDb(db);
  const owner = await db.user.create({ data: { googleSub: "g-o", email: "o@example.com" } });
  const project = await db.project.create({ data: { name: "Haushalt", ownerId: owner.id } });
  await db.membership.create({ data: { projectId: project.id, userId: owner.id, role: "owner" } });
  await db.list.create({ data: { projectId: project.id, name: "Wocheneinkauf" } });
  ctx = { db, projectId: project.id, userId: owner.id, recipesEnabled: false, now: new Date() };
});

afterAll(async () => {
  await db.$disconnect();
});

describe("toolDefinitions", () => {
  it("offers the eight read tools first and the four proposal tools appended, when recipes are on", () => {
    expect(ALL_TOOLS.map((tool) => tool.definition.name)).toEqual([
      "get_project_overview", "get_recent_completed_lists", "get_suggestions", "search_catalog",
      "get_catalog", "get_list", "get_recipes", "get_recipe",
      "propose_new_list", "propose_add_entries", "propose_recipe", "propose_catalog_changes", "propose_favorites",
    ]);
    expect(toolDefinitions({ recipesEnabled: true }).map((d) => d.name)).toEqual([
      "get_project_overview",
      "get_recent_completed_lists",
      "get_suggestions",
      "search_catalog",
      "get_catalog",
      "get_list",
      "get_recipes",
      "get_recipe",
      "propose_new_list",
      "propose_add_entries",
      "propose_recipe",
      "propose_catalog_changes",
      "propose_favorites",
    ]);
  });

  it("hides the recipe tools when recipes are off and keeps the fixed order", () => {
    expect(toolDefinitions({ recipesEnabled: false }).map((d) => d.name)).toEqual([
      "get_project_overview",
      "get_recent_completed_lists",
      "get_suggestions",
      "search_catalog",
      "get_catalog",
      "get_list",
      "propose_new_list",
      "propose_add_entries",
      "propose_catalog_changes",
      "propose_favorites",
    ]);
  });

  it("hides propose_recipe when recipes are off", () => {
    expect(toolDefinitions({ recipesEnabled: false }).map((d) => d.name)).not.toContain("propose_recipe");
  });

  it("gives every tool a marker function", () => {
    for (const tool of ALL_TOOLS) expect(typeof tool.marker).toBe("function");
  });

  it("returns toolDefinitions byte-identical across calls", () => {
    // The tool definitions are part of the cached request prefix (spec §6.2).
    expect(JSON.stringify(toolDefinitions({ recipesEnabled: true }))).toBe(
      JSON.stringify(toolDefinitions({ recipesEnabled: true })),
    );
  });

  it("gives every tool an object schema that forbids unknown keys", () => {
    for (const definition of toolDefinitions({ recipesEnabled: true })) {
      expect(definition.parameters).toMatchObject({ type: "object", additionalProperties: false });
      expect(definition.description.length).toBeGreaterThan(10);
    }
  });
  it("tells the model that get_list wants the id, never the list's name", () => {
    // The owner UAT showed the model passing a list NAME ("261228") as listId, wasting a round.
    const getList = toolDefinitions({ recipesEnabled: true }).find((tool) => tool.name === "get_list");
    expect(JSON.stringify(getList?.parameters)).toContain("not the list's name");
  });
});

describe("runToolCall", () => {
  it("runs a tool and returns its JSON result with a summary", async () => {
    const out = await runToolCall(ctx, { id: "c1", name: "get_project_overview", arguments: "{}" });
    expect(out.toolCallId).toBe("c1");
    expect(out.name).toBe("get_project_overview");
    expect(JSON.parse(out.content).projectName).toBe("Haushalt");
    expect(out.summary).toBe("Projektübersicht gelesen");
  });

  it("treats empty arguments as {}", async () => {
    const out = await runToolCall(ctx, { id: "c1", name: "get_suggestions", arguments: "" });
    expect(JSON.parse(out.content)).toEqual({ articles: [] });
  });

  it("answers non-JSON arguments with an error result, not a throw", async () => {
    const out = await runToolCall(ctx, { id: "c1", name: "get_suggestions", arguments: "{not json" });
    expect(JSON.parse(out.content)).toEqual({ error: "arguments are not valid JSON" });
    expect(out.summary).toBeNull();
  });

  it("answers an unknown tool with an error result", async () => {
    const out = await runToolCall(ctx, { id: "c1", name: "delete_everything", arguments: "{}" });
    expect(JSON.parse(out.content)).toEqual({ error: "unknown tool: delete_everything" });
    expect(out.summary).toBeNull();
  });

  it("answers invalid arguments with the validator's message", async () => {
    const out = await runToolCall(ctx, {
      id: "c1",
      name: "get_recent_completed_lists",
      arguments: JSON.stringify({ limit: 50 }),
    });
    expect(JSON.parse(out.content)).toEqual({ error: "limit must be an integer between 1 and 10" });
  });

  it("throws 404 when the caller is no longer a member", async () => {
    const stranger = await db.user.create({ data: { googleSub: "g-s", email: "s@example.com" } });
    const call = runToolCall({ ...ctx, userId: stranger.id }, {
      id: "c1",
      name: "get_project_overview",
      arguments: "{}",
    });
    await expect(call).rejects.toBeInstanceOf(ApiError);
    await expect(call).rejects.toMatchObject({ status: 404 });
  });
});

describe("runToolCall with a proposal tool", () => {
  it("returns the card as `proposal` and only the compact summary as content", async () => {
    const outcome = await runToolCall(ctx, {
      id: "c1",
      name: "propose_new_list",
      arguments: JSON.stringify({ name: "Wochenende", entries: [{ name: "Milch" }] }),
    });
    expect(outcome.proposal?.kind).toBe("new_list");
    const content = JSON.parse(outcome.content);
    // The model sees the proposal id and per-line status, never the card's line/list ids.
    expect(content.proposalId).toBe(outcome.proposal?.id);
    expect(outcome.content).not.toContain((outcome.proposal as { listId: string }).listId);
    for (const line of (outcome.proposal as { lines: { id: string }[] }).lines) expect(outcome.content).not.toContain(line.id);
    expect(outcome.summary).toContain("Vorschlag");
  });

  it("returns proposal null for read tools and for errors", async () => {
    const read = await runToolCall(ctx, { id: "c2", name: "get_project_overview", arguments: "{}" });
    expect(read.proposal).toBeNull();
    const bad = await runToolCall(ctx, { id: "c3", name: "propose_new_list", arguments: "{}" });
    expect(bad.proposal).toBeNull();
    expect(JSON.parse(bad.content).error).toBeTruthy();
  });
});

// Privacy across all four kinds: whatever id the card carries (card, list, recipe, line, catalog
// change, article) must stay out of what the MODEL reads, except the proposal id it needs to refer to.
describe("proposal tool results hide card ids from the model", () => {
  const RECIPES_ON = () => ({ ...ctx, recipesEnabled: true });

  /** Every uuid-looking value found anywhere inside the card, except the card's own id. */
  function innerIds(proposal: unknown): string[] {
    const found = new Set<string>();
    const walk = (value: unknown, key?: string) => {
      if (typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) {
        found.add(value);
      } else if (Array.isArray(value)) {
        value.forEach((v) => walk(v));
      } else if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) walk(v, k);
      }
      void key;
    };
    walk(proposal);
    return [...found];
  }

  it("keeps line, list, recipe, change and article ids out of content for every kind", async () => {
    const { normalizeName } = await import("@/lib/catalog/normalize");
    const a = await db.catalogItem.create({ data: { projectId: ctx.projectId, name: "Joghurd", normalizedName: normalizeName("Joghurd") } });
    const b = await db.catalogItem.create({ data: { projectId: ctx.projectId, name: "Joghurt", normalizedName: normalizeName("Joghurt") } });
    const list = await db.list.findFirstOrThrow({ where: { projectId: ctx.projectId } });
    const calls = [
      { name: "propose_new_list", args: { name: "Party", entries: [{ name: "Joghurt" }, { name: "Chips" }] } },
      { name: "propose_add_entries", args: { listId: list.id, entries: [{ name: "Joghurt" }, { name: "Nüsse" }] } },
      { name: "propose_recipe", args: { name: "Müsli", lines: [{ name: "Joghurt" }, { name: "Hafer" }] } },
      { name: "propose_catalog_changes", args: { changes: [{ type: "merge", fromId: a.id, intoId: b.id }, { type: "update_defaults", catalogItemId: b.id, unit: "g" }] } },
    ];
    const kinds: string[] = [];
    for (const [i, call] of calls.entries()) {
      const outcome = await runToolCall(RECIPES_ON(), { id: `c${i}`, name: call.name, arguments: JSON.stringify(call.args) });
      expect(JSON.parse(outcome.content).error, `${call.name}: ${outcome.content}`).toBeUndefined();
      expect(outcome.proposal).not.toBeNull();
      kinds.push(outcome.proposal!.kind);
      // The model may see the proposal id (it needs it for replacesProposalId) and nothing else.
      expect(outcome.content).toContain(outcome.proposal!.id);
      for (const id of innerIds(outcome.proposal).filter((x) => x !== outcome.proposal!.id)) {
        expect(outcome.content, `${call.name} leaks ${id}`).not.toContain(id);
      }
    }
    expect(kinds).toEqual(["new_list", "add_entries", "recipe", "catalog"]);
  });
  it("propose_favorites with nothing to do yields an outcome without a card (runToolCall)", async () => {
    const outcome = await runToolCall(ctx, {
      id: "c1", name: "propose_favorites", arguments: JSON.stringify({ action: "remove", names: ["Unbekannt"] }),
    });
    expect(outcome.proposal).toBeNull();
    expect(outcome.summary).not.toBeNull();
    expect(outcome.content).toContain("Nothing to do");
  });
});
