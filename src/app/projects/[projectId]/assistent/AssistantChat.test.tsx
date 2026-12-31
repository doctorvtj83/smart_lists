// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DrawerContext } from "@/components/nav/DrawerContext";
import { agentStorageKey, saveConversation, type StoredConversation } from "@/lib/agent/history/deviceStore";
import { INVALID_HISTORY_MESSAGE } from "@/lib/agent/history/validate";
import { AssistantChat } from "./AssistantChat";

const KEY = agentStorageKey("u1", "p1");
const scrollIntoView = vi.fn();

/** A fetch Response carrying JSON. */
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A successful turn answer: the server echoes the history with the new user + assistant messages. */
function turnAnswer(text: string, reply: string, history: unknown[] = []) {
  return json({ reply, history: [...history, { role: "user", content: text }, { role: "assistant", content: reply }] });
}

function renderChat() {
  return render(
    <DrawerContext.Provider value={{ isOpen: false, open: () => {}, close: () => {} }}>
      <AssistantChat projectId="p1" userId="u1" />
    </DrawerContext.Provider>,
  );
}

function stored(): StoredConversation | null {
  const raw = localStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : null;
}

/** Types into the composer and presses Senden. */
async function send(text: string) {
  await userEvent.type(screen.getByRole("textbox", { name: "Nachricht" }), text);
  await userEvent.click(screen.getByRole("button", { name: "Senden" }));
}

