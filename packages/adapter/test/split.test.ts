import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { RouteCode, ShippedBlob } from '../src/collect.ts';
import {
  checkSplitOptions,
  hostLimit,
  isolateWasmRoutes,
  splitBudget,
  unsplitBy,
} from '../src/function-options.ts';
import type { BuiltFunction } from '../src/function.ts';
import { linkedModuleName } from '../src/linked-externals.ts';
import type { TextModule } from '../src/manifests.ts';
import type { PlannedFunction } from '../src/plan.ts';
import {
  carriesBlob,
  everyFunction,
  manifestsOf,
  placedEntrypoints,
  placementsOf,
  planSplit,
  routesOf,
  type SplitInput,
} from '../src/split.ts';
import { wasmModuleName } from '../src/wasm.ts';

/** Every directory a case made, removed once the case has run, however it ended. */
const roots: string[] = [];

async function removeRoots(): Promise<void> {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
}

/** When a build splits, on what budgets, and what each Function of a plan is given. */

const MIB = 1024 * 1024;
const HOST = { maxMiB: 40, maxCodeMiB: 16 };

function route(id: string): RouteCode {
  return {
    id,
    kind: 'app-page',
    module: undefined,
    edge: undefined,
    chunks: [],
    wasm: [],
    assets: {},
  };
}

function planned(name: string, ids: string[]): PlannedFunction {
  return { name, ids, bytes: 0, codeBytes: 0 };
}

function blob(routes: string[]): ShippedBlob {
  return { sha256: 'a'.repeat(64), bytes: new Uint8Array(1), routes };
}

describe('the budgets a build splits on', () => {
  it('isolates Go and Rust on capable hosts before size-budget opt-in and respects a project opt-out', () => {
    const host = { split: { ...HOST, projects: 'opted-in' as const } };

    expect(isolateWasmRoutes(host, undefined)).toBe(true);
    expect(isolateWasmRoutes(host, true)).toBe(true);
    expect(isolateWasmRoutes(host, false)).toBe(false);
    expect(isolateWasmRoutes({ splitRouting: true }, undefined)).toBe(true);
    expect(isolateWasmRoutes(undefined, true)).toBe(false);
  });

  it('are none where the host offers no split, whatever the project asks', () => {
    expect(splitBudget(undefined, true)).toBeUndefined();
    expect(splitBudget(undefined, { maxCodeMiB: 1 })).toBeUndefined();
  });

  it("are the host's, for every project, unless the host asks projects to opt in", () => {
    expect(splitBudget(HOST, undefined)).toStrictEqual({
      maxBytes: 40 * MIB,
      maxCodeBytes: 16 * MIB,
    });
    expect(splitBudget({ ...HOST, projects: 'opted-in' }, undefined)).toBeUndefined();
    expect(splitBudget({ ...HOST, projects: 'opted-in' }, true)).toStrictEqual({
      maxBytes: 40 * MIB,
      maxCodeBytes: 16 * MIB,
    });
  });

  it('are none for a project that turned the split off', () => {
    expect(splitBudget(HOST, false)).toBeUndefined();
  });

  it("can be tightened by the project, and never loosened past the host's", () => {
    expect(splitBudget(HOST, { maxCodeMiB: 8 })).toStrictEqual({
      maxBytes: 40 * MIB,
      maxCodeBytes: 8 * MIB,
    });
    expect(splitBudget(HOST, { maxMiB: 60, maxCodeMiB: 32 })).toStrictEqual({
      maxBytes: 40 * MIB,
      maxCodeBytes: 16 * MIB,
    });
  });

  it('refuse a host budget no Function could have', () => {
    expect(() => {
      checkSplitOptions({ maxMiB: 65, maxCodeMiB: 16 });
    }).toThrow(/maxMiB/u);
    expect(() => {
      checkSplitOptions({ maxMiB: 40, maxCodeMiB: 0 });
    }).toThrow(/maxCodeMiB/u);
    expect(() => {
      checkSplitOptions({ maxMiB: NaN, maxCodeMiB: 16 });
    }).toThrow(/maxMiB/u);
    expect(() => {
      checkSplitOptions(HOST);
    }).not.toThrow();
  });

  it('refuse a choice of projects that is none of the three', () => {
    expect(() => {
      checkSplitOptions({ ...HOST, projects: 'opted_in' as 'opted-in' });
    }).toThrow(/projects must be 'all', 'opted-in' or 'over-limit', got "opted_in"/u);

    for (const projects of ['all', 'opted-in', 'over-limit', undefined] as const) {
      expect(() => {
        checkSplitOptions({ ...HOST, projects });
      }).not.toThrow();
    }
  });
});

