import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  type Entrypoint,
  type FunctionModule,
  MAX_APP_FUNCTIONS,
} from '@stayingupwind/core/bundle';
import { AdapterOutputType } from 'next/dist/shared/lib/constants.js';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { collectPrerenders, type PrerenderCollection, type ShippedBlob } from '../src/collect.ts';
import {
  AuditError,
  auditFunctionSize,
  type FunctionSize,
  MAX_FUNCTION_BYTES,
} from '../src/dependencies.ts';
import type { UnshippedPrerenderBodies } from '../src/page-bodies.ts';
import {
  type BodiesLeftOut,
  collectPageBodies,
  type FunctionLayout,
  type PageBodyLayout,
  type PageBodyLayouts,
  withinTheLimit,
} from '../src/page-body-layout.ts';
import { carriesBlob } from '../src/split.ts';

const MIB = 1024 * 1024;
const BASE_PATH = '/docs';
const ROUTE = '/docs/items/[id]';
const ENTRY: Entrypoint = { id: ROUTE, kind: 'app-page', pathname: ROUTE };
const PAGE: PrerenderCollection['outputs']['appPages'][number] = {
  id: 'page',
  type: AdapterOutputType.APP_PAGE,
  pathname: ROUTE,
  sourcePage: '/items/[id]/page',
  runtime: 'nodejs',
  filePath: '/unused/page.js',
  assets: {},
  assetsHashes: {},
  config: {},
};
const RANGE = { minBytes: 8, maxBytes: 16 };
const OVER_LIMIT: UnshippedPrerenderBodies = { ...RANGE, when: 'over-limit' };
const RSC: PrerenderCollection['rsc'] = {
  header: 'rsc',
  varyHeader: 'rsc',
  prefetchHeader: 'next-router-prefetch',
  didPostponeHeader: 'x-nextjs-postponed',
  contentTypeHeader: 'text/x-component',
  suffix: '.rsc',
  prefetchSegmentHeader: 'next-router-segment-prefetch',
  prefetchSegmentSuffix: '.segment.rsc',
  prefetchSegmentDirSuffix: '.segments',
  clientParamParsing: false,
  clientParamParsingOrigins: undefined,
  dynamicRSCPrerender: false,
};

/** Every blob a collection wrote, by digest. */
async function uploaded(outDir: string): Promise<{ sha256: string; bytes: Buffer }[]> {
  const blobs = path.join(outDir, 'blobs');
  const names = await readdir(blobs);
  return Promise.all(
    names
      .toSorted((left, right) => left.localeCompare(right))
      .map(async (sha256) => ({ sha256, bytes: await readFile(path.join(blobs, sha256)) })),
  );
}

