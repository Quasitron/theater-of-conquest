import { describe, it, expect } from 'vitest';
import { CacheSaveStore, FallbackSaveStore } from '../../src/storage/backup';
import { MemorySaveStore, type SaveStore } from '../../src/storage/store';
import type { SaveFile } from '../../src/storage/saveFormat';

const save = (name: string, savedAt: string, turn = 1) => ({ name, savedAt, snapshot: { turn } }) as unknown as SaveFile;

/** A database that cannot be opened. */
const broken: SaveStore = (() => {
  const fail = async (): Promise<never> => { throw new Error('Unable to open database file on disk'); };
  return { list: fail, get: fail, put: fail, delete: fail };
})();

/** Just enough of the browser's Cache storage. */
function fakeCaches(): CacheStorage {
  const held = new Map<string, string>();
  const cache = {
    keys: async () => [...held.keys()],
    match: async (k: string) => { const t = held.get(k); return t === undefined ? undefined : new Response(t); },
    put: async (k: string, r: Response) => { held.set(k, await r.text()); },
    delete: async (k: string) => held.delete(k),
  };
  return { open: async () => cache } as unknown as CacheStorage;
}

describe('saving when the database will not open', () => {
  it('saves, lists, loads and deletes through the backup', async () => {
    const caches = fakeCaches();
    const store = new FallbackSaveStore(broken, new CacheSaveStore(() => caches));
    await store.put(save('autosave', '2026-12-05T10:00:00Z', 3));
    await store.put(save('My game', '2026-12-05T11:00:00Z', 4));
    expect((await store.list()).map((s) => [s.name, s.turn])).toEqual([['My game', 4], ['autosave', 3]]);
    expect((await store.get('My game'))?.snapshot.turn).toBe(4);
    await store.delete('My game');
    expect((await store.list()).map((s) => s.name)).toEqual(['autosave']);
  });

  it('takes the newer copy of a name held in both', async () => {
    const main = new MemorySaveStore();
    const spare = new MemorySaveStore();
    await main.put(save('autosave', '2026-12-05T12:00:00Z', 9));
    await spare.put(save('autosave', '2026-12-05T10:00:00Z', 3));
    const store = new FallbackSaveStore(main, spare);
    expect(await store.list()).toHaveLength(1);
    expect((await store.get('autosave'))?.snapshot.turn).toBe(9);
  });

  it('says why both places failed', async () => {
    const store = new FallbackSaveStore(broken, new CacheSaveStore(() => undefined));
    await expect(store.put(save('x', 'now'))).rejects.toThrow('Unable to open database file on disk (backup: this browser has no cache storage)');
    await expect(store.list()).rejects.toThrow('Unable to open database file on disk');
  });
});
