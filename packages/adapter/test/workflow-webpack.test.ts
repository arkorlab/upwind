import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

import { rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appBundleOptions, type AppBundleSinks } from '../src/app-bundle.ts';
import { auditFunction, functionDependencies } from '../src/dependencies.ts';
import { stubPlugin } from '../src/patches/rolldown.ts';
import { WasmCollector } from '../src/wasm.ts';
import { aliasBuiltinWorlds } from '../src/workflow.ts';

/**
 * The Workflow SDK in a `next build --webpack`: its own Worlds, the packages its `withWorkflow` has
 * webpack leave out, and the module it imports for an engine it does not run. The builds are made
 * by the webpack Next.js ships.
 */

const require = createRequire(import.meta.url);
const OUT_DIR = '.arkor';
const WORLDS = ['@workflow/world-local', '@workflow/world-vercel'];

/** What a hook is given, and what it hands back, as far as the builds here go. */
interface Base {
  resolve: { alias: Record<string, unknown> };
  cache?: { version: string };
  externals?: unknown[];
}

interface Stats {
  hasErrors: () => boolean;
  toString: () => string;
}

/** A route that asks both of the SDK's Worlds for one, and a subpath of the second. */
const ASKING = `import { createWorld as local } from '@workflow/world-local';
import { createWorld as vercel } from '@workflow/world-vercel';
import { name } from '@workflow/world-vercel/run-id.js';
function answered(createWorld) {
  try {
    return createWorld();
  } catch (error) {
    return error.message;
  }
}
export const said = [answered(local), answered(vercel), name];
`;

/** A package that does without another, as `ws` does. */
const DOING_WITHOUT = `try {
  exports.found = require('bufferutil');
} catch (error) {
  exports.found = [error.code, error.message];
}
`;

/** A module that asks for `name` where one of its functions runs. */
function lazily(name: string): string {
  return `exports.later = () => require('${name}');`;
}

/** What `code` exports, run as a Function runs its bundle. */
function exportsOf(code: string): unknown {
  const module = { exports: {} };
  // eslint-disable-next-line sonarjs/code-eval -- the bundle made here, run to be tested.
  runInNewContext(code, { module, exports: module.exports, require });
  return structuredClone(module.exports);
}

