import { describe, it, expect } from 'vitest';
import { canQuitApp } from '../../src/ui/TitleScreen';

describe('title Quit button', () => {
  it('is left out on iPad and iPhone, where a web app cannot close itself', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
    expect(canQuitApp({ userAgent: mac, maxTouchPoints: 5 })).toBe(false);
    expect(canQuitApp({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 })).toBe(false);
    expect(canQuitApp({ userAgent: mac, maxTouchPoints: 0 })).toBe(true);
    expect(canQuitApp({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140', maxTouchPoints: 10 })).toBe(true);
  });
});
