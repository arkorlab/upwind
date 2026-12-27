import { fileURLToPath } from 'node:url';

import { isNodeContainerFunction, MAX_APP_FUNCTIONS } from '@stayingupwind/core/bundle';
import { compareCodeUnits } from '@stayingupwind/core/util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { layOutAppFunctions, type FunctionsContext } from '../src/app-functions.ts';
import { BlobStore } from '../src/blobs.ts';
import type { BuildContext, RouteCode } from '../src/collect.ts';
import { auditFunctionSize } from '../src/dependencies.ts';
import { buildFunction, type BuildFunctionInput, type BuiltFunction } from '../src/function.ts';
import { nativeFunctionLayout, nativeRouteOwners } from '../src/native-layout.ts';
import type { NativeLoad } from '../src/native-loads.ts';
import {
  buildNodeFunction,
  type NodeFunctionBuild,
  type NodeFunctionFiles,
} from '../src/node-function.ts';

vi.mock(import('../src/function.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, buildFunction: vi.fn<typeof actual.buildFunction>() };
});
vi.mock(import('../src/node-function.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, buildNodeFunction: vi.fn<typeof actual.buildNodeFunction>() };
});

const KIB = 1024;
const WORKER_ROUTE_BYTES = 100 * KIB;
const BUDGET = { maxBytes: 16 * KIB * KIB, maxCodeBytes: 150 * KIB };

function dependencies(bytes: number): BuiltFunction['dependencies'] {
  return {
    buildOutput: [],
    packages: {},
    other: [],
    externals: [],
    stubs: [],
    patches: [],
    dynamicRequires: [],
    wasmModules: [],
    modules: [],
    size: { bytes, gzipBytes: 0 },
  };
}

/** Inert code weights use the real split planner; no native bytes or handler are executed. */
function worker(input: BuildFunctionInput): Promise<BuiltFunction> {
  const bytes = input.entries.length * WORKER_ROUTE_BYTES;
  const spec: BuiltFunction['spec'] = {
    mainModule: 'app.cjs',
    modules: [
      {
        name: 'app.cjs',
        type: 'commonjs',
        blob: { sha256: '0'.repeat(64), byteLength: bytes, contentType: 'text/javascript' },
      },
    ],
    compatibilityDate: '2026-09-15',
    compatibilityFlags: [],
  };
  const own = dependencies(bytes);
  auditFunctionSize(
    input.name ?? 'app',
    { modules: spec.modules, size: own.size },
    input.deferSizeAudit === true,
  );
  return Promise.resolve({
    spec,
    dependencies: own,
    sourceMaps: [],
    inputs: input.entries.map((entry) => ({ file: entry.filePath, bytes: WORKER_ROUTE_BYTES })),
    wasm: [],
    packageFiles: [],
    packageModules: new Set(),
  });
}

function node(
  _input: BuildFunctionInput,
  _selected: readonly NativeLoad[],
  carries: NodeFunctionFiles = 'proved',
): Promise<NodeFunctionBuild> {
  return Promise.resolve({
    carries,
    spec: {
      runtime: 'node-container',
      artifact: { sha256: 'f'.repeat(64), byteLength: 1, contentType: 'application/gzip' },
      entrypoint: 'upwind/server.mjs',
      abi: {
        nodeVersion: '24.22.1',
        nodeAbi: '137',
        platform: 'linux',
        arch: 'x64',
        libc: 'glibc',
      },
    },
    dependencies: dependencies(1),
    sourceMaps: [],
    inputs: [],
  });
}

