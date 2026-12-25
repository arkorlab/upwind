import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { type OutputChunk, rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { appBundleOptions, type AppBundleSinks } from '../src/app-bundle.ts';
import {
  auditFunction,
  type FunctionDependencies,
  functionDependencies,
  PROVIDED_BUILTINS,
} from '../src/dependencies.ts';
import { dynamicLoadsInChunk } from '../src/dynamic-loads.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { loadNotice } from '../src/package-limits.ts';
import { WasmCollector } from '../src/wasm.ts';

/** A package as `knex` and `mjml` are written: a driver to a function, and a component by its path. */
const QUERIES = `exports.count = () => 42;
exports.sqlite = () => require('not-installed');
exports.component = (name) => require(name);
exports.settings = (name) => { try { return require(name + '.json'); } catch { return {}; } };`;

describe('what a package asks for that a Function does not have', () => {
  let directory: string;

  /** The app's code around `source`, which is in the build's output, and what the build says of it. */
  async function built(source: string) {
    const entry = path.join(directory, '.next/server/chunks/route.js');
    await writeFile(entry, source);
    const sinks: AppBundleSinks = {
      patches: [],
      stubs: [],
      externals: new Set(),
      unresolved: new Set(),
      wasm: [],
      linked: new Set(),
      vmImporters: new Set(),
    };
    const wasm = new WasmCollector();
    const patch = {
      projectDir: directory,
      distDir: path.join(directory, '.next'),
      chunks: [],
      bundler: 'turbopack',
    } as unknown as Parameters<typeof appBundleOptions>[2]['patch'];
    await using bundle = await rolldown(appBundleOptions(directory, entry, { patch, wasm }, sinks));
    const { output } = await bundle.generate({ format: 'cjs', codeSplitting: false });
    const chunk = output.find((item): item is OutputChunk => item.type === 'chunk');
    if (chunk === undefined) throw new Error('The fixture produced no chunk');
    const dynamicLoads = dynamicLoadsInChunk(chunk);
    const record: FunctionDependencies = functionDependencies(
      directory,
      patch.distDir,
      {
        inputs: [],
        externals: [...sinks.externals],
        unresolved: [...sinks.unresolved],
        patches: [],
        stubs: [],
        wasmModules: [],
        dynamicLoads,
        forbidden: [],
      },
      { modules: [], size: { bytes: chunk.code.length, gzipBytes: 0 } },
    );
    return {
      code: chunk.code,
      record,
      notice: loadNotice(dynamicLoads),
      audit: () => {
        auditFunction('app', { app: chunk.code }, record);
      },
    };
  }

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-package-limits-'));
    directory = await realpath(temporary);
    await mkdir(path.join(directory, '.next/server/chunks'), { recursive: true });
    for (const name of ['queries', 'next', '@stayingupwind/runtime']) {
      await mkdir(path.join(directory, 'node_modules', name), { recursive: true });
      await writeFile(path.join(directory, 'node_modules', name, 'index.js'), QUERIES);
    }
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('does not keep an application from being built, and is written down and told of', async () => {
    const { audit, notice, record } = await built(`exports.n = require('queries').count();`);

    expect(audit).not.toThrow();
    expect(record.unresolved).toStrictEqual(['not-installed']);
    // The third is the package's own to handle, as it is under Node.js without the module.
    expect(record.packageRequires).toStrictEqual([
      expect.stringMatching(/^queries\/index\.js:\d+: require\(name\)$/u),
    ]);
    expect(record.guardedRequires).toHaveLength(1);
    expect(notice).toBe(
      '@stayingupwind/adapter: queries loads modules by names it works out while running, and a Function has only the modules it was built with. Whatever needs such a load fails when a request reaches it; the rest works. .arkor/dependencies.json lists them (packageRequires).',
    );
  });

  it.each(['next', '@stayingupwind/runtime'])(
    'refuses a build whose %s asks for as much',
    async (name) => {
      const { audit, notice } = await built(`exports.n = require('${name}').count();`);

      expect(audit).toThrow(/not-installed is imported but not known to be provided/u);
      expect(audit).toThrow(/a load the bundler could not follow: .+: require\(\w+\)/u);
      expect(notice).toBeUndefined();
    },
  );

  it('refuses the application the same', async () => {
    const { audit } = await built(`exports.load = () => require('not-installed');`);

    expect(audit).toThrow(/not-installed is imported but not known to be provided/u);
  });

  it('says nothing where packages ask for nothing of the kind', () => {
    expect(loadNotice([])).toBeUndefined();
  });
});

describe('the built-ins a Function may import', () => {
  it('are there at the date and the flags a Function is deployed with, under either name', async () => {
    const names = [...PROVIDED_BUILTINS].flatMap((name) => [name, `node:${name}`]);
    const contents = `export default { async fetch() {
      const missing = [];
      for (const name of ${JSON.stringify(names)}) {
        try { await import(name); } catch (error) { missing.push(name + ': ' + error.message); }
      }
      return Response.json(missing);
    } };`;
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        modules: [{ type: 'ESModule', path: 'index.mjs', contents }],
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
      }),
    );
    try {
      const response = await runtime.dispatchFetch('http://localhost/');

      await expect(response.json()).resolves.toStrictEqual([]);
    } finally {
      await runtime.dispose();
    }
  });

  it('are all Node.js has, but for what runs code from text and its own test runner', () => {
    const left = builtinModules.filter(
      (name) => !name.startsWith('_') && !name.startsWith('node:') && !PROVIDED_BUILTINS.has(name),
    );

    // `process` is answered with the global before the audit sees it (`LINKED_ESM_BUILTINS`).
    expect(new Set(left)).toStrictEqual(new Set(['process', 'vm']));
  });
});
