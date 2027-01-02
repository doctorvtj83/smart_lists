import { describe, expect, it } from "vitest";
import { FakeVoiceInput } from "./fake";
import { VOICE_ERROR_MESSAGES, type VoiceErrorCode, type VoiceState } from "./types";

/** Records everything a backend reports, so tests assert on the exact event sequence. */
function recorder() {
  const states: VoiceState[] = [];
  const transcripts: string[] = [];
  const errors: VoiceErrorCode[] = [];
  return {
    states,
    transcripts,
    errors,
    handlers: {
      onState: (s: VoiceState) => states.push(s),
      onTranscript: (t: string) => transcripts.push(t),
      onError: (c: VoiceErrorCode) => errors.push(c),
    },
  };
}

describe("FakeVoiceInput", () => {
  it("reports listening on start and idle after a transcript", () => {
    const fake = new FakeVoiceInput();
    const r = recorder();
    fake.start(r.handlers);
    expect(r.states).toEqual(["listening"]);
    fake.emitTranscript("Milch");
    expect(r.states).toEqual(["listening", "idle"]);
    expect(r.transcripts).toEqual(["Milch"]);
    expect(r.errors).toEqual([]);
    expect(fake.started).toBe(1);
  });

  it("reports an error then idle, with no transcript", () => {
    const fake = new FakeVoiceInput();
    const r = recorder();
    fake.start(r.handlers);
    fake.emitError("not-allowed");
    expect(r.errors).toEqual(["not-allowed"]);
    expect(r.states).toEqual(["listening", "idle"]);
    expect(r.transcripts).toEqual([]);
  });

  it("can report an intermediate state without ending the session", () => {
    const fake = new FakeVoiceInput();
    const r = recorder();
    const session = fake.start(r.handlers);
    session.stop();
    fake.emitState("transcribing");
    fake.emitTranscript("Brot");
    expect(r.states).toEqual(["listening", "transcribing", "idle"]);
    expect(fake.stops).toBe(1);
    expect(r.transcripts).toEqual(["Brot"]);
  });

  it("delivers nothing after cancel, only idle", () => {
    const fake = new FakeVoiceInput();
    const r = recorder();
    const session = fake.start(r.handlers);
    session.cancel();
    expect(r.states).toEqual(["listening", "idle"]);
    fake.emitTranscript("zu spät");
    fake.emitError("unavailable");
    expect(r.transcripts).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.states).toEqual(["listening", "idle"]);
    expect(fake.cancels).toBe(1);
  });

  it("treats calls after the session end as no-ops", () => {
    const fake = new FakeVoiceInput();
    const r = recorder();
    const session = fake.start(r.handlers);
    fake.emitTranscript("Eins");
    session.stop();
    session.cancel();
    fake.emitTranscript("Zwei");
    fake.emitState("transcribing");
    expect(r.transcripts).toEqual(["Eins"]);
    expect(r.states).toEqual(["listening", "idle"]);
    expect(fake.stops).toBe(0);
    expect(fake.cancels).toBe(0);
  });

  it("counts every start and targets the newest session", () => {
    const fake = new FakeVoiceInput();
    const a = recorder();
    const b = recorder();
    fake.start(a.handlers).cancel();
    fake.start(b.handlers);
    fake.emitTranscript("Hafer");
    expect(fake.started).toBe(2);
    expect(a.transcripts).toEqual([]);
    expect(b.transcripts).toEqual(["Hafer"]);
  });

  it("is unsupported when constructed with false", () => {
    expect(new FakeVoiceInput(false).isSupported()).toBe(false);
    expect(new FakeVoiceInput().isSupported()).toBe(true);
  });
});

describe("VOICE_ERROR_MESSAGES", () => {
  it("has the three German error messages verbatim", () => {
    expect(VOICE_ERROR_MESSAGES["not-allowed"]).toBe(
      "Kein Zugriff aufs Mikrofon — bitte in den Einstellungen erlauben.",
    );
    expect(VOICE_ERROR_MESSAGES["no-speech"]).toBe("Nichts verstanden — bitte noch einmal.");
    expect(VOICE_ERROR_MESSAGES["unavailable"]).toBe("Spracheingabe gerade nicht verfügbar.");
  });
});