function context(routes: RouteCode[]): FunctionsContext {
  return {
    // The mocked builders and real planner read only these build-context fields.
    ctx: {
      projectDir: '/project',
      repoRoot: '/project',
      distDir: '/project/.next',
      nextVersion: '16.5.3',
      config: { basePath: '' },
    } as unknown as BuildContext,
    outDir: '/project/.arkor',
    blobs: new BlobStore('/project/.arkor'),
    cacheHostModule: undefined,
    sourceMaps: undefined,
    keptMaps: undefined,
    manifests: [],
    hook: { file: undefined, chunks: [], wasm: [], assets: {} },
    cacheHandlers: undefined,
    middleware: { output: undefined, node: [], edge: [], chunks: [], wasm: [] },
    modules: routes.flatMap((entry) => (entry.module === undefined ? [] : [entry.module])),
    chunks: [],
    wasm: [],
    edgeEntries: [],
    routes,
    shipped: [],
    staticBlobs: [],
    files: { app: { files: [] }, middleware: { files: [] } },
    workflowSdk: false,
    previewData: false,
  };
}

function manifest(routes: RouteCode[]) {
  return {
    v: 3,
    entrypoints: routes.map(({ id }) => ({ id, pathname: id, kind: 'app-route' as const })),
    prerenders: [],
  };
}

function route(id: string, kind: RouteCode['kind'] = 'app-route', file = id): RouteCode {
  return {
    id,
    kind,
    module: { id, filePath: file },
    edge: undefined,
    chunks: [],
    wasm: [],
    assets: {},
  };
}

function edgeRoute(kind: RouteCode['kind']): RouteCode {
  const id = '/edge';
  return {
    ...route(id, kind),
    module: undefined,
    edge: {
      id,
      entryKey: id,
      handlerExport: 'handler',
      files: [],
      wasm: [],
      inlineAssets: [],
      env: {},
    },
  };
}

function load(...owners: string[]): NativeLoad[] {
  return [
    { kind: 'direct', importer: '/project/loader.cjs', binary: '/project/addon.node', owners },
  ];
}

function layOutGo(paths: string[], isolateWasmRoutes: boolean, budget?: typeof BUDGET) {
  const routes = paths.map((id) => route(id));
  const all = manifest(routes);
  const entrypoints = all.entrypoints.map((entry) =>
    entry.id.startsWith('/go') ? { ...entry, runtime: 'go' as const } : entry,
  );
  return layOutAppFunctions(
    { ...context(routes), goRoutes: true, isolateWasmRoutes },
    { ...all, entrypoints },
    budget,
    { weighOnly: false },
  );
}

