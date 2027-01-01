"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PhotoSlot } from "@/app/projects/[projectId]/assistent/PhotoButton";
import { agentStorageKey, getDeviceStorage, loadConversation } from "../history/deviceStore";
import type { TurnImage } from "../history/validate";
import { PhotoTooLargeError, downscalePhoto, type DownscaledPhoto } from "./downscale";
import {
  deletePendingPhoto,
  getDevicePhotoStore,
  loadPendingPhoto,
  pendingPhotoKey,
  savePendingPhoto,
  type PhotoStore,
} from "./pendingPhoto";

/** What the chat bubble shows for a message that carried a photo (the image itself is never stored). */
export const PHOTO_DISPLAY_LABEL = "[Foto]";

/** Bubble text of a photo message: the label, then the text on a new line (or the label alone). */
export function photoDisplayText(text: string): string {
  return text ? `${PHOTO_DISPLAY_LABEL}\n${text}` : PHOTO_DISPLAY_LABEL;
}

const UNREADABLE_MESSAGE = "Foto konnte nicht gelesen werden";
const TOO_LARGE_MESSAGE = "Foto ist zu groß";

/** The hook's surface, consumed by AssistantChat. */
export interface PhotoAttachment {
  /** Pass straight to `<Composer photo={…} />`. */
  slot: PhotoSlot;
  /** Whether a photo sits in the composer (makes an empty text sendable). */
  attached: boolean;
  /** The in-flight message's photo, for its bubble; null when none. */
  pendingThumbnail: string | null;
  /** Attached → pending; saves it to IndexedDB (bounded); resolves undefined when nothing is attached. */
  beginSend(): Promise<TurnImage | undefined>;
  /** Success: delete the stored photo and clear pending. */
  settle(): void;
  /** Failure: the pending photo goes back into the composer (and stays stored for a reload). */
  restoreAfterFailure(): void;
  /** *Neuer Chat*: forget everything, stored photo included. */
  discard(): void;
}

/**
 * The photo attachment of the assistant's composer (Slice 25): choose → downscale → attach; on send
 * keep the photo in IndexedDB until its turn is answered, so an evicted PWA can resend it.
 *
 * Why refs next to the state: `send()` in AssistantChat is an async closure that outlives the render
 * it was created in. Its later calls (`settle`, `restoreAfterFailure`) must see the CURRENT photo,
 * not the one from its render, so the truth lives in refs and the state only drives rendering.
 * `deps` are injection seams for tests; the clock is read only inside effects and handlers (never
 * during render), like AssistantChat's module-level persist/restore.
 */
export function usePhotoAttachment(
  userId: string,
  projectId: string,
  deps: { store?: PhotoStore; downscale?: (file: Blob) => Promise<DownscaledPhoto>; now?: () => number } = {},
): PhotoAttachment {
  const key = pendingPhotoKey(userId, projectId);
  // One store per hook instance (a lazy initial state keeps it stable across renders).
  const [store] = useState<PhotoStore>(() => deps.store ?? getDevicePhotoStore());
  const [attached, setAttached] = useState<string | null>(null);
  const [pendingThumbnail, setPendingThumbnail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attachedRef = useRef<string | null>(null);
  const pendingRef = useRef<string | null>(null);
  const downscale = deps.downscale ?? downscalePhoto;
  const nowFn = deps.now ?? Date.now;

  // On mount: bring back the photo of a message whose answer never arrived, or delete an orphan.
  // The rule: a stored photo is valid only while the conversation's stored `pending` message exists.
  // Otherwise it belongs to an answered turn, a signed-out user or another session, and it is
  // deleted, never shown (plan Review Focus 5). An expired one is deleted by loadPendingPhoto.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const now = nowFn();
      const conversation = loadConversation(getDeviceStorage(), agentStorageKey(userId, projectId), now);
      if (conversation?.pending) {
        const dataUrl = await loadPendingPhoto(store, key, now);
        // Do not overwrite a photo the user attached meanwhile.
        if (!cancelled && dataUrl && !attachedRef.current) {
          attachedRef.current = dataUrl;
          setAttached(dataUrl);
        }
      } else {
        await deletePendingPhoto(store, key);
      }
    })();
    return () => {
      cancelled = true;
    };
    // nowFn is a fresh function per render when not injected; the effect must run once per key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, store, userId, projectId]);

  const onChoose = useCallback(
    async (file: File) => {
      try {
        const photo = await downscale(file);
        // Replaces an already attached photo: one per message (decision A6).
        attachedRef.current = photo.dataUrl;
        setAttached(photo.dataUrl);
        setError(null);
      } catch (caught) {
        // Anything that is not "too large" is, for the user, a file we cannot read.
        setError(caught instanceof PhotoTooLargeError ? TOO_LARGE_MESSAGE : UNREADABLE_MESSAGE);
      }
    },
    [downscale],
  );

  const onRemove = useCallback(() => {
    attachedRef.current = null;
    setAttached(null);
    setError(null);
    void deletePendingPhoto(store, key);
  }, [store, key]);

  const beginSend = useCallback(async (): Promise<TurnImage | undefined> => {
    const dataUrl = attachedRef.current;
    if (!dataUrl) return undefined;
    attachedRef.current = null;
    pendingRef.current = dataUrl;
    setAttached(null);
    setPendingThumbnail(dataUrl);
    // Bounded (PENDING_PHOTO_SAVE_TIMEOUT_MS): a hanging IndexedDB must not hang Senden.
    await savePendingPhoto(store, key, dataUrl, nowFn());
    return { dataUrl };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, key]);

  const settle = useCallback(() => {
    pendingRef.current = null;
    setPendingThumbnail(null);
    void deletePendingPhoto(store, key);
  }, [store, key]);

  const restoreAfterFailure = useCallback(() => {
    const dataUrl = pendingRef.current;
    pendingRef.current = null;
    setPendingThumbnail(null);
    if (dataUrl) {
      attachedRef.current = dataUrl;
      setAttached(dataUrl);
    }
  }, []);

  const discard = useCallback(() => {
    attachedRef.current = null;
    pendingRef.current = null;
    setAttached(null);
    setPendingThumbnail(null);
    setError(null);
    void deletePendingPhoto(store, key);
  }, [store, key]);

  return {
    slot: { attached, error, onChoose: (file) => void onChoose(file), onRemove },
    attached: attached !== null,
    pendingThumbnail,
    beginSend,
    settle,
    restoreAfterFailure,
    discard,
  };
}
