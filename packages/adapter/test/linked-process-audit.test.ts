import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterEach, assert, describe, expect, it } from 'vitest';

import {
  auditFunction,
  bundleDependencies,
  type BundleDependencies,
  type FunctionDependencies,
} from '../src/dependencies.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import {
  bundleLinkedExternals,
  type LinkedExternals,
  linkedModuleName,
} from '../src/linked-externals.ts';
import { WasmCollector } from '../src/wasm.ts';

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

async function linkedPackage(
  dir: string,
  packageName: string,
  linkedId: string,
  files: Readonly<Record<string, string>>,
): Promise<{
  readonly distDir: string;
  readonly linked: NonNullable<Awaited<ReturnType<typeof bundleLinkedExternals>>>;
}> {
  const pkg = path.join(dir, 'node_modules', packageName);
  await mkdir(pkg, { recursive: true });
  await writeFile(
    path.join(pkg, 'package.json'),
    JSON.stringify({ type: 'module', name: packageName, exports: './index.js' }),
  );
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(pkg, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
  }

  const distDir = path.join(dir, '.next');
  await mkdir(path.join(distDir, 'node_modules'), { recursive: true });
  await mkdir(path.join(distDir, 'server', 'chunks'), { recursive: true });
  await symlink(`../../node_modules/${packageName}`, path.join(distDir, 'node_modules', linkedId));

  const linked = await bundleLinkedExternals({
    projectDir: dir,
    files: [],
    distDir,
    workDir: path.join(dir, 'work'),
    kind: 'app',
    ids: [linkedId],
    wasm: new WasmCollector(),
  });
  if (linked === undefined) {
    throw new Error('expected linked modules');
  }
  return { distDir, linked };
}

async function auditLinked(dir: string, distDir: string, linked: LinkedExternals): Promise<string> {
  const sources = await Promise.all(linked.modules.map((module) => readFile(module.file, 'utf8')));
  const source = sources.join('\n');
  const functionDependencies: FunctionDependencies = {
    ...bundle([]),
    modules: [],
    size: { bytes: 0, gzipBytes: 0 },
    linked: bundleDependencies(dir, distDir, linked.trace),
  };
  auditFunction('app', { app: '', linked: source }, functionDependencies);
  return source;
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

  /** What the carried module `linkedId` exports in workerd, on the Function's date and flags. */
  async function exportedInWorkerd(linked: LinkedExternals, linkedId: string): Promise<unknown> {
    const modules = await Promise.all(
      linked.modules.map(async (item) => {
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
            contents: `export default { async fetch() { const mod = await import('./${linkedModuleName(linkedId)}'); return Response.json(mod); } };`,
          },
          ...modules,
        ],
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
      }),
    );
    runtimes.push(runtime);
    await runtime.ready;
    const response = await runtime.dispatchFetch('https://linked-process.test/', {
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    const value: unknown = await response.json();
    return value;
  }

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

  it('still refuses other disallowed built-ins in linked ES modules', () => {
    expect(() => {
      auditFunction('app', { app: '', linked: '' }, dependencies([], { linked: ['node:repl'] }));
    }).toThrow('node:repl is imported but not known to be provided');
  });

  it('loads linked ESM imports of CJS dependencies requiring process in workerd', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'adapter-linked-process-'));
    directories.push(dir);
    const linkedId = 'proc-esm-0123456789abcdef';
    const { distDir, linked } = await linkedPackage(dir, 'proc-esm', linkedId, {
      'index.js':
        "import proc from './process.cjs';\n" +
        "import nodeProc from './node-process.cjs';\n" +
        'export const processIsGlobal = proc === globalThis.process;\n' +
        'export const nodeProcessIsGlobal = nodeProc === globalThis.process;\n' +
        "export const hasEnv = typeof proc.env === 'object' && proc.env !== null;\n",
      'process.cjs': "module.exports = require('process');\n",
      'node-process.cjs': "module.exports = require('node:process');\n",
    });

    expect(linked.trace.externals).toContain('process');
    expect(linked.trace.externals).toContain('node:process');

    await auditLinked(dir, distDir, linked);

    await expect(exportedInWorkerd(linked, linkedId)).resolves.toStrictEqual({
      processIsGlobal: true,
      nodeProcessIsGlobal: true,
      hasEnv: true,
    });
  }, 20_000);

  it('loads direct ES-module imports of process by a linked ES module in workerd', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'adapter-linked-process-import-'));
    directories.push(dir);
    const linkedId = 'proc-import-0123456789abcdef';
    const { distDir, linked } = await linkedPackage(dir, 'proc-import', linkedId, {
      'index.js':
        "import process from 'node:process';\n" +
        "import { env } from 'node:process';\n" +
        "import bareProcess from 'process';\n" +
        'export const nodeProcessIsGlobal = process === globalThis.process;\n' +
        'export const processIsGlobal = bareProcess === globalThis.process;\n' +
        'export const envIsGlobal = env === globalThis.process.env;\n',
    });

    expect(linked.trace.externals).toContain('node:process');
    expect(linked.trace.externals).toContain('process');

    const source = await auditLinked(dir, distDir, linked);

    expect(source).not.toContain('require');

    await expect(exportedInWorkerd(linked, linkedId)).resolves.toStrictEqual({
      nodeProcessIsGlobal: true,
      processIsGlobal: true,
      envIsGlobal: true,
    });
  }, 20_000);

  it("allows a process ESM import beside a string literal containing require('process')", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'adapter-linked-process-literal-'));
    directories.push(dir);
    const linkedId = 'proc-literal-0123456789abcdef';
    const { distDir, linked } = await linkedPackage(dir, 'proc-literal', linkedId, {
      'index.js':
        "import proc from 'process';\n" +
        'export const isGlobal = proc === globalThis.process;\n' +
        `export const note = "require('process')";\n`,
    });

    expect(linked.trace.externals).toContain('process');

    const source = await auditLinked(dir, distDir, linked);

    expect(source).toContain("require('process')");
  });
});
