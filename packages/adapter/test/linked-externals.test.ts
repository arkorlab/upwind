import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import type { InputOptions } from 'rolldown';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import { auditModuleNames } from '../src/dependencies.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import {
  bundleLinkedExternals,
  linkedImportsIn,
  linkedImportsPlugin,
  linkedModuleBanner,
  linkedModuleName,
} from '../src/linked-externals.ts';
import { WasmCollector } from '../src/wasm.ts';

/** The files that packages were bundled from, since this was last emptied. */
const read = vi.hoisted((): string[] => []);

vi.mock(import('rolldown'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    rolldown: (options: InputOptions) => {
      const watch = {
        name: 'watch',
        transform(_code: string, id: string) {
          if (path.isAbsolute(id)) read.push(path.basename(id));
          return null;
        },
      };
      return original.rolldown({ ...options, plugins: [options.plugins, watch] });
    },
  };
});

const byName = (names: readonly string[] = []) => names.toSorted((a, b) => a.localeCompare(b));

const IDS = ['@scope/linked-one-1111111111111111', '@scope/linked-two-2222222222222222'];
const roots: string[] = [];
const runtimes: Miniflare[] = [];

async function disposed(): Promise<void> {
  for (const runtime of runtimes.splice(0)) await runtime.dispose();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
}

/** The modules a project under `root` carries for the names `ids`, each read back. */
async function carried(root: string, ids: readonly string[]) {
  const result = await bundleLinkedExternals({
    projectDir: root,
    files: [],
    distDir: path.join(root, '.next'),
    workDir: root,
    kind: 'app',
    ids,
    wasm: new WasmCollector(),
  });
  assert.ok(result !== undefined);
  const files = await Promise.all(
    result.modules.map(async (module) => {
      const contents = await readFile(module.file, 'utf8');
      return { ...module, contents };
    }),
  );
  return files;
}

async function emitted() {
  const root = await mkdtemp(path.join(tmpdir(), 'upwind-linked-urls-'));
  roots.push(root);
  const distDir = path.join(root, '.next');
  const modules = path.join(distDir, 'node_modules');
  await mkdir(path.join(distDir, 'server', 'chunks'), { recursive: true });
  await mkdir(modules, { recursive: true });
  await writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  await writeFile(
    path.join(modules, 'shared.mjs'),
    "import value from './value.cjs'; export const { marker, filename, dirname, bound } = value; export const url = import.meta.url;",
  );
  await writeFile(
    path.join(modules, 'value.cjs'),
    `const { basename } = require('node:path');
function localPaths(__filename, __dirname) { return { filename: __filename, dirname: __dirname }; }
module.exports = { marker: basename('/linked/日本語 😀'), filename: __filename, dirname: __dirname, bound: localPaths('local-file', 'local-dir') };`,
  );
  for (const id of IDS) {
    const directory = path.join(modules, id);
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(directory, 'package.json'),
      JSON.stringify({ name: id, type: 'module', exports: './index.js' }),
    );
    await writeFile(
      path.join(directory, 'index.js'),
      "export { marker, filename, dirname, bound, url as sharedUrl } from '../../shared.mjs'; export const url = import.meta.url;",
    );
  }
  return carried(root, IDS);
}

type Emitted = Awaited<ReturnType<typeof carried>>;

