import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

import { type FunctionModule, isNodeContainerFunction } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type AppFunctions, appFunctionsOf, type FunctionsContext } from '../src/app-functions.ts';
import { BlobStore } from '../src/blobs.ts';
import { buildCache, COMPILED_FILES } from '../src/build-cache.ts';
import type { BuildContext, RouteCode, ShippedBlob } from '../src/collect.ts';
import { AuditError, MAX_FUNCTION_BYTES } from '../src/dependencies.ts';
import { functionSize, SLICE_BYTES, slicesOf } from '../src/function-size.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';

/**
 * What a build compresses to say how large its Functions are: the ones it uploads, once each. Only
 * the runtime, which is not the question, is replaced: the layouts are laid out, built, weighed and
 * chosen as a build does it, and whatever is compressed is counted.
 */

vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async (input: RuntimeBundleInput) => {
      await writeFile(input.outFile, 'export default {};\n');
    },
  };
});

/** The bytes of each slice the build compressed, in the order it began them. */
const compressed = vi.hoisted((): number[] => []);
/** How many of them were being compressed at once. */
const slices = vi.hoisted(() => ({ open: 0, most: 0 }));

vi.mock(import('node:zlib'), async (importOriginal) => {
  const actual = await importOriginal();
  const gzip = (slice: Buffer, done: (error: Error | null, result: Buffer) => void): void => {
    compressed.push(slice.byteLength);
    slices.open += 1;
    slices.most = Math.max(slices.most, slices.open);
    actual.gzip(slice, (error, result) => {
      slices.open -= 1;
      done(error, result);
    });
  };
  return { ...actual, gzip: gzip as typeof actual.gzip };
});

const KIB = 1024;
const MIB = KIB * KIB;
const BODY_BYTES = 60 * KIB;
/** Past which the three bodies are together, and within which, its margin taken off, one is. */
const LIMIT_BYTES = 150 * KIB;
const MANIFEST = { v: 1, entrypoints: [], prerenders: [] };

/** A page body that does not compress away to nothing, another for each `seed`. */
function pageBody(seed: number): Uint8Array {
  let state = seed;
  return Uint8Array.from({ length: BODY_BYTES }, () => {
    state = (state * 16_807) % 2_147_483_647;
    return 97 + (state % 26);
  });
}

/** The one Function of a build that is not split: its modules, and the size recorded of it. */
function only(functions: AppFunctions<unknown>): {
  modules: readonly FunctionModule[];
  size: { readonly bytes: number; readonly gzipBytes?: number };
} {
  const [first, ...others] = functions.built;
  if (first === undefined || others.length > 0) throw new Error('expected one app Function');
  const { spec, dependencies } = first.built;
  if (isNodeContainerFunction(spec)) throw new Error('expected a Worker');
  return { modules: spec.modules, size: dependencies.size };
}

