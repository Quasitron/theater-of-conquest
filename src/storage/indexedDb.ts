import { withRetry } from './retry';
import type { SaveFile } from './saveFormat';
import { newestFirst, summarize, type SaveStore, type SaveSummary } from './store';

const DB_NAME = 'conquest-web';
const STORE = 'saves';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'name' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** One attempt: opens the database, runs the request in a transaction, and closes it again however that ends. */
async function once<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = op(tx.objectStore(STORE));
      // Done only once the transaction has committed: a request can succeed and the write still fail to reach the disk.
      tx.oncomplete = () => resolve(req.result);
      const fail = () => reject(tx.error ?? req.error ?? new Error('the database operation was interrupted'));
      tx.onerror = fail;
      tx.onabort = fail;
    });
  } finally {
    db.close();
  }
}

const run = <T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  withRetry(() => once(mode, op));

/** Browser save slots in IndexedDB. Not unit-tested; covered by the manual browser check. */
export class IndexedDbSaveStore implements SaveStore {
  async list(): Promise<SaveSummary[]> {
    const all = await run<SaveFile[]>('readonly', (s) => s.getAll() as IDBRequest<SaveFile[]>);
    return all.map(summarize).sort(newestFirst);
  }

  async get(name: string): Promise<SaveFile | undefined> {
    return run<SaveFile | undefined>('readonly', (s) => s.get(name) as IDBRequest<SaveFile | undefined>);
  }

  async put(save: SaveFile): Promise<void> {
    const copy = structuredClone(save);
    await run('readwrite', (s) => s.put(copy));
  }

  async delete(name: string): Promise<void> {
    await run('readwrite', (s) => s.delete(name));
  }
}