describe('the Wasm Function owners', () => {
  beforeEach(() => {
    vi.mocked(buildFunction).mockReset().mockImplementation(worker);
  });

  it('explains the missing private Go Proxy service when a native app Function is selected', async () => {
    const routes = [route('/native')];

    await expect(
      nativeFunctionLayout({ ...context(routes), hasGoProxy: true }, manifest(routes), {
        budget: undefined,
        loads: load('/native'),
        weighOnly: false,
      }),
    ).rejects.toThrow('Node Container cannot access the private Go Proxy service binding');
  });

  it('places every Go entry in one sibling and keeps shared error pages in both', async () => {
    const result = await layOutGo(['/js', '/go-a', '/go-b', '/_not-found'], true);

    expect(result.built.map((item) => item.name)).toStrictEqual(['app', 'app-2']);

    const calls = vi.mocked(buildFunction).mock.calls.map(([input]) => input);

    expect(calls.map((input) => input.entries.map(({ id }) => id))).toStrictEqual([
      ['/js', '/_not-found'],
      ['/go-a', '/go-b', '/_not-found'],
    ]);
    expect(calls[0]?.runtimeManifest).toBe(calls[1]?.runtimeManifest);
    expect(result.runtimeManifest.entrypoints).toContainEqual({
      id: '/go-a',
      pathname: '/go-a',
      kind: 'app-route',
      runtime: 'go',
      function: 'app-2',
    });
  });

  it.each([
    { paths: ['/js', '/go'], enabled: false },
    { paths: ['/go', '/_not-found', '/_global-error'], enabled: true },
  ])('keeps one Worker for $paths with split routing $enabled', async ({ paths, enabled }) => {
    const result = await layOutGo(paths, enabled);

    expect(result.built.map((item) => item.name)).toStrictEqual(['app']);
  });

  it.each([
    { js: ['/js'], enabled: true, owners: [['/js'], ['/go'], ['/rust', '/404']] },
    { js: [], enabled: true, owners: [['/go'], ['/rust', '/404']] },
    { js: ['/js'], enabled: false, owners: [['/js', '/go', '/rust', '/404']] },
  ])('places Rust and Go routes with split routing $enabled and JS paths $js', async (test) => {
    const wasmFile = fileURLToPath(
      new URL('../../../fixtures/next-minimal/wasm/add.wasm', import.meta.url),
    );
    const routes = [...test.js, '/go', '/rust', '/404'].map((id) => {
      return {
        ...route(id),
        wasm: id === '/rust' || id === '/404' ? [wasmFile] : [],
      };
    });
    const all = manifest(routes);
    const entrypoints = all.entrypoints.map((entry) => {
      if (entry.id === '/go') return { ...entry, runtime: 'go' as const };
      if (entry.id === '/rust' || entry.id === '/404')
        return { ...entry, sourceLanguage: 'rust' as const };
      return entry;
    });
    const built = await layOutAppFunctions(
      { ...context(routes), goRoutes: true, isolateWasmRoutes: test.enabled, wasm: [wasmFile] },
      { ...all, entrypoints },
      undefined,
      { weighOnly: false },
    );
    const calls = vi.mocked(buildFunction).mock.calls.map(([input]) => input);

    expect(calls.map((input) => input.entries.map(({ id }) => id))).toStrictEqual(test.owners);
    expect(calls.map((input) => input.wasm.hasCandidates)).toStrictEqual(
      test.owners.map((ids) => ids.includes('/rust')),
    );
    expect(new Set(calls.map((input) => input.runtimeManifest)).size).toBe(1);
    expect(built.built).toHaveLength(test.owners.length);
  });

  it('preserves the JS size budget with one reserved Go owner and consistent final manifests', async () => {
    const result = await layOutGo(['/js-1', '/js-2', '/go'], true, BUDGET);

    expect(result.built.map(({ name }) => name)).toStrictEqual(['app', 'app-2', 'app-3']);

    const uploads = vi
      .mocked(buildFunction)
      .mock.calls.slice(-3)
      .map(([input]) => input);

    expect(new Set(uploads.map(({ runtimeManifest }) => runtimeManifest)).size).toBe(1);
    expect(uploads.map((input) => input.entries.map(({ id }) => id))).toStrictEqual([
      ['/js-1'],
      ['/js-2'],
      ['/go'],
    ]);
    expect(result.runtimeManifest.entrypoints).toContainEqual({
      id: '/go',
      pathname: '/go',
      kind: 'app-route',
      runtime: 'go',
      function: 'app-3',
    });
  });
});