/** What `fetch` answers, run as the body of a Worker's handler beside the carried modules. */
async function served(
  files: Emitted,
  withFallback: boolean,
  fetch: string,
  others: readonly { type: 'Text'; path: string; contents: string }[] = [],
): Promise<unknown> {
  const source = `export default {
    async fetch() {
      try {
        ${fetch}
      } catch (error) {
        return Response.json({ error: error?.code });
      }
    }
  };`;
  const modules = files.map((file) => {
    const banner = linkedModuleBanner(file.name);
    assert.ok(file.contents.includes(banner));
    return {
      type: 'ESModule' as const,
      path: path.posix.join('/bundle', file.name),
      contents: withFallback ? file.contents : file.contents.replace(banner, ''),
    };
  });
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      name: 'linked-urls',
      compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
      compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
      modulesRoot: '/bundle',
      modules: [
        { type: 'ESModule', path: '/bundle/test.mjs', contents: source },
        ...modules,
        ...others,
      ],
      cf: false,
      telemetry: { enabled: false },
      log: new Log(LogLevel.NONE),
      outboundService() {
        throw new Error('Linked module tests cannot use outbound network');
      },
    }),
  );
  runtimes.push(runtime);
  await runtime.ready;
  const response = await runtime.dispatchFetch('https://linked.test/', {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  const value: unknown = await response.json();
  return value;
}

/** The specifier a Worker's main module imports the carried module `name` by. */
function specifierOf(name: string | undefined): string {
  return JSON.stringify(`./${String(name)}`);
}

async function inWorker(files: Emitted, withFallback: boolean): Promise<unknown> {
  const [first, second] = IDS.map((id) => specifierOf(linkedModuleName(id)));
  return served(
    files,
    withFallback,
    `const first = await import(${String(first)});
    const second = await import(${String(second)});
    return Response.json([first, second]);`,
  );
}

/** What the modules of `emitted` say of themselves: where the packages are installed, in the Function. */
function saidBy(id: string): Readonly<Record<string, unknown>> {
  const packages = '/bundle/.next/node_modules';
  return {
    marker: '日本語 😀',
    filename: `${packages}/value.cjs`,
    dirname: packages,
    bound: { filename: 'local-file', dirname: 'local-dir' },
    sharedUrl: `file://${packages}/shared.mjs`,
    url: `file://${packages}/${id}/index.js`,
  };
}

describe('linked external module URLs', () => {
  afterEach(disposed);

  it('loads scoped entries and their shared require helper under the legacy Worker registry', async () => {
    const files = await emitted();
    const shared = files.filter((file) => file.name.startsWith('__linked/'));

    expect(shared).toHaveLength(1);

    const sharedFile = shared[0];
    assert.ok(sharedFile !== undefined);

    expect(sharedFile.contents).toContain('createRequire(import.meta.url)');
    expect(Buffer.byteLength(sharedFile.contents)).toBe(sharedFile.contents.length);

    await expect(inWorker(files, false)).resolves.toStrictEqual({ error: 'ERR_INVALID_ARG_VALUE' });

    await expect(inWorker(files, true)).resolves.toStrictEqual(IDS.map((id) => saidBy(id)));
  }, 20_000);

  it('says the same of its modules where the registry supplies URLs of its own', async () => {
    const files = await emitted();
    // Each module at the path its name makes, as such a registry holds them.
    const named = await mkdtemp(path.join(tmpdir(), 'upwind-linked-named-'));
    roots.push(named);
    await writeFile(path.join(named, 'package.json'), '{"type":"module"}');
    for (const file of files) {
      const target = path.join(named, file.name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.contents);
    }
    const [id = ''] = IDS;
    const first = path.join(named, linkedModuleName(id));
    const loaded = (await import(pathToFileURL(first).href)) as Record<string, unknown>;

    expect({ ...loaded }).toStrictEqual(saidBy(id));
  });

  it.each([
    [
      '@scope/pkg-0123456789abcdef/a "#?%.js',
      'file:///bundle/@scope/pkg-0123456789abcdef/a%20%22%23%3F%25.js',
      '/bundle/@scope/pkg-0123456789abcdef',
    ],
    [
      '__linked/line\n<script>.js',
      'file:///bundle/__linked/line%0A%3Cscript%3E.js',
      '/bundle/__linked',
    ],
  ])(
    'encodes the final virtual filename %s without introducing source syntax',
    (name, expected, dirname) => {
      const state = { meta: {} };
      // eslint-disable-next-line sonarjs/code-eval -- only the adapter-generated banner runs with a fixed metadata object.
      runInNewContext(linkedModuleBanner(name).replaceAll('import.meta', 'meta'), state);

      expect(state.meta).toStrictEqual({ url: expected, filename: `/bundle/${name}`, dirname });
    },
  );
});

/** A package a chunk imports whole and by a subpath, as `shiki` and `shiki/core` are imported. */
const WHOLE = 'subpath-package-3333333333333333';

async function wholeAndSubpath(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'upwind-linked-subpath-'));
  roots.push(root);
  const directory = path.join(root, '.next', 'node_modules', WHOLE);
  await mkdir(path.join(root, '.next', 'server', 'chunks'), { recursive: true });
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, 'package.json'),
    JSON.stringify({
      name: 'subpath-package',
      type: 'module',
      exports: { '.': './index.js', './core': './core.js' },
    }),
  );
  await writeFile(path.join(directory, 'core.js'), "export const state = { from: 'core' };");
  await writeFile(
    path.join(directory, 'index.js'),
    "export { state } from './core.js'; export const whole = true;",
  );
  return root;
}

