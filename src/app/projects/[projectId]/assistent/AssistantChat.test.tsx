// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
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
    // A11: no chips, no example prompts — the only buttons are the drawer trigger, the photo button
    // (Slice 25, spec §8 requires it; A11 forbids chips and example prompts, not this control) and Senden.
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
      "Menü öffnen",
      "Foto hinzufügen",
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
    // Typed as fetch: an always-throwing body alone infers Promise<never>, which mockImplementationOnce rejects.
    const fetchMock = vi.fn<typeof fetch>(async () => {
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

  // Final review: only a rejected REQUEST (400/404/413) makes a new chat the way out. Anything
  // transient — a 500 from a DB hiccup, a function timeout without a JSON body — must offer a resend.
  it("offers „Erneut senden“, not „Neuer Chat“, on a 500", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "Interner Fehler" }, 500)));
    renderChat();
    await send("Hi");
    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("Interner Fehler");
    expect(within(banner).getByRole("button", { name: "Erneut senden" })).toBeInTheDocument();
  });

  it("treats an answer without a JSON body (function timeout) as a lost answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("An error occurred", { status: 504 })));
    renderChat();
    await send("Hi");
    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("Antwort nicht angekommen");
    expect(within(banner).getByRole("button", { name: "Erneut senden" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nachricht" })).toHaveValue("Hi");
  });

  it("asks to sign in again when the session has expired, keeping the chat", async () => {
    saveConversation(localStorage, KEY, { display: [{ id: "1", role: "user", text: "Frage" }], history: [], pending: null }, Date.now());
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "Nicht angemeldet" }, 401)));
    renderChat();
    await send("Hi");
    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("Sitzung abgelaufen — bitte neu anmelden.");
    expect(within(banner).queryByRole("button", { name: "Neuer Chat" })).toBeNull();
    expect(screen.getByText("Frage")).toBeInTheDocument();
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

  // Final review: an answer that arrives after the chat was discarded must not bring it back.
  it("keeps a chat discarded during a request discarded when the answer arrives", async () => {
    saveConversation(localStorage, KEY, { display: [{ id: "1", role: "user", text: "Frage" }], history: [], pending: null }, Date.now());
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
    renderChat();
    await send("Hi");
    await userEvent.click(screen.getByRole("button", { name: "Neuer Chat" }));
    await userEvent.click(screen.getByRole("button", { name: /Chat verwerfen/ }));

    answer(turnAnswer("Hi", "Späte Antwort"));
    // Let the late response settle before asserting it changed nothing.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.queryByText("Späte Antwort")).toBeNull();
    expect(screen.queryByText("Frage")).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("can send in the new chat while the discarded request is still pending", async () => {
    const answers: Array<(r: Response) => void> = [];
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => answers.push(resolve)));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await send("Alt");
    await userEvent.click(screen.getByRole("button", { name: "Neuer Chat" }));
    await userEvent.click(screen.getByRole("button", { name: /Chat verwerfen/ }));
    await send("Neu");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // The old answer arrives first and must neither show nor unlock anything; then the new one.
    answers[0](turnAnswer("Alt", "Alte Antwort"));
    answers[1](turnAnswer("Neu", "Neue Antwort"));
    expect(await screen.findByText("Neue Antwort")).toBeInTheDocument();
    expect(screen.queryByText("Alte Antwort")).toBeNull();
  });

  // Sign-out clears storage and navigates away (soft navigation: the JS context lives on), so a
  // request still in flight must not write the conversation back under the old key.
  it("does not save an answer that arrives after the screen was left", async () => {
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
    const { unmount } = renderChat();
    await send("Hi");
    unmount();
    localStorage.clear(); // what SignOutForm does
    answer(turnAnswer("Hi", "Späte Antwort"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(localStorage.getItem(KEY)).toBeNull();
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

/** A minimal new_list proposal (one existing line) as the server would return it. */
function newListProposal(id: string, replaces: string | null = null) {
  return {
    id,
    replaces,
    kind: "new_list",
    listId: `list-${id}`,
    name: "Wocheneinkauf",
    lines: [
      { id: `line-${id}`, name: "Milch", catalogItemId: "c1", quantity: 1, unit: "l", category: null, badge: { kind: "existing" } },
    ],
    recipes: [],
  };
}

/** A catalog proposal; its card title is „Katalog-Änderungen“. */
function catalogProposal(id: string) {
  return {
    id,
    replaces: null,
    kind: "catalog",
    changes: [{ id: "ch1", kind: "rename", catalogItemId: "c1", fromName: "Joghurd", newName: "Joghurt", lists: 4, recipes: 1 }],
    recipeLabelSingular: "Rezept",
    recipeLabelPlural: "Rezepte",
  };
}

/** A turn answer that carries proposal cards. */
function proposalAnswer(text: string, reply: string, proposals: unknown[]) {
  return json({ reply, proposals, history: [{ role: "user", content: text }, { role: "assistant", content: reply }] });
}

/** The parsed JSON body of the n-th fetch call. */
function bodyOfCall(fetchMock: ReturnType<typeof vi.fn>, n: number) {
  return JSON.parse(String((fetchMock.mock.calls[n] as unknown as [string, RequestInit])[1].body));
}

describe("AssistantChat proposal cards (Slice 24)", () => {
  it("renders a card, applies it, and stores the applied state", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => proposalAnswer("Liste", "Hier der Vorschlag.", [newListProposal("p1")]))
      .mockImplementationOnce(async () => json({ href: "/lists/list-p1", linkLabel: "Liste öffnen" }));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await send("Liste");
    await userEvent.click(await screen.findByRole("button", { name: "Übernehmen" }));
    expect(await screen.findByText("Übernommen")).toBeInTheDocument();
    expect(fetchMock.mock.calls[1][0]).toBe("/api/projects/p1/agent/apply");
    expect(bodyOfCall(fetchMock, 1)).toMatchObject({ kind: "new_list", proposalId: "p1", listId: "list-p1" });
    expect(stored()?.display[1].cards?.[0].state.status).toBe("applied");
  });

  it("restores the card states after a reload", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementationOnce(async () => proposalAnswer("Liste", "Vorschlag.", [newListProposal("p1")]))
        .mockImplementationOnce(async () => json({ href: null, linkLabel: null })),
    );
    const first = renderChat();
    await send("Liste");
    await userEvent.click(await screen.findByRole("button", { name: "Übernehmen" }));
    await screen.findByText("Übernommen");
    first.unmount();
    renderChat();
    expect(await screen.findByText("Übernommen")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Übernehmen" })).toBeNull();
  });

  it("reports a discarded card once with the next message, then never again", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => proposalAnswer("Prüf", "Vorschlag.", [catalogProposal("k1")]))
      .mockImplementationOnce(async () => turnAnswer("Weiter", "Ok."))
      .mockImplementationOnce(async () => turnAnswer("Nochmal", "Gut."));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await send("Prüf");
    await userEvent.click(await screen.findByRole("button", { name: "Verwerfen" }));
    await screen.findByText("Verworfen");
    await send("Weiter");
    await screen.findByText("Ok.");
    expect(bodyOfCall(fetchMock, 1).cardEvents).toEqual([
      { proposalId: "k1", status: "discarded", title: "Katalog-Änderungen" },
    ]);
    await send("Nochmal");
    await screen.findByText("Gut.");
    expect(bodyOfCall(fetchMock, 2).cardEvents).toBeUndefined();
  });

  it("marks the first card „ersetzt“ when a later proposal replaces it", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementationOnce(async () => proposalAnswer("Eins", "Erster.", [newListProposal("p1")]))
        .mockImplementationOnce(async () => proposalAnswer("Zwei", "Zweiter.", [newListProposal("p2", "p1")])),
    );
    renderChat();
    await send("Eins");
    await screen.findByRole("button", { name: "Übernehmen" });
    await send("Zwei");
    await screen.findByText("Zweiter.");
    expect(screen.getByText("ersetzt")).toBeInTheDocument();
    // Only the new card can still be applied.
    expect(screen.getAllByRole("button", { name: "Übernehmen" })).toHaveLength(1);
  });

  it("shows the server's apply error on the card and allows another try", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementationOnce(async () => proposalAnswer("Liste", "Vorschlag.", [newListProposal("p1")]))
        .mockImplementationOnce(async () => json({ error: "Die Liste ist bereits abgeschlossen" }, 409)),
    );
    renderChat();
    await send("Liste");
    await userEvent.click(await screen.findByRole("button", { name: "Übernehmen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Die Liste ist bereits abgeschlossen");
    expect(screen.getByRole("button", { name: "Übernehmen" })).toBeEnabled();
  });

  it("falls back to a generic card error on a network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementationOnce(async () => proposalAnswer("Liste", "Vorschlag.", [newListProposal("p1")]))
        .mockImplementationOnce(async () => {
          throw new TypeError("offline");
        }),
    );
    renderChat();
    await send("Liste");
    await userEvent.click(await screen.findByRole("button", { name: "Übernehmen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Übernehmen fehlgeschlagen — bitte erneut versuchen.");
  });

  it("sends exactly one apply request on a double click", async () => {
    let answerApply: (r: Response) => void = () => {};
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => proposalAnswer("Liste", "Vorschlag.", [newListProposal("p1")]))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (answerApply = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await send("Liste");
    const apply = await screen.findByRole("button", { name: "Übernehmen" });
    // Both clicks are dispatched synchronously inside ONE act(): React cannot re-render (and
    // disable the button) in between, so only the in-flight ref guard can stop the second one.
    act(() => {
      apply.click();
      apply.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 turn + 1 apply
    answerApply(json({ href: null, linkLabel: null }));
    await screen.findByText("Übernommen");
  });

  // ---- Deferred-response scenarios (cross-review round) ----

  /** A controllable response: the test decides when (and how) the request finishes. */
  function deferred() {
    let resolve: (r: Response) => void = () => {};
    let reject: (e: unknown) => void = () => {};
    const promise = new Promise<Response>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  /** A stored card in the given status (no unreported flag unless asked). */
  function storedCard(proposal: ReturnType<typeof newListProposal> | ReturnType<typeof catalogProposal>, status: string, reported = false) {
    return {
      proposal,
      state: {
        status,
        disabled: [],
        switched: [],
        name: null,
        result: status === "applied" ? { href: null, linkLabel: null } : null,
        error: null,
        reported,
      },
    };
  }

  /** Seeds a conversation whose single assistant bubble carries these cards. */
  function seed(cards: unknown[]) {
    const conversation = {
      display: [
        { id: "m1", role: "user", text: "Hi" },
        { id: "m2", role: "assistant", text: "Vorschläge.", cards },
      ],
      history: [{ role: "user", content: "Hi" }, { role: "assistant", content: "Vorschläge." }],
      pending: null,
    } as unknown as Omit<StoredConversation, "savedAt">;
    saveConversation(localStorage, KEY, conversation, Date.now());
  }

  it("caps cardEvents at 20 per request, oldest first, and sends the rest on the next turn", async () => {
    // 21 discarded-but-unreported cards: an uncapped send would be rejected (400) by the server.
    seed(Array.from({ length: 21 }, (_, i) => storedCard(catalogProposal(`k${i}`), "discarded")));
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => turnAnswer("A", "Eins."))
      .mockImplementationOnce(async () => turnAnswer("B", "Zwei."));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await send("A");
    await screen.findByText("Eins.");
    const first = bodyOfCall(fetchMock, 0).cardEvents;
    expect(first).toHaveLength(20);
    expect(first[0].proposalId).toBe("k0");
    expect(first[19].proposalId).toBe("k19");
    await send("B");
    await screen.findByText("Zwei.");
    // Only the batch that was actually delivered was marked reported: k20 is left over.
    expect(bodyOfCall(fetchMock, 1).cardEvents.map((e: { proposalId: string }) => e.proposalId)).toEqual(["k20"]);
  });

  it("keeps card events unreported when the turn fails, and resends them on retry", async () => {
    seed([storedCard(catalogProposal("k1"), "discarded")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => json({ error: "Kaputt" }, 500))
      .mockImplementationOnce(async () => turnAnswer("A", "Ok."));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await send("A");
    await screen.findByText("Kaputt");
    await userEvent.click(screen.getByRole("button", { name: "Erneut senden" }));
    await screen.findByText("Ok.");
    expect(bodyOfCall(fetchMock, 1).cardEvents).toEqual(bodyOfCall(fetchMock, 0).cardEvents);
    expect(bodyOfCall(fetchMock, 1).cardEvents).toHaveLength(1);
  });

  it("keeps an apply made while a turn is pending, and reports it on the NEXT turn only", async () => {
    seed([storedCard(newListProposal("p1"), "open")]);
    const turn = deferred();
    const apply = deferred();
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => turn.promise)
      .mockImplementationOnce(() => apply.promise)
      .mockImplementationOnce(async () => turnAnswer("B", "Zwei."));
    vi.stubGlobal("fetch", fetchMock);
    renderChat();
    await send("A");
    // The turn is in flight; the card is still usable.
    await userEvent.click(screen.getByRole("button", { name: "Übernehmen" }));
    await act(async () => apply.resolve(json({ href: null, linkLabel: null })));
    await screen.findByText("Übernommen");
    await act(async () => turn.resolve(turnAnswer("A", "Eins.")));
    await screen.findByText("Eins.");
    // The turn's answer must not overwrite the applied card, in state or in storage.
    expect(screen.getByText("Übernommen")).toBeInTheDocument();
    expect(stored()?.display[1].cards?.[0].state.status).toBe("applied");
    expect(bodyOfCall(fetchMock, 0).cardEvents).toBeUndefined();
    await send("B");
    await screen.findByText("Zwei.");
    expect(bodyOfCall(fetchMock, 2).cardEvents).toEqual([
      { proposalId: "p1", status: "applied", title: expect.any(String) },
    ]);
  });

  it("keeps a discard made while a turn is pending", async () => {
    seed([storedCard(catalogProposal("k1"), "open")]);
    const turn = deferred();
    vi.stubGlobal("fetch", vi.fn().mockImplementationOnce(() => turn.promise));
    renderChat();
    await send("A");
    await userEvent.click(screen.getByRole("button", { name: "Verwerfen" }));
    await act(async () => turn.resolve(turnAnswer("A", "Eins.")));
    await screen.findByText("Eins.");
    expect(screen.getByText("Verworfen")).toBeInTheDocument();
    expect(stored()?.display[1].cards?.[0].state.status).toBe("discarded");
  });

  it.each([
    ["success", () => json({ href: null, linkLabel: null }), 200],
    ["error", () => json({ error: "Nein" }, 409), 409],
  ])("drops a late apply %s after „Neuer Chat“", async (_name, answer) => {
    seed([storedCard(newListProposal("p1"), "open")]);
    const apply = deferred();
    vi.stubGlobal("fetch", vi.fn().mockImplementationOnce(() => apply.promise));
    renderChat();
    await userEvent.click(screen.getByRole("button", { name: "Übernehmen" }));
    await userEvent.click(screen.getByRole("button", { name: "Neuer Chat" }));
    await userEvent.click(await screen.findByRole("button", { name: /Chat verwerfen/ }));
    await act(async () => apply.resolve(answer()));
    // The discarded conversation must not come back on screen or in storage.
    expect(screen.queryByText("Übernommen")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("a replacement only marks OPEN cards „ersetzt“; applying, applied and discarded cards stay", async () => {
    seed([
      storedCard(newListProposal("pa"), "applied"),
      storedCard(newListProposal("pd"), "discarded", true),
      storedCard(newListProposal("pp"), "open"),
      storedCard(newListProposal("po"), "open"),
    ]);
    const apply = deferred();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementationOnce(() => apply.promise)
        .mockImplementationOnce(async () =>
          proposalAnswer("A", "Neu.", [
            newListProposal("n1", "pa"),
            newListProposal("n2", "pd"),
            newListProposal("n3", "pp"),
            newListProposal("n4", "po"),
          ]),
        ),
    );
    renderChat();
    // Card "pp" starts applying (the first OPEN card, so the first "Übernehmen" button).
    await userEvent.click(screen.getAllByRole("button", { name: "Übernehmen" })[0]);
    await send("A");
    await screen.findByText("Neu.");
    const statuses = () => stored()?.display[1].cards?.map((c) => c.state.status);
    // pa applied, pd discarded, pp applying (apply still pending), po open→replaced.
    expect(statuses()).toEqual(["applied", "discarded", "applying", "replaced"]);
    await act(async () => apply.resolve(json({ href: null, linkLabel: null })));
    await waitFor(() => expect(statuses()).toEqual(["applied", "discarded", "applied", "replaced"]));
  });
});