describe('native Function ownership', () => {
  it('keeps independent routes separate but preserves one shared built module', () => {
    const routes = [
      route('/native', 'app-route', 'shared.js'),
      route('/also-native', 'app-route', 'shared.js'),
      route('/worker'),
    ];

    expect([...nativeRouteOwners(routes, load('/native'), new Set())]).toStrictEqual([
      '/native',
      '/also-native',
    ]);
  });

  it('keeps the whole Pages Router and its revalidation API together', () => {
    const routes = [
      route('/blog/[slug]', 'pages'),
      route('/', 'pages'),
      route('/api/revalidate', 'pages-api'),
      route('/app'),
    ];

    expect([...nativeRouteOwners(routes, load('/blog/[slug]'), new Set())]).toStrictEqual([
      '/blog/[slug]',
      '/',
      '/api/revalidate',
    ]);
  });

  it.each(['pages', 'pages-api'] as const)(
    'keeps an independent Edge %s route outside the native Pages unit',
    (kind) => {
      const edge = edgeRoute(kind);
      const routes = [route('/blog', 'pages'), route('/api/revalidate', 'pages-api'), edge];

      expect([...nativeRouteOwners(routes, load('/blog'), new Set())]).toStrictEqual([
        '/blog',
        '/api/revalidate',
      ]);
      expect(edge.module).toBeUndefined();
      expect(edge.edge).toBeDefined();
    },
  );

  it('still refuses an explicit native requirement on an Edge route before building', async () => {
    const edge = edgeRoute('pages-api');

    await expect(
      nativeFunctionLayout(context([edge]), manifest([edge]), {
        budget: undefined,
        loads: load(edge.id),
        weighOnly: false,
      }),
    ).rejects.toThrow('move an Edge-runtime entrypoint');
  });

  it.each(['instrumentation', '/_middleware', '/_not-found'])(
    'attributes a native shared %s to every affected Function',
    (shared) => {
      const routes = [route('/native'), route('/worker'), route('/_not-found')];

      expect([
        ...nativeRouteOwners(routes, load(shared), new Set(['/_middleware', '/_not-found'])),
      ]).toStrictEqual(routes.map((entry) => entry.id));
    },
  );

  it('names the addon, the releases that take one and the release the project has', async () => {
    const routes = [route('/native')];
    const own = context(routes);
    const older = { ...own, ctx: { ...own.ctx, nextVersion: '16.3.8' } };

    await expect(
      nativeFunctionLayout(older, manifest(routes), {
        budget: undefined,
        loads: load('/native'),
        weighOnly: false,
      }),
    ).rejects.toThrow(
      '(addon.node) requires Next.js 16.4.3, 16.4.4, 16.4.5, 16.4.6, 16.5.0, 16.5.1, 16.5.2, 16.5.3; found 16.3.8',
    );
  });

  it('refuses a native load with an unrecognized owner', () => {
    expect(() => nativeRouteOwners([route('/worker')], load('unrecognized'), new Set())).toThrow(
      'unknown Function owner',
    );
  });
});

/** What each native Function the layout builds carries, in the order it builds them. */
async function carried(routes: RouteCode[], owner: string): Promise<unknown[]> {
  await nativeFunctionLayout(context(routes), manifest(routes), {
    budget: undefined,
    loads: load(owner),
    weighOnly: false,
  });
  return vi.mocked(buildNodeFunction).mock.calls.map((call) => call[2]);
}