describe('the page bodies a build starts from', () => {
  type Output = PrerenderCollection['outputs']['prerenders'][number];
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'upwind-page-body-layout-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function output(id: string, pathname: string, bytes: string): Promise<Output> {
    const filePath = path.join(directory, `${id}${pathname.endsWith('.rsc') ? '.rsc' : '.html'}`);
    await writeFile(filePath, bytes);
    return {
      id,
      type: AdapterOutputType.PRERENDER,
      pathname,
      route: '/items/[id]',
      parentOutputId: 'page',
      groupId: 1,
      config: {},
      fallback: { filePath, postponedState: undefined },
    };
  }

  /** A completed document and its whole Flight payload, both inside `RANGE`. */
  async function pair(): Promise<Output[]> {
    return [
      {
        ...(await output('document', '/docs/items/one', 'HTML1234')),
        routeType: 'page',
        response: 'complete',
        compute: 'static',
      },
      await output('flight', '/docs/items/one.rsc', 'opaqueFlight1234'),
    ];
  }

  /** What a build hands the collection, with an output directory of its own. */
  async function collection(
    prerenders: Output[],
    unshippedBodies: UnshippedPrerenderBodies | undefined,
  ): Promise<{ outDir: string; input: PrerenderCollection }> {
    const outDir = await mkdtemp(path.join(directory, 'bundle-'));
    const blobs = new BlobStore(outDir);
    await blobs.init();
    return {
      outDir,
      input: {
        outputs: {
          prerenders,
          pages: [],
          appPages: [PAGE],
          appRoutes: [],
          pagesApi: [],
          staticFiles: [],
        },
        blobs,
        basePath: BASE_PATH,
        rsc: RSC,
        entrypoints: [ENTRY],
        unshippedBodies,
      },
    };
  }

  it('starts a range left to the limit as the build without the option', async () => {
    const inputs = await pair();
    const without = await collection(inputs, undefined);
    const ordinary = await collectPrerenders(without.input);
    const left = await collection(inputs, OVER_LIMIT);
    const { shippedOverLimit, ...first } = await collectPageBodies(left.input);

    expect(first).toStrictEqual({
      prerenders: ordinary.prerenders,
      shipped: ordinary.shipped,
      requireBundleBlobReader: false,
    });
    expect(first.shipped).toHaveLength(2);
    await expect(uploaded(left.outDir)).resolves.toStrictEqual(await uploaded(without.outDir));
    expect(shippedOverLimit).toBeTypeOf('function');
  });

  it('collects the fallback as the range applied to every build would collect it', async () => {
    const inputs = await pair();
    const always = await collection(inputs, RANGE);
    const omitted = await collectPrerenders(always.input);
    const left = await collection(inputs, OVER_LIMIT);
    const layouts = await collectPageBodies(left.input);

    expect(omitted.shipped).toStrictEqual([]);
    await expect(layouts.shippedOverLimit?.()).resolves.toStrictEqual(omitted.shipped);
    await expect(uploaded(left.outDir)).resolves.toStrictEqual(await uploaded(always.outDir));
  });

  it('chooses the fallback from the bodies the build has read, and reads none again', async () => {
    const resumed = await output('resumed', '/docs/items/two', 'HTML5678');
    const fallback = { filePath: resumed.fallback?.filePath, postponedState: 'opaque state' };
    const inputs = [
      ...(await pair()),
      { ...(await output('large', '/docs/items/three', 'longer than the range')), groupId: 2 },
      { ...resumed, groupId: 3, fallback },
    ];
    const always = await collection(inputs, RANGE);
    const { shipped } = await collectPrerenders(always.input);
    const left = await collection(inputs, OVER_LIMIT);
    const layouts = await collectPageBodies(left.input);
    for (const each of inputs) await rm(each.fallback?.filePath ?? '');

    expect(shipped).toHaveLength(3);
    await expect(layouts.shippedOverLimit?.()).resolves.toStrictEqual(shipped);
  });

  it('has the bytes that several pages share in memory once', async () => {
    // The one page is left out for the limit and the other, of a kind that is not, stays: each asks
    // for the same bytes, which one of a page's own would be a copy of.
    const other = { ...(await output('other', '/docs/items/two', 'HTML1234')), groupId: 2 };
    const { input } = await collection([...(await pair()), other], undefined);
    const { shipped, shippedWithout } = await collectPrerenders(input);
    const [kept, ...others] = shippedWithout(RANGE);

    expect(others).toStrictEqual([]);
    expect(kept?.bytes).toBe(shipped[0]?.bytes);
  });

  it("hands on the host's own limit, and no blob it decides", async () => {
    const inputs = await pair();
    const without = await collection(inputs, OVER_LIMIT);
    const { limitBytes: none, ...layouts } = await collectPageBodies(without.input);
    const named = await collection(inputs, { ...OVER_LIMIT, limitBytes: 60 * MIB });
    const { limitBytes, shippedOverLimit, ...own } = await collectPageBodies(named.input);

    expect(none).toBeUndefined();
    expect(limitBytes).toBe(60 * MIB);
    expect({ ...layouts, shippedOverLimit }).toStrictEqual({ ...own, shippedOverLimit });
    await expect(shippedOverLimit?.()).resolves.toStrictEqual(await layouts.shippedOverLimit?.());
  });

  it.each([
    { label: 'no range', range: undefined, reader: false },
    { label: 'a range', range: RANGE, reader: true },
    {
      label: 'a range for every build',
      range: { ...RANGE, when: 'always' as const },
      reader: true,
    },
  ])(
    'starts $label as it always has, with nothing left to the limit',
    async ({ range, reader }) => {
      const inputs = await pair();
      const direct = await collection(inputs, range);
      const expected = await collectPrerenders(direct.input);
      const own = await collection(inputs, range);

      await expect(collectPageBodies(own.input)).resolves.toStrictEqual({
        prerenders: expected.prerenders,
        shipped: expected.shipped,
        requireBundleBlobReader: reader,
        shippedOverLimit: undefined,
      });
    },
  );

  it('leaves out no body outside the range a host gave, however large the build', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const own = await collection(
      [
        ...(await pair()),
        {
          ...(await output('smaller', '/docs/items/two', 'HTML123')),
          groupId: 2,
          routeType: 'page',
          response: 'complete',
          compute: 'static',
        },
        {
          ...(await output('larger', '/docs/items/three', 'HTML1234567890123')),
          groupId: 3,
          routeType: 'page',
          response: 'complete',
          compute: 'static',
        },
      ],
      OVER_LIMIT,
    );
    const layouts = await collectPageBodies(own.input);
    const { calls, ...layout } = appFunctions([64 * MIB]);

    expect(layouts.shipped.map((blob) => blob.bytes.byteLength)).toStrictEqual([8, 16, 7, 17]);
    await expect(withinTheLimit(layouts, { ...layout, replans: true })).rejects.toThrow(
      /over the 64\.0 MiB limit/u,
    );
    expect(calls.map((call) => call.shipped.length)).toStrictEqual([4, 2]);
    expect(calls[1]?.shipped).toStrictEqual(
      [layouts.shipped[2], layouts.shipped[3]].map((blob) => blob?.sha256),
    );

    log.mockRestore();
  });

  it('refuses a misspelt when before writing any blob', async () => {
    const misspelt = { ...RANGE, when: 'overLimit' } as unknown as UnshippedPrerenderBodies;
    const own = await collection(await pair(), misspelt);

    await expect(collectPageBodies(own.input)).rejects.toThrow(
      `unshippedPrerenderBodies.when must be 'always' or 'over-limit', got "overLimit"`,
    );
    await expect(readdir(path.join(own.outDir, 'blobs'))).resolves.toStrictEqual([]);
  });
});