/** A host that splits what it could not run otherwise, as `upwind deploy` is. */
const OVER_LIMIT = { ...HOST, projects: 'over-limit' as const };

describe('the budgets of a host that splits only what is past the limit', () => {
  it('are its aims for a project that says nothing, which is split for its size alone', () => {
    expect(splitBudget(OVER_LIMIT, undefined)).toStrictEqual({
      maxBytes: 40 * MIB,
      maxCodeBytes: 16 * MIB,
      onlyOverLimit: true,
    });
  });

  it('are what a project that asks is split on, and none for one that turned the split off', () => {
    expect(splitBudget(OVER_LIMIT, true)).toStrictEqual({
      maxBytes: 40 * MIB,
      maxCodeBytes: 16 * MIB,
    });
    expect(splitBudget(OVER_LIMIT, {})).toStrictEqual(splitBudget(OVER_LIMIT, true));
    expect(splitBudget(OVER_LIMIT, false)).toBeUndefined();
  });

  it("give way to a project's own, larger or smaller, up to the limit and no further", () => {
    expect(splitBudget(OVER_LIMIT, { maxMiB: 30, maxCodeMiB: 15 })).toStrictEqual({
      maxBytes: 30 * MIB,
      maxCodeBytes: 15 * MIB,
    });
    expect(splitBudget(OVER_LIMIT, { maxMiB: 60 })).toStrictEqual({
      maxBytes: 60 * MIB,
      maxCodeBytes: 16 * MIB,
    });
    expect(splitBudget(OVER_LIMIT, { maxMiB: 60 }, 50 * MIB)).toStrictEqual({
      maxBytes: 50 * MIB,
      maxCodeBytes: 16 * MIB,
    });
    expect(splitBudget(OVER_LIMIT, { maxMiB: 100 })).toStrictEqual({
      maxBytes: 64 * MIB,
      maxCodeBytes: 16 * MIB,
    });
  });
});

describe('a project that turned the split off', () => {
  it('is told so where its host would have split it, and by which file', () => {
    const functions = { split: OVER_LIMIT };
    const project = { file: 'upwind.jsonc', crons: [] };

    expect(unsplitBy({ functions }, { ...project, split: false })).toBe(
      'functions.split is false in upwind.jsonc, which keeps every route in one Worker. Without it, the routes are split across several.',
    );
    expect(unsplitBy({ functions }, project)).toBeUndefined();
    expect(unsplitBy({ functions }, { ...project, split: true })).toBeUndefined();
    expect(unsplitBy({}, { ...project, split: false })).toBeUndefined();
  });
});

