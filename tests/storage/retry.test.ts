import { describe, it, expect } from 'vitest';
import { withRetry } from '../../src/storage/retry';

describe('retrying the save database', () => {
  const failing = (times: number) => {
    let calls = 0;
    return {
      op: async () => {
        if (++calls <= times) throw new Error('Unable to open database file on disk');
        return 'saved';
      },
      calls: () => calls,
    };
  };

  it('tries again after a passing failure', async () => {
    const f = failing(2);
    expect(await withRetry(f.op, [0, 0])).toBe('saved');
    expect(f.calls()).toBe(3);
  });

  it('passes the failure on when it keeps happening', async () => {
    const f = failing(9);
    await expect(withRetry(f.op, [0, 0])).rejects.toThrow('Unable to open database file on disk');
    expect(f.calls()).toBe(3);
  });
});