describe('the compressed size a build records', () => {
  let directory: string;
  let outDir: string;
  let blobs: BlobStore;
  let small: ShippedBlob;
  let large: ShippedBlob[];

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-function-size-'));
    directory = await realpath(temporary);
    outDir = path.join(directory, '.arkor');
    await mkdir(path.join(directory, '.next', 'server'), { recursive: true });
    await writeFile(path.join(directory, 'package.json'), '{"name":"function-size-fixture"}\n');
    blobs = new BlobStore(outDir);
    await blobs.init();
    const shipped = async (bytes: Uint8Array): Promise<ShippedBlob> => {
      const { sha256 } = await blobs.put(bytes, 'text/html; charset=utf-8');
      return { sha256, bytes, routes: ['/page'] };
    };
    small = await shipped(new TextEncoder().encode('<p>small</p>'));
    large = [await shipped(pageBody(1)), await shipped(pageBody(2)), await shipped(pageBody(3))];
    compressed.length = 0;
    slices.most = 0;
    vi.spyOn(console, 'log').mockImplementation(vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  function context(layout: Partial<FunctionsContext>): FunctionsContext {
    return {
      ctx: {
        projectDir: directory,
        distDir: path.join(directory, '.next'),
        repoRoot: directory,
        config: { basePath: '' },
      } as unknown as BuildContext,
      outDir,
      blobs,
      cacheHostModule: undefined,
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
      shipped: [small, ...large],
      staticBlobs: [],
      files: { app: { files: [] }, middleware: { files: [] } },
      workflowSdk: false,
      previewData: false,
      ...layout,
    };
  }

  /** The size of those modules as an upload has it: end to end, through one stream. */
  async function uploadSize(
    modules: readonly FunctionModule[],
  ): Promise<{ bytes: number; gzipBytes: number }> {
    const contents = await Promise.all(
      modules.map((module) => readFile(path.join(outDir, 'blobs', module.blob.sha256))),
    );
    const upload = Buffer.concat(contents);
    return { bytes: upload.byteLength, gzipBytes: gzipSync(upload).byteLength };
  }

  it('is of the layout uploaded alone, where the first was past the limit', async () => {
    const functions = await appFunctionsOf(
      context({ shippedOverLimit: () => Promise.resolve([small]), limitBytes: LIMIT_BYTES }),
      MANIFEST,
      undefined,
    );
    const { modules, size } = only(functions);

    expect(functions.bodiesLeftOut).toStrictEqual({ count: 2, bytes: 2 * BODY_BYTES });
    await expect(uploadSize(modules)).resolves.toStrictEqual(size);
    // The first layout, with every body in it, was weighed by its modules and never compressed.
    expect(compressed).toStrictEqual([size.bytes]);
  });

  it('is of a first layout that is within the limit, worked out once', async () => {
    const functions = await appFunctionsOf(
      context({ shippedOverLimit: () => Promise.reject(new Error('laid out again')) }),
      MANIFEST,
      undefined,
    );
    const { modules, size } = only(functions);

    expect(size.bytes).toBeLessThan(MAX_FUNCTION_BYTES);
    await expect(uploadSize(modules)).resolves.toStrictEqual(size);
    expect(compressed).toStrictEqual([size.bytes]);
  });

  it('is worked out for one Function after another, where a build is split into several', async () => {
    const routes: RouteCode[] = [];
    for (const id of ['/one', '/two', '/three', '/four']) {
      const filePath = path.join(directory, '.next/server/app', id, 'route.js');
      await mkdir(path.dirname(filePath), { recursive: true });
      const code = JSON.stringify(Buffer.from(pageBody(id.length)).toString());
      await writeFile(filePath, `module.exports = { id: '${id}', code: ${code} };\n`);
      routes.push({
        id,
        kind: 'app-route',
        module: { id, filePath },
        edge: undefined,
        chunks: [],
        wasm: [],
        assets: {},
      });
    }
    const functions = await appFunctionsOf(
      context({
        shipped: [],
        shippedOverLimit: () => Promise.reject(new Error('laid out again')),
        routes,
        modules: routes.flatMap(({ module }) => module ?? []),
      }),
      {
        ...MANIFEST,
        entrypoints: routes.map(({ id }) => ({ id, kind: 'app-route' as const, pathname: id })),
      },
      { maxBytes: 10 * BODY_BYTES, maxCodeBytes: 2 * BODY_BYTES },
    );

    expect(functions.built.length).toBeGreaterThan(1);
    expect(compressed).toHaveLength(functions.built.length);
    // Each holds a module of its Function at a time, which may be tens of megabytes.
    expect(slices.most).toBe(1);
  });

  it('is worked out for no Function past the limit, which says what it is made of instead', async () => {
    const filePath = path.join(directory, '.next/server/app/reports/page.js');
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, `module.exports = ${JSON.stringify('x'.repeat(2 * MIB))};\n`);
    const beside = { sha256: '0'.repeat(64), bytes: new Uint8Array(MAX_FUNCTION_BYTES) };
    const refused = context({
      shipped: [{ ...beside, routes: ['/reports'] }],
      modules: [{ id: '/reports', filePath }],
    });

    // Refused as it is built, and by a build that may yet leave bodies out and has none it may.
    for (const layout of [refused, { ...refused, shippedOverLimit: () => Promise.resolve([]) }]) {
      const laidOut = appFunctionsOf({ ...layout, staticBlobs: [beside] }, MANIFEST, undefined);

      await expect(laidOut).rejects.toBeInstanceOf(AuditError);
      await expect(laidOut).rejects.toThrow(
        /^@stayingupwind\/adapter: the app server bundle is 66\.\d MiB, over the 64\.0 MiB limit; its largest modules are blobs\/0{64} \(64\.0 MiB\), app\.cjs \(2\.\d MiB\), [^\n]*\nIts code is \d+ built files and packages, the largest of them \.next\/server\/app\/reports\/page\.js \(2\.0 MiB\), [^\n]*\nHow to make a Function smaller, and when its routes can be split: https:\/\/upwind\.surf\/docs\/develop\/large-apps$/u,
      );
    }

    expect(compressed).toStrictEqual([]);
  });

  it('is the same where the host leaves nothing to the limit', async () => {
    const weighedFirst = await appFunctionsOf(
      context({ shippedOverLimit: () => Promise.reject(new Error('laid out again')) }),
      MANIFEST,
      undefined,
    );
    const held = await appFunctionsOf(context({}), MANIFEST, undefined);

    expect(only(held).size).toStrictEqual(only(weighedFirst).size);
    expect(held).toStrictEqual(weighedFirst);
  });
});

