import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { MAX_CARD_EVENTS, MAX_CARD_EVENT_TITLE_CHARS } from "../config";
import { INVALID_HISTORY_MESSAGE } from "../history/validate";
import { formatCardEventsNote, parseCardEvents } from "./events";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";

/** Runs the parser and returns the ApiError it throws (or null). */
function rejection(body: unknown): ApiError | null {
  try {
    parseCardEvents(body);
    return null;
  } catch (error) {
    return error instanceof ApiError ? error : null;
  }
}

describe("parseCardEvents", () => {
  it("returns [] when the field is absent (old clients, first turn)", () => {
    expect(parseCardEvents({ history: [], message: { text: "x" } })).toEqual([]);
    expect(parseCardEvents(null)).toEqual([]);
  });

  it("strips newlines and brackets from the title and cuts it to the maximum", () => {
    const [event] = parseCardEvents({
      cardEvents: [{ proposalId: ID_A, status: "applied", title: `Neue\nListe [Hack]${"x".repeat(500)}` }],
    });
    expect(event.title).not.toMatch(/[\n[\]]/);
    expect(event.title.startsWith("Neue Liste Hack")).toBe(true);
    expect(event.title.length).toBeLessThanOrEqual(MAX_CARD_EVENT_TITLE_CHARS);
  });

  // U+2028/U+2029 (and NEL U+0085, tabs, other control chars) are line breaks to many renderers and
  // tokenisers but NOT matched by \r\n, so they would split the one-line note.
  it("replaces Unicode line/paragraph separators and control characters so the note stays one line", () => {
    const [event] = parseCardEvents({
      cardEvents: [{ proposalId: ID_A, status: "applied", title: "A\u2028B\u2029C\u0085D\tE\u0000F\u00a0G" }],
    });
    expect(event.title).toBe("A B C D E F G");
    expect(formatCardEventsNote([event])).not.toMatch(/[\u2028\u2029\u0085\n\r\t\u0000]/);
  });

  it("parses and sanitises the outcome like the title", () => {
    const [event] = parseCardEvents({
      cardEvents: [
        {
          proposalId: ID_A,
          status: "applied",
          title: "Neue Liste „Käse“",
          outcome: { phrase: "als Liste", name: `Re\nwe [x]${"y".repeat(500)}`, id: ID_B },
        },
      ],
    });
    expect(event.outcome?.phrase).toBe("als Liste");
    expect(event.outcome?.name).not.toMatch(/[\n[\]]/);
    expect(event.outcome?.name.startsWith("Re we x")).toBe(true);
    expect(event.outcome?.name.length).toBeLessThanOrEqual(MAX_CARD_EVENT_TITLE_CHARS);
    expect(event.outcome?.id).toBe(ID_B);
  });

  it("accepts events without an outcome (old clients) and ignores a malformed outcome", () => {
    const events = parseCardEvents({
      cardEvents: [
        { proposalId: ID_A, status: "applied", title: "t" },
        { proposalId: ID_B, status: "applied", title: "t", outcome: { phrase: 1, name: "x", id: "no-uuid" } },
        { proposalId: ID_B, status: "applied", title: "t", outcome: "x" },
      ],
    });
    for (const e of events) expect(e).not.toHaveProperty("outcome");
  });

  it("rejects more than MAX_CARD_EVENTS events with 400", () => {
    const events = Array.from({ length: MAX_CARD_EVENTS + 1 }, () => ({ proposalId: ID_A, status: "applied", title: "t" }));
    const error = rejection({ cardEvents: events });
    expect(error?.status).toBe(400);
    expect(error?.message).toBe(INVALID_HISTORY_MESSAGE);
  });

  it.each([
    ["a non-array", "x"],
    ["a non-uuid proposalId", [{ proposalId: "nope", status: "applied", title: "t" }]],
    ["an unknown status", [{ proposalId: ID_A, status: "maybe", title: "t" }]],
    ["a non-string title", [{ proposalId: ID_A, status: "applied", title: 5 }]],
    ["a non-object item", ["x"]],
  ])("rejects %s with 400", (_label, cardEvents) => {
    expect(rejection({ cardEvents })?.status).toBe(400);
  });
});

describe("formatCardEventsNote — outcome", () => {
  it("appends the authoritative outcome after the historical title", () => {
    expect(
      formatCardEventsNote([
        { proposalId: ID_A, status: "applied", title: "Neue Liste „Käse & Pizza“", outcome: { phrase: "als Liste", name: "Rewe 02.01.", id: ID_B } },
      ]),
    ).toBe(`[Karten: „Neue Liste „Käse & Pizza“" (${ID_A}) übernommen als Liste „Rewe 02.01." (${ID_B})]`);
  });
});

describe("formatCardEventsNote", () => {
  it("is null without events", () => {
    expect(formatCardEventsNote([])).toBeNull();
  });

  it("uses the exact bracket format, one entry per event", () => {
    expect(
      formatCardEventsNote([
        { proposalId: ID_A, status: "applied", title: "Neue Liste" },
        { proposalId: ID_B, status: "discarded", title: "Katalog-Änderungen" },
      ]),
    ).toBe(`[Karten: „Neue Liste" (${ID_A}) übernommen; „Katalog-Änderungen" (${ID_B}) verworfen]`);
  });
});
