import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { type OutputChunk, rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { auditFunction, functionDependencies } from '../src/dependencies.ts';
import { dynamicLoadsInChunk } from '../src/dynamic-loads.ts';
import { forbiddenInChunks } from '../src/forbidden-code.ts';
import { packageVmPlugin, vmNotice } from '../src/package-vm.ts';
import { externalsPlugin } from '../src/patches/rolldown.ts';

/** What `jsdom` does with `node:vm`: asks what a window is, and runs a page's scripts if told to. */
const DOCUMENTS = `const vm = require('vm');
exports.title = (html) => /<title>(.*)<\\/title>/.exec(html)[1];
exports.isContext = (window) => vm.isContext(window);
exports.run = (code) => vm.runInNewContext(code);
exports.compile = (code) => new vm.Script(code);`;

describe('a package that imports node:vm', () => {
  let directory: string;

  async function audited(entry: string) {
    const file = path.join(directory, 'entry.cjs');
    await writeFile(file, entry);
    const externals = new Set<string>();
    const importers = new Set<string>();
    await using build = await rolldown({
      input: file,
      platform: 'node',
      plugins: [
        packageVmPlugin((name) => importers.add(name)),
        externalsPlugin((specifier) => externals.add(specifier)),
      ],
    });
    const { output } = await build.write({ format: 'cjs', file: path.join(directory, 'out.cjs') });
    const chunk = output.find((item): item is OutputChunk => item.type === 'chunk');
    if (chunk === undefined) throw new Error('The fixture produced no chunk');
    const record = functionDependencies(
      directory,
      path.join(directory, '.next'),
      {
        inputs: [],
        externals: [...externals],
        patches: [],
        stubs: [],
        wasmModules: [],
        dynamicLoads: dynamicLoadsInChunk(chunk),
        forbidden: forbiddenInChunks([chunk]),
      },
      { modules: [], size: { bytes: chunk.code.length, gzipBytes: 0 } },
    );
    return {
      importers: [...importers],
      audit: () => {
        auditFunction('app', { app: chunk.code }, record);
      },
      load: (): unknown => createRequire(file)('./out.cjs'),
    };
  }

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-package-vm-'));
    directory = await realpath(temporary);
    for (const name of ['documents', 'next']) {
      await mkdir(path.join(directory, 'node_modules', name), { recursive: true });
      await writeFile(path.join(directory, 'node_modules', name, 'index.js'), DOCUMENTS);
    }
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('is built, does what needs none of it, and says why the rest fails', async () => {
    const { audit, importers, load } = await audited("module.exports = require('documents');\n");
    const documents = load() as Record<
      'compile' | 'isContext' | 'run' | 'title',
      (_: unknown) => unknown
    >;

    expect(audit).not.toThrow();
    expect(importers).toStrictEqual(['documents']);
    expect(documents.title('<title>Read</title>')).toBe('Read');
    expect(documents.isContext({})).toBe(false);
    expect(() => documents.run('1')).toThrow("node:vm's runInNewContext runs code from text");

    // Made as Node.js makes one, and not run: `happy-dom` makes one as it is loaded.
    const script = documents.compile('1') as { runInThisContext: () => unknown };

    expect(() => script.runInThisContext()).toThrow(
      "node:vm's Script.runInThisContext runs code from text",
    );
  });

  it.each([
    ['the application', "module.exports = require('node:vm');\n"],
    ['Next.js', "module.exports = require('next');\n"],
  ])('leaves what %s imports to the audit', async (_whose, entry) => {
    const { audit, importers } = await audited(entry);

    expect(audit).toThrow('a use of node:vm survived bundling');
    expect(importers).toStrictEqual([]);
  });

  it('is named by the build', () => {
    expect(vmNotice([])).toBeUndefined();
    expect(vmNotice(['jsdom', 'degenerator', 'jsdom'])).toContain(
      'degenerator, jsdom import node:vm, which runs code from text',
    );
    expect(vmNotice(['jsdom'])).toContain('jsdom imports node:vm');
  });
});
