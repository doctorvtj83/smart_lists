import { describe, expect, it, vi } from "vitest";
import { IMAGE_MAX_EDGE_PX, PHOTO_MAX_DATA_URL_CHARS } from "../config";
import {
  PhotoDecodeError,
  PhotoTooLargeError,
  downscalePhoto,
  fitWithin,
  type DecodedImage,
  type ImageCodec,
} from "./downscale";

describe("fitWithin", () => {
  it.each([
    [4032, 3024, { width: 1500, height: 1125 }], // landscape camera photo
    [3024, 4032, { width: 1125, height: 1500 }], // portrait camera photo
    [1179, 2556, { width: 692, height: 1500 }], // tall iPhone screenshot
    [12000, 1000, { width: 1500, height: 125 }], // panorama
    [300, 200, { width: 300, height: 200 }], // small: never upscaled
    [20000, 3, { width: 1500, height: 1 }], // extreme ratio: never 0
  ])("fits %i x %i", (w, h, expected) => {
    expect(fitWithin(w, h, 1500)).toEqual(expected);
  });
});

/** A fake codec: the decoded image is a plain object, encodes return data URLs of chosen lengths. */
function fakeCodec(lengths: number[], size = { width: 4032, height: 3024 }) {
  const close = vi.fn();
  const image: DecodedImage = { ...size, close };
  // Typed through the codec's own signature, so the mock's calls keep (image, w, h, quality).
  const encodeJpeg = vi.fn<ImageCodec["encodeJpeg"]>(async () => {
    const length = lengths.shift() ?? 10;
    return "data:image/jpeg;base64," + "A".repeat(length);
  });
  const codec: ImageCodec = { decode: vi.fn(async () => image), encodeJpeg };
  return { codec, close, encodeJpeg };
}

describe("downscalePhoto", () => {
  it("encodes at the fitted size, first at quality 0.8", async () => {
    const { codec, encodeJpeg, close } = fakeCodec([100]);
    const result = await downscalePhoto(new Blob(["x"]), codec);
    expect(encodeJpeg).toHaveBeenCalledTimes(1);
    expect(encodeJpeg.mock.calls[0].slice(1)).toEqual([1500, 1125, 0.8]);
    expect(result).toMatchObject({ width: 1500, height: 1125 });
    expect(result.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(IMAGE_MAX_EDGE_PX).toBe(1500);
  });

  it("steps down the quality ladder until the data URL fits", async () => {
    const { codec, encodeJpeg } = fakeCodec([PHOTO_MAX_DATA_URL_CHARS + 1, 500]);
    const result = await downscalePhoto(new Blob(["x"]), codec);
    expect(encodeJpeg.mock.calls.map((c) => c[3])).toEqual([0.8, 0.65]);
    expect(result.dataUrl.length).toBeLessThan(PHOTO_MAX_DATA_URL_CHARS);
  });

  it("throws PhotoTooLargeError when no quality fits, and still closes the bitmap", async () => {
    const big = PHOTO_MAX_DATA_URL_CHARS + 1;
    const { codec, close } = fakeCodec([big, big, big]);
    await expect(downscalePhoto(new Blob(["x"]), codec)).rejects.toBeInstanceOf(PhotoTooLargeError);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("maps a decode failure to PhotoDecodeError", async () => {
    const codec: ImageCodec = { decode: async () => { throw new Error("nope"); }, encodeJpeg: vi.fn() };
    await expect(downscalePhoto(new Blob(["x"]), codec)).rejects.toBeInstanceOf(PhotoDecodeError);
  });

  it("maps an encode failure to PhotoDecodeError and closes the bitmap", async () => {
    const close = vi.fn();
    const codec: ImageCodec = {
      decode: async () => ({ width: 10, height: 10, close }),
      encodeJpeg: async () => { throw new Error("canvas"); },
    };
    await expect(downscalePhoto(new Blob(["x"]), codec)).rejects.toBeInstanceOf(PhotoDecodeError);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
