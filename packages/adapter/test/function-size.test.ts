import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

import { type FunctionModule, isNodeContainerFunction } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type AppFunctions, appFunctionsOf, type FunctionsContext } from '../src/app-functions.ts';
import { BlobStore } from '../src/blobs.ts';
import type { BuildContext, RouteCode, ShippedBlob } from '../src/collect.ts';
import { AuditError, MAX_FUNCTION_BYTES } from '../src/dependencies.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';

/**
 * What a build compresses to say how large its Functions are: the ones it uploads, once each. Only
 * the runtime, which is not the question, is replaced: the layouts are laid out, built, weighed and
 * chosen as a build does it, and each stream opened is counted by what went through it.
 */

vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async (input: RuntimeBundleInput) => {
      await writeFile(input.outFile, 'export default {};\n');
    },
  };
});

/** The bytes that went through each gzip stream the build opened, in the order it opened them. */
const compressed = vi.hoisted((): number[] => []);
/** How many of those streams had something in them at once. */
const streams = vi.hoisted(() => ({ open: 0, most: 0 }));

vi.mock(import('node:zlib'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createGzip: (options) => {
      const stream = actual.createGzip(options);
      streams.open += 1;
      streams.most = Math.max(streams.most, streams.open);
      stream.once('end', () => {
        streams.open -= 1;
      });
      stream.once('close', () => {
        compressed.push(stream.bytesWritten);
      });
      return stream;
    },
  };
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
    streams.most = 0;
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
    expect(streams.most).toBe(1);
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