describe('what a native Function carries', () => {
  beforeEach(() => {
    vi.mocked(buildFunction).mockReset().mockImplementation(worker);
    vi.mocked(buildNodeFunction).mockReset().mockImplementation(node);
  });

  it.each(['app-page', 'app-route'] as const)(
    'carries the whole server output for a Function holding an App Router %s',
    async (kind) => {
      await expect(carried([route('/native', kind)], '/native')).resolves.toStrictEqual(['server']);
    },
  );

  it('carries the whole server output when only a shared App Router error page comes along', async () => {
    const routes = [
      route('/native', 'pages'),
      route('/worker', 'pages'),
      route('/_not-found', 'app-page'),
    ];

    await expect(carried(routes, '/native')).resolves.toStrictEqual(['server']);
    expect(
      vi
        .mocked(buildNodeFunction)
        .mock.calls.map(([input]) => input.entries.map((entry) => entry.id)),
    ).toStrictEqual([['/native', '/worker', '/_not-found']]);
  });

  it('carries the whole server output for a split Function that holds a native App Router page', async () => {
    const routes = [route('/native', 'app-page'), route('/worker', 'app-page')];

    await expect(carried(routes, '/native')).resolves.toStrictEqual(['server']);
    expect(
      vi
        .mocked(buildNodeFunction)
        .mock.calls.map(([input]) => input.entries.map((entry) => entry.id)),
    ).toStrictEqual([['/native']]);
  });

  it('proves a Pages Router Function of a few pages, whose data are routes of their own', async () => {
    const files = ['/', '/blog/[slug]', '/ssr', '/_error'];
    const routes = [
      ...files.map((id) => route(id, 'pages')),
      ...files.map((id) => route(`/_next/data/build${id}.json`, 'pages', id)),
    ];

    await expect(carried(routes, '/')).resolves.toStrictEqual(['proved']);
  });

  it.each([
    {
      what: 'an API route, which no proof covers',
      routes: [route('/blog', 'pages'), route('/api/revalidate', 'pages-api')],
    },
    {
      what: 'more pages than the proofs are worth trying on',
      routes: ['/blog', '/a', '/b', '/c', '/_error'].map((id) => route(id, 'pages')),
    },
  ])('carries the whole server output for a Function holding $what', async ({ routes }) => {
    await expect(carried(routes, '/blog')).resolves.toStrictEqual(['server']);
  });

  it.each([
    { layout: 'its only Function', others: [], name: 'app' },
    { layout: 'one beside a Worker', others: [route('/worker')], name: 'app-2' },
  ])('records what a native Function carries where it is $layout', async ({ others, name }) => {
    const routes = [route('/blog', 'pages'), ...others];
    const options = { budget: undefined, loads: load('/blog'), weighOnly: false };
    const proved = await nativeFunctionLayout(context(routes), manifest(routes), options);
    vi.mocked(buildNodeFunction).mockImplementation(async (...args) => {
      const built = await node(...args);
      return { ...built, carries: 'server', unproved: 'a page reads the clock' };
    });
    const refused = await nativeFunctionLayout(context(routes), manifest(routes), options);

    expect([proved.plan, refused.plan]).toStrictEqual([
      { nativeFunctions: [{ name, routes: ['/blog'], carries: 'proved' }] },
      {
        nativeFunctions: [
          { name, routes: ['/blog'], carries: 'server', unproved: 'a page reads the clock' },
        ],
      },
    ]);
  });
});

