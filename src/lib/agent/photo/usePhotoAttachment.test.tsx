// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { agentStorageKey, getDeviceStorage, saveConversation } from "../history/deviceStore";
import { PhotoDecodeError, PhotoTooLargeError } from "./downscale";
import { createMemoryPhotoStore, pendingPhotoKey, type PhotoStore } from "./pendingPhoto";
import { photoDisplayText, usePhotoAttachment } from "./usePhotoAttachment";

const DATA = "data:image/jpeg;base64,AAAA";
const KEY = pendingPhotoKey("u1", "p1");
const file = new File(["x"], "a.jpg", { type: "image/jpeg" });
const okDownscale = async () => ({ dataUrl: DATA, width: 10, height: 10 });

/** Puts a `pending` message into the stored conversation, like a send that never got its answer. */
function storePending(text = "") {
  saveConversation(getDeviceStorage(), agentStorageKey("u1", "p1"), { display: [], history: [], pending: { text } }, Date.now());
}

beforeEach(() => localStorage.clear());

describe("photoDisplayText", () => {
  it("is the label alone, or the label and the text", () => {
    expect(photoDisplayText("")).toBe("[Foto]");
    expect(photoDisplayText("Bitte")).toBe("[Foto]\nBitte");
  });
});

describe("usePhotoAttachment", () => {
  it("attaches, sends, and settles", async () => {
    const store = createMemoryPhotoStore();
    const { result } = renderHook(() => usePhotoAttachment("u1", "p1", { store, downscale: okDownscale }));
    act(() => result.current.slot.onChoose(file));
    await waitFor(() => expect(result.current.attached).toBe(true));
    let image;
    await act(async () => { image = await result.current.beginSend(); });
    expect(image).toEqual({ dataUrl: DATA });
    expect(result.current.pendingThumbnail).toBe(DATA);
    expect(result.current.attached).toBe(false);
    expect((await store.get(KEY))?.dataUrl).toBe(DATA);
    act(() => result.current.settle());
    expect(result.current.pendingThumbnail).toBeNull();
    await waitFor(async () => expect(await store.get(KEY)).toBeNull());
  });

  it("returns undefined from beginSend without a photo", async () => {
    const { result } = renderHook(() => usePhotoAttachment("u1", "p1", { store: createMemoryPhotoStore() }));
    await act(async () => { expect(await result.current.beginSend()).toBeUndefined(); });
  });

  it("puts the photo back after a failure and keeps it stored", async () => {
    const store = createMemoryPhotoStore();
    const { result } = renderHook(() => usePhotoAttachment("u1", "p1", { store, downscale: okDownscale }));
    act(() => result.current.slot.onChoose(file));
    await waitFor(() => expect(result.current.attached).toBe(true));
    await act(async () => { await result.current.beginSend(); });
    act(() => result.current.restoreAfterFailure());
    expect(result.current.attached).toBe(true);
    expect(result.current.slot.attached).toBe(DATA);
    expect(await store.get(KEY)).not.toBeNull();
  });

  it("maps downscale errors to German messages", async () => {
    let fail: Error = new PhotoTooLargeError();
    const { result } = renderHook(() =>
      usePhotoAttachment("u1", "p1", { store: createMemoryPhotoStore(), downscale: async () => { throw fail; } }),
    );
    act(() => result.current.slot.onChoose(file));
    await waitFor(() => expect(result.current.slot.error).toBe("Foto ist zu groß"));
    fail = new PhotoDecodeError();
    act(() => result.current.slot.onChoose(file));
    await waitFor(() => expect(result.current.slot.error).toBe("Foto konnte nicht gelesen werden"));
    expect(result.current.attached).toBe(false);
  });

  it("removing deletes the stored photo", async () => {
    const store = createMemoryPhotoStore();
    const { result } = renderHook(() => usePhotoAttachment("u1", "p1", { store, downscale: okDownscale }));
    act(() => result.current.slot.onChoose(file));
    await waitFor(() => expect(result.current.attached).toBe(true));
    await act(async () => { await result.current.beginSend(); });
    act(() => result.current.restoreAfterFailure());
    act(() => result.current.slot.onRemove());
    expect(result.current.attached).toBe(false);
    await waitFor(async () => expect(await store.get(KEY)).toBeNull());
  });

  it("re-attaches a stored photo when a pending message exists", async () => {
    const store = createMemoryPhotoStore();
    await store.put(KEY, { dataUrl: DATA, savedAt: Date.now() });
    storePending("");
    const { result } = renderHook(() => usePhotoAttachment("u1", "p1", { store }));
    await waitFor(() => expect(result.current.attached).toBe(true));
    expect(result.current.slot.attached).toBe(DATA);
  });

  it("deletes an orphan: a stored photo without a pending message", async () => {
    const store = createMemoryPhotoStore();
    await store.put(KEY, { dataUrl: DATA, savedAt: Date.now() });
    const { result } = renderHook(() => usePhotoAttachment("u1", "p1", { store }));
    await waitFor(async () => expect(await store.get(KEY)).toBeNull());
    expect(result.current.attached).toBe(false);
  });

  it("does not hang Senden when the store never settles", async () => {
    const hanging: PhotoStore = { ...createMemoryPhotoStore(), put: () => new Promise(() => {}) };
    const { result } = renderHook(() => usePhotoAttachment("u1", "p1", { store: hanging, downscale: okDownscale }));
    act(() => result.current.slot.onChoose(file));
    await waitFor(() => expect(result.current.attached).toBe(true));
    let image;
    await act(async () => { image = await result.current.beginSend(); });
    expect(image).toEqual({ dataUrl: DATA });
  }, 5000);
});