describe('the most a host takes a Function at', () => {
  it('is the lesser of what it names for page bodies and for the split', () => {
    const bodies = { minBytes: 1, maxBytes: 2, when: 'over-limit' as const };
    const split = { splitRouting: true as const, split: { ...HOST, limitBytes: 50 * MIB } };

    expect(hostLimit({})).toBeUndefined();
    expect(hostLimit({ functions: { split: HOST } })).toBeUndefined();
    expect(hostLimit({ unshippedPrerenderBodies: { ...bodies, limitBytes: 60 * MIB } })).toBe(
      60 * MIB,
    );
    expect(hostLimit({ functions: split })).toBe(50 * MIB);
    expect(
      hostLimit({
        unshippedPrerenderBodies: { ...bodies, limitBytes: 45 * MIB },
        functions: split,
      }),
    ).toBe(45 * MIB);
  });

  it('is what a budget may be at most, which a host that names more is refused for', () => {
    expect(() => {
      checkSplitOptions(HOST, 32 * MIB);
    }).toThrow(
      "@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 32 (the host's limitBytes), got 40",
    );
    expect(() => {
      checkSplitOptions({ ...HOST, maxMiB: 32 }, 32 * MIB);
    }).not.toThrow();
  });

  it.each([0, -1, 1.5, NaN, 64 * MIB + 1])('is no %d bytes', (limitBytes) => {
    expect(() => {
      checkSplitOptions({ ...HOST, limitBytes });
    }).toThrow(
      `functions.split.limitBytes must be a positive integer of at most 67108864, got ${String(limitBytes)}`,
    );
  });
});

describe('what each Function of a plan holds', () => {
  const routes = ['/', '/a', '/b', '/_not-found', '/_middleware'].map((id) => route(id));
  const plan = [planned('app', ['/', '/a']), planned('app-2', ['/b'])];
  const placements = placementsOf(plan);

  it('places only the routes outside the first Function', () => {
    expect([...placements]).toStrictEqual([['/b', 'app-2']]);
    expect(
      placedEntrypoints(
        [
          { id: '/a', kind: 'app-page', pathname: '/a' },
          { id: '/b', kind: 'app-page', pathname: '/b' },
        ],
        placements,
      ),
    ).toStrictEqual([
      { id: '/a', kind: 'app-page', pathname: '/a' },
      { id: '/b', kind: 'app-page', pathname: '/b', function: 'app-2' },
    ]);
  });

  it('gives every Function the routes every Function carries', () => {
    const second = routesOf(
      plan[1] ?? planned('app-2', []),
      routes,
      placements,
      everyFunction('', []),
    );

    expect([...second].toSorted((a, b) => a.localeCompare(b, 'en'))).toStrictEqual([
      '/_middleware',
      '/_not-found',
      '/b',
    ]);
  });

  it('finds the error pages under the base path, where Next.js names them', () => {
    const based = ['/docs', '/docs/b', '/docs/_not-found', '/docs/404', '/_middleware'].map((id) =>
      route(id),
    );
    const second = routesOf(
      planned('app-2', ['/docs/b']),
      based,
      new Map([['/docs/b', 'app-2']]),
      everyFunction('/docs', []),
    );

    expect([...second].toSorted((a, b) => a.localeCompare(b, 'en'))).toStrictEqual([
      '/_middleware',
      '/docs/_not-found',
      '/docs/404',
      '/docs/b',
    ]);
    expect(everyFunction('/docs', []).has('/_not-found')).toBe(false);
  });

  it('carries a blob where a route that names it is, and one no route names everywhere', () => {
    const known = new Set(routes.map((one) => one.id));

    expect(carriesBlob(blob(['/b']), new Set(['/b']), known)).toBe(true);
    expect(carriesBlob(blob(['/b']), new Set(['/a']), known)).toBe(false);
    expect(carriesBlob(blob(['/a', '/b']), new Set(['/b']), known)).toBe(true);
    // Weighed among what every Function carries, so carried by every one.
    expect(carriesBlob(blob(['/gone']), new Set(['/a']), known)).toBe(true);
    expect(carriesBlob(blob(['/gone']), new Set(['/b']), known)).toBe(true);
  });
});

/** A route's own client reference manifest, as the adapter collects it, read from under `dist`. */
function routeManifest(dist: string, page: string): TextModule {
  return {
    name: `.next/server/app${page}_client-reference-manifest.json`,
    contents: '{}',
    routeFile: path.join(dist, 'server', 'app', `${page}_client-reference-manifest.js`),
  };
}

