import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterEach, describe, expect, it } from 'vitest';

import {
  auditFunction,
  type BundleDependencies,
  type FunctionDependencies,
} from '../src/dependencies.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { bundleLinkedExternals } from '../src/linked-externals.ts';

function bundle(externals: readonly string[]): BundleDependencies {
  return {
    buildOutput: [],
    packages: {},
    other: [],
    externals,
    stubs: [],
    patches: [],
    wasmModules: [],
    dynamicRequires: [],
    guardedRequires: [],
  };
}

function dependencies(
  app: readonly string[],
  options: { edge?: readonly string[]; linked?: readonly string[] } = {},
): FunctionDependencies {
  return {
    ...bundle(app),
    modules: [],
    size: { bytes: 0, gzipBytes: 0 },
    ...(options.edge !== undefined && { edge: bundle(options.edge) }),
    ...(options.linked !== undefined && { linked: bundle(options.linked) }),
  };
}

describe('linked ES module process import audit', () => {
  const directories: string[] = [];
  const runtimes: Miniflare[] = [];

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()));
    await Promise.all(
      directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it.each(['node:process', 'process'])(
    'allows %s imported by a linked ES module without extending app or edge bundles',
    (specifier) => {
      expect(() => {
        auditFunction('app', { app: '', linked: '' }, dependencies([], { linked: [specifier] }));
      }).not.toThrow();

      expect(() => {
        auditFunction('app', { app: '' }, dependencies([specifier]));
      }).toThrow(`${specifier} is imported but not known to be provided`);

      expect(() => {
        auditFunction('app', { app: '', edge: '' }, dependencies([], { edge: [specifier] }));
      }).toThrow(`${specifier} is imported but not known to be provided`);
    },
  );

  it.each(['node:process', 'process'])(
    'still refuses CommonJS require(%s) in linked ES modules',
    (specifier) => {
      expect(() => {
        auditFunction(
          'app',
          { app: '', linked: `const p = require('${specifier}');` },
          dependencies([], { linked: [specifier] }),
        );
      }).toThrow(`${specifier} is imported but not known to be provided`);
    },
  );

  it('still refuses other disallowed built-ins in linked ES modules', () => {
    expect(() => {
      auditFunction('app', { app: '', linked: '' }, dependencies([], { linked: ['node:v8'] }));
    }).toThrow('node:v8 is imported but not known to be provided');
  });

  it('loads a linked ES module importing node:process and process in workerd', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'adapter-linked-process-'));
    directories.push(dir);
    const pkg = path.join(dir, 'node_modules', 'proc-esm');
    await mkdir(pkg, { recursive: true });
    await writeFile(
      path.join(pkg, 'package.json'),
      JSON.stringify({ type: 'module', name: 'proc-esm', exports: './index.js' }),
    );
    await writeFile(
      path.join(pkg, 'index.js'),
      "import procDefault from 'node:process';\n" +
        "import { env } from 'node:process';\n" +
        "import bareProc from 'process';\n" +
        'export const sameAsGlobal = procDefault === globalThis.process;\n' +
        'export const bareSameAsGlobal = bareProc === globalThis.process;\n' +
        "export const hasEnv = typeof env === 'object' && env !== null;\n",
    );
    await mkdir(path.join(dir, '.next', 'node_modules'), { recursive: true });
    await mkdir(path.join(dir, '.next', 'server', 'chunks'), { recursive: true });
    const linkedId = 'proc-esm-0123456789abcdef';
    await symlink('../../node_modules/proc-esm', path.join(dir, '.next', 'node_modules', linkedId));

    const linked = await bundleLinkedExternals({
      projectDir: dir,
      files: [],
      distDir: path.join(dir, '.next'),
      workDir: path.join(dir, 'work'),
      kind: 'app',
      ids: [linkedId],
    });

    expect(linked).toBeDefined();
    expect(linked?.trace.externals).toContain('node:process');
    expect(linked?.trace.externals).toContain('process');

    expect(() => {
      auditFunction(
        'app',
        { app: '', linked: '' },
        dependencies([], { linked: linked?.trace.externals ?? [] }),
      );
    }).not.toThrow();

    const modules = await Promise.all(
      (linked?.modules ?? []).map(async (item) => {
        return {
          type: 'ESModule' as const,
          path: path.posix.join('/bundle', item.name),
          contents: await readFile(item.file, 'utf8'),
        };
      }),
    );
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'linked-process',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          {
            type: 'ESModule',
            path: '/bundle/entry.mjs',
            contents: `export default { async fetch() { const mod = await import('./${linkedId}'); return Response.json(mod); } };`,
          },
          ...modules,
        ],
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
      }),
    );
    runtimes.push(runtime);

    const response = await runtime.dispatchFetch('https://linked-process.test/', {
      signal: AbortSignal.timeout(5000),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toStrictEqual({
      sameAsGlobal: true,
      bareSameAsGlobal: true,
      hasEnv: true,
    });
  }, 20_000);
});