function shippedBlob(digit: string, byteLength: number): ShippedBlob {
  return { sha256: digit.repeat(64), bytes: new Uint8Array(byteLength), routes: [ROUTE] };
}

/** A body every layout ships, and two the range leaves out of a layout past the limit. */
const SMALL = shippedBlob('a', MIB / 2);
const LARGE = [shippedBlob('b', 2 * MIB), shippedBlob('c', 2 * MIB)];

/**
 * A body two routes name, as two prerenders with the same bytes do, and what a layout past the
 * limit ships of it once the range has left it out for `ROUTE`: the blob, for `OTHER` alone.
 */
const OTHER = '/docs/[slug]';
const SHARED: ShippedBlob = { ...shippedBlob('d', 3 * MIB), routes: [OTHER, ROUTE] };
const SHARED_FOR_OTHER: ShippedBlob = { ...SHARED, routes: [OTHER] };
const EVERY = [SMALL, ...LARGE];

function dataModule(name: string, byteLength: number): FunctionModule {
  return {
    name,
    type: 'data',
    blob: { sha256: '0'.repeat(64), byteLength, contentType: 'application/octet-stream' },
  };
}

/** What `layOutAppFunctions` answers, as far as `withinTheLimit` reads it. */
interface LaidOutFunctions {
  readonly built: readonly {
    readonly name: string;
    readonly built: {
      readonly spec: { readonly modules: readonly FunctionModule[] };
      readonly dependencies: { readonly size: FunctionSize };
      readonly packageModules?: ReadonlySet<string>;
    };
  }[];
  readonly bodiesLeftOut?: BodiesLeftOut | undefined;
}

interface Call {
  readonly shipped: string[];
  readonly reader: boolean | undefined;
  readonly weighOnly: boolean;
}

/** The file a package reads beside itself, in every Function whose layout gives it one. */
const PACKAGE_FILE = 'node_modules/words/words.dat';

function bytesOf(modules: readonly FunctionModule[]): number {
  return modules.reduce((total, module) => total + module.blob.byteLength, 0);
}

/** The name a build gives its app Function at `index`. */
function nameOf(index: number): string {
  return index === 0 ? 'app' : `app-${String(index + 1)}`;
}

/**
 * App Functions laid out as `layOutAppFunctions` lays them out, each with code of the size given and
 * the bodies of the layout `carries` gives it — by default, the last with every body the layout
 * ships, and a file its packages read, `packageBytes` of it, which one past the limit goes without;
 * held to the limit as they are made, unless the layout is only to be weighed, as `buildFunction`
 * holds them (`deferSizeAudit`).
 */
function appFunctions(
  codeBytes: readonly number[],
  carries: (index: number, blob: ShippedBlob) => boolean = (index) =>
    index === codeBytes.length - 1,
  packageBytes = 0,
): FunctionLayout<LaidOutFunctions> & { readonly calls: Call[] } {
  const ofPackages = packageBytes === 0 ? [] : [dataModule(PACKAGE_FILE, packageBytes)];
  const calls: Call[] = [];
  return {
    calls,
    replans: false,
    carries: (_, name, blob) => {
      return carries(
        codeBytes.findIndex((_code, index) => nameOf(index) === name),
        blob,
      );
    },
    layOut: (layout: PageBodyLayout, weighOnly: boolean): Promise<LaidOutFunctions> => {
      calls.push({
        shipped: layout.shipped.map((blob) => blob.sha256),
        reader: layout.requireBundleBlobReader,
        weighOnly,
      });
      const built = codeBytes.map((code, index) => {
        const name = nameOf(index);
        const carried = layout.shipped.filter((blob) => carries(index, blob));
        const needed = [
          dataModule(`${name}.cjs`, code),
          ...carried.map((blob) => dataModule(`blobs/${blob.sha256}`, blob.bytes.byteLength)),
        ];
        const hasRoom = bytesOf([...needed, ...ofPackages]) <= MAX_FUNCTION_BYTES;
        const modules = weighOnly || hasRoom ? [...needed, ...ofPackages] : needed;
        const size = { bytes: bytesOf(modules), gzipBytes: 0 };
        auditFunctionSize(name, { modules, size }, weighOnly);
        return {
          name,
          built: {
            spec: { modules },
            dependencies: { size },
            packageModules: new Set([PACKAGE_FILE]),
          },
        };
      });
      return Promise.resolve({ built });
    },
  };
}

