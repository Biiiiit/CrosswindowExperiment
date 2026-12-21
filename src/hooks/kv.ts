// A tiny IndexedDB key-value store for the Web Locks examples. IndexedDB is
// used instead of localStorage because its reads and writes are consistent
// between tabs, so a lost update can only come from the code, not the storage.

const DB_NAME = "example-web-locks";
const STORE = "kv";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = action(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function kvGetNumber(key: string): Promise<number> {
  const value = await run<unknown>("readonly", (s) => s.get(key));
  return typeof value === "number" ? value : 0;
}

export function kvSetNumber(key: string, value: number): Promise<IDBValidKey> {
  return run("readwrite", (s) => s.put(value, key));
}

/** The sum of all numbers whose key starts with `prefix`. */
export async function kvSumPrefix(prefix: string): Promise<number> {
  const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
  const values = await run<unknown[]>("readonly", (s) => s.getAll(range));
  return values.reduce<number>(
    (sum, v) => sum + (typeof v === "number" ? v : 0),
    0,
  );
}

export function kvClear(): Promise<undefined> {
  return run("readwrite", (s) => s.clear());
}