/** A route whose trace names its own manifest, as Next.js traces every route module. */
function tracing(id: string, manifest: TextModule): RouteCode {
  return { ...route(id), assets: { [`manifest${id}`]: manifest.routeFile ?? '' } };
}

describe('the manifests each Function of a plan carries', () => {
  const dist = path.join(tmpdir(), 'split-manifests', '.next');
  const shared: TextModule = { name: '.next/routes-manifest.json', contents: '{}' };
  const notFound = routeManifest(dist, '/_not-found/page');
  const pageA = routeManifest(dist, '/a/page');
  const pageB = routeManifest(dist, '/b/page');
  const hooked = routeManifest(dist, '/hooked/page');
  // A route manifest no trace names: Next.js builds `_global-error` and the Pages Router's `_app`
  // whether or not an output of the build is theirs.
  const untraced = routeManifest(dist, '/_global-error/page');
  const manifests = [shared, notFound, pageA, pageB, hooked, untraced];
  const a = tracing('/a', pageA);
  const b = tracing('/b', pageB);
  const every = tracing('/_not-found', notFound);
  // What every Function holds besides its routes: the hook, whose trace names a manifest too.
  const hook = { assets: { 'hook-reads': hooked.routeFile ?? '' } };

  function carried(held: readonly RouteCode[]): string[] {
    return manifestsOf(manifests, [...held, hook], [a, b, every, hook]).map(
      (manifest) => manifest.name,
    );
  }

  it('are what every route reads, and of the routes’ own those of what it holds, in order', () => {
    expect(carried([a, every])).toStrictEqual(
      [shared, notFound, pageA, hooked, untraced].map((manifest) => manifest.name),
    );
    expect(carried([b, every])).toStrictEqual(
      [shared, notFound, pageB, hooked, untraced].map((manifest) => manifest.name),
    );
  });

  it('are all of them for a Function that holds every route', () => {
    expect(carried([a, b, every])).toStrictEqual(manifests.map((manifest) => manifest.name));
  });
});

/** A built Function as the planner reads one: its modules' sizes, and its code's by file. */
function builtWith(
  modules: readonly {
    readonly name: string;
    readonly type: 'commonjs' | 'data' | 'esm' | 'text' | 'wasm';
    readonly bytes: number;
  }[],
  inputs: BuiltFunction['inputs'],
): BuiltFunction {
  return {
    spec: {
      mainModule: 'index.mjs',
      modules: modules.map((module) => {
        return {
          name: module.name,
          type: module.type,
          blob: {
            sha256: 'a'.repeat(64),
            byteLength: module.bytes,
            contentType: 'text/javascript',
          },
        };
      }),
      compatibilityDate: '2026-09-15',
      compatibilityFlags: ['nodejs_compat'],
    },
    dependencies: {} as BuiltFunction['dependencies'],
    sourceMaps: [],
    inputs,
    wasm: [],
    packageFiles: [],
    packageModules: new Set(),
  };
}

/** A page whose trace names one chunk. */
function routeReading(id: string, chunk: string): RouteCode {
  return { ...route(id), assets: { [`chunk${id}`]: chunk } };
}

