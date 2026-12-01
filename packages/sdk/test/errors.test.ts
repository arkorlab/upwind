import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { captureException } from '../src/errors.ts';

const slot = Symbol.for('@stayingupwind/errors/captureException/v1');

function unavailable(): never {
  throw new Error('reporter unavailable');
}

describe('captureException', () => {
  beforeEach(() => {
    vi.stubGlobal(slot, undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not read the host reporter when imported during server rendering', async () => {
    const get = vi.fn();
    Object.defineProperty(globalThis, slot, { configurable: true, get });
    vi.resetModules();
    await import('../src/errors.ts');

    expect(get).not.toHaveBeenCalled();
  });

  it('works without a reporter and picks up one installed after import', () => {
    const error = new Error('save failed');
    captureException(error);

    const report = vi.fn();
    Reflect.set(globalThis, slot, report);
    captureException(error);
    captureException('rejected');

    expect(report.mock.calls).toStrictEqual([[error], ['rejected']]);
    expect(report.mock.calls[0]?.[0]).toBe(error);
  });

  it('leaves application error handling alone when the reporter is invalid or throws', () => {
    const error = new Error('save failed');
    const capture = (): void => {
      captureException(error);
    };
    Reflect.set(globalThis, slot, true);

    expect(capture).not.toThrow();

    Reflect.set(globalThis, slot, unavailable);

    expect(capture).not.toThrow();

    Object.defineProperty(globalThis, slot, { configurable: true, get: unavailable });

    expect(capture).not.toThrow();
  });
});
