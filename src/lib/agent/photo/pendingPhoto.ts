import { HISTORY_TTL_HOURS } from "../config";

/**
 * The pending photo: where an attached photo waits while its turn is in flight (Slice 25, spec §6.1).
 *
 * Why it exists: the conversation lives in localStorage (small, string-only), but a photo is
 * ~200 KB of base64, which localStorage's ~5 MB budget should not carry. If the PWA is evicted
 * mid-request, the text is restored from localStorage, and the photo has to come back from here so
 * „Erneut senden" can send both. It is deleted as soon as the turn is answered.
 *
 * Pattern: port and adapter. `PhotoStore` is the tiny port; `createIndexedDbPhotoStore` is the
 * browser adapter and `createMemoryPhotoStore` the test/fallback one. The logic below (TTL, key
 * scheme, bounded save) is tested against the memory store, because the repo deliberately adds no
 * `fake-indexeddb` dev dependency (plan, Open decision 5: no package.json churn while Slice 26 is
 * still to come); the IndexedDB adapter is covered by UAT.
 *
 * A data URL STRING is stored, not a Blob: it is exactly what the request sends, and strings
 * structured-clone everywhere (older iOS has had Blob-in-IndexedDB bugs).
 *
 * The key prefix is deliberately separate from deviceStore.ts's `smartlists.agent.v1.`: it is a
 * different storage, and the conversation prefix can be bumped without touching photos (a bump just
 * orphans old photos, which usePhotoAttachment deletes).
 */

/** One stored photo and when it was saved (for the TTL). */
export interface PendingPhotoRecord {
  dataUrl: string;
  savedAt: number;
}

/** The storage port. Every method resolves and never rejects: an error means "nothing stored". */
export interface PhotoStore {
  get(key: string): Promise<PendingPhotoRecord | null>;
  put(key: string, record: PendingPhotoRecord): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

/**
 * A save longer than this is abandoned. Older iOS versions have `indexedDB.open` requests that never
 * settle; without a bound, „Senden" would hang. The photo still goes out, only its persistence
 * across a reload is lost.
 */
export const PENDING_PHOTO_SAVE_TIMEOUT_MS = 1_000;

const KEY_PREFIX = "smartlists.agent.photo.v1.";
const DB_NAME = "smartlists-agent";
const STORE_NAME = "pendingPhoto";

/** The storage key of one user's pending photo in one project (the same scoping as the conversation). */
export function pendingPhotoKey(userId: string, projectId: string): string {
  return `${KEY_PREFIX}${userId}.${projectId}`;
}

/** An in-memory store: used by tests and as the behaviour of a device without IndexedDB. */
export function createMemoryPhotoStore(): PhotoStore {
  const map = new Map<string, PendingPhotoRecord>();
  return {
    async get(key) { return map.get(key) ?? null; },
    async put(key, record) { map.set(key, record); },
    async delete(key) { map.delete(key); },
    async clear() { map.clear(); },
  };
}

/** Wraps one IDBRequest in a promise. */
function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * The IndexedDB adapter. Opens the database lazily, once; every failure — including a synchronous
 * throw of `factory.open` (private mode, SecurityError) — becomes the "nothing stored" result, so
 * callers never need a try/catch. With a null factory every method is a no-op.
 */
export function createIndexedDbPhotoStore(factory: IDBFactory | null | undefined): PhotoStore {
  // The open promise is cached so the database is opened once, not per call.
  let opened: Promise<IDBDatabase | null> | null = null;
  const open = (): Promise<IDBDatabase | null> => {
    if (!factory) return Promise.resolve(null);
    opened ??= new Promise<IDBDatabase | null>((resolve) => {
      try {
        const request = factory.open(DB_NAME, 1);
        // First open (or a version bump): create the object store.
        request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return opened;
  };

  /** Runs one operation on the store; null/undefined result when anything goes wrong. */
  async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    try {
      const db = await open();
      if (!db) return undefined;
      return await requestToPromise(action(db.transaction(STORE_NAME, mode).objectStore(STORE_NAME)));
    } catch {
      return undefined;
    }
  }

  return {
    async get(key) {
      const value = await run("readonly", (s) => s.get(key));
      const record = value as Partial<PendingPhotoRecord> | undefined;
      // A record of an unexpected shape (an older format, tampering) counts as nothing stored.
      return record && typeof record.dataUrl === "string" && typeof record.savedAt === "number"
        ? { dataUrl: record.dataUrl, savedAt: record.savedAt }
        : null;
    },
    async put(key, record) { await run("readwrite", (s) => s.put(record, key)); },
    async delete(key) { await run("readwrite", (s) => s.delete(key)); },
    async clear() { await run("readwrite", (s) => s.clear()); },
  };
}

/** The device's store: IndexedDB when the browser has it, otherwise a no-op-backed store. */
export function getDevicePhotoStore(): PhotoStore {
  return createIndexedDbPhotoStore(typeof window === "undefined" ? null : window.indexedDB);
}

/**
 * Saves the photo, but never waits longer than `timeoutMs` (see PENDING_PHOTO_SAVE_TIMEOUT_MS).
 * Never rejects.
 */
export async function savePendingPhoto(
  store: PhotoStore,
  key: string,
  dataUrl: string,
  now: number,
  timeoutMs: number = PENDING_PHOTO_SAVE_TIMEOUT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); });
  try {
    await Promise.race([store.put(key, { dataUrl, savedAt: now }).catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Returns the stored photo only while it is within HISTORY_TTL_HOURS (the conversation's own
 * lifetime, decision A4); an expired record is deleted so it cannot linger. Never rejects.
 */
export async function loadPendingPhoto(store: PhotoStore, key: string, now: number): Promise<string | null> {
  try {
    const record = await store.get(key);
    if (!record) return null;
    if (now - record.savedAt > HISTORY_TTL_HOURS * 3_600_000) {
      await store.delete(key).catch(() => undefined);
      return null;
    }
    return record.dataUrl;
  } catch {
    return null;
  }
}

/** Deletes one pending photo. Never rejects. */
export async function deletePendingPhoto(store: PhotoStore, key: string): Promise<void> {
  try { await store.delete(key); } catch { /* nothing stored is the goal anyway */ }
}

/** Deletes every pending photo on the device (sign-out, so the next user on it sees none). Never rejects. */
export async function clearAllPendingPhotos(store: PhotoStore): Promise<void> {
  try { await store.clear(); } catch { /* see above */ }
}
