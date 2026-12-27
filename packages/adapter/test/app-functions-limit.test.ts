import type { FunctionModule } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type AppFunctions, appFunctionsOf, type FunctionsContext } from '../src/app-functions.ts';
import { BlobStore } from '../src/blobs.ts';
import type { BuildContext, RouteCode, ShippedBlob } from '../src/collect.ts';
import { AuditError, auditFunctionSize } from '../src/dependencies.ts';
import { buildFunction, type BuildFunctionInput, type BuiltFunction } from '../src/function.ts';
import { withRoom } from '../src/package-files.ts';
import type { TracedFile } from '../src/traced-files.ts';

/**
 * The app Functions of a build that left its large page bodies to the limit, as `appFunctionsOf`
 * hands them to `buildFunction`: what each layout ships, whether the runtime links the host's reader,
 * and whether the size is audited as the Function is made. Bundling itself is not the question, so
 * `buildFunction` is replaced by one that weighs what it is given and audits it as the real one does.
 */

vi.mock(import('../src/function.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, buildFunction: vi.fn<typeof actual.buildFunction>() };
});

const MIB = 1024 * 1024;
const CODE_BYTES = 62 * MIB;

function shippedBlob(digit: string, byteLength: number, route = '/page'): ShippedBlob {
  return { sha256: digit.repeat(64), bytes: new Uint8Array(byteLength), routes: [route] };
}

const SMALL = shippedBlob('a', MIB / 2);
const EVERY = [SMALL, shippedBlob('b', 2 * MIB), shippedBlob('c', 2 * MIB)];
const MANIFEST = { v: 1, entrypoints: [], prerenders: [] };

function functionModule(
  name: string,
  type: FunctionModule['type'],
  byteLength: number,
): FunctionModule {
  return {
    name,
    type,
    blob: { sha256: '0'.repeat(64), byteLength, contentType: 'application/octet-stream' },
  };
}

/** A module as the dependency record lists it. */
function recorded(module: FunctionModule): { name: string; type: string; bytes: number } {
  return { name: module.name, type: module.type, bytes: module.blob.byteLength };
}

/**
 * Functions of `codeBytes` of code each and the blobs they are handed, audited as `buildFunction`
 * audits them: as they are made, unless the caller defers it (`deferSizeAudit`).
 */
function weighedWith(codeBytes: number): (input: BuildFunctionInput) => Promise<BuiltFunction> {
  return (input) => weighed(input, codeBytes);
}

function weighed(input: BuildFunctionInput, codeBytes: number): Promise<BuiltFunction> {
  const name = input.name ?? input.kind;
  const modules = [
    functionModule(`${name}.cjs`, 'commonjs', codeBytes),
    ...input.blobs.map((blob) =>
      functionModule(`blobs/${blob.sha256}`, 'data', blob.bytes.byteLength),
    ),
  ];
  const size = {
    bytes: modules.reduce((total, module) => total + module.blob.byteLength, 0),
    gzipBytes: 0,
  };
  auditFunctionSize(name, { modules, size }, input.deferSizeAudit === true);
  return Promise.resolve(builtFunction(modules, size));
}

/** What `buildFunction` answers for those modules, as far as a layout reads it. */
function builtFunction(
  modules: FunctionModule[],
  size: { readonly bytes: number; readonly gzipBytes: number },
): BuiltFunction {
  return {
    spec: {
      mainModule: 'index.mjs',
      modules,
      compatibilityDate: '2026-09-15',
      compatibilityFlags: [],
    },
    dependencies: {
      buildOutput: [],
      packages: {},
      other: [],
      externals: [],
      stubs: [],
      patches: [],
      dynamicRequires: [],
      wasmModules: [],
      modules: modules.map((module) => recorded(module)),
      size,
    },
    sourceMaps: [],
    inputs: [],
    wasm: [],
    packageFiles: [],
    packageModules: new Set(),
  };
}

/** A build with no route of its own to bundle: only the blobs decide what its Function weighs. */
function functionsContext(
  layout: Partial<
    Pick<
      FunctionsContext,
      | 'routes'
      | 'modules'
      | 'shipped'
      | 'requireBundleBlobReader'
      | 'shippedOverLimit'
      | 'limitBytes'
      | 'unsplit'
    >
  >,
): FunctionsContext {
  return {
    ctx: {
      projectDir: '/project',
      distDir: '/project/.next',
      repoRoot: '/project',
      config: { basePath: '' },
    } as unknown as BuildContext,
    outDir: '/project/.arkor',
    blobs: new BlobStore('/project/.arkor'),
    cacheHostModule: '/host/cache.mjs',
    sourceMaps: undefined,
    keptMaps: undefined,
    manifests: [],
    hook: { file: undefined, chunks: [], wasm: [], assets: {} },
    cacheHandlers: undefined,
    middleware: { output: undefined, node: [], edge: [], chunks: [], wasm: [] },
    modules: [],
    chunks: [],
    wasm: [],
    edgeEntries: [],
    routes: [],
    shipped: EVERY,
    staticBlobs: [],
    files: { app: { files: [] }, middleware: { files: [] } },
    workflowSdk: false,
    previewData: false,
    ...layout,
  };
}

/**
 * What each Function was built from, in the order it was built: its name, the bodies it carries,
 * whether its runtime links the host's reader, and whether its size was left to the caller.
 */
