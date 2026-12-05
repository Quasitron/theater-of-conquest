import type { SaveFile } from './saveFormat';
import { newestFirst, summarize, type SaveStore, type SaveSummary } from './store';

/** Not "toc-...": the offline worker deletes caches of that name when a new build takes over. */
const CACHE_NAME = 'saved-games';
const PREFIX = '/__saves/';

/**
 * Save slots kept in the browser's Cache storage, which is separate from its database: somewhere to save when the
 * database cannot be opened, as seen in an iPad web app ("Unable to open database file on disk").
 */
export class CacheSaveStore implements SaveStore {
  constructor(private readonly storage: () => CacheStorage | undefined = () => globalThis.caches) {}

  private async open(): Promise<Cache> {
    const s = this.storage();
    if (!s) throw new Error('this browser has no cache storage');
    return s.open(CACHE_NAME);
  }

  async list(): Promise<SaveSummary[]> {
    const cache = await this.open();
    const out: SaveSummary[] = [];
    for (const key of await cache.keys()) {
      const hit = await cache.match(key);
      if (hit) out.push(summarize((await hit.json()) as SaveFile));
    }
    return out.sort(newestFirst);
  }

  async get(name: string): Promise<SaveFile | undefined> {
    const hit = await (await this.open()).match(PREFIX + encodeURIComponent(name));
    return hit ? ((await hit.json()) as SaveFile) : undefined;
  }

  async put(save: SaveFile): Promise<void> {
    const text = JSON.stringify(save);
    await (await this.open()).put(PREFIX + encodeURIComponent(save.name), new Response(text, { headers: { 'content-type': 'application/json' } }));
  }

  async delete(name: string): Promise<void> {
    await (await this.open()).delete(PREFIX + encodeURIComponent(name));
  }
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Saves to `main`, and to `spare` when that fails. Reading looks in both and takes the newer copy of a name, so a game
 * saved to the spare is still found, and a database that starts working again takes over by itself.
 */
export class FallbackSaveStore implements SaveStore {
  constructor(private readonly main: SaveStore, private readonly spare: SaveStore) {}

  /** The answers of both stores, those that failed left out; throws when both failed. */
  private async both<T>(op: (s: SaveStore) => Promise<T>): Promise<T[]> {
    const [a, b] = await Promise.allSettled([op(this.main), op(this.spare)]);
    if (a.status === 'rejected' && b.status === 'rejected') throw a.reason;
    return [a, b].flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  }

  async list(): Promise<SaveSummary[]> {
    const byName = new Map<string, SaveSummary>();
    for (const s of (await this.both((s) => s.list())).flat().sort(newestFirst)) if (!byName.has(s.name)) byName.set(s.name, s);
    return [...byName.values()];
  }

  async get(name: string): Promise<SaveFile | undefined> {
    const found = (await this.both((s) => s.get(name))).filter((f): f is SaveFile => f !== undefined);
    return found.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
  }

  async put(save: SaveFile): Promise<void> {
    try {
      await this.main.put(save);
    } catch (e) {
      try {
        await this.spare.put(save);
      } catch (f) {
        throw new Error(`${message(e)} (backup: ${message(f)})`);
      }
    }
  }

  /** Removes the name from both; the main store's failure matters unless the save was a spare one. */
  async delete(name: string): Promise<void> {
    const spared = await this.spare.get(name).catch(() => undefined);
    await this.spare.delete(name).catch(() => {});
    try {
      await this.main.delete(name);
    } catch (e) {
      if (!spared) throw e;
    }
  }
}