describe('the slices a large Function is compressed in', () => {
  /** As the module of a bundle is: one route after another, each a text of its own. */
  const code = Buffer.concat(Array.from({ length: 100 }, (_, at) => pageBody(at + 1)));
  const runtime = Buffer.from('export default {};\n');
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'upwind-function-slices-'));
    compressed.length = 0;
    slices.most = 0;
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function modulesOf(...contents: readonly Buffer[]): Promise<FunctionModule[]> {
    const blobs = new BlobStore(directory);
    await blobs.init();
    const modules: FunctionModule[] = [];
    for (const bytes of contents) {
      const blob = await blobs.put(bytes, 'text/javascript');
      modules.push({ name: `${modules.length}.cjs`, type: 'commonjs', blob });
    }
    return modules;
  }

  const cache = (): ReturnType<typeof buildCache> => buildCache(directory, COMPILED_FILES);

  it('hold all of it, in order, and are about as long as each other', () => {
    const cut = [...slicesOf([runtime, code, runtime])];

    expect(cut.length).toBeGreaterThan(3);
    expect(Buffer.concat(cut).equals(Buffer.concat([runtime, code, runtime]))).toBe(true);

    const lengths = cut.slice(0, -1).map((slice) => slice.byteLength);

    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(SLICE_BYTES);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(2 * SLICE_BYTES);
  });

  it('say of it what one stream would, within a hundredth', async () => {
    const { bytes, gzipBytes } = await functionSize(directory, await modulesOf(runtime, code));
    const upload = Buffer.concat([runtime, code]);
    const whole = gzipSync(upload).byteLength;

    expect(bytes).toBe(upload.byteLength);
    expect(Math.abs(gzipBytes / whole - 1)).toBeLessThan(0.01);
    // The thread pool has four threads, and more slices than that would only be held.
    expect(slices.most).toBe(4);
  });

  it('are compressed again only around an edit', async () => {
    const before = await functionSize(directory, await modulesOf(runtime, code), cache());
    const all = compressed.splice(0);

    await expect(
      functionSize(directory, await modulesOf(runtime, code), cache()),
    ).resolves.toStrictEqual(before);
    expect(compressed).toStrictEqual([]);

    // Longer than what was there, so that everything after it is somewhere else than it was.
    const middle = Math.floor(code.byteLength / 2);
    const edit = Buffer.from('/* another heading */');
    const edited = Buffer.concat([code.subarray(0, middle), edit, code.subarray(middle)]);
    const after = await functionSize(directory, await modulesOf(runtime, edited), cache());
    const again = compressed.splice(0);

    expect(all.length).toBeGreaterThan(3);
    expect(again.length).toBeGreaterThan(0);
    expect(again.length).toBeLessThanOrEqual(2);
    await expect(functionSize(directory, await modulesOf(runtime, edited))).resolves.toStrictEqual(
      after,
    );
  });

  it('end somewhere in a file that is all of one byte', () => {
    const cut = [...slicesOf([Buffer.alloc(5 * SLICE_BYTES, 'x')])];

    expect(cut.map((slice) => slice.byteLength / SLICE_BYTES)).toStrictEqual([2, 2, 1]);
  });

  it('fail the build where one of them cannot be read', async () => {
    const modules = await modulesOf(runtime, code);
    await rm(path.join(directory, 'blobs'), { recursive: true });

    await expect(functionSize(directory, modules)).rejects.toThrow(
      '@stayingupwind/adapter: could not measure the Function',
    );
  });
});
