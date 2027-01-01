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