describe('a package imported whole and by a subpath', () => {
  afterEach(disposed);

  it('is carried under the link, the whole package beside the subpath', async () => {
    const ids = [WHOLE, `${WHOLE}/core`];
    const files = await carried(await wholeAndSubpath(), ids);
    const names = ids.map((id) => linkedModuleName(id));

    expect(names).toStrictEqual([`${WHOLE}/index.mjs`, `${WHOLE}/core`]);
    expect(files.map((file) => file.name).toSorted((a, b) => a.localeCompare(b))).toStrictEqual(
      names.toSorted((a, b) => a.localeCompare(b)),
    );
    // Each name loads, and the two share the one instance of the module they both hold.
    await expect(
      served(
        files,
        true,
        `const whole = await import(${specifierOf(names[0])});
        const core = await import(${specifierOf(names[1])});
        return Response.json({ whole: whole.whole, state: core.state, shared: whole.state === core.state });`,
      ),
    ).resolves.toStrictEqual({ whole: true, state: { from: 'core' }, shared: true });
  }, 20_000);

  it('is carried beside a deeper subpath of its own, which only a final Function is refused for', async () => {
    const root = await wholeAndSubpath();
    const directory = path.join(root, '.next', 'node_modules', WHOLE);
    await writeFile(
      path.join(directory, 'package.json'),
      JSON.stringify({
        name: 'subpath-package',
        type: 'module',
        exports: { './core': './core.js', './core/deep': './deep.js' },
      }),
    );
    await writeFile(path.join(directory, 'deep.js'), 'export const deep = true;');

    const files = await carried(root, [`${WHOLE}/core`, `${WHOLE}/core/deep`]);

    // A layout may still put the two in Functions of their own; one that carries both is refused.
    expect(() => {
      auditModuleNames('app', files, true);
    }).not.toThrow();
    expect(() => {
      auditModuleNames('app', files);
    }).toThrow(`a module named ${WHOLE}/core and another under it, ${WHOLE}/core/deep`);
  });

  it('refuses a package imported whole and by its own `index.mjs`, which would be one module', async () => {
    const root = await wholeAndSubpath();
    const directory = path.join(root, '.next', 'node_modules', WHOLE);
    await writeFile(
      path.join(directory, 'package.json'),
      JSON.stringify({
        name: 'subpath-package',
        type: 'module',
        exports: { '.': './index.js', './index.mjs': './core.js' },
      }),
    );

    await expect(carried(root, [WHOLE, `${WHOLE}/index.mjs`])).rejects.toThrow(
      `would carry ${WHOLE} and ${WHOLE}/index.mjs as one module, ${WHOLE}/index.mjs`,
    );
  });

  it('leaves the Function’s own files readable under `/bundle`', async () => {
    const files = await carried(await wholeAndSubpath(), [WHOLE, `${WHOLE}/core`]);

    // workerd mounts every module under `/bundle` as a file system; one module named as another's
    // directory made it answer every read there with an internal error.
    await expect(
      served(
        files,
        true,
        `const { readFileSync } = await import('node:fs');
        return Response.json({ read: readFileSync('/bundle/runtime.json', 'utf8') });`,
        [{ type: 'Text', path: '/bundle/runtime.json', contents: '{"routes":[]}' }],
      ),
    ).resolves.toStrictEqual({ read: '{"routes":[]}' });
  }, 20_000);
});