beforeEach(() => {
  localStorage.clear();
  // jsdom implements no layout, so scrollIntoView does not exist there.
  Element.prototype.scrollIntoView = scrollIntoView;
  scrollIntoView.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AssistantChat", () => {
  it("shows only the composer in an empty chat", () => {
    renderChat();
    expect(screen.getByPlaceholderText("Nachricht an den Assistenten")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Neuer Chat" })).toBeNull();
    // A11: no chips, no example prompts — the only buttons are the drawer trigger and Senden.
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
      "Menü öffnen",
      "Senden",
    ]);
  });

  it("sends, shows „denkt nach…“, then the reply, and stores the turn", async () => {
    let answer!: (r: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();

    await send("Hi");
    expect(screen.getByText("Hi")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("denkt nach…");
    expect(screen.getByRole("textbox", { name: "Nachricht" })).toHaveValue("");
    // Stored as pending BEFORE the answer arrives (§6.1).
    expect(stored()?.pending).toEqual({ text: "Hi" });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/projects/p1/agent");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ history: [], message: { text: "Hi" } });

    answer(turnAnswer("Hi", "Hallo!"));
    expect(await screen.findByText("Hallo!")).toBeInTheDocument();
    expect(screen.queryByText("denkt nach…")).toBeNull();
    expect(stored()?.pending).toBeNull();
    expect(stored()?.display.map((m) => m.text)).toEqual(["Hi", "Hallo!"]);
    expect(stored()?.history).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Neuer Chat" })).toBeInTheDocument();
  });

  it("sends the stored history with the next message", async () => {
    const fetchMock = vi.fn(async () => turnAnswer("Hi", "Hallo!"));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await send("Hi");
    await screen.findByText("Hallo!");

    fetchMock.mockImplementationOnce(async () => turnAnswer("Und?", "Gut.", [{ role: "user", content: "Hi" }, { role: "assistant", content: "Hallo!" }]));
    await send("Und?");
    await screen.findByText("Gut.");
    const body = JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(body.history).toEqual([{ role: "user", content: "Hi" }, { role: "assistant", content: "Hallo!" }]);
  });

  it("sends exactly one request when Senden is clicked twice", async () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await userEvent.type(screen.getByRole("textbox", { name: "Nachricht" }), "Hi");
    const button = screen.getByRole("button", { name: "Senden" });
    await userEvent.click(button);
    await userEvent.type(screen.getByRole("textbox", { name: "Nachricht" }), "Nochmal{Enter}");
    await userEvent.click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("restores a stored conversation and scrolls to the end", () => {
    saveConversation(localStorage, KEY, {
      display: [
        { id: "1", role: "user", text: "Frage" },
        { id: "2", role: "assistant", text: "Antwort" },
      ],
      history: [],
      pending: null,
    }, Date.now());
    renderChat();
    expect(screen.getByText("Frage")).toBeInTheDocument();
    expect(screen.getByText("Antwort")).toBeInTheDocument();
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it("discards a conversation older than 12 hours", () => {
    saveConversation(localStorage, KEY, { display: [{ id: "1", role: "user", text: "Alt" }], history: [], pending: null }, Date.now() - 13 * 3_600_000);
    renderChat();
    expect(screen.queryByText("Alt")).toBeNull();
  });

  it("restores a pending message with „Antwort nicht angekommen“ and resends it", async () => {
    saveConversation(localStorage, KEY, { display: [], history: [], pending: { text: "Noch da?" } }, Date.now());
    const fetchMock = vi.fn(async () => turnAnswer("Noch da?", "Ja!"));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    expect(screen.getByRole("textbox", { name: "Nachricht" })).toHaveValue("Noch da?");
    const banner = screen.getByRole("status");
    expect(banner).toHaveTextContent("Antwort nicht angekommen");
    await userEvent.click(within(banner).getByRole("button", { name: "Erneut senden" }));
    expect(await screen.findByText("Ja!")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("puts the text back and offers „Erneut senden“ after a network error", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await send("Hi");
    expect(await screen.findByText("Antwort nicht angekommen")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nachricht" })).toHaveValue("Hi");
    // The pending bubble is gone, so a resend does not show the message twice.
    expect(screen.queryAllByText("Hi", { selector: "p" })).toHaveLength(0);
    expect(stored()?.pending).toEqual({ text: "Hi" });

    fetchMock.mockImplementationOnce(async () => turnAnswer("Hi", "Da bin ich."));
    await userEvent.click(screen.getByRole("button", { name: "Erneut senden" }));
    expect(await screen.findByText("Da bin ich.")).toBeInTheDocument();
    expect(screen.queryByText("Antwort nicht angekommen")).toBeNull();
  });

  it("shows „Assistent gerade nicht erreichbar“ on 502", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "Assistent gerade nicht erreichbar" }, 502)));
    renderChat();
    await send("Hi");
    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("Assistent gerade nicht erreichbar");
    expect(within(banner).getByRole("button", { name: "Erneut senden" })).toBeInTheDocument();
  });

  it("offers „Neuer Chat“ when the server rejects the history", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: INVALID_HISTORY_MESSAGE }, 400)));
    renderChat();
    await send("Hi");
    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent(INVALID_HISTORY_MESSAGE);
    await userEvent.click(within(banner).getByRole("button", { name: "Neuer Chat" }));
    expect(screen.getByRole("button", { name: /Chat verwerfen/ })).toBeInTheDocument();
  });

  it("discards the chat after confirming „Chat verwerfen“", async () => {
    saveConversation(localStorage, KEY, { display: [{ id: "1", role: "user", text: "Frage" }], history: [], pending: null }, Date.now());
    renderChat();
    await userEvent.click(screen.getByRole("button", { name: "Neuer Chat" }));
    const option = screen.getByRole("button", { name: /Chat verwerfen/ });
    expect(option).toHaveTextContent("Der bisherige Verlauf wird von diesem Gerät gelöscht.");
    await userEvent.click(option);
    await waitFor(() => expect(screen.queryByText("Frage")).toBeNull());
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(screen.queryByRole("button", { name: "Neuer Chat" })).toBeNull();
  });

  it("works when storage is unavailable", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    vi.stubGlobal("fetch", vi.fn(async () => turnAnswer("Hi", "Hallo!")));
    renderChat();
    await send("Hi");
    expect(await screen.findByText("Hallo!")).toBeInTheDocument();
  });
});