function builds(): {
  name: string;
  blobs: string[];
  reader: boolean | undefined;
  deferred: boolean;
}[] {
  return vi.mocked(buildFunction).mock.calls.map(([input]) => {
    return {
      name: input.name ?? input.kind,
      blobs: input.blobs.map((blob) => blob.sha256),
      reader: input.requireBundleBlobReader,
      deferred: input.deferSizeAudit === true,
    };
  });
}

/** What each Function that was made weighed, by its name, in the order it was built. */
function weights(): [string, number][] {
  const { calls, settledResults } = vi.mocked(buildFunction).mock;
  return settledResults.flatMap((result, at): [string, number][] => {
    const input = calls[at]?.[0];
    return input !== undefined && result.type === 'fulfilled'
      ? [[input.name ?? input.kind, result.value.dependencies.size.bytes]]
      : [];
  });
}

function digests(blobs: readonly ShippedBlob[]): string[] {
  return blobs.map((blob) => blob.sha256);
}

describe('app Functions with large page bodies left to the limit', () => {
  beforeEach(() => {
    vi.mocked(buildFunction).mockReset().mockImplementation(weighedWith(CODE_BYTES));
  });

  it('builds a build with nothing left to the limit once, and holds it to the limit', async () => {
    const built = appFunctionsOf(
      functionsContext({ requireBundleBlobReader: false }),
      MANIFEST,
      undefined,
    );

    await expect(built).rejects.toBeInstanceOf(AuditError);
    await expect(built).rejects.toThrow(
      /the app server bundle is 66\.5 MiB, over the 64\.0 MiB limit/u,
    );
    expect(builds()).toStrictEqual([
      { name: 'app', blobs: digests(EVERY), reader: false, deferred: true },
    ]);
  });

  it('builds a build within the limit once, as the build without the option', async () => {
    const fallback = vi.fn(() => Promise.resolve([]));
    const shipped = [SMALL];
    const functions = await appFunctionsOf(
      functionsContext({ shipped, requireBundleBlobReader: false, shippedOverLimit: fallback }),
      MANIFEST,
      undefined,
    );
    const first = builds();
    const without = await appFunctionsOf(
      functionsContext({ shipped, requireBundleBlobReader: false }),
      MANIFEST,
      undefined,
    );

    expect(first).toStrictEqual([
      { name: 'app', blobs: [SMALL.sha256], reader: false, deferred: true },
    ]);
    expect(functions).toStrictEqual(without);
    expect(functions).not.toHaveProperty('bodiesLeftOut');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('builds the Function again without the large bodies, linking the host reader', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const functions = await appFunctionsOf(
      functionsContext({
        requireBundleBlobReader: false,
        shippedOverLimit: () => Promise.resolve([SMALL]),
      }),
      MANIFEST,
      undefined,
    );

    expect(builds()).toStrictEqual([
      { name: 'app', blobs: digests(EVERY), reader: false, deferred: true },
      { name: 'app', blobs: [SMALL.sha256], reader: true, deferred: true },
    ]);
    expect(functions.built.map(({ name }) => name)).toStrictEqual(['app']);
    expect(functions.built[0]?.built.dependencies.size.bytes).toBe(
      CODE_BYTES + SMALL.bytes.byteLength,
    );
    expect(functions.bodiesLeftOut).toStrictEqual({ count: 2, bytes: 4 * MIB });
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('left in bundle storage'));

    log.mockRestore();
  });

  it("builds the Function again for a host's own limit, and leaves its size to the host", async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    vi.mocked(buildFunction).mockImplementation(weighedWith(58 * MIB));
    const functions = await appFunctionsOf(
      functionsContext({
        requireBundleBlobReader: false,
        shippedOverLimit: () => Promise.resolve([SMALL]),
        limitBytes: 60 * MIB,
      }),
      MANIFEST,
      undefined,
    );

    // 62.5 MiB, which the platform takes, so the second is weighed as the first is.
    expect(builds().map(({ blobs, deferred }) => [blobs.length, deferred])).toStrictEqual([
      [3, true],
      [1, true],
    ]);
    expect(functions.bodiesLeftOut).toStrictEqual({ count: 2, bytes: 4 * MIB });
    expect(warn).not.toHaveBeenCalled();

    log.mockRestore();
    warn.mockRestore();
  });

  it('weighs a build that cannot be split, rather than refusing it, before leaving bodies out', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    const functions = await appFunctionsOf(
      functionsContext({
        requireBundleBlobReader: false,
        shippedOverLimit: () => Promise.resolve([SMALL]),
      }),
      MANIFEST,
      { maxBytes: 40 * MIB, maxCodeBytes: 20 * MIB },
    );

    expect(builds()).toStrictEqual([
      { name: 'app', blobs: digests(EVERY), reader: false, deferred: true },
      { name: 'app', blobs: [SMALL.sha256], reader: true, deferred: true },
    ]);
    expect(functions.plan).toBeUndefined();
    expect(functions.bodiesLeftOut).toStrictEqual({ count: 2, bytes: 4 * MIB });
    expect(warn).toHaveBeenCalledTimes(2);

    log.mockRestore();
    warn.mockRestore();
  });
});

/** An App Router page with a module of its own: a unit the plan may place in any Function. */
function page(id: string): RouteCode {
  return {
    id,
    kind: 'app-page',
    module: { id, filePath: `/project/.next/server/app${id}/page.js` },
    edge: undefined,
    chunks: [],
    wasm: [],
    assets: {},
  };
}

/**
 * The budgets the routes below are split on. Each Function carries 1 MiB of code, `/a` 40 MiB of
 * bodies in every case and the other route at least 20 MiB: no two routes fit in one Function under
 * these budgets, so every plan below is two Functions, `app` holding `/a`.
 */