describe.each([
  ['by a subpath', 'pkg-a-0123456789abcdef/entry', 'pkg-b-0123456789abcdef/entry'],
  ['whole', 'pkg-a-0123456789abcdef', 'pkg-b-0123456789abcdef'],
])('a plan of routes that import linked packages %s', (_how, packageA, packageB) => {
  afterEach(removeRoots);

  /** Two pages, each of whose chunks imports a linked package of three MiB of its own. */
  async function linkedApplication(): Promise<SplitInput> {
    const projectDir = await mkdtemp(path.join(tmpdir(), 'split-linked-'));
    roots.push(projectDir);
    const distDir = path.join(projectDir, '.next');
    const chunks = path.join(distDir, 'server', 'chunks');
    await mkdir(chunks, { recursive: true });
    const chunkA = path.join(chunks, 'a.js');
    const chunkB = path.join(chunks, 'b.js');
    await writeFile(chunkA, `module.exports = (t) => t.y("${packageA}");`);
    await writeFile(chunkB, `module.exports = (t) => t.y("${packageB}");`);
    return {
      routes: [routeReading('/a', chunkA), routeReading('/b', chunkB)],
      shipped: [],
      staticDigests: new Set(),
      manifests: [],
      single: builtWith(
        [
          { name: 'index.mjs', type: 'esm', bytes: 100 * 1024 },
          { name: 'app.cjs', type: 'commonjs', bytes: 200 * 1024 },
          // Under the names the Function carries them as, which a package imported whole is not.
          { name: linkedModuleName(packageA), type: 'esm', bytes: 3 * MIB },
          { name: linkedModuleName(packageB), type: 'esm', bytes: 3 * MIB },
        ],
        [
          { file: chunkA, bytes: 50 * 1024 },
          { file: chunkB, bytes: 50 * 1024 },
        ],
      ),
      every: everyFunction('', []),
      base: [],
      projectDir,
      distDir,
      budget: { maxBytes: 40 * MIB, maxCodeBytes: 4 * MIB },
    };
  }

  it('weighs each package with the routes that import it, not with what every Function carries', async () => {
    const { functions: plan } = await planSplit(await linkedApplication());

    // Six MiB of packages between them, three with each page: in one Function they would be past
    // the code budget, and counted among what every Function carries they would leave no budget
    // to plan on at all.
    const code = plan.map((one) => one.codeBytes);

    expect(plan.map((one) => one.ids)).toStrictEqual([['/a'], ['/b']]);
    expect(code.every((bytes) => bytes > 3 * MIB && bytes < 4 * MIB)).toBe(true);
  });
});

describe('a plan of routes whose packages have WebAssembly in their code', () => {
  it('weighs each module once, with the route that reaches it, and none that nothing reads', async () => {
    const pages = ['a', 'b'].map((name) => {
      return {
        id: `/${name}`,
        file: `/project/node_modules/engine-${name}/index.js`,
        module: wasmModuleName(name.repeat(64)),
      };
    });
    // Each page's trace names the module's own file beside the code that has it, and one more.
    const unread = {
      file: '/project/node_modules/unread.wasm',
      module: wasmModuleName('c'.repeat(64)),
    };
    const files = pages.map(({ file, module }) => ({ file: `${file}.wasm`, module }));
    const single = builtWith(
      [
        { name: 'index.mjs', type: 'esm', bytes: 100 * 1024 },
        { name: 'app.cjs', type: 'commonjs', bytes: 200 * 1024 },
        ...pages.map(({ module }) => ({ name: module, type: 'wasm' as const, bytes: 3 * MIB })),
      ],
      pages.map(({ file }) => ({ file, bytes: 50 * 1024 })),
    );
    const { functions: plan } = await planSplit({
      routes: pages.map(({ id, file }) => {
        const wasm = [`${file}.wasm`, unread.file];
        return { ...routeReading(id, file), wasm };
      }),
      shipped: [],
      staticDigests: new Set(),
      manifests: [],
      single: { ...single, wasm: [...files, unread, ...pages] },
      every: everyFunction('', []),
      base: [],
      projectDir: '/project',
      distDir: '/project/.next',
      budget: { maxBytes: 40 * MIB, maxCodeBytes: 4 * MIB },
    });
    const code = plan.map((one) => one.codeBytes);

    expect(plan.map((one) => one.ids)).toStrictEqual([['/a'], ['/b']]);
    expect(code.every((bytes) => bytes > 3 * MIB && bytes < 4 * MIB)).toBe(true);
  });
});

