// Where the copy's sealed records are kept: the interface the session is
// given, and the browser's own, an IndexedDB database. Nothing here reads a
// record, so the page loads it first and the sealing in `copy.ts` once a
// pairing opens the copy.

/** One sealed answer as the store holds it. */
export type SealedRecord = {
  /** The AES-GCM nonce, random for every write. */
  nonce: Uint8Array;
  /** The sealed header and reply bytes. */
  sealed: Uint8Array;
  /** The phone's feed revision the answer was read at, when the phone names one. */
  revision: number | null;
  /** When the answer was read, in milliseconds since the epoch. */
  readAt: number;
  /** Whether a write or a change on the phone has made the answer owed a newer one. */
  owed: boolean;
};

/** Where sealed records are kept, by name. */
export interface CopyStore {
  get: (name: string) => Promise<SealedRecord | undefined>;
  put: (name: string, record: SealedRecord) => Promise<unknown>;
  drop: (name: string) => Promise<unknown>;
  /** Delete every record. */
  clear: () => Promise<unknown>;
  /** How many records the store holds. */
  count: () => Promise<number>;
  /** The name of every record the store holds. */
  names: () => Promise<string[]>;
}

/**
 * Delete every record in `store` and read it back to prove it is empty: a
 * browser's storage estimate lags a deletion, so the store itself is the proof.
 * Throws when a record is left.
 */
export async function eraseStore(store: CopyStore): Promise<void> {
  await store.clear();
  if ((await store.count()) !== 0) throw new Error('the copy was not erased');
}

/** The database the copy is kept in, apart from the keys so an older page build still opens those. */
const DATABASE = 'veloq-connect-copy';
const ANSWERS = 'answers';

let database: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(ANSWERS);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  // A failed open is tried again next time rather than held.
  database.catch(() => {
    database = null;
  });
  return database;
}

async function withAnswers<T = unknown>(
  mode: 'readonly' | 'readwrite',
  use: (answers: IDBObjectStore) => IDBRequest
): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const request = use(db.transaction(ANSWERS, mode).objectStore(ANSWERS));
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  });
}

let persistAsked = false;

/** The records in the page's own IndexedDB. */
export const browserCopy: CopyStore = {
  get: (name) => withAnswers<SealedRecord | undefined>('readonly', (answers) => answers.get(name)),
  async put(name, record) {
    await withAnswers('readwrite', (answers) => answers.put(record, name));
    // Once a copy exists the browser is asked to keep it through storage pressure; a refusal
    // changes nothing but how soon the browser may clear it.
    if (!persistAsked) {
      persistAsked = true;
      void navigator.storage?.persist?.().catch(() => false);
    }
  },
  drop: (name) => withAnswers('readwrite', (answers) => answers.delete(name)),
  clear: () => withAnswers('readwrite', (answers) => answers.clear()),
  count: () => withAnswers<number>('readonly', (answers) => answers.count()),
  names: () =>
    withAnswers<IDBValidKey[]>('readonly', (answers) => answers.getAllKeys()).then((names) =>
      names.map(String)
    ),
};
