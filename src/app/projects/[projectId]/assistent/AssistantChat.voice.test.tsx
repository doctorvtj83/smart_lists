// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DrawerContext } from "@/components/nav/DrawerContext";
import { FakeVoiceInput } from "@/lib/agent/voice/fake";

// One shared fake stands in for the real recorder/recognizer (jsdom has neither). `mocks.fake` is
// mutable so the "unsupported" test can swap in FakeVoiceInput(false). Hoisted because vi.mock
// factories run before the imports.
const mocks = vi.hoisted(() => ({ fake: null as unknown as FakeVoiceInput }));
vi.mock("@/lib/agent/voice/createVoiceInput", () => ({ createVoiceInput: () => mocks.fake }));
// The photo test needs the same jsdom stand-ins as AssistantChat.photo.test.tsx: no IndexedDB and
// no createImageBitmap/canvas, so the photo store is in-memory and the downscaler is faked.
vi.mock("@/lib/agent/photo/pendingPhoto", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/agent/photo/pendingPhoto")>();
  const store = original.createMemoryPhotoStore();
  return { ...original, getDevicePhotoStore: () => store };
});
vi.mock("@/lib/agent/photo/downscale", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/agent/photo/downscale")>();
  return { ...original, downscalePhoto: async () => ({ dataUrl: "data:image/jpeg;base64,AAAA", width: 1, height: 1 }) };
});

import { AssistantChat } from "./AssistantChat";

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

beforeEach(() => {
  localStorage.clear();
  mocks.fake = new FakeVoiceInput();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AssistantChat with voice input", () => {
  it("places the mic button left of the text field", () => {
    vi.stubGlobal("fetch", vi.fn());
    renderChat();
    const photo = screen.getByRole("button", { name: "Foto hinzufügen" });
    const mic = screen.getByRole("button", { name: "Spracheingabe" });
    const field = screen.getByRole("textbox", { name: "Nachricht" });
    const send = screen.getByRole("button", { name: "Senden" });
    // DOM order: photo -> mic -> textbox -> send.
    const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(photo, mic)).toBe(true);
    expect(follows(mic, field)).toBe(true);
    expect(follows(field, send)).toBe(true);
  });

  it("appends a transcript to the typed text and lets the user edit it before sending", async () => {
    const fetchMock = vi.fn(async () => json({ reply: "ok", proposals: [], history: [] }));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    const field = screen.getByRole("textbox", { name: "Nachricht" });
    await userEvent.type(field, "Bitte");
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    act(() => mocks.fake.emitTranscript("Milch und Quark"));
    expect(field).toHaveValue("Bitte Milch und Quark");
    // A transcript is never auto-sent (A7).
    expect(fetchMock).not.toHaveBeenCalled();

    await userEvent.type(field, " dazu");
    await userEvent.click(screen.getByRole("button", { name: "Senden" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).message.text).toBe("Bitte Milch und Quark dazu");
  });

  it("cancels listening when the message is sent", async () => {
    const fetchMock = vi.fn(async () => json({ reply: "ok", proposals: [], history: [] }));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    const field = screen.getByRole("textbox", { name: "Nachricht" });
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    expect(mocks.fake.started).toBe(1);
    await userEvent.type(field, "Hallo");
    await userEvent.click(screen.getByRole("button", { name: "Senden" }));
    await screen.findByText("ok");
    expect(mocks.fake.cancels).toBe(1);
    // A late transcript lands nowhere: the session is over.
    act(() => mocks.fake.emitTranscript("zu spät"));
    expect(field).toHaveValue("");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ends a running dictation when Neuer Chat is confirmed", async () => {
    // Regression (final review): the composer stays mounted and enabled across "Neuer Chat", so
    // neither the disabled nor the unmount cancel path ran and the mic stayed live.
    vi.stubGlobal("fetch", vi.fn(async () => json({ reply: "ok", proposals: [], history: [] })));
    renderChat();
    const field = screen.getByRole("textbox", { name: "Nachricht" });
    await userEvent.type(field, "Hallo");
    await userEvent.click(screen.getByRole("button", { name: "Senden" }));
    await screen.findByText("ok");
    // A conversation exists now, so the header offers "Neuer Chat".
    await userEvent.click(screen.getByRole("button", { name: "Spracheingabe" }));
    expect(mocks.fake.started).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Neuer Chat" }));
    await userEvent.click(screen.getByRole("button", { name: /Chat verwerfen/ }));
    expect(mocks.fake.cancels).toBe(1);
    // A late transcript lands nowhere: the fresh draft stays empty.
    act(() => mocks.fake.emitTranscript("zu spät"));
    expect(field).toHaveValue("");
  });

  it("hides the mic where voice is unsupported", () => {
    mocks.fake = new FakeVoiceInput(false);
    vi.stubGlobal("fetch", vi.fn());
    renderChat();
    expect(screen.queryByRole("button", { name: "Spracheingabe" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Nachricht" })).toBeInTheDocument();
  });

  it("still lets a photo-only message be sent while the mic is present", async () => {
    // canSend is unchanged by the mic: a photo alone enables Senden with an empty field.
    vi.stubGlobal("fetch", vi.fn(async () => json({ reply: "ok", proposals: [], history: [] })));
    renderChat();
    expect(screen.getByRole("button", { name: "Spracheingabe" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Senden" })).toBeDisabled();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(input, new File(["x"], "a.jpg", { type: "image/jpeg" }));
    await screen.findByRole("button", { name: "Foto entfernen" });
    expect(screen.getByRole("button", { name: "Senden" })).toBeEnabled();
  });
});
