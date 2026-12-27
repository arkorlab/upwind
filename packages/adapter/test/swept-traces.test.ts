import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { RouteCode } from '../src/collect.ts';
import type { BuiltFunction } from '../src/function.ts';
import { planSplit } from '../src/split.ts';
import { filesReadBy } from '../src/stray-declarations.ts';
import { reachedFiles } from '../src/swept-traces.ts';

/**
 * What is made of the trace Next.js writes for an output that imports a `.wasm`, which names every
 * file of every installed package. The installations here are laid out on disk as a package manager
 * lays them, since what a package requires is found there.
 */

const MIB = 1024 * 1024;
/** What Turbopack links a package it left out of the chunks under. */
const LINK = '.next/node_modules/pg-587764f78a6c7a9c';
const NEXT_COMMAND = 'node_modules/next/dist/bin/next';
/** What a trace names the files of one of `turbopackAdditionalRoots` under. */
const STORE = 'next_additional_roots/@store';

/** A project on disk, and all that was written into it as the trace of such an output lists it. */
interface Application {
  readonly project: string;
  readonly distDir: string;
  readonly trace: Record<string, string>;
}

/** Every directory a case made, removed once the case has run, however it ended. */
const roots: string[] = [];

async function place(app: Application, name: string): Promise<string> {
  const file = path.join(app.project, ...name.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  app.trace[name] = file;
  return file;
}

async function write(app: Application, name: string, contents = ''): Promise<string> {
  const file = await place(app, name);
  await writeFile(file, contents);
  return file;
}

async function link(app: Application, name: string, target: string): Promise<void> {
  const file = await place(app, name);
  await symlink(path.join(app.project, ...target.split('/')), file, 'dir');
}

/** A package at `at`, with its manifest, its code, and the files named. */
async function install(
  app: Application,
  at: string,
  manifest: Readonly<Record<string, unknown>> = {},
  files: readonly string[] = [],
): Promise<void> {
  await write(app, `${at}/package.json`, JSON.stringify({ version: '1.0.0', ...manifest }));
  await write(app, `${at}/index.js`);
  for (const file of files) await write(app, `${at}/${file}`);
}

async function directory(): Promise<Application> {
  const made = await mkdtemp(path.join(tmpdir(), 'swept-traces-'));
  const project = await realpath(made);
  roots.push(project);
  return { project, distDir: path.join(project, '.next'), trace: {} };
}

/** Next.js, as every application has it, and the build's own code for one route. */
async function application(): Promise<Application> {
  const app = await directory();
  await install(app, 'node_modules/next', {}, ['dist/bin/next']);
  await write(app, '.next/server/chunks/route.js');
  return app;
}

/** The packages whose code is among `files`, by the directory each is in. */
function packagesIn({ project }: Application, files: readonly string[]): string[] {
  return files
    .filter((file) => file.endsWith('index.js') && file.includes('node_modules'))
    .map((file) => path.relative(project, path.dirname(file)).split(path.sep).join('/'))
    .toSorted((a, b) => a.localeCompare(b, 'en'));
}

/** What an output with that trace reaches, whose chunks have a path into the packages of `named`. */
function reached(
  { project, distDir }: Application,
  assets: Readonly<Record<string, string>>,
  { wasm = [], named = [] }: { wasm?: readonly string[]; named?: readonly string[] } = {},
): Promise<readonly string[]> {
  const output = { assets, wasm, named: (name: string) => named.includes(name) };
  return reachedFiles(output, { projectDir: project, distDir }, new Map());
}

/** The names of the files a Function carries for the application to read, given what that includes. */
function carried(
  { project, distDir }: Application,
  assets: Record<string, string>,
  ...included: readonly string[]
): string[] {
  const config = { outputFileTracingIncludes: { '/docs': [...included] } };
  const { files } = filesReadBy([{ assets }], { projectDir: project, distDir, config });
  return files.map(({ name }) => name);
}

function codeOf({ project }: Application, name: string): string {
  return path.join(project, 'node_modules', name, 'index.js');
}

/** The application built as one Function: a MiB of Next.js, and 35 for each package. */
function builtWith(app: Application, packages: readonly string[]): BuiltFunction {
  const inputs = [
    { file: codeOf(app, 'next'), bytes: MIB },
    ...packages.map((name) => ({ file: codeOf(app, name), bytes: 35 * MIB })),
  ];
  const byteLength = inputs.reduce((total, { bytes }) => total + bytes, 0);
  const blob = { sha256: 'a'.repeat(64), byteLength, contentType: 'text/javascript' };
  return {
    spec: {
      mainModule: 'index.mjs',
      modules: [{ name: 'app.cjs', type: 'commonjs', blob }],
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

function route(id: string, assets: Record<string, string>): RouteCode {
  return {
    id,
    kind: 'app-route',
    module: undefined,
    edge: undefined,
    chunks: [],
    wasm: [],
    assets,
  };
}

describe('a trace that names all of node_modules', () => {
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it('reaches Next.js and the packages its chunks are linked to, and what each of those requires', async () => {
    const app = await application();
    await install(app, 'node_modules/next', { peerDependencies: { react: '19' } });
    await install(app, 'node_modules/react');
    await install(app, 'node_modules/pg', {
      dependencies: { 'pg-types': '2', '@pg/pool': '1' },
      optionalDependencies: { 'pg-cloudflare': '1', 'pg-native-that-is-not-here': '1' },
      peerDependencies: { 'pg-host': '1' },
    });
    await install(app, 'node_modules/pg/node_modules/pg-types');
    await install(app, 'node_modules/pg-types');
    await install(app, 'node_modules/@pg/pool');
    await install(app, 'node_modules/@pg/other');
    await install(app, 'node_modules/pg-cloudflare');
    await install(app, 'node_modules/pg-host');
    await install(app, 'node_modules/heavy');
    await write(app, 'node_modules/.prisma/client/index.js');
    await write(app, 'node_modules/with-no-manifest/index.js');
    await link(app, LINK, 'node_modules/pg');
    await link(app, '.next/node_modules/none-0123456789abcdef', 'node_modules/with-no-manifest');
    const files = await reached(app, app.trace);

    expect(packagesIn(app, files)).toStrictEqual([
      'node_modules/.prisma/client',
      'node_modules/@pg/pool',
      'node_modules/next',
      'node_modules/pg',
      'node_modules/pg-cloudflare',
      'node_modules/pg-host',
      'node_modules/pg/node_modules/pg-types',
      'node_modules/react',
      'node_modules/with-no-manifest',
    ]);
  });

  it('reaches the code and the WebAssembly of the build, and none of a package it does not', async () => {
    const app = await application();
    const theirs = await write(app, 'node_modules/heavy/engine.wasm');
    const own = await write(app, '.next/server/chunks/add.wasm');
    const files = await reached(app, app.trace, { wasm: [theirs, own] });

    expect(files).toContain(app.trace['.next/server/chunks/route.js']);
    expect(files).toContain(own);
    expect(files).not.toContain(theirs);
  });

  it('reaches one its chunks have a path into, for what they read there', async () => {
    const app = await application();
    await install(app, 'node_modules/words', {}, ['words.dat']);
    await install(app, 'node_modules/@large/words', {}, ['words.dat']);
    await install(app, 'node_modules/heavy', {}, ['heavy.dat']);
    const files = await reached(app, app.trace, { named: ['words', '@large/words'] });

    expect(packagesIn(app, files)).toStrictEqual([
      'node_modules/@large/words',
      'node_modules/next',
      'node_modules/words',
    ]);
    expect(files).toContain(app.trace['node_modules/words/words.dat']);
    expect(files).not.toContain(app.trace['node_modules/heavy/heavy.dat']);
  });

  it('reaches them through the links of a store that keeps every package apart', async () => {
    const app = await application();
    const pg = 'node_modules/.pnpm/pg@1.0.0/node_modules/pg';
    const types = 'node_modules/.pnpm/pg-types@2.0.0/node_modules/pg-types';
    const heavy = 'node_modules/.pnpm/heavy@1.0.0/node_modules/heavy';
    await install(app, pg, { dependencies: { 'pg-types': '2' } });
    await install(app, types);
    await install(app, heavy);
    await link(app, 'node_modules/.pnpm/pg@1.0.0/node_modules/pg-types', types);
    await link(app, 'node_modules/pg', pg);
    await link(app, 'node_modules/heavy', heavy);
    await link(app, LINK, pg);
    const files = await reached(app, app.trace);

    expect(packagesIn(app, files)).toStrictEqual([types, pg, 'node_modules/next']);
  });

  it('reaches one out of the project through its link, of which the trace has a copy that leads nowhere', async () => {
    const app = await application();
    const store = await directory();
    await install(store, 'node_modules/pg', { dependencies: { 'pg-types': '2' } });
    await install(store, 'node_modules/pg-types');
    await install(store, 'node_modules/heavy');
    await link(app, LINK, `../${path.basename(store.project)}/node_modules/pg`);
    // What Next.js hands an adapter for a link into one of `turbopackAdditionalRoots`: the link
    // written again, as the output has it where each file is at the name the trace gives it.
    app.trace[LINK] = path.join(app.distDir, 'adapter', 'synthetic_symlinks', '6c7ddb056aa2722a');
    const stored = Object.entries(store.trace);
    const files = await reached(app, {
      ...app.trace,
      ...Object.fromEntries(stored.map(([name, file]) => [`${STORE}/${name}`, file])),
    });

    expect(files).toContain(store.trace['node_modules/pg/index.js']);
    expect(files).toContain(store.trace['node_modules/pg-types/index.js']);
    expect(files).not.toContain(store.trace['node_modules/heavy/index.js']);
  });

  it('reaches them where the trace names its files from the repository the project is in', async () => {
    const repository = await application();
    await install(repository, 'node_modules/pg');
    await install(repository, 'node_modules/heavy');
    await link(repository, `apps/web/${LINK}`, 'node_modules/pg');
    const projectDir = path.join(repository.project, 'apps', 'web');
    const files = await reachedFiles(
      { assets: repository.trace, wasm: [], named: () => false },
      { projectDir, repoRoot: repository.project, distDir: path.join(projectDir, '.next') },
      new Map(),
    );

    expect(packagesIn(repository, files)).toStrictEqual(['node_modules/next', 'node_modules/pg']);
  });

  it('has a Function carry what the application reads of its own, and no declaration', async () => {
    const app = await application();
    await install(app, 'node_modules/zod', { name: 'zod' }, ['index.d.cts']);
    await install(app, 'node_modules/ai', { name: 'ai' }, ['index.d.mts']);
    await write(app, 'data/terms.txt');

    expect(carried(app, app.trace)).toStrictEqual(['data/terms.txt']);
  });

  it('has it carry each `.d.ts` the trace names, which is in none the project has not put it in', async () => {
    const app = await application();
    await install(app, 'node_modules/ai', { name: 'ai' }, ['index.d.mts', 'index.d.ts']);

    expect(carried(app, app.trace)).toStrictEqual(['node_modules/ai/index.d.ts']);
  });

  it.each([
    ['./node_modules/zod/**/*.d.mts', ['dist/index.d.mts', 'index.d.mts', 'package.json']],
    ['./node_modules/zod/dist/**/*.d.mts', ['dist/index.d.mts', 'package.json']],
  ])(
    'has it carry what %s includes of a package that is a link into a store, where its name is looked for',
    async (glob, files) => {
      const app = await application();
      for (const name of ['ai', 'zod']) {
        const stored = `node_modules/.pnpm/${name}@1.0.0/node_modules/${name}`;
        await install(app, stored, { name }, ['index.d.mts', 'dist/index.d.mts']);
        await link(app, `node_modules/${name}`, stored);
      }

      expect(carried(app, app.trace, glob)).toStrictEqual(
        files.map((file) => `node_modules/zod/${file}`),
      );
    },
  );

  it('leaves each package to the route that imports it where it is what every Function has', async () => {
    const app = await application();
    await install(app, 'node_modules/one');
    await install(app, 'node_modules/two');
    const { functions, account } = await planSplit({
      routes: [
        route('/_not-found', app.trace),
        route('/one', { one: codeOf(app, 'one') }),
        route('/two', { two: codeOf(app, 'two') }),
      ],
      shipped: [],
      staticDigests: new Set(),
      manifests: [],
      single: builtWith(app, ['one', 'two']),
      every: new Set(['/_not-found']),
      base: [],
      projectDir: app.project,
      distDir: app.distDir,
      budget: { maxBytes: 40 * MIB, maxCodeBytes: 40 * MIB },
    });

    expect(account.base).toStrictEqual({ bytes: MIB, codeBytes: MIB });
    expect(functions.map(({ ids, bytes }) => [ids, bytes])).toStrictEqual([
      [['/one'], 36 * MIB],
      [['/two'], 36 * MIB],
    ]);
  });
});

describe('a route whose trace is that, beside one whose trace is not', () => {
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it('is weighed with what of Next.js the other needs, for it may need that as well', async () => {
    const app = await application();
    // What draws an image, of which only a trace that is not of everything says whose it is.
    const image = await write(app, 'node_modules/next/dist/compiled/@vercel/og/index.edge.js');
    const single = builtWith(app, []);
    const { account } = await planSplit({
      routes: [route('/icon', { image }), route('/icon-and-wasm', app.trace)],
      shipped: [],
      staticDigests: new Set(),
      manifests: [],
      single: { ...single, inputs: [...single.inputs, { file: image, bytes: 2 * MIB }] },
      every: new Set(),
      base: [],
      projectDir: app.project,
      distDir: app.distDir,
      budget: { maxBytes: 40 * MIB, maxCodeBytes: 40 * MIB },
    });
    const needing = account.units.filter(({ items }) => items.includes(`c:${image}`));

    expect(needing.map(({ ids }) => ids)).toStrictEqual([['/icon'], ['/icon-and-wasm']]);
  });

  it('is weighed with the files of the packages its own chunks have a path into', async () => {
    const app = await application();
    const chunk = '.next/server/chunks/words.js';
    await write(app, chunk, 'require("fs").readFile("/ROOT/node_modules/words/words.dat")');
    for (const name of ['words', 'heavy']) {
      await install(app, `node_modules/${name}`, {}, [`${name}.dat`]);
    }
    const { spec, ...single } = builtWith(app, []);
    const packageFiles = ['words', 'heavy'].map((name) => {
      const file = `node_modules/${name}/${name}.dat`;
      return { name: file, filePath: path.join(app.project, file) };
    });
    const data = { sha256: 'd'.repeat(64), byteLength: 3 * MIB, contentType: 'text/plain' };
    const modules = [
      ...spec.modules,
      ...packageFiles.map(({ name }) => ({ name, type: 'data' as const, blob: data })),
    ];
    const others = Object.entries(app.trace).filter(([name]) => name !== chunk);
    const { account } = await planSplit({
      routes: [
        route('/heavy', { heavy: path.join(app.project, 'node_modules/heavy/heavy.dat') }),
        route('/wasm', Object.fromEntries(others)),
        route('/wasm-and-words', app.trace),
      ],
      shipped: [],
      staticDigests: new Set(),
      manifests: [],
      single: { ...single, spec: { ...spec, modules }, packageFiles },
      every: new Set(),
      base: [],
      projectDir: app.project,
      distDir: app.distDir,
      budget: { maxBytes: 40 * MIB, maxCodeBytes: 40 * MIB },
    });
    const read = account.units.map(({ ids, items }) => {
      const files = items.filter((item) => item.startsWith('f:'));
      return [...ids, ...files];
    });

    expect(read).toStrictEqual([
      ['/heavy', 'f:node_modules/heavy/heavy.dat'],
      ['/wasm'],
      ['/wasm-and-words', 'f:node_modules/words/words.dat'],
    ]);
  });

  it('has the declarations it brought into the one Function counted in every one of a plan', async () => {
    const app = await application();
    await install(app, 'node_modules/ai', { name: 'ai' }, ['index.d.mts']);
    const { spec, ...single } = builtWith(app, []);
    const declarations = { sha256: 'd'.repeat(64), byteLength: 3 * MIB, contentType: 'text/plain' };
    const modules = [
      ...spec.modules,
      { name: 'node_modules/ai/index.d.mts', type: 'data' as const, blob: declarations },
    ];
    const { account } = await planSplit({
      routes: [route('/docs', {}), route('/wasm', app.trace)],
      shipped: [],
      staticDigests: new Set(),
      manifests: [],
      single: { ...single, spec: { ...spec, modules } },
      every: new Set(),
      base: [],
      projectDir: app.project,
      distDir: app.distDir,
      budget: { maxBytes: 40 * MIB, maxCodeBytes: 40 * MIB },
    });

    // Whose code names a declaration, and so carries them all, is not known before it is built.
    expect(account.base).toStrictEqual({ bytes: 3 * MIB, codeBytes: 0 });
  });
});

describe('any other trace', () => {
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it('is taken at its word, for it names only what it was found to read', async () => {
    const app = await application();
    await install(app, 'node_modules/ai', { name: 'ai' }, ['index.d.mts']);
    const assets = Object.fromEntries(
      Object.entries(app.trace).filter(([name]) => name !== NEXT_COMMAND),
    );
    const files = await reached(app, assets);

    expect(app.trace).toHaveProperty([NEXT_COMMAND]);
    expect(files).toStrictEqual(Object.values(assets));
  });
});
