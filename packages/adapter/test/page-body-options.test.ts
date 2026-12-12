import { describe, expect, it } from 'vitest';

import { type AdapterOptions, createAdapter } from '../src/index.ts';

const MIB = 1024 * 1024;
const RANGE = { minBytes: 8, maxBytes: 16 };
const HOST_MODULE = '/host/cache.ts';
const HOST_ERROR = 'unshippedPrerenderBodies requires a nonempty cacheHostModule';

/** A host that takes a Function at 60 MiB at most, and splits past the size given. */
function splitWithin(maxMiB: number): AdapterOptions {
  return {
    unshippedPrerenderBodies: { ...RANGE, when: 'over-limit', limitBytes: 60 * MIB },
    cacheHostModule: HOST_MODULE,
    functions: { split: { maxMiB, maxCodeMiB: 16 } },
  };
}

describe('completed page body adapter options', () => {
  it('rejects a configured range without a host module at adapter creation', () => {
    expect(() => createAdapter({ unshippedPrerenderBodies: RANGE })).toThrow(HOST_ERROR);
  });

  it.each(['', ' \t\n '])('rejects a blank host module: %j', (cacheHostModule) => {
    expect(() => createAdapter({ unshippedPrerenderBodies: RANGE, cacheHostModule })).toThrow(
      HOST_ERROR,
    );
  });

  it('validates the byte range before requiring its host module', () => {
    expect(() =>
      createAdapter({ unshippedPrerenderBodies: { minBytes: 0, maxBytes: RANGE.maxBytes } }),
    ).toThrow('unshippedPrerenderBodies requires positive integer minBytes <= maxBytes');
  });

  it('keeps the default adapter available without a host module', () => {
    expect(createAdapter().name).toBe('upwind');
  });

  it('accepts an explicitly absent range without a host module', () => {
    expect(createAdapter({ unshippedPrerenderBodies: undefined }).name).toBe('upwind');
  });

  it('accepts a configured range with its host module', () => {
    expect(
      createAdapter({ unshippedPrerenderBodies: RANGE, cacheHostModule: HOST_MODULE }).name,
    ).toBe('upwind');
  });

  it('keeps the existing prefetch-segments option independent of this guard', () => {
    expect(createAdapter({ unshippedOutputs: 'prefetch-segments' }).name).toBe('upwind');
  });

  it('rejects a range left to the limit without a host module, as any range', () => {
    expect(() =>
      createAdapter({ unshippedPrerenderBodies: { ...RANGE, when: 'over-limit' } }),
    ).toThrow(HOST_ERROR);
  });

  it.each(['always', 'over-limit'] as const)('accepts when: %s with its host module', (when) => {
    expect(
      createAdapter({
        unshippedPrerenderBodies: { ...RANGE, when },
        cacheHostModule: HOST_MODULE,
      }).name,
    ).toBe('upwind');
  });

  it.each(['', 'overLimit', 'never', null])('rejects an unknown when: %j', (when) => {
    const range = { ...RANGE, when } as unknown as typeof RANGE;

    expect(() =>
      createAdapter({ unshippedPrerenderBodies: range, cacheHostModule: HOST_MODULE }),
    ).toThrow("unshippedPrerenderBodies.when must be 'always' or 'over-limit'");
  });

  const LIMIT_ERROR = 'unshippedPrerenderBodies.limitBytes must be a positive integer of at most';

  it.each([1, 60 * MIB, 64 * MIB])("accepts a host's own limit of %d bytes", (limitBytes) => {
    expect(
      createAdapter({
        unshippedPrerenderBodies: { ...RANGE, when: 'over-limit', limitBytes },
        cacheHostModule: HOST_MODULE,
      }).name,
    ).toBe('upwind');
  });

  it.each([0, -1, 1.5, NaN, Infinity, 64 * MIB + 1, '60', null])(
    "rejects a host's own limit of %j",
    (limitBytes) => {
      const range = { ...RANGE, when: 'over-limit', limitBytes } as unknown as typeof RANGE;

      expect(() =>
        createAdapter({ unshippedPrerenderBodies: range, cacheHostModule: HOST_MODULE }),
      ).toThrow(LIMIT_ERROR);
    },
  );

  it.each([undefined, 'always'] as const)(
    "rejects a host's own limit with when: %s, which asks no size",
    (when) => {
      expect(() => {
        return createAdapter({
          unshippedPrerenderBodies: { ...RANGE, when, limitBytes: 60 * MIB },
          cacheHostModule: HOST_MODULE,
        });
      }).toThrow("unshippedPrerenderBodies.limitBytes requires when: 'over-limit'");
    },
  );

  it("takes a split's budget up to the host's own limit, and refuses one past it", () => {
    expect(createAdapter(splitWithin(60)).name).toBe('upwind');
    expect(() => createAdapter(splitWithin(61))).toThrow(
      "functions.split.maxMiB must be more than 0 and at most 60 (the host's limitBytes), got 61",
    );
  });
});