/**
 * A package the build leaves to the runtime as an ES module, as `esm-externals` has one: linked
 * under `.next/node_modules` by its name and a hash, with an `import` export the runtime loads and
 * a `require` one it must not, and awaiting at its top level.
 */

const LINKED = 'esm-package2-f0c287beaea44dce';
const ID = `${LINKED}/entry`;

describe('a package the build links for the runtime to import', () => {
  const directories: string[] = [];

  afterEach(async () => {
    await Promise.all(
      directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  async function project(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'adapter-linked-'));
    directories.push(dir);
    const pkg = path.join(dir, 'node_modules', 'esm-package2');
    await mkdir(pkg, { recursive: true });
    await writeFile(
      path.join(pkg, 'package.json'),
      JSON.stringify({
        type: 'module',
        name: 'esm-package',
        exports: { './entry': { import: './correct.js', require: './wrong.cjs' } },
      }),
    );
    await writeFile(
      path.join(pkg, 'correct.js'),
      "import { sep } from 'node:path';\nexport const separator = sep;\nawait 1;\n" +
        "if (Math.random() < 0) import('fail');\nexport default 'World';\n",
    );
    await writeFile(path.join(pkg, 'wrong.cjs'), "module.exports = 'Wrong';\n");
    await mkdir(path.join(dir, '.next', 'node_modules'), { recursive: true });
    await mkdir(path.join(dir, '.next', 'server', 'chunks'), { recursive: true });
    await symlink(
      '../../node_modules/esm-package2',
      path.join(dir, '.next', 'node_modules', LINKED),
    );
    return dir;
  }

  it('is carried as an ES module under the name the chunk imports it by', async () => {
    const dir = await project();
    const linked = await bundleLinkedExternals({
      projectDir: dir,
      files: [],
      distDir: path.join(dir, '.next'),
      workDir: path.join(dir, 'work'),
      kind: 'app',
      ids: [ID, 'unlinked-0123456789abcdef/entry'],
      wasm: new WasmCollector(),
    });

    expect(linked?.modules.map((module) => module.name)).toStrictEqual([ID]);

    const source = await readFile(linked?.modules[0]?.file ?? '', 'utf8');

    // The `import` export, and its top-level await, which a CommonJS bundle could not carry.
    expect(source).toContain('await 1');
    expect(source).toContain('World');
    expect(source).not.toContain('Wrong');
    expect(linked?.trace.externals).toContain('node:path');
    // A module nobody installed, imported where no request reaches: left to fail as under Node.js.
    expect(linked?.trace.externals).not.toContain('fail');
    expect(linked?.trace.unresolved).toStrictEqual(['fail']);
  });

  it('loads nothing by a parameter of its own called `require`', async () => {
    const dir = await project();
    // As `postgres` 4.3 is written: the word names a list, and what is called on it splits it.
    await writeFile(
      path.join(dir, 'node_modules', 'esm-package2', 'correct.js'),
      `function refuse(require, method) {
  const list = require.split(',');
  return list.includes('!' + method) || !list.includes(method);
}
export function Auth({ method, require = null, load }) {
  return () => (require && refuse(require, method) ? load(require) : import(method));
}
`,
    );
    const linked = await bundleLinkedExternals({
      projectDir: dir,
      files: [],
      distDir: path.join(dir, '.next'),
      workDir: path.join(dir, 'work'),
      kind: 'app',
      ids: [ID],
      wasm: new WasmCollector(),
    });

    // The one load it makes is still told.
    expect(linked?.trace.dynamicLoads.map((load) => load.text)).toStrictEqual(['import(method)']);
  });

  it('says whether it names a declaration file, for the Function to carry them', async () => {
    const dir = await project();
    const linked = async () => {
      return bundleLinkedExternals({
        projectDir: dir,
        files: [],
        distDir: path.join(dir, '.next'),
        workDir: path.join(dir, 'work'),
        kind: 'app',
        ids: [ID],
        wasm: new WasmCollector(),
      });
    };

    await expect(linked()).resolves.toHaveProperty('namesDeclarations', false);

    await writeFile(
      path.join(dir, 'node_modules', 'esm-package2', 'correct.js'),
      "export const isDeclaration = (name) => name.endsWith('.d.mts');\n",
    );

    await expect(linked()).resolves.toHaveProperty('namesDeclarations', true);
  });

  /** Rolldown writes `createRequire` by its own name, whatever the module imports it as. */
  it('loads by a `require` it makes with `createRequire`, imported under another name', async () => {
    const dir = await project();
    await writeFile(
      path.join(dir, 'node_modules', 'esm-package2', 'correct.js'),
      `import { createRequire as make } from 'node:module';
export function load(file, name) {
  const require = make(file);
  return [require.resolve(name), require(name)];
}
`,
    );
    const linked = await bundleLinkedExternals({
      projectDir: dir,
      files: [],
      distDir: path.join(dir, '.next'),
      workDir: path.join(dir, 'work'),
      kind: 'app',
      ids: [ID],
      wasm: new WasmCollector(),
    });

    expect(linked?.trace.dynamicLoads.map((load) => load.text)).toStrictEqual([
      'const require = createRequire(file);',
      'require.resolve(name)',
      'require(name)',
    ]);
  });

  describe('that an earlier build bundled', () => {
    const PACKAGE = 'node_modules/esm-package2';
    const TYPESCRIPT = 'node_modules/typescript/lib';
    let dir: string;

    beforeEach(async () => {
      const temporary = await project();
      dir = await realpath(temporary);
      read.length = 0;
    });

    type Given = Partial<Parameters<typeof bundleLinkedExternals>[0]>;

    /**
     * What a build of the project carries of it, and the files it read to bundle that. What the bundler
     * comes by as it reads modules side by side is in no set order, and here in that of its names.
     */
    async function build(given?: Given) {
      read.length = 0;
      const wasm = new WasmCollector();
      const linked = await bundleLinkedExternals({
        projectDir: dir,
        files: [],
        distDir: path.join(dir, '.next'),
        workDir: path.join(dir, 'work'),
        kind: 'app',
        ids: [ID],
        wasm,
        ...given,
      });
      assert.ok(linked !== undefined);
      const { native, trace, ...rest } = linked;
      const code: string[] = [];
      for (const { file } of rest.modules) code.push(await readFile(file, 'utf8'));
      return {
        ...rest,
        trace: {
          ...trace,
          externals: byName(trace.externals),
          unresolved: byName(trace.unresolved),
        },
        native: native.packages,
        code,
        wasm: wasm.modules,
        read: byName(read),
      };
    }

    async function buildFromNothing(given?: Given) {
      await rm(path.join(dir, '.next/cache'), { recursive: true });
      return build(given);
    }

    async function written(files: Readonly<Record<string, string>>): Promise<void> {
      for (const [name, text] of Object.entries(files)) {
        const file = path.join(dir, name);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, text);
      }
    }

    /** What a build is given where an entry traces a native addon, which is all that is said of it. */
    function tracing(): Given {
      return {
        traces: [{ id: '/open', assets: { addon: path.join(dir, PACKAGE, 'addon.node') } }],
      };
    }

    it('is not bundled again', async () => {
      const first = await build();
      const second = await build();

      expect(first.read).toStrictEqual(['correct.js']);
      expect(second).toStrictEqual({ ...first, read: [] });
    });

    it('has the WebAssembly that is in its code carried again', async () => {
      const module = "Buffer.from('AGFzbQEAAAAFAwEAAQcFAQFtAgA=', 'base64')";
      await written({
        [`${PACKAGE}/correct.js`]: `export default new WebAssembly.Module(${module});`,
      });
      const first = await build();
      const second = await build();

      expect(first.wasm).toHaveLength(1);
      expect(second).toStrictEqual({ ...first, read: [] });
    });

    it('is that of another checkout of the project, which has another path', async () => {
      await build();
      const before = dir;
      dir = path.join(before, 'elsewhere/checkout');
      for (const name of ['.next', 'node_modules']) {
        const to = path.join(dir, name);
        await cp(path.join(before, name), to, { recursive: true, verbatimSymlinks: true });
      }
      const moved = await build();
      const fromNothing = await buildFromNothing();

      expect(moved.read).toStrictEqual([]);
      expect(moved).toStrictEqual({ ...fromNothing, read: [] });
    });

    it.each<{ what: string; change: () => Promise<unknown>; says: string }>([
      {
        what: 'a file of it has changed',
        change: async () => written({ [`${PACKAGE}/correct.js`]: "export default 'Moon';" }),
        says: 'Moon',
      },
      {
        what: 'it says that another file is the one to import',
        change: async () => {
          const exports = { './entry': './wrong.cjs' };
          await written({ [`${PACKAGE}/package.json`]: JSON.stringify({ exports }) });
        },
        says: 'Wrong',
      },
      {
        what: 'its link leads to another version of it',
        change: async () => {
          const other = 'node_modules/esm-package3';
          await cp(path.join(dir, PACKAGE), path.join(dir, other), { recursive: true });
          await written({ [`${other}/correct.js`]: "export default 'Moon';" });
          const link = path.join(dir, '.next/node_modules', LINKED);
          await rm(link);
          await symlink(`../../${other}`, link);
        },
        says: 'Moon',
      },
      {
        what: 'a package that it asks for in vain has been installed',
        change: async () => written({ 'node_modules/fail/index.js': "globalThis.word = 'found';" }),
        says: 'found',
      },
    ])('is bundled again where $what', async ({ change, says }) => {
      await build();
      await change();
      const built = await build();
      const again = await build();
      const fromNothing = await buildFromNothing();

      expect(built.code.join('\n')).toContain(says);
      expect(built).toStrictEqual(fromNothing);
      expect(again).toStrictEqual({ ...built, read: [] });
    });

    it.each<{ what: string; given: () => Given }>([
      {
        what: 'another module of it is imported as well',
        given: () => ({ ids: [ID, `${LINKED}/other`] }),
      },
      {
        what: 'the project that has it is another directory',
        given: () => ({ projectDir: path.join(dir, 'app') }),
      },
      {
        what: 'the Function holds the library of a TypeScript that is in it',
        given: () => {
          const name = 'packages/app/node_modules/typescript/lib/lib.d.ts';
          return { files: [{ filePath: path.join(dir, TYPESCRIPT, 'lib.d.ts'), name }] };
        },
      },
      { what: 'a native addon is traced, for its modules to be looked at for one', given: tracing },
    ])('is bundled again where $what', async ({ given }) => {
      const manifest = { type: 'module', exports: { './*': './*.js' } };
      await written({
        [`${PACKAGE}/package.json`]: JSON.stringify(manifest),
        [`${PACKAGE}/entry.js`]: [
          "export { place } from 'typescript/lib/place.js';",
          'export const own = import.meta.dirname;',
          'export const open = (file) => process.dlopen({ exports: {} }, file);',
        ].join('\n'),
        [`${PACKAGE}/other.js`]: "export default 'other';",
        [`${TYPESCRIPT}/place.js`]: 'exports.place = __dirname;',
        [`${TYPESCRIPT}/lib.d.ts`]: '',
      });
      const first = await build();
      const built = await build(given());
      const fromNothing = await buildFromNothing(given());

      expect(built).toStrictEqual(fromNothing);
      expect(built).not.toStrictEqual(first);
    });

    it('is bundled in every build where it needs a native addon', async () => {
      // As napi-rs writes the loader of a package, which needs one whatever is traced.
      const loader =
        "export const load = () => { throw new Error('Failed to load native binding'); };";
      await written({ [`${PACKAGE}/correct.js`]: loader });
      const first = await build();
      const second = await build();

      expect(first.native).toHaveLength(1);
      expect(second).toStrictEqual(first);
    });

    it('is bundled in every build where it was looked at for a native addon that it never loads', async () => {
      const module = 'if (false) process.dlopen({ exports: {} }, "addon.node"); export default 1;';
      await written({ [`${PACKAGE}/correct.js`]: module });
      const first = await build(tracing());
      const second = await build(tracing());

      expect(first.native).toStrictEqual([]);
      expect(second).toStrictEqual(first);
    });

    it('is bundled in every build where it looks for its modules on disk', async () => {
      await written({
        [`${PACKAGE}/words/hello.js`]: "module.exports = 'hello';",
        [`${PACKAGE}/correct.js`]:
          "export const word = (name) => require('./words/' + name + '.js');",
      });
      const first = await build();
      const second = await build();
      await written({ [`${PACKAGE}/words/bye.js`]: "module.exports = 'bye';" });
      const third = await build();

      expect(second).toStrictEqual(first);
      expect(second.read).toContain('hello.js');
      expect(third.read).toContain('bye.js');
    });
  });

  it('is nothing to carry when no name is linked', async () => {
    const dir = await project();

    await expect(
      bundleLinkedExternals({
        projectDir: dir,
        files: [],
        distDir: path.join(dir, '.next'),
        workDir: path.join(dir, 'work'),
        kind: 'app',
        ids: ['unlinked-0123456789abcdef/entry'],
        wasm: new WasmCollector(),
      }),
    ).resolves.toBeUndefined();
  });
});

