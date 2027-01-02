import { IMAGE_MAX_EDGE_PX, PHOTO_JPEG_QUALITIES, PHOTO_MAX_DATA_URL_CHARS } from "../config";

/**
 * On-device photo downscaling (Slice 25, spec §6.4).
 *
 * Why on the device: a 12 MP iPhone photo is 3–5 MB; downscaled to IMAGE_MAX_EDGE_PX as a JPEG it is
 * ~150–300 KB. That is what makes a photo turn fit the request cap (and the user's mobile data),
 * and the model's image tokens depend on pixels, not bytes, so nothing legible is gained above it.
 *
 * Pattern: dependency injection. The browser half (createImageBitmap + canvas) sits behind the
 * small `ImageCodec` interface, because jsdom has neither; the logic (target size, quality ladder,
 * error mapping, cleanup) is plain code tested with a fake codec. This file touches no browser
 * global at import time, so the server can import it without crashing.
 */

/** The downscaled result: a JPEG data URL and its pixel size. */
export interface DownscaledPhoto {
  dataUrl: string;
  width: number;
  height: number;
}

/** The file could not be decoded/encoded (corrupt, or a format the browser cannot read, e.g. HEIC). */
export class PhotoDecodeError extends Error {}
/** Even the lowest JPEG quality stays above PHOTO_MAX_DATA_URL_CHARS. */
export class PhotoTooLargeError extends Error {}

/**
 * Target size: longest edge <= maxEdge, aspect ratio kept, NEVER upscaled, integers >= 1.
 *
 * Math.max(1, …) guards an extreme ratio (20000 x 3): rounding the short side would give 0, and a
 * 0-pixel canvas cannot be encoded.
 */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  // Already small enough: keep the pixels as they are (upscaling would only add bytes).
  if (longest <= maxEdge) return { width, height };
  const scale = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** A decoded bitmap: its size, and `close` to release its memory. */
export interface DecodedImage {
  width: number;
  height: number;
  close(): void;
}

/** The browser-specific half, injected so the logic above is testable without a canvas. */
export interface ImageCodec {
  decode(file: Blob): Promise<DecodedImage>;
  /** Draws the image at width x height and returns it as a `data:image/jpeg;base64,…` URL. */
  encodeJpeg(image: DecodedImage, width: number, height: number, quality: number): Promise<string>;
}

/** Reads a Blob as a data URL (FileReader is the one API that yields base64 directly). */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

/**
 * The production codec.
 *
 * `imageOrientation: "from-image"` applies the EXIF rotation explicitly: an iPhone portrait is
 * stored sideways plus a tag, and the model must receive it upright. Encoding uses OffscreenCanvas
 * when present, else a <canvas> element (older iOS). A result whose MIME is not image/jpeg counts
 * as a failure: a browser that cannot encode JPEG falls back to PNG, which would blow the size cap.
 */
export const browserImageCodec: ImageCodec = {
  async decode(file) {
    // Every global is touched only inside the method (see the module comment).
    return createImageBitmap(file, { imageOrientation: "from-image" });
  },
  async encodeJpeg(image, width, height, quality) {
    const source = image as unknown as ImageBitmap;
    let blob: Blob | null;
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d")?.drawImage(source, 0, 0, width, height);
      blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    } else {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d")?.drawImage(source, 0, 0, width, height);
      blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    }
    if (!blob || blob.type !== "image/jpeg") throw new Error("jpeg encoding unavailable");
    return blobToDataUrl(blob);
  },
};

/**
 * Decodes `file`, scales it to IMAGE_MAX_EDGE_PX and encodes a JPEG, stepping down the quality
 * ladder until the data URL fits PHOTO_MAX_DATA_URL_CHARS.
 *
 * Every failure is one of two typed errors so the UI can say the right German sentence: unreadable
 * (decode or encode failed) or too large (nothing on the ladder fits). `close()` runs in a
 * `finally`: iOS otherwise keeps a 12 MP bitmap (~48 MB) alive until garbage collection.
 */
export async function downscalePhoto(file: Blob, codec: ImageCodec = browserImageCodec): Promise<DownscaledPhoto> {
  let image: DecodedImage;
  try {
    image = await codec.decode(file);
  } catch (error) {
    throw new PhotoDecodeError("decode failed", { cause: error });
  }
  try {
    const { width, height } = fitWithin(image.width, image.height, IMAGE_MAX_EDGE_PX);
    for (const quality of PHOTO_JPEG_QUALITIES) {
      let dataUrl: string;
      try {
        dataUrl = await codec.encodeJpeg(image, width, height, quality);
      } catch (error) {
        throw new PhotoDecodeError("encode failed", { cause: error });
      }
      if (dataUrl.length <= PHOTO_MAX_DATA_URL_CHARS) return { dataUrl, width, height };
    }
    throw new PhotoTooLargeError("photo too large after the quality ladder");
  } finally {
    image.close();
  }
}
