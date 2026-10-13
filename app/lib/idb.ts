// Tiny IndexedDB key-value store. Mirrors state the service worker needs
// (registration info, encryption key) which cannot read localStorage.
const DB_NAME = "biubiubiu";
// Name used before the rename to biubiubiu; its contents are copied over once.
const LEGACY_DB_NAME = "pwa-push";
// Written to the new database once the legacy copy has completed.
const MIGRATED_KEY = "__migrated-from-pwa-push";
const STORE = "kv";
const VERSION = 1;

let migration: Promise<void> | null = null;

// Every operation awaits the one-time legacy migration first, so concurrent
// callers never read the new database before the copy has finished.
async function openDb(): Promise<IDBDatabase> {
  migration ??= migrateLegacyDb().catch(() => {
    migration = null; // retry on the next call
  });
  await migration;
  return openRawDb();
}

function openRawDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Copies legacy entries into the new database. Idempotent: guarded by
// MIGRATED_KEY, and never overwrites a value already written under the new
// name (e.g. by another tab that migrated first).
async function migrateLegacyDb(): Promise<void> {
  const db = await openRawDb();
  try {
    const done = await new Promise<boolean>((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).count(MIGRATED_KEY);
      request.onsuccess = () => resolve(request.result > 0);
      request.onerror = () => reject(request.error);
    });
    if (done) return;
    const entries = await readLegacyEntries();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      for (const [key, value] of entries) {
        const existing = store.count(key);
        existing.onsuccess = () => {
          if (existing.result === 0) store.put(value, key);
        };
      }
      store.put(true, MIGRATED_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Reads every entry of the legacy database; empty if it doesn't exist.
function readLegacyEntries(): Promise<[IDBValidKey, unknown][]> {
  return new Promise((resolve) => {
    const request = indexedDB.open(LEGACY_DB_NAME);
    // Legacy database doesn't exist: abort so we don't create an empty one.
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onerror = () => resolve([]);
    request.onsuccess = () => {
      const legacy = request.result;
      if (!legacy.objectStoreNames.contains(STORE)) {
        legacy.close();
        return resolve([]);
      }
      const entries: [IDBValidKey, unknown][] = [];
      const cursorReq = legacy.transaction(STORE, "readonly").objectStore(STORE).openCursor();
      cursorReq.onerror = () => {
        legacy.close();
        resolve([]);
      };
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          entries.push([cursor.key, cursor.value]);
          cursor.continue();
          return;
        }
        legacy.close();
        resolve(entries);
      };
    };
  });
}

export async function idbSet(key: string, value: unknown): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  if (typeof indexedDB === "undefined") return undefined;
  const db = await openDb();
  const value = await new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return value;
}

export async function idbDelete(key: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