const BUDGET = { maxBytes: 50 * MIB, maxCodeBytes: 20 * MIB };
const ROUTE_CODE_BYTES = MIB;

/** The Functions a build kept, by name, with what each weighs. */
function sizes(functions: AppFunctions<unknown>): [string, number][] {
  return functions.built.map(({ name, built }) => [name, built.dependencies.size.bytes]);
}

/**
 * The same through a real plan (`planSplit`): routes the budgets keep apart, each with bodies of its
 * own, so that what decides is the Functions the plan makes rather than the one it weighed first.
 */
describe('split app Functions with large page bodies left to the limit', () => {
  beforeEach(() => {
    vi.mocked(buildFunction).mockReset().mockImplementation(weighedWith(ROUTE_CODE_BYTES));
  });

  it('keeps the bodies of a split whose every Function is within the limit', async () => {
    const fallback = vi.fn(() => Promise.resolve([]));
    const first = shippedBlob('1', 40 * MIB, '/a');
    const second = shippedBlob('2', 40 * MIB, '/b');
    const layout = { routes: [page('/a'), page('/b')], shipped: [first, second] };
    const functions = await appFunctionsOf(
      functionsContext({ ...layout, requireBundleBlobReader: false, shippedOverLimit: fallback }),
      MANIFEST,
      BUDGET,
    );
    const weighedOnly = { builds: builds(), weights: weights() };
    vi.mocked(buildFunction).mockClear();
    const without = await appFunctionsOf(
      functionsContext({ ...layout, requireBundleBlobReader: false }),
      MANIFEST,
      BUDGET,
    );

    // Weighed as one Function the application is past the limit, but neither Function of its plan
    // is, and those are what is uploaded: the bodies stay in them, as without the option.
    expect(weighedOnly.weights).toStrictEqual([
      ['app', 81 * MIB],
      ['app', 41 * MIB],
      ['app-2', 41 * MIB],
    ]);
    expect(weighedOnly.builds).toStrictEqual([
      { name: 'app', blobs: digests([first, second]), reader: false, deferred: true },
      { name: 'app', blobs: [first.sha256], reader: false, deferred: true },
      { name: 'app-2', blobs: [second.sha256], reader: false, deferred: true },
    ]);
    // Without the option as well, where each Function of the plan is held to the limit once it is
    // made, by the layout that knows which routes are in it.
    expect(builds()).toStrictEqual(weighedOnly.builds);
    expect(sizes(functions)).toStrictEqual([
      ['app', 41 * MIB],
      ['app-2', 41 * MIB],
    ]);
    expect(functions).toStrictEqual(without);
    expect(functions).not.toHaveProperty('bodiesLeftOut');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('lays a split with a Function past the limit out again, without as many bodies as it takes', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    // What the range may leave out, all of it on `/big`; and what it does not, on either route.
    const large = ['2', '3', '4'].map((digit) => shippedBlob(digit, 25 * MIB, '/big'));
    const onA = shippedBlob('1', 40 * MIB, '/a');
    const onBig = shippedBlob('5', 20 * MIB, '/big');
    const functions = await appFunctionsOf(
      functionsContext({
        routes: [page('/a'), page('/big')],
        shipped: [onA, onBig, ...large],
        requireBundleBlobReader: false,
        shippedOverLimit: () => Promise.resolve([onA, onBig]),
      }),
      MANIFEST,
      BUDGET,
    );

    expect(builds()).toStrictEqual([
      { name: 'app', blobs: digests([onA, onBig, ...large]), reader: false, deferred: true },
      { name: 'app', blobs: [onA.sha256], reader: false, deferred: true },
      { name: 'app-2', blobs: digests([onBig, ...large]), reader: false, deferred: true },
      {
        name: 'app',
        blobs: digests([onA, onBig, ...large.slice(2)]),
        reader: true,
        deferred: true,
      },
      { name: 'app', blobs: [onA.sha256], reader: true, deferred: true },
      { name: 'app-2', blobs: digests([onBig, ...large.slice(2)]), reader: true, deferred: true },
    ]);
    expect(weights()).toStrictEqual([
      ['app', 136 * MIB],
      ['app', 41 * MIB],
      ['app-2', 96 * MIB],
      ['app', 86 * MIB],
      ['app', 41 * MIB],
      ['app-2', 46 * MIB],
    ]);
    expect(sizes(functions)).toStrictEqual([
      ['app', 41 * MIB],
      ['app-2', 46 * MIB],
    ]);
    expect(functions.bodiesLeftOut).toStrictEqual({ count: 2, bytes: 50 * MIB });
    expect(functions.plan).toMatchObject({
      functions: [
        { name: 'app', routes: ['/a'] },
        { name: 'app-2', routes: ['/big'] },
      ],
    });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('the app-2 server bundle is 96.0 MiB, over the 64.0 MiB limit.'),
    );

    log.mockRestore();
  });

  it('leaves a body two Functions carry out of the one past the limit, where the other keeps it', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    // The range leaves `shared` out for `/big` alone, and `small` too, which need not go.
    const shared: ShippedBlob = { ...shippedBlob('1', 30 * MIB), routes: ['/a', '/big'] };
    const onA = shippedBlob('2', 15 * MIB, '/a');
    const onBig = shippedBlob('3', 40 * MIB, '/big');
    const small = shippedBlob('4', 2 * MIB, '/big');
    const functions = await appFunctionsOf(
      functionsContext({
        routes: [page('/a'), page('/big')],
        shipped: [shared, onA, onBig, small],
        requireBundleBlobReader: false,
        shippedOverLimit: () => Promise.resolve([{ ...shared, routes: ['/a'] }, onA, onBig]),
      }),
      {
        ...MANIFEST,
        entrypoints: ['/a', '/big'].map((id) => ({ id, pathname: id, kind: 'app-page' as const })),
      },
      BUDGET,
    );

    expect(builds().map(({ name, blobs }) => [name, blobs])).toStrictEqual([
      ['app', digests([shared, onA, onBig, small])],
      ['app', digests([shared, onA])],
      ['app-2', digests([shared, onBig, small])],
      ['app', digests([shared, onA, onBig, small])],
      ['app', digests([shared, onA])],
      ['app-2', digests([onBig, small])],
    ]);
    expect(sizes(functions)).toStrictEqual([
      ['app', 46 * MIB],
      ['app-2', 43 * MIB],
    ]);
    expect(functions.bodiesLeftOut).toStrictEqual({ count: 1, bytes: 30 * MIB });

    log.mockRestore();
  });

  it('fails a split the range does not bring within the limit as before', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const large = shippedBlob('2', 25 * MIB, '/big');
    const onA = shippedBlob('1', 40 * MIB, '/a');
    // So little past the limit without the other that its plan does not settle it.
    const onBig = shippedBlob('3', 63.5 * MIB, '/big');
    const built = appFunctionsOf(
      functionsContext({
        routes: [page('/a'), page('/big')],
        shipped: [onA, onBig, large],
        requireBundleBlobReader: false,
        shippedOverLimit: () => Promise.resolve([onA, onBig]),
      }),
      MANIFEST,
      BUDGET,
    );

    await expect(built).rejects.toBeInstanceOf(AuditError);
    await expect(built).rejects.toThrow(
      /^@stayingupwind\/adapter: the app-2 server bundle is 64\.5 MiB, over the 64\.0 MiB limit; .*\nIt holds \/big alone/u,
    );
    // Laid out again without the other, and refused for the Function that is past it still.
    expect(weights()).toStrictEqual([
      ['app', 129.5 * MIB],
      ['app', 41 * MIB],
      ['app-2', 89.5 * MIB],
      ['app', 104.5 * MIB],
      ['app', 41 * MIB],
      ['app-2', 64.5 * MIB],
    ]);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('1 completed page body (25.0 MiB) left in bundle storage'),
    );

    log.mockRestore();
  });
});

