import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VOICE_MAX_RECORDING_MS } from "../config";
import { createRecorderInput, pickRecordingMimeType, type RecorderEnv } from "./recorder";
import type { VoiceErrorCode, VoiceHandlers, VoiceState } from "./types";

// --- fakes: no real mic, no real MediaRecorder ---

class FakeTrack {
  stop = vi.fn();
}
class FakeStream {
  tracks = [new FakeTrack(), new FakeTrack()];
  getTracks() {
    return this.tracks;
  }
}

// Fake MediaRecorder: stop() emits dataavailable then stop, like the real one.
class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported = (t: string) => t === "audio/mp4";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  state = "inactive";
  mimeType: string;
  constructor(public stream: FakeStream, public opts?: { mimeType?: string }) {
    this.mimeType = opts?.mimeType ?? "";
    FakeRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["audio"], { type: this.mimeType }) });
    this.onstop?.();
  }
}

// A controllable getUserMedia: the test resolves/rejects it when it wants.
function controllableGum() {
  let resolve!: (s: FakeStream) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<FakeStream>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const getUserMedia = vi.fn(() => promise);
  return { getUserMedia, resolve, reject };
}

function setup(transcribe: (b: Blob) => Promise<string>) {
  const gum = controllableGum();
  const env = {
    mediaDevices: { getUserMedia: gum.getUserMedia },
    MediaRecorder: FakeRecorder,
  } as unknown as RecorderEnv;
  const input = createRecorderInput({ env, transcribe });
  const states: VoiceState[] = [];
  const texts: string[] = [];
  const errors: VoiceErrorCode[] = [];
  const handlers: VoiceHandlers = {
    onState: (s) => states.push(s),
    onTranscript: (t) => texts.push(t),
    onError: (c) => errors.push(c),
  };
  return { gum, input, states, texts, errors, handlers };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  FakeRecorder.instances = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe("pickRecordingMimeType", () => {
  it("prefers audio/mp4, then webm/opus, else undefined", () => {
    expect(pickRecordingMimeType((t) => t === "audio/webm")).toBe("audio/webm");
    expect(pickRecordingMimeType(() => true)).toBe("audio/mp4");
    expect(pickRecordingMimeType((t) => t.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
    expect(pickRecordingMimeType(() => false)).toBeUndefined();
  });
});

describe("isSupported", () => {
  it("needs both getUserMedia and MediaRecorder", () => {
    const t = async () => "";
    expect(createRecorderInput({ env: {}, transcribe: t }).isSupported()).toBe(false);
    expect(createRecorderInput({ env: { MediaRecorder: FakeRecorder as never }, transcribe: t }).isSupported()).toBe(false);
    expect(
      createRecorderInput({ env: { mediaDevices: { getUserMedia: vi.fn() } }, transcribe: t }).isSupported(),
    ).toBe(false);
    expect(
      createRecorderInput({
        env: { mediaDevices: { getUserMedia: vi.fn() }, MediaRecorder: FakeRecorder as never },
        transcribe: t,
      }).isSupported(),
    ).toBe(true);
  });
});

describe("createRecorderInput", () => {
  it("records, transcribes, delivers the text and releases the mic", async () => {
    const transcribe = vi.fn(async () => "  Milch kaufen  ");
    const s = setup(transcribe);
    const session = s.input.start(s.handlers);
    expect(s.states).toEqual(["listening"]);
    expect(s.gum.getUserMedia).toHaveBeenCalledWith({ audio: true });
    const stream = new FakeStream();
    s.gum.resolve(stream);
    await flush();
    session.stop();
    await flush();
    expect(s.states).toEqual(["listening", "transcribing", "idle"]);
    expect(s.texts).toEqual(["Milch kaufen"]);
    expect(s.errors).toEqual([]);
    const blob = (transcribe.mock.calls[0] as unknown as [Blob])[0];
    expect(blob.type).toBe("audio/mp4");
    stream.tracks.forEach((t) => expect(t.stop).toHaveBeenCalled());
  });

  it("maps NotAllowedError to not-allowed and other getUserMedia failures to unavailable", async () => {
    const a = setup(async () => "x");
    a.input.start(a.handlers);
    a.gum.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    await flush();
    expect(a.errors).toEqual(["not-allowed"]);
    expect(a.states).toEqual(["listening", "idle"]);

    const b = setup(async () => "x");
    b.input.start(b.handlers);
    b.gum.reject(new Error("no device"));
    await flush();
    expect(b.errors).toEqual(["unavailable"]);
    expect(b.states).toEqual(["listening", "idle"]);
  });

  it("cancel before the stream arrives stops the late stream and fires only idle", async () => {
    const transcribe = vi.fn(async () => "x");
    const s = setup(transcribe);
    const session = s.input.start(s.handlers);
    session.cancel();
    expect(s.states).toEqual(["listening", "idle"]);
    const stream = new FakeStream();
    s.gum.resolve(stream);
    await flush();
    stream.tracks.forEach((t) => expect(t.stop).toHaveBeenCalled());
    expect(FakeRecorder.instances).toHaveLength(0);
    expect(s.states).toEqual(["listening", "idle"]);
    expect(s.texts).toEqual([]);
    expect(s.errors).toEqual([]);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("a late getUserMedia rejection after cancel fires nothing", async () => {
    const s = setup(async () => "x");
    const session = s.input.start(s.handlers);
    session.cancel();
    s.gum.reject(new Error("late"));
    await flush();
    expect(s.states).toEqual(["listening", "idle"]);
    expect(s.errors).toEqual([]);
  });

  it("cancel while recording never calls transcribe and releases the mic", async () => {
    const transcribe = vi.fn(async () => "x");
    const s = setup(transcribe);
    const session = s.input.start(s.handlers);
    const stream = new FakeStream();
    s.gum.resolve(stream);
    await flush();
    session.cancel();
    await flush();
    expect(transcribe).not.toHaveBeenCalled();
    expect(s.states).toEqual(["listening", "idle"]);
    expect(s.texts).toEqual([]);
    stream.tracks.forEach((t) => expect(t.stop).toHaveBeenCalled());
    session.cancel(); // no-op after the end
    session.stop();
    expect(s.states).toEqual(["listening", "idle"]);
  });

  it("cancel while transcribing drops the late transcript", async () => {
    let finish!: (t: string) => void;
    const s = setup(() => new Promise<string>((r) => (finish = r)));
    const session = s.input.start(s.handlers);
    s.gum.resolve(new FakeStream());
    await flush();
    session.stop();
    expect(s.states).toEqual(["listening", "transcribing"]);
    session.cancel();
    finish("late");
    await flush();
    expect(s.states).toEqual(["listening", "transcribing", "idle"]);
    expect(s.texts).toEqual([]);
  });

  it("an empty transcript is no-speech, a failed transcribe is unavailable", async () => {
    const a = setup(async () => "   ");
    const sa = a.input.start(a.handlers);
    a.gum.resolve(new FakeStream());
    await flush();
    sa.stop();
    await flush();
    expect(a.errors).toEqual(["no-speech"]);
    expect(a.states).toEqual(["listening", "transcribing", "idle"]);

    const b = setup(async () => {
      throw new Error("502");
    });
    const sb = b.input.start(b.handlers);
    b.gum.resolve(new FakeStream());
    await flush();
    sb.stop();
    await flush();
    expect(b.errors).toEqual(["unavailable"]);
    expect(b.states).toEqual(["listening", "transcribing", "idle"]);
  });

  it("treats an empty recording as no-speech without calling transcribe", async () => {
    const transcribe = vi.fn(async () => "x");
    const { gum, input, errors, handlers } = setup(transcribe);
    // A recorder that yields no audio data at all: a 0-byte Blob must never be posted.
    const originalStop = FakeRecorder.prototype.stop;
    FakeRecorder.prototype.stop = function (this: FakeRecorder) {
      if (this.state === "inactive") return;
      this.state = "inactive";
      this.onstop?.();
    };
    try {
      const session = input.start(handlers);
      gum.resolve(new FakeStream());
      await flush();
      session.stop();
      await flush();
    } finally {
      FakeRecorder.prototype.stop = originalStop;
    }
    expect(transcribe).not.toHaveBeenCalled();
    expect(errors).toEqual(["no-speech"]);
  });

  it("stop() before the stream arrives reports no-speech and releases the late stream", async () => {
    const { gum, input, errors, handlers } = setup(async () => "x");
    const session = input.start(handlers);
    session.stop();
    expect(errors).toEqual(["no-speech"]);
    const stream = new FakeStream();
    gum.resolve(stream);
    await flush();
    stream.tracks.forEach((t) => expect(t.stop).toHaveBeenCalled());
    expect(FakeRecorder.instances).toHaveLength(0);
  });

  it("stops by itself after VOICE_MAX_RECORDING_MS", async () => {
    vi.useFakeTimers();
    const transcribe = vi.fn(async () => "fertig");
    const s = setup(transcribe);
    s.input.start(s.handlers);
    const stream = new FakeStream();
    s.gum.resolve(stream);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(VOICE_MAX_RECORDING_MS - 1);
    expect(transcribe).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(s.texts).toEqual(["fertig"]);
    stream.tracks.forEach((t) => expect(t.stop).toHaveBeenCalled());
  });

  it("releases the mic and reports unavailable when the recorder errors", async () => {
    const s = setup(async () => "x");
    s.input.start(s.handlers);
    const stream = new FakeStream();
    s.gum.resolve(stream);
    await flush();
    FakeRecorder.instances[0].onerror?.();
    expect(s.errors).toEqual(["unavailable"]);
    expect(s.states).toEqual(["listening", "idle"]);
    stream.tracks.forEach((t) => expect(t.stop).toHaveBeenCalled());
  });
});