describe('a plan of routes whose packages read files of their own', () => {
  it('weighs each file with the routes that have its package', async () => {
    const pages = ['a', 'b'].map((name) => {
      const root = `/project/node_modules/words-${name}`;
      return {
        id: `/${name}`,
        code: `${root}/index.js`,
        file: { name: `node_modules/words-${name}/words.dat`, filePath: `${root}/words.dat` },
      };
    });
    const single = builtWith(
      [
        { name: 'index.mjs', type: 'esm', bytes: 100 * 1024 },
        { name: 'app.cjs', type: 'commonjs', bytes: 200 * 1024 },
        ...pages.map(({ file }) => ({ name: file.name, type: 'data' as const, bytes: 3 * MIB })),
      ],
      pages.map(({ code }) => ({ file: code, bytes: 50 * 1024 })),
    );
    const { functions: plan } = await planSplit({
      routes: pages.map(({ id, code, file }) => {
        return {
          ...route(id),
          assets: { code, file: file.filePath },
        };
      }),
      shipped: [],
      staticDigests: new Set(),
      manifests: [],
      single: { ...single, packageFiles: pages.map(({ file }) => file) },
      every: everyFunction('', []),
      base: [],
      projectDir: '/project',
      distDir: '/project/.next',
      budget: { maxBytes: 5 * MIB, maxCodeBytes: 4 * MIB },
    });

    expect(plan.map((one) => one.ids)).toStrictEqual([['/a'], ['/b']]);
    expect(plan.every(({ bytes }) => bytes > 3 * MIB && bytes < 4 * MIB)).toBe(true);
  });
});

/** A page whose trace names one chunk and the manifest its module reads. */
function routeReadingManifest(id: string, chunk: string, manifest: TextModule): RouteCode {
  return {
    ...route(id),
    assets: { [`chunk${id}`]: chunk, [`manifest${id}`]: manifest.routeFile ?? '' },
  };
}

/** Two pages, each with a little code and a manifest of three MiB that its module alone reads. */
async function manifestApplication(): Promise<SplitInput> {
  const projectDir = await mkdtemp(path.join(tmpdir(), 'split-manifests-'));
  roots.push(projectDir);
  const distDir = path.join(projectDir, '.next');
  const chunks = path.join(distDir, 'server', 'chunks');
  await mkdir(chunks, { recursive: true });
  const chunkA = path.join(chunks, 'a.js');
  const chunkB = path.join(chunks, 'b.js');
  await writeFile(chunkA, 'module.exports = "a";');
  await writeFile(chunkB, 'module.exports = "b";');
  const manifestA = routeManifest(distDir, '/a/page');
  const manifestB = routeManifest(distDir, '/b/page');
  const shared = { name: '.next/routes-manifest.json', contents: '{}' };
  return {
    routes: [
      routeReadingManifest('/a', chunkA, manifestA),
      routeReadingManifest('/b', chunkB, manifestB),
    ],
    shipped: [],
    staticDigests: new Set(),
    manifests: [shared, manifestA, manifestB],
    single: builtWith(
      [
        { name: 'index.mjs', type: 'esm', bytes: 100 * 1024 },
        { name: 'app.cjs', type: 'commonjs', bytes: 200 * 1024 },
        { name: shared.name, type: 'text', bytes: 10 * 1024 },
        { name: manifestA.name, type: 'text', bytes: 3 * MIB },
        { name: manifestB.name, type: 'text', bytes: 3 * MIB },
      ],
      [
        { file: chunkA, bytes: 50 * 1024 },
        { file: chunkB, bytes: 50 * 1024 },
      ],
    ),
    every: everyFunction('', []),
    base: [],
    projectDir,
    distDir,
    budget: { maxBytes: 5 * MIB, maxCodeBytes: 4 * MIB },
  };
}

