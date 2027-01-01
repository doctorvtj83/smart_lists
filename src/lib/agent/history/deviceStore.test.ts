import { describe, expect, it } from "vitest";
import { MAX_DISPLAY_MESSAGES } from "../config";
import { initialCardState } from "../proposals/cardState";
import type { Proposal } from "../proposals/types";
import {
  AGENT_STORAGE_PREFIX,
  agentStorageKey,
  clearAllConversations,
  clearConversation,
  loadConversation,
  saveConversation,
  type StoredConversation,
} from "./deviceStore";

const HOUR = 3_600_000;

/** An in-memory Storage, so these tests run in the node environment without a DOM. */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
}

/** A Storage that throws on every access, like Safari's private mode or a full quota. */
const throwingStorage = new Proxy(new MemoryStorage(), {
  get() {
    return () => {
      throw new DOMException("quota", "QuotaExceededError");
    };
  },
}) as Storage;

const k = agentStorageKey("u1", "p1");
const conv: Omit<StoredConversation, "savedAt"> = {
  display: [
    { id: "m1", role: "user", text: "Hallo" },
    { id: "m2", role: "assistant", text: "Hi!" },
  ],
  history: [
    { role: "user", content: "Hallo" },
    { role: "assistant", content: "Hi!" },
  ],
  pending: null,
};

describe("deviceStore", () => {
  it("keys by user and project", () => {
    expect(k).toBe(`${AGENT_STORAGE_PREFIX}u1.p1`);
    expect(AGENT_STORAGE_PREFIX).toBe("smartlists.agent.v1.");
  });

  it("round-trips a conversation", () => {
    const s = new MemoryStorage();
    saveConversation(s, k, conv, 1000);
    expect(loadConversation(s, k, 2000)).toEqual({ ...conv, savedAt: 1000 });
  });

  it("round-trips a pending message", () => {
    const s = new MemoryStorage();
    saveConversation(s, k, { ...conv, pending: { text: "Noch da?" } }, 0);
    expect(loadConversation(s, k, 0)?.pending).toEqual({ text: "Noch da?" });
  });

  it("returns null and removes an entry older than 12 hours", () => {
    const s = new MemoryStorage();
    saveConversation(s, k, conv, 0);
    expect(loadConversation(s, k, 12 * HOUR + 1)).toBeNull();
    expect(s.getItem(k)).toBeNull();
  });

  it("keeps an entry at exactly 12 hours", () => {
    const s = new MemoryStorage();
    saveConversation(s, k, conv, 0);
    expect(loadConversation(s, k, 12 * HOUR)).not.toBeNull();
  });

  it("treats corrupt JSON and a wrong shape as no conversation", () => {
    const s = new MemoryStorage();
    for (const raw of ["{nope", JSON.stringify({ savedAt: "x" }), JSON.stringify({ savedAt: 0, display: "x", history: [], pending: null }), "null"]) {
      s.setItem(k, raw);
      expect(loadConversation(s, k, 0)).toBeNull();
      expect(s.getItem(k)).toBeNull();
    }
  });

  it("keeps only the newest 200 display messages", () => {
    const s = new MemoryStorage();
    const display = Array.from({ length: MAX_DISPLAY_MESSAGES + 5 }, (_, i) => ({ id: `m${i}`, role: "user" as const, text: `${i}` }));
    saveConversation(s, k, { ...conv, display }, 0);
    const loaded = loadConversation(s, k, 0)!;
    expect(loaded.display).toHaveLength(200);
    expect(loaded.display[0].id).toBe("m5");
  });

  it("works with null storage and with a storage whose setItem throws", () => {
    expect(() => saveConversation(throwingStorage, k, conv, 0)).not.toThrow();
    expect(loadConversation(throwingStorage, k, 0)).toBeNull();
    expect(() => clearConversation(throwingStorage, k)).not.toThrow();
    expect(() => clearAllConversations(throwingStorage)).not.toThrow();
    expect(() => saveConversation(null, k, conv, 0)).not.toThrow();
    expect(loadConversation(null, k, 0)).toBeNull();
    expect(() => clearAllConversations(null)).not.toThrow();
  });

  it("clearConversation removes one conversation", () => {
    const s = new MemoryStorage();
    saveConversation(s, k, conv, 0);
    clearConversation(s, k);
    expect(s.getItem(k)).toBeNull();
  });

  it("clearAllConversations removes every agent key and nothing else", () => {
    const s = new MemoryStorage();
    saveConversation(s, agentStorageKey("u1", "p1"), conv, 0);
    saveConversation(s, agentStorageKey("u2", "p2"), conv, 0);
    s.setItem("other.app.key", "keep");
    clearAllConversations(s);
    expect(s.length).toBe(1);
    expect(s.getItem("other.app.key")).toBe("keep");
  });

  it("restores a valid card and drops a malformed card without dropping the bubble", () => {
    const proposal: Proposal = {
      id: "p1", replaces: null, kind: "add_entries", listId: "l1", listName: "Einkauf",
      lines: [{ id: "a", name: "Milch", catalogItemId: null, quantity: null, unit: null, category: null, badge: { kind: "new" } }],
    };
    const good = { proposal, state: { ...initialCardState(proposal), status: "applied" as const } };
    const s = new MemoryStorage();
    // Written through JSON directly so the malformed card bypasses the type system, like damaged storage would.
    s.setItem(k, JSON.stringify({
      ...conv,
      savedAt: 0,
      display: [
        { id: "m1", role: "assistant", text: "Vorschlag", cards: [good, { proposal: { id: "x" }, state: {} }] },
        { id: "m2", role: "assistant", text: "Kaputt", cards: [{ nope: true }] },
        { id: "m3", role: "user", text: "Ohne Karten" },
      ],
    }));
    const loaded = loadConversation(s, k, 0);
    expect(loaded?.display).toHaveLength(3);
    expect(loaded?.display[0].cards).toEqual([good]);
    // A bubble whose cards are all damaged keeps its text and simply has no cards.
    expect(loaded?.display[1]).toEqual({ id: "m2", role: "assistant", text: "Kaputt" });
    expect(loaded?.display[2]).toEqual({ id: "m3", role: "user", text: "Ohne Karten" });
  });

  it("drops a card with damaged NESTED content but keeps the bubble and its good card", () => {
    const base = { replaces: null, listId: "l1", listName: "Einkauf" };
    const line = { id: "a", name: "Milch", catalogItemId: null, quantity: null, unit: null, category: null };
    const state = { status: "open", disabled: [], switched: [], name: null, result: null, error: null, reported: false };
    const good = { proposal: { ...base, id: "ok", kind: "add_entries", lines: [{ ...line, badge: { kind: "new" } }] }, state };
    const brokenBadge = { proposal: { ...base, id: "b1", kind: "add_entries", lines: [{ ...line, badge: { kind: "similar" } }] }, state };
    const brokenRecipes = { proposal: { ...base, id: "b2", kind: "new_list", name: "X", lines: [], recipes: [null] }, state };
    const s = new MemoryStorage();
    s.setItem(k, JSON.stringify({ ...conv, savedAt: 0, display: [{ id: "m1", role: "assistant", text: "Hi", cards: [brokenBadge, good, brokenRecipes] }] }));
    const loaded = loadConversation(s, k, 0);
    expect(loaded?.display).toHaveLength(1);
    expect(loaded?.display[0].cards?.map((c) => c.proposal.id)).toEqual(["ok"]);
  });
});
