// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DrawerContext } from "@/components/nav/DrawerContext";
import { agentStorageKey, saveConversation } from "@/lib/agent/history/deviceStore";
import { createMemoryPhotoStore, pendingPhotoKey } from "@/lib/agent/photo/pendingPhoto";

const DATA = "data:image/jpeg;base64,AAAA";

// One shared memory store stands in for IndexedDB (jsdom has none); the downscaler is faked because
// jsdom has no createImageBitmap/canvas. Hoisted: vi.mock factories run before the imports.
const mocks = vi.hoisted(() => ({ store: null as unknown as ReturnType<typeof createMemoryPhotoStore> }));
vi.mock("@/lib/agent/photo/pendingPhoto", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/agent/photo/pendingPhoto")>();
  mocks.store = original.createMemoryPhotoStore();
  return { ...original, getDevicePhotoStore: () => mocks.store };
});
vi.mock("@/lib/agent/photo/downscale", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/agent/photo/downscale")>();
  return { ...original, downscalePhoto: async () => ({ dataUrl: "data:image/jpeg;base64,AAAA", width: 1, height: 1 }) };
});

import { AssistantChat } from "./AssistantChat";

const KEY = agentStorageKey("u1", "p1");
const PHOTO_KEY = pendingPhotoKey("u1", "p1");
const file = new File(["x"], "a.jpg", { type: "image/jpeg" });

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function renderChat() {
  return render(
    <DrawerContext.Provider value={{ isOpen: false, open: () => {}, close: () => {} }}>
      <AssistantChat projectId="p1" userId="u1" />
    </DrawerContext.Provider>,
  );
}

/** Attaches a photo through the hidden file input, like the user's file picker would. */
async function attach() {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await userEvent.upload(input, file);
  await screen.findByRole("button", { name: "Foto entfernen" });
}

beforeEach(async () => {
  localStorage.clear();
  await mocks.store.clear();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AssistantChat with a photo", () => {
  it("sends a photo without text, shows it in flight, and stores only the label", async () => {
    let answer!: (r: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await attach();
    await userEvent.click(screen.getByRole("button", { name: "Senden" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).message).toEqual({ text: "", image: { dataUrl: DATA } });
    // In flight: the thumbnail is visible, the photo is in the store.
    expect(screen.getByRole("img", { name: "Foto" })).toBeInTheDocument();
    expect(await mocks.store.get(PHOTO_KEY)).not.toBeNull();

    answer(json({ reply: "Ich sehe eine Liste.", proposals: [], history: [
      { role: "user", content: "[Foto — mit dieser Nachricht gesendet, nicht mehr verfügbar]" },
      { role: "assistant", content: "Ich sehe eine Liste." },
    ] }));
    await screen.findByText("Ich sehe eine Liste.");
    expect(screen.getByText("[Foto]")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Foto" })).toBeNull();
    expect(localStorage.getItem(KEY)).not.toContain("base64");
    await waitFor(async () => expect(await mocks.store.get(PHOTO_KEY)).toBeNull());
  });

  it("shows the label and the text for a photo with text", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ reply: "ok", proposals: [], history: [] })));
    renderChat();
    await attach();
    await userEvent.type(screen.getByRole("textbox", { name: "Nachricht" }), "Bitte als Liste");
    await userEvent.click(screen.getByRole("button", { name: "Senden" }));
    await screen.findByText("ok");
    expect(screen.getByText((_, el) => el?.tagName === "P" && el.textContent === "[Foto]\nBitte als Liste")).toBeInTheDocument();
  });

  it("puts the photo back after a lost answer and resends it", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(json({ reply: "da", proposals: [], history: [] }));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await attach();
    await userEvent.click(screen.getByRole("button", { name: "Senden" }));
    await screen.findByText("Antwort nicht angekommen");
    expect(await screen.findByRole("button", { name: "Foto entfernen" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Erneut senden" }));
    await screen.findByText("da");
    const second = JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(second.message.image).toEqual({ dataUrl: DATA });
  });

  it("restores text and photo after a reload and resends them", async () => {
    saveConversation(window.localStorage, KEY, { display: [], history: [], pending: { text: "" } }, Date.now());
    await mocks.store.put(PHOTO_KEY, { dataUrl: DATA, savedAt: Date.now() });
    const fetchMock = vi.fn(async () => json({ reply: "wieder da", proposals: [], history: [] }));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await screen.findByText("Antwort nicht angekommen");
    await screen.findByRole("button", { name: "Foto entfernen" });
    await userEvent.click(screen.getByRole("button", { name: "Erneut senden" }));
    await screen.findByText("wieder da");
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.message).toEqual({ text: "", image: { dataUrl: DATA } });
  });

  it("renders a proposal card after a photo turn", async () => {
    // Same shape as the server's new_list proposal (see AssistantChat.test.tsx).
    const proposal = {
      id: "p1", replaces: null, kind: "new_list", listId: "list-p1", name: "Wocheneinkauf",
      lines: [{ id: "line-p1", name: "Milch", catalogItemId: "c1", quantity: 1, unit: "l", category: null, badge: { kind: "existing" } }],
      recipes: [],
    };
    vi.stubGlobal("fetch", vi.fn(async () => json({ reply: "Hier die Liste.", proposals: [proposal], history: [] })));
    renderChat();
    await attach();
    await userEvent.click(screen.getByRole("button", { name: "Senden" }));
    await screen.findByText("Hier die Liste.");
    expect(await screen.findByRole("button", { name: "Übernehmen" })).toBeInTheDocument();
  });

  it("deletes the stored photo on Neuer Chat", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ reply: "ok", proposals: [], history: [] })));
    renderChat();
    await attach();
    await mocks.store.put(PHOTO_KEY, { dataUrl: DATA, savedAt: Date.now() });
    await userEvent.click(screen.getByRole("button", { name: "Senden" }));
    await screen.findByText("ok");
    await mocks.store.put(PHOTO_KEY, { dataUrl: DATA, savedAt: Date.now() });
    await userEvent.click(screen.getByRole("button", { name: "Neuer Chat" }));
    await userEvent.click(await screen.findByRole("button", { name: /Chat verwerfen/ }));
    await waitFor(async () => expect(await mocks.store.get(PHOTO_KEY)).toBeNull());
  });
});