describe('the Workflow SDK in a webpack build', () => {
  type Config = Parameters<typeof aliasBuiltinWorlds>[0];

  let projectDir: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'adapter-workflow-webpack-'));
    projectDir = await realpath(temporary);
    await install('workflow', {});
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  async function write(name: string, contents: string): Promise<string> {
    const file = path.join(projectDir, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
    return file;
  }

  async function install(name: string, files: Readonly<Record<string, string>>): Promise<void> {
    const dir = path.join('node_modules', name);
    await write(path.join(dir, 'package.json'), JSON.stringify({ name, main: 'index.js' }));
    for (const [file, contents] of Object.entries(files)) {
      await write(path.join(dir, file), contents);
    }
  }

  /** `source` as webpack writes a route of the server, in the file the adapter reads it from. */
  async function built(source: string, config: Base, name: string): Promise<string> {
    const entry = await write('route.js', source);
    const { webpack } = require('next/dist/compiled/webpack/webpack') as {
      webpack: (config: unknown, done: (error: unknown, stats: Stats) => void) => void;
    };
    const server = path.join(projectDir, '.next', 'server');
    await new Promise<void>((resolve, reject) => {
      webpack(
        {
          ...config,
          cache: false,
          context: projectDir,
          entry: { [name]: entry },
          mode: 'production',
          optimization: { minimize: false },
          output: { path: server, library: { type: 'commonjs2' } },
          target: 'node',
        },
        (error, stats) => {
          if (error !== null && error !== undefined) reject(new Error('webpack', { cause: error }));
          else if (stats.hasErrors()) reject(new Error(stats.toString()));
          else resolve();
        },
      );
    });
    return path.join(server, `${name}.js`);
  }

  /** `file` as the app Function's bundle carries it, and what that recorded. */
  async function bundled(
    file: string,
    bundler: 'turbopack' | 'webpack' = 'webpack',
  ): Promise<{ code: string; sinks: AppBundleSinks }> {
    const sinks: AppBundleSinks = {
      patches: [],
      stubs: [],
      externals: new Set(),
      wasm: [],
      embedded: [],
      linked: new Set(),
    };
    const distDir = path.join(projectDir, '.next');
    const patch = {
      bundler,
      projectDir,
      distDir,
      chunks: [],
      instrumentation: undefined,
      wasm: [],
    };
    const options = appBundleOptions(projectDir, file, { patch, wasm: new WasmCollector() }, sinks);
    await using bundle = await rolldown(options);
    const { output } = await bundle.generate({ format: 'cjs', codeSplitting: false });
    return { code: output[0].code, sinks };
  }

  it('replaces the SDK’s own Worlds, and nothing under their names', async () => {
    for (const name of WORLDS) {
      await install(name, {
        'index.js': 'exports.createWorld = () => "a World of the SDK’s";',
        'run-id.js': 'exports.name = "the SDK’s";',
      });
    }
    const config: Config = { webpack: (base: unknown) => base };
    await aliasBuiltinWorlds(config, projectDir, OUT_DIR);
    const base = config.webpack?.({ resolve: { alias: {} } }, {} as never) as Base;
    const { code } = await bundled(await built(ASKING, base, 'app/route'));

    expect(exportsOf(code)).toStrictEqual({
      said: [
        expect.stringContaining('@workflow/world-local cannot run in a Function'),
        expect.stringContaining('@workflow/world-vercel cannot run in a Function'),
        'the SDK’s',
      ],
    });
  });

  it('runs the project’s hook as Next.js does, and keeps an alias of its own', async () => {
    const receiver = {};
    const hook = vi.fn(function answer(this: unknown, given: Base) {
      return { ...given, own: this === receiver };
    });
    const config: Config = { webpack: hook as NonNullable<Config['webpack']> };
    await aliasBuiltinWorlds(config, projectDir, OUT_DIR);
    const [local = '', vercel = ''] = WORLDS;
    const alias = { [local]: '/own/world.js', other: '/other.js' };
    const base: Base = { resolve: { alias }, cache: { version: 'next' } };
    const context = {} as never;
    const answer = config.webpack?.call(receiver, base, context) as Base & { own: boolean };

    expect(hook).toHaveBeenCalledExactlyOnceWith(base, context);
    expect(answer.own).toBe(true);
    expect(answer.resolve.alias).toStrictEqual({
      [local]: '/own/world.js',
      other: '/other.js',
      [`${vercel}$`]: path.join(projectDir, OUT_DIR, 'workflow-world-vercel.mjs'),
    });
    // What webpack kept of a build without the aliases is not taken for one with them.
    expect(answer.cache?.version).not.toBe('next');
  });

  it('gives no hook to a project without one, nor an alias to one without the SDK', async () => {
    const config: Config = {};
    await aliasBuiltinWorlds(config, projectDir, OUT_DIR);

    expect(config.webpack).toBeUndefined();
    expect(Object.keys(config.turbopack?.resolveAlias ?? {})).toStrictEqual(WORLDS);

    const without: Config = {};
    await rm(path.join(projectDir, 'node_modules', 'workflow'), { recursive: true });
    await aliasBuiltinWorlds(without, projectDir, OUT_DIR);

    expect(without).toStrictEqual({});
  });

  it('fails to find what webpack left out as Node.js does, where a package asks for it', async () => {
    await install('ws', { 'index.js': DOING_WITHOUT });
    await install('left-out', { 'index.js': 'exports.name = "installed";' });
    const source = "exports.found = [require('ws').found, require('left-out').name];";
    const config = { resolve: { alias: {} }, externals: ['bufferutil', 'left-out'] };
    // Two runtimes, as Next.js has one of webpack's for the Pages Router's API routes alone: each
    // of them asks for the package once.
    await built(source, config, 'app/route');
    await built(source, config, 'pages/api/route');
    const entry = await write(
      '.next/server/entry.js',
      "module.exports = [require('./app/route.js').found, require('./pages/api/route.js').found];",
    );
    const { code, sinks } = await bundled(entry);
    const found = [['MODULE_NOT_FOUND', "Cannot find module 'bufferutil'"], 'installed'];

    expect(exportsOf(code)).toStrictEqual([found, found]);
    expect(new Set(sinks.stubs)).toStrictEqual(new Set(['bufferutil']));
    expect([...sinks.externals]).toStrictEqual([]);
  });

  it('leaves to the audit what no webpack config left out', async () => {
    await install('driver', { 'index.js': lazily('not-installed') });
    const route = await write(
      '.next/server/app/route.js',
      `${lazily('cloudflare:not-known')}\nexports.vm = () => [require('node:vm'), require('driver')];\n`,
    );
    const chunk = await write('.next/server/chunks/route.js', lazily('bufferutil'));
    const webpack = await bundled(route);
    const turbopack = await bundled(chunk, 'turbopack');

    expect(webpack.sinks.externals).toStrictEqual(
      new Set(['cloudflare:not-known', 'node:vm', 'not-installed']),
    );
    expect(turbopack.sinks.externals).toStrictEqual(new Set(['bufferutil']));
    expect([...webpack.sinks.stubs, ...turbopack.sinks.stubs]).toStrictEqual([]);
  });

  it.each(['server/app/api/start/route.js', 'server/chunks/410.js'])(
    'lets the SDK load a World named by the environment, in %s',
    (name) => {
      const distDir = path.join(projectDir, '.next');
      const audit = (text: string): void => {
        const file = path.join(distDir, name);
        const trace = {
          inputs: [],
          externals: [],
          patches: [],
          stubs: [],
          wasmModules: [],
          dynamicLoads: [{ file, line: 1, text, guarded: false }],
          forbidden: [],
        };
        const upload = { modules: [], size: { bytes: 0, gzipBytes: 0 } };
        const record = functionDependencies(projectDir, distDir, trace, upload);
        auditFunction('app', { app: '' }, record);
      };

      expect(() => {
        audit('import(function(a) {\n\tif (a.startsWith("file://")) return a;');
      }).not.toThrow();
      expect(() => {
        audit('import(a)');
      }).toThrow('a load the bundler could not follow');
    },
  );

  it.each([
    ['.next/server/app/.well-known/workflow/v1/flow/route.js', ['node:vm']],
    ['.next/server/chunks/643.js', ['node:vm']],
    ['node_modules/next/dist/server/app-render/a.js', []],
  ])('stubs the module of an engine that is not run, in %s: %j', async (name, expected) => {
    const file = await write(name, "module.exports = () => require('node:vm');");
    const stubbed: string[] = [];
    const plugin = stubPlugin(
      (specifier) => {
        stubbed.push(specifier);
      },
      { workflowFunction: true },
    );
    await using build = await rolldown({ input: file, platform: 'node', plugins: [plugin] });
    await build.generate({ format: 'cjs' });

    expect(stubbed).toStrictEqual(expected);
  });
});
