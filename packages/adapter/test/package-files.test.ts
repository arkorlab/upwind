import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { type OutputChunk, rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { linkedModuleBanner } from '../src/linked-externals.ts';
import { carriedFiles, packageFiles } from '../src/package-files.ts';
import { packagePlacePlugin } from '../src/package-place.ts';

/**
 * A package that reads a file of its own finds it by where its code is, and an application finds one
 * under `node_modules`. In a Function the code is in a bundle and there is no `node_modules`, so the
 * file is carried under its package's name and the package's code is told that it is there.
 */

/** Packages as they are published, and what is installed around them. */
const PACKAGES: Readonly<Record<string, string>> = {
  // CommonJS, as `pdfkit` 0.17 and `svg-captcha` are.
  'metrics/package.json': '{"name":"metrics","version":"1.0.0"}',
  'metrics/index.js': `#!/usr/bin/env node
// Measures text.
'use strict';
const { readFileSync } = require('node:fs');
const path = require('node:path');
exports.isStrict = (function () { return this === undefined; })();
exports.read = () => readFileSync(path.join(__dirname, 'data', 'courier.afm'), 'utf8');
exports.filename = __filename;
exports.bound = (function (__dirname) { return __dirname; })('its own');
exports.worker = require.resolve ? require.resolve('./worker.js') : null;`,
  'metrics/worker.js': 'process.exit();',
  'metrics/data/courier.afm': 'the widths of Courier',
  'metrics/data/README.md': 'Where the widths are from.',
  'metrics/test/widths.afm': 'widths to test with',
  // An ES module with a \`require\` of its own making, as \`pdfkit\` 0.21 and \`css-tree\` have.
  'tables/package.json': '{"name":"tables","version":"1.0.0","type":"module"}',
  'tables/lib/index.js': `import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const words = require('words/words.json');
export const dirname = [__dirname, import.meta.dirname, import.meta.filename];
export const read = () => readFileSync(new URL('../tables.trie', import.meta.url), 'utf8');
export const table = () => require('./table.cjs').name;
export const said = () => words.join(' ');
export const optional = () => {
  try { return require('addon'); } catch { return 'does without'; }
};`,
  'tables/lib/table.cjs': "exports.name = 'a table of its own';",
  'tables/tables.trie': 'where a line may break',
  'words/package.json': '{"name":"words","version":"1.0.0"}',
  'words/words.json': '["read","by","another"]',
  'addon/package.json': '{"name":"addon","version":"1.0.0"}',
  'addon/index.js': "module.exports = 'code of another package';",
  // Nothing but files, which the application reads.
  '@typeface/inter/package.json': '{"name":"@typeface/inter","version":"1.0.0"}',
  '@typeface/inter/files/inter.woff': 'the shapes of Inter',
  // Traced, and read by nothing in the Function.
  'elsewhere/package.json': '{"name":"elsewhere","version":"1.0.0"}',
  'elsewhere/elsewhere.dat': 'read by nobody',
  // What runs where its whole directory is beside it.
  'native/package.json': '{"name":"native","version":"1.0.0"}',
  'native/build/native.node': 'machine code',
  'native/versions.dat': '1',
  'next/dist/server/next.dat': "Next.js's own",
};

const INSTALLED = Object.keys(PACKAGES).map((name) => `node_modules/${name}`);

const ENTRY = `import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as metrics from 'metrics';
import * as tables from 'tables/lib/index.js';
export const answer = () => ({
  metrics: [metrics.read(), metrics.filename, metrics.bound, metrics.isStrict, metrics.worker],
  tables: [tables.read(), tables.table(), tables.said(), tables.optional(), ...tables.dirname],
  typeface: readFileSync(path.join(process.cwd(), 'node_modules/@typeface/inter/files/inter.woff'), 'utf8'),
});`;

describe('the files packages read beside their code', () => {
  let projectDir: string;
  const runtimes: Miniflare[] = [];

  async function written(files: Readonly<Record<string, string>>, under: string): Promise<void> {
    for (const [name, contents] of Object.entries(files)) {
      const file = path.join(projectDir, under, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, contents);
    }
  }

  /** A trace that lists each of `names`, as the build's do: by a path that is not read, and the file. */
  function trace(names: readonly string[]): { readonly assets: Record<string, string> } {
    return {
      assets: Object.fromEntries(names.map((name) => [name, path.join(projectDir, name)])),
    };
  }

  async function bundled(files: ReturnType<typeof packageFiles>): Promise<OutputChunk> {
    const entry = path.join(projectDir, 'entry.mjs');
    await writeFile(entry, ENTRY);
    await using bundle = await rolldown({
      input: entry,
      platform: 'node',
      plugins: [packagePlacePlugin(files)],
    });
    // As a linked package's module is written, which says where it is itself where workerd does not.
    const banner = linkedModuleBanner('code.mjs');
    const { output } = await bundle.generate({ format: 'esm', banner });
    return output[0];
  }

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-package-files-'));
    projectDir = await realpath(temporary);
    await written(PACKAGES, 'node_modules');
  });

  afterEach(async () => {
    for (const runtime of runtimes.splice(0)) await runtime.dispose();
    await rm(projectDir, { recursive: true, force: true });
  });

  it('are found by the package and by the application, in the Function', async () => {
    const files = packageFiles([trace(INSTALLED)], projectDir);
    const chunk = await bundled(files);
    const carried = carriedFiles(files, [chunk]);
    const data = await Promise.all(
      carried.map(async ({ name, filePath }) => {
        const contents = new Uint8Array(await readFile(filePath));
        return { type: 'Data' as const, path: `/bundle/${name}`, contents };
      }),
    );
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'package-files',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          {
            type: 'ESModule',
            path: '/bundle/main.mjs',
            contents: `import { answer } from './code.mjs';
export default { fetch: () => { try { return Response.json(answer()); } catch (error) { return Response.json(error.message); } } };`,
          },
          { type: 'ESModule', path: '/bundle/code.mjs', contents: chunk.code },
          ...data,
        ],
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
      }),
    );
    runtimes.push(runtime);
    const response = await runtime.dispatchFetch('https://files.test/', {
      signal: AbortSignal.timeout(5000),
    });

    await expect(response.json()).resolves.toStrictEqual({
      metrics: [
        'the widths of Courier',
        '/bundle/node_modules/metrics/index.js',
        'its own',
        true,
        '/bundle/node_modules/metrics/worker.js',
      ],
      tables: [
        'where a line may break',
        'a table of its own',
        'read by another',
        'does without',
        '/bundle/node_modules/tables/lib',
        '/bundle/node_modules/tables/lib',
        '/bundle/node_modules/tables/lib/index.js',
      ],
      typeface: 'the shapes of Inter',
    });
    // The rest of what the trace lists: code, what describes a package, its tests, what the bundle has
    // read already, what is Next.js's or runs beside an addon, and what nothing here would read.
    expect(carried.map(({ name }) => name)).toStrictEqual([
      'node_modules/@typeface/inter/files/inter.woff',
      'node_modules/metrics/data/courier.afm',
      'node_modules/tables/tables.trie',
    ]);
  });

  it('leave a package that has none as it was, and every package where nothing is traced', async () => {
    const without = INSTALLED.filter((name) => !name.includes('/data/'));
    const plain = await bundled(packageFiles([], projectDir));
    const { code } = await bundled(packageFiles([trace(without)], projectDir));

    expect(plain.code).toContain('path.join(__dirname, "data", "courier.afm")');
    expect(plain.code).not.toContain('/bundle/node_modules');
    expect(code).toContain('path.join(__dirname, "data", "courier.afm")');
    expect(code).toContain('/bundle/node_modules/tables');
  });

  it('are kept apart for two versions of a package, the project finding its own by name', async () => {
    const own = 'node_modules/metrics/data/courier.afm';
    const nested = 'node_modules/@typeface/inter/node_modules/metrics/data/courier.afm';
    const alone = 'node_modules/@typeface/inter/node_modules/widths/widths.dat';
    await written({ [nested]: 'the widths of an older Courier', [alone]: '1' }, '.');
    const files = packageFiles([trace([nested, own, alone])], projectDir);
    const placeOf = (name: string): string | undefined =>
      files.placeOf(path.join(projectDir, name));

    expect([own, nested, alone].map((name) => placeOf(name))).toStrictEqual([
      '/bundle/node_modules/metrics/data/courier.afm',
      '/bundle/node_modules/.upwind/2/metrics/data/courier.afm',
      '/bundle/node_modules/widths/widths.dat',
    ]);
    expect(placeOf('node_modules/addon/index.js')).toBeUndefined();
  });

  it('are looked for on the disk once, however many routes list them', () => {
    const routes = Array.from({ length: 3 }, () => trace(INSTALLED));
    const once = packageFiles(routes.slice(0, 1), projectDir);
    const { packages } = packageFiles(routes, projectDir);

    expect(packages).toStrictEqual(once.packages);
    expect(packages.map(({ name }) => name)).toStrictEqual([
      '@typeface/inter',
      'elsewhere',
      'metrics',
      'tables',
      'words',
    ]);
  });
});
