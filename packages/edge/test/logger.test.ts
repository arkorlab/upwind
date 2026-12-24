import { afterEach, describe, expect, it, vi } from 'vitest';

import { logWarn } from '../src/observability/logger.ts';

/** A warning the edge logs: one line of JSON, its level and message first, then what it names. */
describe('a warning logged', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps its own level and message, first, whatever its fields name', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Read below, not printed.
    });

    logWarn('record copy write failed', { key: 'k' });
    logWarn('record copy write failed', { level: 'debug', message: 'another', key: 'k' });

    expect(warn.mock.calls).toStrictEqual([
      ['{"level":"warn","message":"record copy write failed","key":"k"}'],
      ['{"level":"warn","message":"record copy write failed","key":"k"}'],
    ]);
  });

  it('caps a long field so one crafted request cannot grow a line without bound', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Read below, not printed.
    });

    const long = 'x'.repeat(5000);
    logWarn('image fetch failed', { href: long });

    const parsed = JSON.parse(String(warn.mock.calls[0]?.[0])) as { href: string };

    expect(parsed.href.startsWith('x'.repeat(1024))).toBe(true);
    expect(parsed.href).toContain('(+3976)');
    expect(parsed.href.length).toBeLessThan(long.length);
  });
});
