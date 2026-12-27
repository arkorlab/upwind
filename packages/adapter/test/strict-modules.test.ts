import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { type OutputChunk, rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appBundlePlugins } from '../src/app-bundle.ts';
import { BlobStore } from '../src/blobs.ts';
import { edgeBundleOptions } from '../src/edge.ts';
import { type BuildFunctionInput, buildFunction } from '../src/function.ts';
import { bundleNodeInstrumentation } from '../src/node-function-parts.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';
import { strictDirective, strictModulesPlugin } from '../src/strict-modules.ts';
import { WasmCollector } from '../src/wasm.ts';

/**
 * Which modules of a Function's bundles run as strict code: the ones that say so, and no others. The
 * bundles are built as a deployment's are, minifier and all, and loaded, and each module says what
 * it sees of itself where strict code and sloppy code differ.
 */

// The app bundler is the real one; the Function's runtime is no part of this.
vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async (input: RuntimeBundleInput) => {
      await writeFile(input.outFile, 'export default {};\n');
    },
  };
});

describe('the "use strict" a script opens with', () => {
  it.each([
    '"use strict";\nlet a;',
    "'use strict'",
    '"use strict"\nlet a;',
    '/*! a licence */ // and a note\n"use strict";',
    '#!/usr/bin/env node\n"use strict";',
    '\u{FEFF}"use strict";',
    `'use client';\n"use strict";`,
    `'use client'\n"use strict"\nlet a;`,
    // What a line can start with that the string above it does not take for its own.
    '"use strict"\n!function () {}()',
    '"use strict"\n++a;',
    '"use strict"\ninner();',
    '"use strict" /* on\ntwo lines */ let a;',
  ])('is found in %j', (code) => {
    expect(strictDirective(code)).toBe(code.search(/["']use strict["']/u));
  });

  it.each([
    'let a;\n"use strict";',
    'function strict() { "use strict"; }',
    '("use strict");',
    String.raw`"use\x20strict";`,
    '// "use strict";\nlet a;',
    '`use strict`;',
    // A longer expression, on the line and over it.
    '"use strict" + a;',
    '"use strict", a;',
    '"use strict"\n(function () {})();',
    '"use strict"\n.length;',
    '"use strict"\nin a;',
    '',
  ])('is not there in %j', (code) => {
    expect(strictDirective(code)).toBeUndefined();
  });
});

/** The global a sloppy module makes by assigning to a name nobody declared. */
const LEAK = 'upwindStrictModulesLeak';

const SEEN = [
  'function receiver() { return this; }',
  "function aliased(value) { value = 'changed'; return arguments[0]; }",
  'exports.seen = () => {',
  "  const seen = { receiver: receiver() === undefined ? 'nothing' : 'the global object' };",
  "  seen.argument = aliased('as passed');",
  `  try { ${LEAK} = true; seen.undeclared = 'made a global'; }`,
  '  catch (error) { seen.undeclared = error.name; }',
  "  try { Object.freeze({ a: 1 }).a = 2; seen.frozen = 'ignored'; }",
  '  catch (error) { seen.frozen = error.name; }',
  '  return seen;',
  '};',
  '',
].join('\n');

const STRICT = {
  receiver: 'nothing',
  argument: 'as passed',
  undeclared: 'ReferenceError',
  frozen: 'TypeError',
};
const SLOPPY = {
  receiver: 'the global object',
  argument: 'changed',
  undeclared: 'made a global',
  frozen: 'ignored',
};

interface Seen {
  readonly seen: () => unknown;
}

function load(file: string): unknown {
  return createRequire(file)(file);
}

describe('a module of a CommonJS bundle', () => {
  let project: string;

  async function write(name: string, code: string): Promise<string> {
    const file = path.join(project, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, code);
    return file;
  }

  /** A route as webpack writes one, strict as a whole, that hands over two packages as well. */
  async function route(name: string): Promise<string> {
    await write('node_modules/strict/index.js', `/* A package. */\n'use strict';\n${SEEN}`);
    await write('node_modules/sloppy/index.js', SEEN);
    const packages = 'exports.strict = require("strict");\nexports.sloppy = require("sloppy");\n';
    return await write(`.next/server/${name}`, `"use strict";${SEEN}${packages}`);
  }

  async function functionOf(
    given: Pick<BuildFunctionInput, 'kind' | 'entries' | 'edgeEntries'>,
    bundler: 'turbopack' | 'webpack' = 'turbopack',
  ): Promise<string> {
    const outDir = path.join(project, '.arkor');
    const distDir = path.join(project, '.next');
    const blobStore = new BlobStore(outDir);
    await blobStore.init();
    await buildFunction({
      projectDir: project,
      outDir,
      patch: {
        projectDir: project,
        distDir,
        chunks: [],
        bundler,
        instrumentation: undefined,
        wasm: [],
      },
      wasm: new WasmCollector(),
      manifests: [],
      runtimeManifest: '{}',
      cacheHostModule: undefined,
      blobs: [],
      files: [],
      blobStore,
      ...given,
    });
    return path.join(outDir, 'work', given.kind);
  }

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-strict-'));
    project = await realpath(temporary);
    await write('package.json', '{"name":"upwind-strict"}\n');
  });

  afterEach(async () => {
    Reflect.deleteProperty(globalThis, LEAK);
    Reflect.deleteProperty(globalThis, '_ENTRIES');
    await rm(project, { recursive: true, force: true });
  });

  it.each(['app', 'middleware'] as const)(
    'is as strict as it says it is in the %s Function',
    async (kind) => {
      const entry = { id: '/route', filePath: await route('route.js') };
      const work = await functionOf({ kind, entries: [entry], edgeEntries: [] });

      const { entries } = load(`${work}-app.cjs`) as {
        entries: Record<string, () => Seen & { strict: Seen; sloppy: Seen }>;
      };
      const loaded = entries['/route']!();

      expect(loaded.seen()).toStrictEqual(STRICT);
      expect(loaded.strict.seen()).toStrictEqual(STRICT);
      expect(loaded.sloppy.seen()).toStrictEqual(SLOPPY);
    },
  );

  /** As webpack's entrypoints are, and every server chunk: apart from the packages they load. */
  it('is as strict as it says it is where it is compiled apart from the bundle', async () => {
    const entries = [
      { id: '/strict', filePath: await route('strict.js') },
      { id: '/sloppy', filePath: await write('.next/server/sloppy.js', SEEN) },
    ];
    const work = await functionOf({ kind: 'app', entries, edgeEntries: [] }, 'webpack');
    const file = `${work}-app.cjs`;

    const { entries: loaded } = load(file) as {
      entries: Record<string, () => Seen & { strict: Seen; sloppy: Seen }>;
    };
    const strict = loaded['/strict']!();

    await expect(readFile(file, 'utf8')).resolves.toContain('(function(exports,module');
    expect(strict.seen()).toStrictEqual(STRICT);
    expect(strict.strict.seen()).toStrictEqual(STRICT);
    expect(strict.sloppy.seen()).toStrictEqual(SLOPPY);
    expect(loaded['/sloppy']!().seen()).toStrictEqual(SLOPPY);
  });

  it('is as strict as it says it is in the edge bundle of a Function', async () => {
    const [strict, sloppy] = ['strict', 'sloppy'].map((name) => {
      const register = `(globalThis._ENTRIES ||= {})[${JSON.stringify(name)}] = exports;`;
      const code = `${name === 'strict' ? '"use strict";' : ''}${SEEN}${register}\n`;
      return { name, chunk: write(`.next/server/edge/${name}.js`, code) };
    });
    const edgeEntries = await Promise.all(
      [strict!, sloppy!].map(async ({ name, chunk }) => {
        return {
          id: `/${name}`,
          entryKey: name,
          handlerExport: 'seen',
          files: [await chunk],
          wasm: [],
          inlineAssets: [],
          env: {},
        };
      }),
    );
    const work = await functionOf({ kind: 'app', entries: [], edgeEntries });

    const { entries } = load(`${work}-edge.cjs`) as {
      entries: Record<string, () => { handler: () => unknown }>;
    };

    expect(entries['/strict']!().handler()).toStrictEqual(STRICT);
    expect(entries['/sloppy']!().handler()).toStrictEqual(SLOPPY);
  });

  it("is as strict as it says it is in a host's instrumentation of a Node.js Function", async () => {
    const outFile = path.join(project, 'instrumentation.cjs');
    const instrumentation = await route('host-instrumentation.js');
    const patch = { projectDir: project, distDir: project, chunks: [], instrumentation, wasm: [] };

    await bundleNodeInstrumentation({ patch } as unknown as BuildFunctionInput, {
      outFile,
      nameOf: (file) => file,
      instrumentation: undefined,
      nextRewrites: undefined,
    });
    const loaded = load(outFile) as { strict: Seen; sloppy: Seen };

    expect(loaded.strict.seen()).toStrictEqual(STRICT);
    expect(loaded.sloppy.seen()).toStrictEqual(SLOPPY);
  });

  it('keeps its place in the source map, on the line of its directive too', async () => {
    const source = '"use strict";exports.answer = () => { throw new Error("misplaced"); };\n';
    const input = await write('entry.cjs', 'module.exports = require("./one-line.js");\n');
    await write('one-line.js', source);
    await using bundle = await rolldown({ cwd: project, input, plugins: [strictModulesPlugin()] });
    const { output } = await bundle.generate({
      format: 'cjs',
      sourcemap: true,
      minify: { compress: true, mangle: false, codegen: { removeWhitespace: true } },
    });
    const { code, map } = output.find((item): item is OutputChunk => item.type === 'chunk')!;
    const lines = code.split('\n');
    const line = lines.findIndex((text) => text.includes('misplaced'));

    const place = originalPositionFor(new TraceMap(JSON.stringify(map)), {
      line: line + 1,
      column: lines[line]!.indexOf('Error('),
    });

    expect(code).toContain('{"use strict";');
    expect(place).toMatchObject({ line: 1, column: source.indexOf('Error(') });
    expect(map?.sourcesContent).toContain(source);
  });

  /** Of a bundle built before, say, which an application cannot know the next one's by. */
  it('says what it says where that reads as what stood in for a directive', async () => {
    const { transform } = strictModulesPlugin() as unknown as {
      transform: { handler: (code: string) => { readonly code: string } };
    };
    const standIn = transform.handler('"use strict";').code.slice(0, -1);
    const said = JSON.stringify(standIn);
    const input = await write('entry.cjs', 'module.exports = require("./says.js");\n');
    await write('says.js', `"use strict";module.exports = ${said};\n`);
    const file = path.join(project, 'bundle.cjs');
    await using bundle = await rolldown({ cwd: project, input, plugins: [strictModulesPlugin()] });
    await bundle.write({ file, format: 'cjs' });

    expect(standIn).toMatch(/^[\w$]{10}\(\)$/u);
    expect(load(file)).toBe(standIn);
  });
});

/**
 * Dropping a plugin is silent: the bundle still builds, and what the plugin was there for shows up in
 * a customer's build or in a running Function. The last two are in this order: the first reads
 * whether a module is strict, which the second takes out of its text.
 */
describe('the plugins of a bundle', () => {
  it('are these for the app bundle, each in its place', () => {
    const plugins = appBundlePlugins(
      {
        patch: {
          projectDir: '/project',
          distDir: '/project/.next',
          chunks: [],
          instrumentation: undefined,
          wasm: [],
        },
        wasm: new WasmCollector(),
        sourceMaps: true,
        pageRuntime: [],
      },
      {
        patches: [],
        stubs: [],
        externals: new Map(),
        unresolved: new Map(),
        wasm: [],
        embedded: [],
        linked: new Set(),
      },
    );

    expect(plugins.map((plugin) => plugin.name)).toStrictEqual([
      'upwind-global-object',
      'upwind-database-pools',
      'upwind-mcp-server',
      'arkor-http2-wrapper',
      'arkor-page-runtime-react',
      'arkor-patches',
      'arkor-source-maps',
      'upwind-embedded-wasm',
      'upwind-package-paths',
      'upwind-bundled-loads',
      'arkor-const-export-setters',
      'arkor-stubs',
      'arkor-wasm-modules',
      'arkor-otel-chunks',
      'arkor-vendored-otel',
      'arkor-shared-runtime',
      'arkor-styled-jsx',
      'arkor-externals',
      'arkor-workers-modules',
      'arkor-linked-imports',
      'arkor-mangle-packages',
      'arkor-strict-modules',
    ]);
  });

  it('end with the one that takes the directive out, for the edge bundle too', () => {
    const { plugins } = edgeBundleOptions('/project', '/project/entry.cjs', () => {
      // Nothing is bundled here.
    });

    expect((plugins as { name: string }[]).at(-1)?.name).toBe('arkor-strict-modules');
  });
});
