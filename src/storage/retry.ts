/** Waits before the second and third attempts, in milliseconds. */
export const RETRY_DELAYS = [250, 1000] as const;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Runs `op`, trying again after each of the `delays` when it fails; the last failure is passed on. Safari on iPad can
 * fail to open its database for a moment ("Unable to open database file on disk") and work on the next attempt.
 */
export async function withRetry<T>(op: () => Promise<T>, delays: readonly number[] = RETRY_DELAYS): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await op();
    } catch (e) {
      if (i >= delays.length) throw e;
      await wait(delays[i]);
    }
  }
}