const KIB = 1024;
const digests = (blobs: readonly ShippedBlob[]): string[] => blobs.map((blob) => blob.sha256);

/** A build that ships `shipped`, and whose range would leave out all of it but `least`. */
function leftToTheLimit(
  least: readonly ShippedBlob[] = [],
  shipped: readonly ShippedBlob[] = EVERY,
): PageBodyLayouts {
  return {
    shipped,
    requireBundleBlobReader: false,
    shippedOverLimit: () => Promise.resolve(least),
  };
}

/** What each Function of a layout weighs, in the order they were built. */
function weights(laidOut: LaidOutFunctions): number[] {
  return laidOut.built.map(({ built }) => built.dependencies.size.bytes);
}

describe('app Functions laid out within the size limit', () => {
  let log: MockInstance<typeof console.log>;

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
  });

  afterEach(() => {
    log.mockRestore();
  });

  it('lays them out once, held to the limit as they are made, with nothing left to it', async () => {
    const layout = appFunctions([MIB]);

    await expect(withinTheLimit({ shipped: EVERY }, layout)).resolves.not.toHaveProperty(
      'bodiesLeftOut',
    );
    expect(layout.calls).toStrictEqual([
      { shipped: digests(EVERY), reader: undefined, weighOnly: false },
    ]);
  });

  it('fails a build past the limit as before when nothing was left to the limit', async () => {
    const layout = appFunctions([62 * MIB]);
    const laidOut = withinTheLimit({ shipped: EVERY, requireBundleBlobReader: false }, layout);

    await expect(laidOut).rejects.toBeInstanceOf(AuditError);
    await expect(laidOut).rejects.toThrow(
      /^@stayingupwind\/adapter: the app server bundle is 66\.5 MiB, over the 64\.0 MiB limit; its largest modules are app\.cjs/u,
    );
    expect(layout.calls).toHaveLength(1);
  });

  it.each([
    { label: 'well within the limit', code: [MIB, 4 * MIB] },
    { label: 'at the limit to the byte', code: [MIB, 59.5 * MIB] },
  ])('keeps a build $label exactly the build without the option', async ({ code }) => {
    const fallback = vi.fn(() => Promise.resolve([SMALL]));
    const layout = appFunctions(code);
    const laidOut = await withinTheLimit(
      { ...leftToTheLimit(), shippedOverLimit: fallback },
      layout,
    );
    const without = await withinTheLimit({ shipped: EVERY }, appFunctions(code));

    expect(laidOut).toStrictEqual(without);
    expect(layout.calls).toStrictEqual([
      { shipped: digests(EVERY), reader: false, weighOnly: true },
    ]);
    expect(fallback).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('lays a build past the limit out again with the large bodies left out, and says so', async () => {
    const layout = appFunctions([62 * MIB]);
    const laidOut = await withinTheLimit(leftToTheLimit([SMALL]), layout);

    expect(layout.calls).toStrictEqual([
      { shipped: digests(EVERY), reader: false, weighOnly: true },
      { shipped: [SMALL.sha256], reader: true, weighOnly: false },
    ]);
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 2, bytes: 4 * MIB });
    expect(weights(laidOut)).toStrictEqual([62.5 * MIB]);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(
        'the app server bundle is 66.5 MiB, over the 64.0 MiB limit. Building the app Functions again with 2 completed page bodies (4.0 MiB) left in bundle storage',
      ),
    );
  });

  it('leaves out the largest first, and no more of the range than it takes', async () => {
    const shipped = [
      shippedBlob('1', MIB),
      shippedBlob('2', 3 * MIB),
      shippedBlob('3', 2 * MIB),
      shippedBlob('4', MIB),
    ];
    const layout = appFunctions([58 * MIB]);
    const laidOut = await withinTheLimit(leftToTheLimit([], shipped), layout);

    // 65 MiB with all of them: without the 3 MiB one it fits, and the rest stay where they are.
    expect(layout.calls.map((call) => call.shipped)).toStrictEqual([
      digests(shipped),
      ['1', '3', '4'].map((digit) => digit.repeat(64)),
    ]);
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 1, bytes: 3 * MIB });
    expect(weights(laidOut)).toStrictEqual([62 * MIB]);
  });

  it('leaves out the same bodies whatever order they are collected in', async () => {
    const shipped = ['3', '1', '2'].map((digit) => shippedBlob(digit, 2 * MIB));
    const left = await Promise.all(
      [shipped, shipped.toReversed()].map(async (collected) => {
        const layout = appFunctions([59 * MIB]);
        await withinTheLimit(leftToTheLimit([], collected), layout);
        return collected.filter((blob) => layout.calls[1]?.shipped.includes(blob.sha256) !== true);
      }),
    );

    // Of one size, the one whose digest comes first.
    expect(left.map((blobs) => digests(blobs))).toStrictEqual([['1'.repeat(64)], ['1'.repeat(64)]]);
  });

  it('leaves room in every Function for what the second layout adds to it', async () => {
    const bodies = [shippedBlob('1', 2 * MIB), shippedBlob('2', 3 * MIB)];
    // The first Function is at the limit to the byte, and the second past it.
    const layout = appFunctions([62 * MIB, 62 * MIB], (index, blob) => blob === bodies[index]);
    const laidOut = await withinTheLimit(leftToTheLimit([], bodies), layout);

    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 2, bytes: 5 * MIB });
    expect(weights(laidOut)).toStrictEqual([62 * MIB, 62 * MIB]);
  });

  it('lays out a build that fits with no room to spare once its bodies are left out', async () => {
    const layout = appFunctions([64 * MIB - KIB]);
    const laidOut = await withinTheLimit(leftToTheLimit(), layout);

    expect(layout.calls.map((call) => call.weighOnly)).toStrictEqual([true, false]);
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 3, bytes: 4.5 * MIB });
    expect(weights(laidOut)).toStrictEqual([64 * MIB - KIB]);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('left in bundle storage'));
  });

  it('leaves out of a split only what its Functions past the limit carry', async () => {
    const [onFirst, onSecond, large, small] = [
      shippedBlob('1', 4 * MIB),
      shippedBlob('2', 8 * MIB),
      shippedBlob('3', 3 * MIB),
      shippedBlob('4', 2 * MIB),
    ] as const;
    const shipped = [onFirst, onSecond, large, small];
    const held = [[onFirst], [onSecond], [large, small]];
    // 65, 58 and 65 MiB.
    const layout = appFunctions(
      [61 * MIB, 50 * MIB, 60 * MIB],
      (index, blob) => held[index]?.includes(blob) === true,
    );
    const laidOut = await withinTheLimit(leftToTheLimit([], shipped), layout);

    expect(layout.calls[1]?.shipped).toStrictEqual(digests([onSecond, small]));
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 2, bytes: 7 * MIB });
    expect(weights(laidOut)).toStrictEqual([61 * MIB, 58 * MIB, 62 * MIB]);
  });

  it('takes a body two Functions carry off both', async () => {
    const shipped = [shippedBlob('1', 3 * MIB), shippedBlob('2', 2 * MIB)];
    const layout = appFunctions([59 * MIB, 59.5 * MIB], () => true);
    const laidOut = await withinTheLimit(leftToTheLimit([], shipped), layout);

    expect(layout.calls[1]?.shipped).toStrictEqual(['2'.repeat(64)]);
    expect(weights(laidOut)).toStrictEqual([61 * MIB, 61.5 * MIB]);
  });

  it('passes over a body the Function past the limit keeps for another of its routes', async () => {
    const own = shippedBlob('1', 2 * MIB);
    const layout = appFunctions([60 * MIB]);
    const laidOut = await withinTheLimit(leftToTheLimit([SHARED_FOR_OTHER], [SHARED, own]), layout);

    // The larger one is left out for one route alone, and the Function holds both.
    expect(layout.calls[1]?.shipped).toStrictEqual([SHARED.sha256]);
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 1, bytes: 2 * MIB });
    expect(weights(laidOut)).toStrictEqual([63 * MIB]);
  });

  it('refuses a build the range cannot bring under the limit without laying it out again', async () => {
    const layout = appFunctions([64 * MIB]);
    const laidOut = withinTheLimit(leftToTheLimit([SMALL]), layout);

    await expect(laidOut).rejects.toBeInstanceOf(AuditError);
    // The Function as it would be without them, which is what there is to make smaller.
    await expect(laidOut).rejects.toThrow(
      /^@stayingupwind\/adapter: the app server bundle is 64\.5 MiB, over the 64\.0 MiB limit; its largest modules are app\.cjs \(64\.0 MiB\), blobs\/a{64} \(0\.5 MiB\)$/mu,
    );
    expect(layout.calls.map((call) => call.weighOnly)).toStrictEqual([true]);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(
        /the app server bundle is 68\.5 MiB, over the 64\.0 MiB limit\. Leaving 2 completed page bodies \(4\.0 MiB\) in bundle storage, .* does not bring it under/u,
      ),
    );
  });

  it('leaves bodies out before the files packages read, which a Function would go without', async () => {
    const layout = appFunctions([40 * MIB], undefined, 22 * MIB);
    const laidOut = await withinTheLimit(leftToTheLimit([SMALL]), layout);

    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 2, bytes: 4 * MIB });
    expect(weights(laidOut)).toStrictEqual([62.5 * MIB]);
  });

  it('builds a Function no body brings under the limit without the files its packages read', async () => {
    const layout = appFunctions([40 * MIB], undefined, 30 * MIB);
    const laidOut = await withinTheLimit(leftToTheLimit([SMALL], [SMALL]), layout);

    expect(layout.calls).toStrictEqual([
      { shipped: [SMALL.sha256], reader: false, weighOnly: true },
      { shipped: [SMALL.sha256], reader: false, weighOnly: false },
    ]);
    expect(laidOut).not.toHaveProperty('bodiesLeftOut');
    expect(weights(laidOut)).toStrictEqual([40.5 * MIB]);
  });

  it('leaves out no body of another Function for the files that the packages of one read', async () => {
    const onSecond = shippedBlob('1', 8 * MIB);
    const layout = appFunctions([40 * MIB, 20 * MIB], (index) => index === 1, 30 * MIB);
    const laidOut = await withinTheLimit(leftToTheLimit([], [onSecond]), {
      ...layout,
      replans: true,
    });

    // 70 and 58 MiB. The first has no body in it, and is within the limit without the files.
    expect(laidOut).not.toHaveProperty('bodiesLeftOut');
    expect(weights(laidOut)).toStrictEqual([40 * MIB, 58 * MIB]);
  });

  it('lays a build that plans its routes by weight out again with the whole range left out', async () => {
    const onFirst = shippedBlob('1', 8 * MIB);
    const layout = appFunctions([50 * MIB, 64 * MIB], (index, blob) =>
      index === 0 ? blob === onFirst : blob !== onFirst,
    );
    const laidOut = withinTheLimit(leftToTheLimit([SMALL], [onFirst, ...EVERY]), {
      ...layout,
      replans: true,
    });

    await expect(laidOut).rejects.toBeInstanceOf(AuditError);
    await expect(laidOut).rejects.toThrow(
      /the app-2 server bundle is 64\.5 MiB, over the 64\.0 MiB limit; its largest modules are/u,
    );
    expect(layout.calls.map((call) => [call.shipped, call.weighOnly])).toStrictEqual([
      [digests([onFirst, ...EVERY]), true],
      [[SMALL.sha256], false],
    ]);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('3 completed page bodies (12.0 MiB) left in bundle storage'),
    );
  });

  // As many Functions as a bundle may have is where routes may be put together past the budgets.
  it.each([
    { count: MAX_APP_FUNCTIONS - 1, replans: true, left: 1 },
    { count: MAX_APP_FUNCTIONS, replans: true, left: 2 },
    { count: MAX_APP_FUNCTIONS, replans: false, left: 1 },
  ])(
    'leaves $left of 2 bodies out of $count Functions (replans: $replans)',
    async ({ count, replans, left }) => {
      const layout = appFunctions([...Array.from({ length: count - 1 }, () => MIB), 61 * MIB]);
      const laidOut = await withinTheLimit(leftToTheLimit([SMALL]), { ...layout, replans });

      // 65.5 MiB with every body, and 63.5 MiB without the first of the two large ones.
      expect(laidOut.built).toHaveLength(count);
      expect(laidOut.bodiesLeftOut).toStrictEqual({ count: left, bytes: left * 2 * MIB });
      expect(layout.calls.map((call) => call.weighOnly)).toStrictEqual([true, false]);
    },
  );

  it.each([false, true])(
    'refuses a build with nothing to leave out without laying it out again (replans: %s)',
    async (replans) => {
      const layout = appFunctions([MIB, 65 * MIB]);
      const laidOut = withinTheLimit(leftToTheLimit(EVERY), { ...layout, replans });

      await expect(laidOut).rejects.toThrow(
        /^@stayingupwind\/adapter: the app-2 server bundle is 69\.5 MiB, over the 64\.0 MiB limit/u,
      );
      expect(layout.calls.map((call) => call.weighOnly)).toStrictEqual([true]);
      expect(log).not.toHaveBeenCalled();
    },
  );

  it('lays a split build out again when a body it leaves out is still shipped for another route', async () => {
    // Each route is held by a Function of its own, and the one past the limit holds `ROUTE`.
    const held = [new Set([OTHER]), new Set([ROUTE])];
    const known = new Set([OTHER, ROUTE]);
    const layout = appFunctions([MIB, 62 * MIB], (index, blob) =>
      carriesBlob(blob, held[index] ?? new Set(), known),
    );
    const laidOut = await withinTheLimit(leftToTheLimit([SHARED_FOR_OTHER], [SHARED]), layout);

    expect(layout.calls.map((call) => call.weighOnly)).toStrictEqual([true, false]);
    expect(weights(laidOut)).toStrictEqual([4 * MIB, 62 * MIB]);
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 1, bytes: 3 * MIB });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(
        'the app-2 server bundle is 65.0 MiB, over the 64.0 MiB limit. Building the app Functions again with 1 completed page body (3.0 MiB) left in bundle storage',
      ),
    );
  });

  it('lays a build of one Function out again when a body it leaves out is still shipped for another route', async () => {
    const weighed: boolean[] = [];
    // Each route was past the plan's budget with the body, so the plan set the budget aside and
    // laid them out in one Function; with the body left out for `ROUTE`, it splits them within the
    // limit.
    function layOut(layout: PageBodyLayout, weighOnly: boolean): Promise<LaidOutFunctions> {
      weighed.push(weighOnly);
      const both = layout.shipped.some((blob) => blob.routes.includes(ROUTE));
      const built = (both ? [65 * MIB] : [31 * MIB, 34 * MIB]).map((bytes, index) => {
        const name = index === 0 ? 'app' : `app-${String(index + 1)}`;
        const modules = [dataModule(`${name}.cjs`, bytes)];
        const size = { bytes, gzipBytes: 0 };
        auditFunctionSize(name, { modules, size }, weighOnly);
        return { name, built: { spec: { modules }, dependencies: { size } } };
      });
      return Promise.resolve({ built });
    }
    const laidOut = await withinTheLimit(leftToTheLimit([SHARED_FOR_OTHER], [SHARED]), {
      layOut,
      carries: () => true,
      replans: true,
    });

    expect(weighed).toStrictEqual([true, false]);
    expect(weights(laidOut)).toStrictEqual([31 * MIB, 34 * MIB]);
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 1, bytes: 3 * MIB });
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('left in bundle storage'));
  });

  it('refuses at once a build whose bodies the range leaves out are files every Function carries', async () => {
    const layout = appFunctions([62 * MIB]);
    const laidOut = withinTheLimit(
      {
        ...leftToTheLimit([SMALL]),
        // The large bodies have the bytes of files the Functions answer themselves.
        staticBlobs: LARGE.map(({ sha256 }) => ({ sha256 })),
      },
      layout,
    );

    await expect(laidOut).rejects.toThrow(
      /^@stayingupwind\/adapter: the app server bundle is 66\.5 MiB, over the 64\.0 MiB limit/u,
    );
    expect(layout.calls.map((call) => call.weighOnly)).toStrictEqual([true]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('app Functions laid out for a host that takes less than the platform', () => {
  const HOST_LIMIT = 60 * MIB;
  let log: MockInstance<typeof console.log>;
  let warn: MockInstance<typeof console.warn>;

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  });

  afterEach(() => {
    log.mockRestore();
    warn.mockRestore();
  });

  /** As `leftToTheLimit`, with the limit the host names. */
  function forTheHost(...bodies: Parameters<typeof leftToTheLimit>): PageBodyLayouts {
    return { ...leftToTheLimit(...bodies), limitBytes: HOST_LIMIT };
  }

  it('keeps a build the host takes exactly the build without the option', async () => {
    const layout = appFunctions([55.5 * MIB]);
    const laidOut = await withinTheLimit(forTheHost(), layout);

    // 60 MiB to the byte.
    expect(laidOut).toStrictEqual(
      await withinTheLimit({ shipped: EVERY }, appFunctions([55.5 * MIB])),
    );
    expect(layout.calls).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('leaves out what brings a build the platform takes within it, and names it', async () => {
    const layout = appFunctions([57 * MIB]);
    const laidOut = await withinTheLimit(forTheHost([SMALL]), layout);

    expect(layout.calls[1]).toMatchObject({
      shipped: digests([SMALL, ...LARGE.slice(1)]),
      reader: true,
    });
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 1, bytes: 2 * MIB });
    expect(weights(laidOut)).toStrictEqual([59.5 * MIB]);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(
        'the app server bundle is 61.5 MiB, over the 60.0 MiB limit the host set (limitBytes). Building the app Functions again with 1 completed page body (2.0 MiB) left',
      ),
    );
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('64.0 MiB'));
    expect(warn).not.toHaveBeenCalled();
  });

  it('leaves the same room under it for what the second layout adds', async () => {
    const bodies = [shippedBlob('1', 2 * MIB), shippedBlob('2', MIB)];
    const layout = appFunctions([58 * MIB]);
    const laidOut = await withinTheLimit(forTheHost([], bodies), layout);

    // 61 MiB, and at 59 MiB without the first: a build at 60 MiB less a KiB takes one more.
    expect(weights(laidOut)).toStrictEqual([59 * MIB]);

    const close = await withinTheLimit(forTheHost([], bodies), appFunctions([59 * MIB - KIB]));

    expect(weights(close)).toStrictEqual([59 * MIB - KIB]);
  });

  it('brings a build the platform refuses within it as well', async () => {
    const layout = appFunctions([59 * MIB], () => true);
    const bodies = [shippedBlob('1', 4 * MIB), shippedBlob('2', 2 * MIB), shippedBlob('3', KIB)];
    const laidOut = await withinTheLimit(forTheHost([], bodies), layout);

    // 65 MiB: without the first it is within the platform's limit, and not yet the host's.
    expect(layout.calls.map((call) => [call.shipped.length, call.weighOnly])).toStrictEqual([
      [3, true],
      [1, false],
    ]);
    expect(weights(laidOut)).toStrictEqual([59 * MIB + KIB]);
  });

  it('builds without what helps where the range does not bring it within, for the host to judge', async () => {
    const onFitting = shippedBlob('1', 8 * MIB);
    const layout = appFunctions([50 * MIB, 61 * MIB], (index, blob) =>
      index === 0 ? blob === onFitting : blob !== onFitting,
    );
    const laidOut = await withinTheLimit(
      forTheHost([SMALL], [onFitting, SMALL, ...LARGE.slice(0, 1)]),
      layout,
    );

    expect(layout.calls[1]?.shipped).toStrictEqual(digests([onFitting, SMALL]));
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 1, bytes: 2 * MIB });
    expect(weights(laidOut)).toStrictEqual([58 * MIB, 61.5 * MIB]);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('1 completed page body'));
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(
        /the app-2 server bundle is 61\.5 MiB, over the 60\.0 MiB limit the host set .* for the host to take or refuse/u,
      ),
    );
  });

  it.each([false, true])(
    'builds once where there is nothing to leave out (replans: %s)',
    async (replans) => {
      const layout = appFunctions([57 * MIB]);
      const laidOut = await withinTheLimit(forTheHost(EVERY), { ...layout, replans });

      expect(layout.calls).toHaveLength(1);
      expect(laidOut).not.toHaveProperty('bodiesLeftOut');
      expect(weights(laidOut)).toStrictEqual([61.5 * MIB]);
      expect(log).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('61.5 MiB, over the 60.0'),
      );
    },
  );

  it.each([
    { label: 'past it without them', code: [50 * MIB, 61 * MIB], left: 2 },
    { label: 'within it without one', code: [50 * MIB, 59 * MIB], left: 1 },
    {
      label: 'in as many Functions as may be',
      code: [...Array.from({ length: MAX_APP_FUNCTIONS - 1 }, () => MIB), 59 * MIB],
      left: 2,
    },
  ])('leaves $left bodies out of a build placed by weight, $label', async ({ code, left }) => {
    // One of the two the range holds is the last Function's, past the limit, and one the first's.
    const layout = appFunctions(
      code,
      (index, blob) => index === (blob === LARGE[1] ? 0 : code.length - 1),
    );
    const laidOut = await withinTheLimit(forTheHost([SMALL]), { ...layout, replans: true });

    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: left, bytes: left * 2 * MIB });
  });

  it('refuses what the platform would refuse, by its own limit', async () => {
    const layout = appFunctions([64 * MIB]);
    const laidOut = withinTheLimit(forTheHost([SMALL]), layout);

    await expect(laidOut).rejects.toThrow(
      /^@stayingupwind\/adapter: the app server bundle is 64\.5 MiB, over the 64\.0 MiB limit/u,
    );
    expect(layout.calls).toHaveLength(1);
  });

  it('keeps the first layout where the second would be refused and it would not', async () => {
    const fits = appFunctions([50 * MIB, 57 * MIB]);
    const crowded = appFunctions([64 * MIB]);
    const laidOut = await withinTheLimit(forTheHost([SMALL]), {
      ...fits,
      replans: true,
      layOut: (layout, weighOnly) =>
        (layout.requireBundleBlobReader === true ? crowded : fits).layOut(layout, weighOnly),
    });

    expect(weights(laidOut)).toStrictEqual([50 * MIB, 61.5 * MIB]);
    // None was left out, which is also what has the second layout's blobs pruned.
    expect(laidOut.bodiesLeftOut).toStrictEqual({ count: 0, bytes: 0 });
    expect(log).toHaveBeenLastCalledWith(
      expect.stringContaining(
        'without them, the app server bundle is 66.5 MiB, over the 64.0 MiB limit',
      ),
    );
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('the app-2 server bundle'),
    );
  });

  it("is the build without it at the platform's own limit", async () => {
    const layouts = leftToTheLimit([SMALL]);
    const own = appFunctions([62 * MIB]);
    const laidOut = await withinTheLimit({ ...layouts, limitBytes: 64 * MIB }, own);
    const without = appFunctions([62 * MIB]);

    expect(laidOut).toStrictEqual(await withinTheLimit(layouts, without));
    expect(own.calls).toStrictEqual(without.calls);
    expect(log.mock.calls[0]).toStrictEqual(log.mock.calls[1]);
  });
});