describe('native Function reserved layout', () => {
  beforeEach(() => {
    vi.mocked(buildFunction).mockReset().mockImplementation(worker);
    vi.mocked(buildNodeFunction).mockReset().mockImplementation(node);
  });

  it('reports a shared native load that would move a Go/Wasm route into Node', async () => {
    const routes = [route('/go'), route('/native')];
    const built = manifest(routes);
    const entrypoints = built.entrypoints.map((entry) =>
      entry.id === '/go' ? { ...entry, runtime: 'go' as const } : entry,
    );

    await expect(
      nativeFunctionLayout(
        context(routes),
        { ...built, entrypoints },
        {
          budget: undefined,
          loads: load('/_middleware'),
          weighOnly: false,
        },
      ),
    ).rejects.toThrow('move a Go/Wasm entrypoint out of its Worker');
  });

  it.each([false, true])(
    'keeps Go status paths out of the native owner (JS Worker: %s)',
    async (hasJS) => {
      const paths = ['/404', '/500'];
      const routes = [
        ...paths.map((id) => route(id)),
        route('/native'),
        route('/_not-found', 'app-page'),
        ...(hasJS ? [route('/js')] : []),
      ];
      const input = manifest(routes);
      const entrypoints = input.entrypoints.map((entry) =>
        paths.includes(entry.id) ? { ...entry, runtime: 'go' as const } : entry,
      );
      const result = await nativeFunctionLayout(
        { ...context(routes), goRoutes: true, isolateWasmRoutes: true },
        { ...input, entrypoints },
        { budget: undefined, loads: load('/native'), weighOnly: false },
      );
      const nodeInputs = vi
        .mocked(buildNodeFunction)
        .mock.calls.map(([part]) => part.entries.map(({ id }) => id));
      const workers = vi
        .mocked(buildFunction)
        .mock.calls.slice(-(result.built.length - 1))
        .map(([part]) => part.entries.map(({ id }) => id));

      expect(nodeInputs).toStrictEqual([['/native', '/_not-found']]);
      expect(workers).toStrictEqual([
        ...(hasJS ? [['/_not-found', '/js']] : []),
        ['/404', '/500', '/_not-found'],
      ]);
      expect(
        result.runtimeManifest.entrypoints.filter((entry) => paths.includes(entry.id)),
      ).toStrictEqual(
        paths.map((id) => {
          return {
            id,
            pathname: id,
            kind: 'app-route',
            runtime: 'go',
            ...(hasJS && { function: 'app-2' }),
          };
        }),
      );
    },
  );

  it('passes computed trusted config to both final build backends without adding it to runtime data', async () => {
    const routes = [route('/worker'), route('/native')];
    const own = context(routes);
    const configured: FunctionsContext = {
      ...own,
      ctx: {
        ...own.ctx,
        config: { ...own.ctx.config, assetPrefix: 'https://cdn.example/assets///' },
      },
    };
    const built = await nativeFunctionLayout(configured, manifest(routes), {
      budget: undefined,
      loads: load('/native'),
      weighOnly: false,
    });

    expect(
      vi.mocked(buildFunction).mock.calls.map(([input]) => input.clientAssetPrefix),
    ).toStrictEqual(['https://cdn.example/assets/_next/', 'https://cdn.example/assets/_next/']);
    expect(
      vi.mocked(buildNodeFunction).mock.calls.map(([input]) => input.clientAssetPrefix),
    ).toStrictEqual(['https://cdn.example/assets/_next/']);
    expect(built.runtimeManifest).not.toHaveProperty('clientAssetPrefix');
  });

  it('replans exactly32 Worker clusters into31 before adding one sealed native owner', async () => {
    const workers = Array.from({ length: MAX_APP_FUNCTIONS }, (_, at) =>
      route(`/worker-${String(at).padStart(2, '0')}`),
    );
    const routes = [...workers, route('/native')];
    const built = await nativeFunctionLayout(context(routes), manifest(routes), {
      budget: BUDGET,
      loads: load('/native'),
      weighOnly: false,
    });
    const finalWorkers = vi
      .mocked(buildFunction)
      .mock.calls.slice(-(MAX_APP_FUNCTIONS - 1))
      .map(([input]) => input.entries.map((entry) => entry.id));

    expect(built.built).toHaveLength(MAX_APP_FUNCTIONS);
    expect(
      built.built
        .filter((item) => isNodeContainerFunction(item.built.spec))
        .map((item) => item.name),
    ).toStrictEqual([`app-${MAX_APP_FUNCTIONS}`]);
    expect(finalWorkers.flat().toSorted(compareCodeUnits)).toStrictEqual(
      workers.map((entry) => entry.id),
    );
    expect(finalWorkers.filter((ids) => ids.length === 2)).toHaveLength(1);
    expect(
      vi
        .mocked(buildNodeFunction)
        .mock.calls.map(([input]) => input.entries.map((entry) => entry.id)),
    ).toStrictEqual([['/native']]);
    expect(built.runtimeManifest.entrypoints).toContainEqual({
      id: '/native',
      pathname: '/native',
      kind: 'app-route',
      function: `app-${MAX_APP_FUNCTIONS}`,
    });
  });

  it.each([-1, MAX_APP_FUNCTIONS, 1.5, NaN, Infinity])(
    'refuses invalid reserved count %s before even an unsplit Worker build',
    async (reservedFunctions) => {
      const routes = [route('/worker')];

      await expect(
        layOutAppFunctions(context(routes), manifest(routes), undefined, {
          weighOnly: false,
          reservedFunctions,
        }),
      ).rejects.toThrow(RangeError);

      expect(buildFunction).not.toHaveBeenCalled();
    },
  );
});