describe('a plan of routes with manifests of their own', () => {
  afterEach(removeRoots);

  it('weighs each manifest with its route, not with what every Function carries', async () => {
    const { functions: plan } = await planSplit(await manifestApplication());

    // Six MiB of manifests between them, three with each page: in one Function they would be past
    // the size budget, and counted among what every Function carries they would leave it to no
    // Function at all, and the two pages would be planned into one.
    expect(plan.map((one) => one.ids)).toStrictEqual([['/a'], ['/b']]);
    expect(plan.every((one) => one.bytes > 3 * MIB && one.bytes < 3.5 * MIB)).toBe(true);
  });
});

/**
 * A page on the Node.js runtime and one on the edge runtime that both reach one module: bundled
 * into `app.cjs` for the first and `edge.cjs` for the second, two copies, each the code of the
 * route of its own runtime.
 */
async function bothRuntimes(): Promise<SplitInput> {
  const projectDir = await mkdtemp(path.join(tmpdir(), 'split-runtimes-'));
  roots.push(projectDir);
  const distDir = path.join(projectDir, '.next');
  const chunks = path.join(distDir, 'server', 'chunks');
  await mkdir(chunks, { recursive: true });
  const shared = path.join(chunks, 'shared.js');
  await writeFile(shared, 'module.exports = 1;');
  const edge = {
    id: '/edge',
    entryKey: 'middleware_app/edge/page',
    handlerExport: 'handler',
    files: [shared],
    wasm: [],
    inlineAssets: [],
    env: {},
  };
  return {
    routes: [routeReading('/node', shared), { ...route('/edge'), edge }],
    shipped: [],
    staticDigests: new Set(),
    manifests: [],
    single: builtWith(
      [
        { name: 'index.mjs', type: 'esm', bytes: 64 * 1024 },
        { name: 'app.cjs', type: 'commonjs', bytes: 2 * MIB },
        { name: 'edge.cjs', type: 'commonjs', bytes: 2 * MIB },
      ],
      [
        { file: shared, bytes: 2 * MIB },
        { file: shared, bytes: 2 * MIB, edge: true },
      ],
    ),
    every: everyFunction('', []),
    base: [],
    projectDir,
    distDir,
    budget: { maxBytes: 40 * MIB, maxCodeBytes: 3 * MIB },
  };
}

describe('a plan of routes on both runtimes', () => {
  afterEach(removeRoots);

  it('weighs each bundle’s copy with the routes of its runtime', async () => {
    const { functions: plan } = await planSplit(await bothRuntimes());

    // Two MiB each, three between them past the budget: each in a Function of its own, rather than
    // one copy left among what every Function carries and the budget dropped for it.
    expect(new Set(plan.map((one) => one.ids.join(',')))).toStrictEqual(
      new Set(['/edge', '/node']),
    );
  });

  it('weighs what a route on the edge runtime fetches with that route, not with every Function', async () => {
    const input = await bothRuntimes();
    const font = path.join(input.distDir, 'server', 'edge', 'assets', 'font.ttf');
    await mkdir(path.dirname(font), { recursive: true });
    await writeFile(font, '');
    await truncate(font, 40 * MIB);
    const [node, edge] = input.routes;
    const inlineAssets = [{ name: 'server/edge/assets/font.ttf', filePath: font }];
    const { spec } = input.single;
    const carried = { sha256: 'f'.repeat(64), byteLength: 40 * MIB, contentType: 'font/ttf' };
    const { account } = await planSplit({
      ...input,
      routes: [node!, { ...edge!, edge: { ...edge!.edge!, inlineAssets } }],
      single: {
        ...input.single,
        spec: {
          ...spec,
          modules: [...spec.modules, { name: 'font.ttf', type: 'data', blob: carried }],
        },
      },
    });

    // Left there, a route of 28 MiB beside it was taken for one no Worker holds.
    expect(account.base.bytes).toBe(64 * 1024);
    expect(account.units.map(({ ids, items }) => [ids, items.length])).toStrictEqual([
      [['/node'], 1],
      [['/edge'], 2],
    ]);
  });
});