/** The targets of a build whose project asks for no split, on a host that splits what it must. */
const AIMS = { maxBytes: 40 * MIB, maxCodeBytes: 20 * MIB, onlyOverLimit: true } as const;
/** The code every Function below carries: past what a Function of a split aims for by itself. */
const HEAVY_CODE_BYTES = 24 * MIB;

/** `/a` and `/b`, with a body each, of an application that weighs `bytes` in one Function. */
function weighing(bytes: number): Pick<FunctionsContext, 'routes' | 'shipped'> {
  const onA = shippedBlob('1', 15 * MIB, '/a');
  const onB = shippedBlob('2', bytes - HEAVY_CODE_BYTES - onA.bytes.byteLength, '/b');
  return { routes: [page('/a'), page('/b')], shipped: [onA, onB] };
}

/** A project that says nothing of how its routes are spread: one Function wherever one will do. */
describe('app Functions split only where one would be past the limit', () => {
  beforeEach(() => {
    vi.mocked(buildFunction).mockReset().mockImplementation(weighedWith(HEAVY_CODE_BYTES));
    vi.spyOn(console, 'log').mockReset().mockImplementation(vi.fn());
    vi.spyOn(console, 'warn').mockReset().mockImplementation(vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    {
      whose: "the platform's limit",
      limitBytes: undefined,
      limit: 64 * MIB,
      said: '64.0 MiB, over the 64.0 MiB limit',
    },
    {
      whose: "a host's own",
      limitBytes: 50 * MIB,
      limit: 50 * MIB,
      said: '50.0 MiB, over the 50.0 MiB limit the host set (limitBytes)',
    },
  ])(
    'are one, past the targets as it is, up to $whose and split a byte past it',
    async ({ limitBytes, limit, said }) => {
      const at = functionsContext({ ...weighing(limit), limitBytes });
      const past = functionsContext({ ...weighing(limit + 1), limitBytes });
      const whole = await appFunctionsOf(at, MANIFEST, AIMS);

      expect(sizes(whole)).toStrictEqual([['app', limit]]);
      expect(whole.plan).toBeUndefined();
      expect(builds()).toHaveLength(1);
      expect(console.log).not.toHaveBeenCalled();

      const split = await appFunctionsOf(past, MANIFEST, AIMS);

      expect(sizes(split)).toStrictEqual([
        ['app', 39 * MIB],
        ['app-2', limit + 1 - 15 * MIB],
      ]);
      expect(console.log).toHaveBeenCalledExactlyOnceWith(
        `@stayingupwind/adapter: with every route in it, the app server bundle would be ${said}. Building 2 app Functions instead, each with some of the routes (functions.split).`,
      );
      expect(console.warn).not.toHaveBeenCalled();
    },
  );

  it('are one where leaving page bodies out is enough, as many as it takes', async () => {
    const { routes, shipped } = weighing(63 * MIB);
    const large = ['3', '4', '5'].map((digit) => shippedBlob(digit, 2 * MIB, '/b'));
    const functions = await appFunctionsOf(
      functionsContext({
        routes,
        shipped: [...shipped, ...large],
        requireBundleBlobReader: false,
        shippedOverLimit: () => Promise.resolve(shipped),
      }),
      MANIFEST,
      AIMS,
    );

    expect(sizes(functions)).toStrictEqual([['app', 63 * MIB]]);
    expect(functions.plan).toBeUndefined();
    expect(functions.bodiesLeftOut).toStrictEqual({ count: 3, bytes: 6 * MIB });
    // Bundled for each layout and never for a Function that a plan would have made.
    expect(builds().map(({ name, blobs }) => [name, blobs.length])).toStrictEqual([
      ['app', 5],
      ['app', 2],
    ]);
  });

  it('are split with every body in place where leaving bodies out is not enough', async () => {
    const { routes, shipped } = weighing(70 * MIB);
    const body = shippedBlob('3', 2 * MIB, '/b');
    const functions = await appFunctionsOf(
      functionsContext({
        routes,
        shipped: [...shipped, body],
        requireBundleBlobReader: false,
        shippedOverLimit: () => Promise.resolve(shipped),
      }),
      MANIFEST,
      AIMS,
    );

    expect(sizes(functions)).toStrictEqual([
      ['app', 39 * MIB],
      ['app-2', 57 * MIB],
    ]);
    expect(functions).not.toHaveProperty('bodiesLeftOut');
    expect(builds()).toHaveLength(3);
  });

  it('are split again without the bodies that keep one of them past the limit', async () => {
    const onA = shippedBlob('1', 20 * MIB, '/a');
    const onBig = shippedBlob('2', 30 * MIB, '/big');
    const large = shippedBlob('3', 20 * MIB, '/big');
    const functions = await appFunctionsOf(
      functionsContext({
        routes: [page('/a'), page('/big')],
        shipped: [onA, onBig, large],
        requireBundleBlobReader: false,
        shippedOverLimit: () => Promise.resolve([onA, onBig]),
      }),
      MANIFEST,
      AIMS,
    );

    // 94 MiB in one, 74 of it without the body that may go: `/big` alone is past the limit with it.
    expect(sizes(functions)).toStrictEqual([
      ['app', 44 * MIB],
      ['app-2', 54 * MIB],
    ]);
    expect(functions.bodiesLeftOut).toStrictEqual({ count: 1, bytes: 20 * MIB });
    expect(functions.plan).toMatchObject({ asOne: { sizeMiB: 74, codeMiB: 24 } });
  });
});

/** The package each route below imports, whatever its trace names. */
const IMPORTED: ReadonlyMap<string, string> = new Map([
  ['/a', 'one'],
  ['/b', 'two'],
]);

function packageFile(name: string): string {
  return `/project/node_modules/${name}/index.js`;
}

/** A page whose trace names those packages, whether or not it imports them. */
function tracing(id: string, packages: readonly string[]): RouteCode {
  return {
    ...page(id),
    assets: Object.fromEntries(packages.map((name) => [name, packageFile(name)])),
  };
}

/** Functions of 2 MiB of Next.js, and of 35 for each package that one of their routes imports. */
async function withPackages(input: BuildFunctionInput): Promise<BuiltFunction> {
  const inputs = input.entries.flatMap(({ id }) => {
    const name = IMPORTED.get(id);
    return name === undefined ? [] : [{ file: packageFile(name), bytes: 35 * MIB }];
  });
  inputs.push({ file: packageFile('next'), bytes: 2 * MIB });
  const built = await weighed(
    input,
    inputs.reduce((total, { bytes }) => total + bytes, 0),
  );
  return { ...built, inputs };
}

/** What the package of each of these routes reads beside its code, in MiB. */
const READS: ReadonlyMap<string, number> = new Map([
  ['/atlas', 30],
  ['/browser', 62.5],
  ['/dictionary', 40],
  ['/fonts', 59],
  ['/globe', 30],
  ['/icons', 59],
  ['/words', 40],
]);

function readBy(id: string): TracedFile {
  const name = `node_modules${id}/data.bin`;
  return { name, filePath: `/project/${name}` };
}

/** The application of those pages, whose traces name what the package of each reads, or its code. */
function readers(...ids: readonly string[]): FunctionsContext {
  const routes = ids.map((id) => {
    const file = READS.has(id) ? readBy(id).filePath : packageFile(id.slice(1));
    return { ...page(id), assets: { file } };
  });
  const modules = routes.flatMap(({ module }) => (module === undefined ? [] : [module]));
  return functionsContext({ routes, modules, shipped: [] });
}

/**
 * Functions of 2 MiB of Next.js, of 30 for the package of `/large`, of the bodies they are handed, and
 * of what the packages of the other routes read, without which one past the limit is made unless its
 * size is left to the caller.
 */
function withPackageFiles(input: BuildFunctionInput): Promise<BuiltFunction> {
  const ids = input.entries.map(({ id }) => id);
  const inputs = [
    { file: packageFile('next'), bytes: 2 * MIB },
    ...(ids.includes('/large') ? [{ file: packageFile('large'), bytes: 30 * MIB }] : []),
  ];
  const code = inputs.reduce((total, { bytes }) => total + bytes, 0);
  const reading = ids.filter((id) => READS.has(id));
  const packageFiles = reading.map((id) => readBy(id));
  const loaded = [
    functionModule('app.cjs', 'commonjs', code),
    ...input.blobs.map((blob) =>
      functionModule(`blobs/${blob.sha256}`, 'data', blob.bytes.byteLength),
    ),
    ...reading.map((id) => functionModule(readBy(id).name, 'data', (READS.get(id) ?? 0) * MIB)),
  ];
  const modules =
    input.deferSizeAudit === true ? loaded : withRoom(loaded, { packageFiles, wasm: [] }).modules;
  const bytes = modules.reduce((total, module) => total + module.blob.byteLength, 0);
  return Promise.resolve({
    ...builtFunction(modules, { bytes, gzipBytes: 0 }),
    inputs,
    packageFiles,
    packageModules: new Set(packageFiles.map(({ name }) => name)),
  });
}

describe('app Functions whose packages read files of their own', () => {
  beforeEach(() => {
    vi.mocked(buildFunction).mockReset().mockImplementation(withPackageFiles);
    vi.spyOn(console, 'log').mockReset().mockImplementation(vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('are split to have room for them all', async () => {
    const functions = await appFunctionsOf(readers('/dictionary', '/words'), MANIFEST, AIMS);

    expect(sizes(functions)).toStrictEqual([
      ['app', 42 * MIB],
      ['app-2', 42 * MIB],
    ]);
    expect(weights()).toStrictEqual([
      ['app', 82 * MIB],
      ['app', 42 * MIB],
      ['app-2', 42 * MIB],
    ]);
  });

  it('are one without them where there is one route, and no room for what it reads', async () => {
    const functions = await appFunctionsOf(readers('/browser'), MANIFEST, AIMS);

    expect(sizes(functions)).toStrictEqual([['app', 2 * MIB]]);
    expect(functions.plan).toBeUndefined();
    expect(weights()).toStrictEqual([
      ['app', 64.5 * MIB],
      ['app', 2 * MIB],
    ]);
    expect(console.log).not.toHaveBeenCalled();
  });

  it('are split, and only the one with no room for them made without', async () => {
    const context = readers('/browser', '/dictionary', '/large');
    const functions = await appFunctionsOf(context, MANIFEST, AIMS);

    // `/browser` with `/dictionary`, and `/large`: 72 MiB would be in one without the first's.
    expect(sizes(functions)).toStrictEqual([
      ['app', 42 * MIB],
      ['app-2', 32 * MIB],
    ]);
    expect(weights()).toStrictEqual([
      ['app', 134.5 * MIB],
      ['app', 104.5 * MIB],
      ['app', 42 * MIB],
      ['app-2', 32 * MIB],
    ]);
  });

  it('are said to be split once where they are laid out again to make one without', async () => {
    const context = {
      ...readers('/browser', '/dictionary', '/large'),
      shippedOverLimit: () => Promise.resolve([]),
    };
    const functions = await appFunctionsOf(context, MANIFEST, AIMS);

    expect(sizes(functions).map(([, bytes]) => bytes / MIB)).toStrictEqual([42, 32]);
    expect(builds().map(({ name, deferred }) => [name, deferred])).toStrictEqual([
      ['app', true],
      ['app', true],
      ['app-2', true],
      ['app', true],
      ['app', true],
      ['app', false],
      ['app-2', true],
    ]);
    expect(console.log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('Building 2 app Functions instead'),
    );
  });

  it('are split by what each has room for where every route is past the limit with its own', async () => {
    const shipped = ['/atlas', '/globe'].map((id, at) => shippedBlob(String(at), 35 * MIB, id));
    const context = { ...readers('/atlas', '/globe'), shipped };
    const functions = await appFunctionsOf(context, MANIFEST, AIMS);

    // 67 MiB each, 30 of them for its package. In one they come to 72 without a file of either.
    expect(sizes(functions)).toStrictEqual([
      ['app', 37 * MIB],
      ['app-2', 37 * MIB],
    ]);
    expect(weights()).toStrictEqual([
      ['app', 132 * MIB],
      ['app', 67 * MIB],
      ['app', 37 * MIB],
      ['app-2', 67 * MIB],
      ['app-2', 37 * MIB],
    ]);
  });

  it('are split so where a host that leaves page bodies out may leave out none of theirs', async () => {
    const shipped = ['/atlas', '/globe'].map((id, at) => shippedBlob(String(at), 35 * MIB, id));
    const shippedOverLimit = vi.fn(() => Promise.resolve(shipped));
    const context = { ...readers('/atlas', '/globe'), shipped, shippedOverLimit };
    const functions = await appFunctionsOf(context, MANIFEST, AIMS);

    expect(sizes(functions)).toStrictEqual([
      ['app', 37 * MIB],
      ['app-2', 37 * MIB],
    ]);
    expect(functions).not.toHaveProperty('bodiesLeftOut');
    expect(shippedOverLimit).toHaveBeenCalledWith();
  });

  it('have every file that a route has room for by itself, whatever else is together', async () => {
    const shipped = [{ ...shippedBlob('1', 59 * MIB), routes: ['/post', '/posts'] }];
    const context = { ...readers('/fonts', '/icons', '/post', '/posts'), shipped };
    const functions = await appFunctionsOf(context, MANIFEST, AIMS);

    // 61 MiB each, the last with two pages of one body. No budget is left, and there is a limit.
    expect(sizes(functions)).toStrictEqual([
      ['app', 61 * MIB],
      ['app-2', 61 * MIB],
      ['app-3', 61 * MIB],
    ]);
    expect(builds().every(({ deferred }) => deferred)).toBe(true);
  });

  it('are one without them where the project keeps its routes in one', async () => {
    const functions = await appFunctionsOf(readers('/dictionary', '/words'), MANIFEST, undefined);

    expect(sizes(functions)).toStrictEqual([['app', 42 * MIB]]);
    expect(builds().map(({ deferred }) => deferred)).toStrictEqual([true, false]);
  });
});

/** The same where no plan would do, which the error says the reason for. */
describe('app Functions that no split brings within the limit', () => {
  beforeEach(() => {
    vi.mocked(buildFunction).mockReset().mockImplementation(weighedWith(HEAVY_CODE_BYTES));
    vi.spyOn(console, 'log').mockReset().mockImplementation(vi.fn());
    vi.spyOn(console, 'warn').mockReset().mockImplementation(vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    {
      as: 'the one route there is',
      routes: [page('/big')],
      shipped: [shippedBlob('1', 45 * MIB, '/big')],
      said: /adapter: \/big does not fit in a Worker\. .* it comes to about 69\.0 MiB, .*\nIt needs about 45\.0 MiB by itself\. The largest files:\n {2}the prerendered pages of \/big: 45\.0 MiB\nAbout 24\.0 MiB is in every Worker of this application/u,
    },
    {
      as: 'one route of several',
      routes: [page('/a'), page('/big')],
      shipped: [shippedBlob('1', MIB, '/a'), shippedBlob('2', 45 * MIB, '/big')],
      said: /adapter: \/big does not fit in a Worker\. .* it comes to about 69\.0 MiB/u,
    },
    {
      as: 'the Pages Router',
      routes: [
        { ...page('/'), kind: 'pages' as const },
        { ...page('/about'), kind: 'pages' as const },
        { ...page('/api/revalidate'), kind: 'pages-api' as const },
      ],
      shipped: [shippedBlob('1', 25 * MIB, '/'), shippedBlob('2', 25 * MIB, '/about')],
      said: /adapter: the Pages Router with all of its pages \(\/, \/about, \/api\/revalidate\) does not fit in a Worker\. .* it comes to about 74\.0 MiB/u,
    },
    {
      as: 'every route too large for any',
      routes: [page('/a'), page('/b'), page('/c')],
      shipped: ['/a', '/b', '/c'].map((id, at) =>
        shippedBlob(String(at + 1), (46 - at * 4) * MIB, id),
      ),
      said: /adapter: 2 of the 3 routes do not fit in a Worker\. .*\n {2}\/a: 70\.0 MiB\n {2}\/b: 66\.0 MiB\nThe largest files that these routes need:\n {2}the prerendered pages of \/a: 46\.0 MiB\n/u,
    },
  ])('are refused for $as by name, once that is weighed', async ({ routes, shipped, said }) => {
    const built = appFunctionsOf(functionsContext({ routes, shipped }), MANIFEST, AIMS);

    await expect(built).rejects.toBeInstanceOf(AuditError);
    await expect(built).rejects.toThrow(said);
    await expect(built).rejects.toThrow('https://upwind.surf/docs/develop/large-apps');
    expect(builds()).toHaveLength(2);
    expect(weights().at(-1)?.[1]).toBeGreaterThan(64 * MIB);
  });

  it('are refused for the pages a host that leaves some out may not', async () => {
    const [post, big] = [shippedBlob('1', 20 * MIB, '/big'), shippedBlob('2', 45 * MIB, '/big')];
    const context = functionsContext({
      routes: [page('/a'), page('/big')],
      shipped: [post, big],
      shippedOverLimit: () => Promise.resolve([big]),
    });
    const built = appFunctionsOf(context, MANIFEST, AIMS);

    await expect(built).rejects.toBeInstanceOf(AuditError);
    await expect(built).rejects.toThrow(
      /adapter: \/big does not fit in a Worker\. .* it comes to about 69\.0 MiB/u,
    );
    // The one Function, and the route by itself, without the body that may be left out.
    expect(weights()).toStrictEqual([
      ['app', 89 * MIB],
      ['app-2', 69 * MIB],
    ]);
  });

  it('are built where only the trace of a route says it needs the packages of the others', async () => {
    vi.mocked(buildFunction).mockImplementation(withPackages);
    const routes = [
      tracing('/a', ['one']),
      tracing('/b', ['two']),
      tracing('/wasm', ['one', 'two']),
    ];
    const modules = routes.flatMap(({ module }) => (module === undefined ? [] : [module]));
    const functions = await appFunctionsOf(
      functionsContext({ routes, modules, shipped: [] }),
      MANIFEST,
      AIMS,
    );

    expect(sizes(functions)).toStrictEqual([
      ['app', 2 * MIB],
      ['app-2', 37 * MIB],
      ['app-3', 37 * MIB],
    ]);
    // Of 72 MiB by its trace, and weighed for that before the others are built.
    expect(weights().slice(0, 2)).toStrictEqual([
      ['app', 72 * MIB],
      ['app', 2 * MIB],
    ]);
    expect(functions.plan).toMatchObject({
      functions: [{ routes: ['/wasm'], expectedMiB: 72 }, { routes: ['/a'] }, { routes: ['/b'] }],
    });
  });

  it('are refused for what every Function would carry', async () => {
    vi.mocked(buildFunction).mockImplementation(weighedWith(70 * MIB));
    const built = appFunctionsOf(functionsContext(weighing(100 * MIB)), MANIFEST, AIMS);

    await expect(built).rejects.toBeInstanceOf(AuditError);
    await expect(built).rejects.toThrow(
      /adapter: no split of the routes brings this application within the 64\.0 MiB limit: .*\nAbout 70\.0 MiB is in every Worker of this application/u,
    );
    // The one Function, and the lighter of the routes by itself.
    expect(weights()).toStrictEqual([
      ['app', 146 * MIB],
      ['app', 85 * MIB],
    ]);
  });

  it('are built where the plan is not sure, and refused for what they then weigh', async () => {
    // 66 MiB, which is past the limit by less than a plan may be off.
    const routes = [page('/a'), page('/big')];
    const shipped = [shippedBlob('1', MIB, '/a'), shippedBlob('2', 42 * MIB, '/big')];
    const built = appFunctionsOf(functionsContext({ routes, shipped }), MANIFEST, AIMS);

    await expect(built).rejects.toBeInstanceOf(AuditError);
    await expect(built).rejects.toThrow(
      /adapter: the app-2 server bundle is 66\.0 MiB, over the 64\.0 MiB limit; .*\nIt holds \/big alone, and a route is not divided between Workers\. That comes to about 42\.0 MiB by itself\. The largest files:\n {2}the prerendered pages of \/big: 42\.0 MiB\n/u,
    );
    expect(builds().map(({ name }) => name)).toStrictEqual(['app', 'app', 'app-2']);
  });

  it('are refused with the setting that keeps every route in one, where one does', async () => {
    const context = functionsContext({
      ...weighing(80 * MIB),
      unsplit: 'functions.split is false',
    });
    const built = appFunctionsOf(context, MANIFEST, undefined);

    await expect(built).rejects.toBeInstanceOf(AuditError);
    await expect(built).rejects.toThrow(
      /the app server bundle is 80\.0 MiB, over the 64\.0 MiB limit; .*\n2 of them are prerendered pages .*\nfunctions\.split is false\nHow to make/u,
    );
  });

  it('are left to a host whose own limit is the only one they are past', async () => {
    const context = functionsContext({
      routes: [page('/big')],
      shipped: [shippedBlob('1', 30 * MIB, '/big')],
      limitBytes: 50 * MIB,
    });
    const functions = await appFunctionsOf(context, MANIFEST, AIMS);

    expect(sizes(functions)).toStrictEqual([['app', 54 * MIB]]);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('the app server bundle is 54.0 MiB, over the 50.0 MiB'),
    );
  });
});

/** A Function that carries a linked package's subpath beside a deeper one of its own. */
async function nested(input: BuildFunctionInput): Promise<BuiltFunction> {
  const built = await weighed(input, MIB);
  const modules = [
    ...built.spec.modules,
    functionModule('pkg-0123456789abcdef/core', 'esm', 1),
    functionModule('pkg-0123456789abcdef/core/deep', 'esm', 1),
  ];
  return { ...built, spec: { ...built.spec, modules } };
}

describe('the Worker a layout uploads', () => {
  beforeEach(() => {
    vi.mocked(buildFunction).mockReset().mockImplementation(nested);
  });

  it('is refused for a module named as the directory of another, though it was only weighed', async () => {
    // Weighed for the bodies it may leave out, and kept as it was, since it is within the limit.
    const built = appFunctionsOf(
      functionsContext({
        shipped: [SMALL],
        requireBundleBlobReader: false,
        shippedOverLimit: vi.fn(() => Promise.resolve([])),
      }),
      MANIFEST,
      undefined,
    );

    await expect(built).rejects.toBeInstanceOf(AuditError);
    await expect(built).rejects.toThrow(
      'a module named pkg-0123456789abcdef/core and another under it, pkg-0123456789abcdef/core/deep',
    );
    expect(builds().map((one) => one.deferred)).toStrictEqual([true]);
  });
});

/** What the audit says of a Function of `codeBytes` of code and 140 modules of half a mebibyte each. */
function refusalOf(codeBytes: number, nameOf: (at: number) => string): () => void {
  const small = Array.from({ length: 140 }, (_, at) => functionModule(nameOf(at), 'data', MIB / 2));
  const modules = [functionModule('app.cjs', 'commonjs', codeBytes), ...small];
  const bytes = modules.reduce((total, { blob }) => total + blob.byteLength, 0);
  return () => {
    auditFunctionSize('app', { modules, size: { bytes } });
  };
}

function manifestName(at: number): string {
  return `.next/server/app/r${String(at)}/page_client-reference-manifest.json`;
}

/** The name of a page's body or of a file of `public/`: its digest, which is no other's. */
function digestName(at: number): string {
  return `blobs/${String(at).padStart(64, '0')}`;
}

describe('the refusal of a Function past the limit', () => {
  it('says what the files of one name weigh together, where no module outweighs them', () => {
    expect(refusalOf(5 * MIB, manifestName)).toThrow(
      /^@stayingupwind\/adapter: the app server bundle is 75\.0 MiB, over the 64\.0 MiB limit; its largest modules are app\.cjs \(5\.0 MiB\), [^\n]*\n140 of them are named page_client-reference-manifest\.json, 70\.0 MiB together\nHow to make a Function smaller/u,
    );
    expect(refusalOf(71 * MIB, manifestName)).toThrow(
      /^@stayingupwind\/adapter: the app server bundle is 141\.0 MiB, over the 64\.0 MiB limit; its largest modules are app\.cjs \(71\.0 MiB\), [^\n]*\nHow to make a Function smaller/u,
    );
  });

  it('says what the pages and the public files weigh together, which share no name', () => {
    expect(refusalOf(MIB, digestName)).toThrow(
      /^@stayingupwind\/adapter: the app server bundle is 71\.0 MiB, over the 64\.0 MiB limit; its largest modules are app\.cjs \(1\.0 MiB\), [^\n]*\n140 of them are prerendered pages and small files of public\/, 70\.0 MiB together\nHow to make a Function smaller/u,
    );
  });
});
