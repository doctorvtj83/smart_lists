import { afterEach, describe, expect, it, vi } from "vitest";
import { HISTORY_TTL_HOURS } from "../config";
import {
  PENDING_PHOTO_SAVE_TIMEOUT_MS,
  clearAllPendingPhotos,
  createIndexedDbPhotoStore,
  createMemoryPhotoStore,
  deletePendingPhoto,
  loadPendingPhoto,
  pendingPhotoKey,
  savePendingPhoto,
  type PhotoStore,
} from "./pendingPhoto";

afterEach(() => vi.useRealTimers());

const TTL_MS = HISTORY_TTL_HOURS * 3_600_000;

describe("pending photo logic (memory store)", () => {
  it("saves and loads within the TTL, and deletes an expired record on load", async () => {
    const store = createMemoryPhotoStore();
    const key = pendingPhotoKey("u1", "p1");
    await savePendingPhoto(store, key, "data:image/jpeg;base64,AAAA", 1_000);
    expect(await loadPendingPhoto(store, key, 1_000 + 5)).toBe("data:image/jpeg;base64,AAAA");
    expect(await loadPendingPhoto(store, key, 1_000 + TTL_MS + 1)).toBeNull();
    // The expired record is gone, not just hidden.
    expect(await store.get(key)).toBeNull();
  });

  it("keys by user and project", async () => {
    const store = createMemoryPhotoStore();
    expect(pendingPhotoKey("u1", "p1")).toBe("smartlists.agent.photo.v1.u1.p1");
    expect(pendingPhotoKey("u1", "p1")).not.toBe(pendingPhotoKey("u2", "p1"));
    await savePendingPhoto(store, pendingPhotoKey("u1", "p1"), "x", 1);
    expect(await loadPendingPhoto(store, pendingPhotoKey("u2", "p1"), 2)).toBeNull();
  });

  it("deletes one record or all of them", async () => {
    const store = createMemoryPhotoStore();
    await savePendingPhoto(store, "a", "1", 1);
    await savePendingPhoto(store, "b", "2", 1);
    await deletePendingPhoto(store, "a");
    expect(await store.get("a")).toBeNull();
    expect(await store.get("b")).not.toBeNull();
    await clearAllPendingPhotos(store);
    expect(await store.get("b")).toBeNull();
  });
});

describe("a broken store never blocks or throws", () => {
  it("bounds a save whose put never settles", async () => {
    vi.useFakeTimers();
    const hanging: PhotoStore = { ...createMemoryPhotoStore(), put: () => new Promise(() => {}) };
    let done = false;
    const pending = savePendingPhoto(hanging, "k", "x", 1, 20).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(25);
    await pending;
    expect(done).toBe(true);
    expect(PENDING_PHOTO_SAVE_TIMEOUT_MS).toBe(1_000);
  });

  it("swallows rejections on save, load and delete", async () => {
    const failing: PhotoStore = {
      get: () => Promise.reject(new Error("x")),
      put: () => Promise.reject(new Error("x")),
      delete: () => Promise.reject(new Error("x")),
      clear: () => Promise.reject(new Error("x")),
    };
    await expect(savePendingPhoto(failing, "k", "x", 1)).resolves.toBeUndefined();
    await expect(loadPendingPhoto(failing, "k", 1)).resolves.toBeNull();
    await expect(deletePendingPhoto(failing, "k")).resolves.toBeUndefined();
    await expect(clearAllPendingPhotos(failing)).resolves.toBeUndefined();
  });
});

describe("createIndexedDbPhotoStore", () => {
  it("is a no-op store without a factory", async () => {
    const store = createIndexedDbPhotoStore(null);
    await expect(store.put("k", { dataUrl: "x", savedAt: 1 })).resolves.toBeUndefined();
    await expect(store.get("k")).resolves.toBeNull();
    await expect(store.delete("k")).resolves.toBeUndefined();
    await expect(store.clear()).resolves.toBeUndefined();
  });

  it("treats a throwing open() as 'nothing stored'", async () => {
    const factory = { open() { throw new Error("SecurityError"); } } as unknown as IDBFactory;
    const store = createIndexedDbPhotoStore(factory);
    await expect(store.get("k")).resolves.toBeNull();
    await expect(store.put("k", { dataUrl: "x", savedAt: 1 })).resolves.toBeUndefined();
  });
});
