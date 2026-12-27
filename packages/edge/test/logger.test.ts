import { afterEach, describe, expect, it, vi } from 'vitest';

import { logError } from '../src/blob/logger.ts';
import { boundLogField, logWarn, MAX_LOG_FIELD_LENGTH } from '../src/observability/logger.ts';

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

    // The whole value — kept start and marker together — stays within the cap.
    expect(parsed.href.length).toBeLessThanOrEqual(MAX_LOG_FIELD_LENGTH);
    expect(parsed.href).toMatch(/^x+…\(\+\d+\)$/u);

    const kept = parsed.href.replace(/…\(\+\d+\)$/u, '');
    const omitted = Number(/\(\+(\d+)\)$/u.exec(parsed.href)?.[1] ?? '0');

    expect(kept.length + omitted).toBe(long.length);
  });

  it('keeps a field named __proto__ as a field, not the object prototype', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Read below, not printed.
    });

    // JSON.parse gives an own, enumerable `__proto__` data property — what a hostile body would.
    logWarn('odd field', JSON.parse('{"__proto__":"kept"}') as Record<string, string>);

    expect(String(warn.mock.calls[0]?.[0])).toContain('"__proto__":"kept"');
  });
});

/** The shared cap that keeps one field, and so one line, bounded whatever a request steers into it. */
describe('boundLogField', () => {
  it('returns a value within the cap unchanged', () => {
    expect(boundLogField('short')).toBe('short');

    const atCap = 'x'.repeat(MAX_LOG_FIELD_LENGTH);

    expect(boundLogField(atCap)).toBe(atCap);
  });

  it('cuts a long value between whole code points, never leaving a lone surrogate', () => {
    // Every 😀 is a surrogate pair, so a slice at an odd offset would split one. With this many the
    // reserved marker lands the cut mid-pair, exercising the step back onto a code-point boundary.
    const value = '😀'.repeat(5000);
    const bounded = boundLogField(value);

    expect(bounded.length).toBeLessThanOrEqual(MAX_LOG_FIELD_LENGTH);
    // The kept run matches `😀+` end to end: a split pair would leave a lone surrogate that breaks
    // the match, and its code units would be odd in number.
    expect(bounded).toMatch(/^😀+…\(\+\d+\)$/u);

    const kept = bounded.replace(/…\(\+\d+\)$/u, '');

    expect(kept.length % 2).toBe(0);
  });
});

/** The blob Worker's error line: the same cap and the same care with an odd field name. */
describe('a blob error logged', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps a field named __proto__ and caps long fields', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {
      // Read below, not printed.
    });

    logError('artifacts read failed', {
      ...(JSON.parse('{"__proto__":"kept"}') as Record<string, string>),
      detail: 'x'.repeat(5000),
    });

    const line = String(error.mock.calls[0]?.[0]);

    expect(line).toContain('"__proto__":"kept"');

    const parsed = JSON.parse(line) as { component: string; detail: string };

    expect(parsed.component).toBe('blob');
    expect(parsed.detail.length).toBeLessThanOrEqual(MAX_LOG_FIELD_LENGTH);
  });
});
