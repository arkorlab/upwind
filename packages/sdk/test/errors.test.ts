import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  captureException,
  setErrorFilter,
  type CaptureContext,
  type ErrorFilter,
} from '../src/errors.ts';

const slot = Symbol.for('@stayingupwind/errors/captureException/v1');
const filterSlot = Symbol.for('@stayingupwind/errors/filter/v1');

function unavailable(): never {
  throw new Error('reporter unavailable');
}

/** What the host's reporter would find in the filter slot. */
function heldFilter(): unknown {
  return (globalThis as Record<symbol, unknown>)[filterSlot];
}

/**
 * A context that records every operation made on it. A proxy looks each trap up on its handler, so
 * a handler that is itself a proxy hears of every one — and, by answering `undefined`, lets each go
 * through as it would on a plain object.
 */
function watched(): { readonly context: CaptureContext; readonly operations: (string | symbol)[] } {
  const operations: (string | symbol)[] = [];
  const handler = new Proxy(
    {},
    {
      get: (_target, trap) => {
        operations.push(trap);
      },
    },
  );
  return { context: new Proxy({}, handler), operations };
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

  it('passes a context as the second argument, the same object it was given', () => {
    const report = vi.fn();
    Reflect.set(globalThis, slot, report);
    const error = new Error('save failed');
    const context = { tags: { area: 'settings', step: 'save' } };
    captureException(error, context);

    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]).toHaveLength(2);
    expect(report.mock.calls[0]?.[0]).toBe(error);
    expect(report.mock.calls[0]?.[1]).toBe(context);
  });

  it('never reads the context, so a proxy is handed on untouched', () => {
    const report = vi.fn();
    Reflect.set(globalThis, slot, report);
    const { context, operations } = watched();
    captureException('rejected', context);

    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[1]).toBe(context);
    expect(operations).toStrictEqual([]);
  });

  it('passes exactly one argument when the context is undefined', () => {
    const report = vi.fn();
    Reflect.set(globalThis, slot, report);
    const error = new Error('save failed');
    // eslint-disable-next-line sonarjs/no-undefined-argument -- an explicit `undefined` is the case.
    captureException(error, undefined);

    expect(report.mock.calls).toStrictEqual([[error]]);
    expect(report.mock.calls[0]).toHaveLength(1);
  });

  it('does not throw with a context either, whatever the reporter or the global does', () => {
    const error = new Error('save failed');
    const context = { tags: { area: 'settings' } };
    const capture = (): void => {
      captureException(error, context);
    };
    Reflect.set(globalThis, slot, unavailable);

    expect(capture).not.toThrow();

    Object.defineProperty(globalThis, slot, { configurable: true, get: unavailable });

    expect(capture).not.toThrow();
  });
});

describe('setErrorFilter', () => {
  beforeEach(() => {
    vi.stubGlobal(slot, undefined);
    vi.stubGlobal(filterSlot, undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads and writes no slot when the module is imported', async () => {
    const touched = vi.fn();
    for (const key of [slot, filterSlot]) {
      Object.defineProperty(globalThis, key, { configurable: true, get: touched, set: touched });
    }
    vi.resetModules();
    await import('../src/errors.ts');

    expect(touched).not.toHaveBeenCalled();
  });

  it('stores the filter where the host reads it, replaces it, and removes it', () => {
    const first = vi.fn<ErrorFilter>(() => false);
    const second = vi.fn<ErrorFilter>(() => Promise.resolve(undefined));
    setErrorFilter(first);

    expect(heldFilter()).toBe(first);

    setErrorFilter(second);

    expect(heldFilter()).toBe(second);

    setErrorFilter(undefined);

    expect(heldFilter()).toBeUndefined();

    setErrorFilter(first);
    setErrorFilter('not a function' as unknown as ErrorFilter);

    expect(heldFilter()).toBeUndefined();
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });

  it('writes through a slot the host defined as an accessor', () => {
    const set = vi.fn();
    Object.defineProperty(globalThis, filterSlot, { configurable: true, get: vi.fn(), set });
    const filter = vi.fn<ErrorFilter>();
    setErrorFilter(filter);
    setErrorFilter(undefined);

    expect(set.mock.calls).toStrictEqual([[filter], [undefined]]);
  });

  it('leaves asking the filter to the host: captureException hands the error straight on', () => {
    const report = vi.fn();
    const filter = vi.fn<ErrorFilter>(() => false);
    Reflect.set(globalThis, slot, report);
    setErrorFilter(filter);
    const error = new Error('expected');
    captureException(error);

    expect(report.mock.calls).toStrictEqual([[error]]);
    expect(filter).not.toHaveBeenCalled();
  });

  it('never throws, and a global that refuses the write keeps the filter it held', () => {
    const filter = vi.fn<ErrorFilter>();
    const install = (): void => {
      setErrorFilter(filter);
    };
    Object.defineProperty(globalThis, filterSlot, {
      configurable: true,
      get: unavailable,
      set: unavailable,
    });

    expect(install).not.toThrow();
    expect(() => {
      setErrorFilter(undefined);
    }).not.toThrow();

    const held = vi.fn<ErrorFilter>();
    Object.defineProperty(globalThis, filterSlot, {
      configurable: true,
      writable: false,
      value: held,
    });

    expect(install).not.toThrow();
    expect(() => {
      setErrorFilter(undefined);
    }).not.toThrow();
    expect(heldFilter()).toBe(held);
    expect(filter).not.toHaveBeenCalled();
  });
});