/** What the plugin makes of one chunk's code, run as Rolldown runs its hook. */
async function transformed(
  code: string,
  distDir = path.join(tmpdir(), 'upwind-no-links'),
): Promise<{ names: string[]; code: string }> {
  const names: string[] = [];
  const { transform } = linkedImportsPlugin(distDir, (id) => {
    names.push(id);
  });
  const handler = typeof transform === 'object' ? transform.handler : transform;
  const result = await (
    handler as unknown as (code: string) => Promise<{ code: { toString(): string } } | null>
  )(code);
  return { names, code: result === null ? code : result.code.toString() };
}

describe('the names a chunk imports linked packages by', () => {
  afterEach(disposed);

  it('are the hashed names alone: not a built-in, not an application method called `y`', async () => {
    const { names } = await transformed(
      `var d=await a.y("${ID}");var f=await e.y("node:fs");chart.y("value");` +
        'var s=b.y("@scope/pkg-0123456789abcdef");var t=c.y("@scope/pkg-0123456789abcdef");',
    );

    expect(names).toStrictEqual([ID, '@scope/pkg-0123456789abcdef']);
  });

  it('are read in a moment off a chunk that holds a long word, an image written as text', () => {
    // Every character of the word began another search of the rest of it: 19 seconds for this one,
    // of a plan that reads every chunk of an application too large for one Function.
    const image = 'ab01'.repeat(50_000);

    expect(linkedImportsIn(`var i="${image}";a.y("${ID}");`)).toStrictEqual([ID]);
  });

  it('name a linked package imported whole by the module it is carried as', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'upwind-linked-rename-'));
    roots.push(root);
    const distDir = path.join(root, '.next');
    await mkdir(path.join(distDir, 'node_modules', WHOLE), { recursive: true });
    await mkdir(path.join(distDir, 'node_modules', '@scope', 'pkg-0123456789abcdef'), {
      recursive: true,
    });

    const { code } = await transformed(
      `a.y("${WHOLE}");a.y("${WHOLE}/core");b.y("@scope/pkg-0123456789abcdef");` +
        'c.y("unlinked-0123456789abcdef");',
      distDir,
    );

    // The subpath keeps its name, and a name with no link is left as it was written.
    expect(code).toBe(
      `a.y("${WHOLE}/index.mjs");a.y("${WHOLE}/core");` +
        'b.y("@scope/pkg-0123456789abcdef/index.mjs");c.y("unlinked-0123456789abcdef");',
    );
  });
});
