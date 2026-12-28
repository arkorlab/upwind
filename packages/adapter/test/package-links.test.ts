import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  getAutomaticTypeDirectiveNames,
  ModuleKind,
  type ModuleResolutionHost,
  ModuleResolutionKind,
  resolveModuleName,
  resolveTypeReferenceDirective,
  versionMajorMinor,
} from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import { type TracedFile, tracedFiles } from '../src/traced-files.ts';

const RESOLUTION = { module: ModuleKind.ESNext, moduleResolution: ModuleResolutionKind.Bundler };
/** TypeScript 5's default, which TypeScript 6 leaves out: every package in each `@types` walked. */
const WALKED = { ...RESOLUTION, types: ['*'] };

/** A package as pnpm's store keeps it under `root`, in a `node_modules` directory of its own. */
async function storedPackage(
  root: string,
  id: string,
  manifest: Readonly<Record<string, unknown>> & { readonly name: string },
  files: Readonly<Record<string, string>>,
): Promise<string> {
  const directory = path.join(root, 'node_modules', '.pnpm', id, 'node_modules', manifest.name);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'package.json'), JSON.stringify(manifest));
  for (const [name, contents] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(directory, name)), { recursive: true });
    await writeFile(path.join(directory, name), contents);
  }
  return directory;
}

/**
 * Each link made at its path, and a trace through them: every link an entry of its own, and every
 * file of the stored package it leads to under its path in the store.
 */
async function pnpmTrace(
  root: string,
  links: readonly (readonly [link: string, target: string])[],
): Promise<Record<string, string>> {
  const assets: Record<string, string> = {};
  const name = (file: string) => path.relative(root, file).split(path.sep).join('/');
  for (const [link, target] of links) {
    await mkdir(path.dirname(link), { recursive: true });
    await symlink(target, link, 'dir');
    assets[name(link)] = link;
    const entries = await readdir(target, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      const file = path.join(entry.parentPath, entry.name);
      if (entry.isFile()) assets[name(file)] = file;
    }
  }
  return assets;
}

/** TypeScript's view of what a Function holds: each file at `/bundle/<name>`, its cwd, no links. */
async function functionSystem(files: readonly TracedFile[]): Promise<ModuleResolutionHost> {
  const contents = new Map<string, string>();
  const directories = new Set<string>();
  for (const file of files) {
    const name = `/bundle/${file.name}`;
    contents.set(name, await readFile(file.filePath, 'utf8'));
    for (let at = path.posix.dirname(name); at !== '/'; at = path.posix.dirname(at)) {
      directories.add(at);
    }
  }
  return {
    fileExists: (file) => contents.has(file),
    readFile: (file) => contents.get(file),
    directoryExists: (directory) => directories.has(directory),
    getDirectories: (directory) => {
      const children = [...directories].filter((each) => path.posix.dirname(each) === directory);
      return children.map((each) => path.posix.basename(each));
    },
    realpath: (file) => file,
    getCurrentDirectory: () => '/bundle',
  };
}

describe('pnpm-linked types packages, as TypeScript finds them in a Function', () => {
  const roots: string[] = [];

  afterEach(async () => {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });

  async function repository(): Promise<string> {
    const root = await mkdtemp(path.join(tmpdir(), 'upwind-linked-types-'));
    roots.push(root);
    return root;
  }

  it("resolves a linked types package's dependency, which pnpm linked beside it in its store", async () => {
    const root = await repository();
    const node = await storedPackage(
      root,
      '@types+node@26.1.0',
      { name: '@types/node' },
      { 'index.d.ts': "export type { Dispatcher } from 'undici-types';\n" },
    );
    const undici = await storedPackage(
      root,
      'undici-types@7.16.0',
      { name: 'undici-types' },
      { 'index.d.ts': 'export interface Dispatcher {}\n' },
    );
    const ws = await storedPackage(
      root,
      '@types+ws@8.18.1',
      { name: '@types/ws' },
      { 'index.d.ts': '/// <reference types="node" />\n' },
    );
    const assets = await pnpmTrace(root, [
      [path.join(root, 'node_modules', '@types', 'node'), node],
      [path.join(root, 'node_modules', '@types', 'ws'), ws],
      // Beside each package in its store: `@types/node`'s `undici-types`, and the `@types/node`
      // `@types/ws` depends on, which is the project's own.
      [path.join(node, '..', '..', 'undici-types'), undici],
      [path.join(ws, '..', 'node'), node],
    ]);
    const files = tracedFiles([{ assets }], root, path.join(root, '.next'));

    expect(files.map((file) => file.name)).toStrictEqual([
      'node_modules/@types/node/index.d.ts',
      'node_modules/@types/node/package.json',
      'node_modules/@types/ws/index.d.ts',
      'node_modules/@types/ws/package.json',
      'node_modules/undici-types/index.d.ts',
      'node_modules/undici-types/package.json',
    ]);

    const system = await functionSystem(files);
    const resolved = resolveModuleName(
      'undici-types',
      '/bundle/node_modules/@types/node/index.d.ts',
      RESOLUTION,
      system,
    );

    expect(resolved.resolvedModule?.resolvedFileName).toBe(
      '/bundle/node_modules/undici-types/index.d.ts',
    );
  });

  it('holds a dependency in its dependent where the project holds another version of it', async () => {
    const root = await repository();
    const react = await storedPackage(
      root,
      '@types+react@19.2.2',
      { name: '@types/react' },
      { 'index.d.ts': 'export declare const version: 19;\n' },
    );
    const older = await storedPackage(
      root,
      '@types+react@18.3.26',
      { name: '@types/react' },
      { 'index.d.ts': 'export declare const version: 18;\n' },
    );
    const dom = await storedPackage(
      root,
      '@types+react-dom@18.3.7_@types+react@18.3.26',
      { name: '@types/react-dom' },
      { 'index.d.ts': "export { version } from 'react';\n" },
    );
    const assets = await pnpmTrace(root, [
      [path.join(root, 'node_modules', '@types', 'react'), react],
      [path.join(root, 'node_modules', '@types', 'react-dom'), dom],
      [path.join(dom, '..', 'react'), older],
    ]);
    const files = tracedFiles([{ assets }], root, path.join(root, '.next'));

    expect(files.map((file) => file.name)).toStrictEqual([
      'node_modules/@types/react-dom/index.d.ts',
      'node_modules/@types/react-dom/node_modules/@types/react/index.d.ts',
      'node_modules/@types/react-dom/node_modules/@types/react/package.json',
      'node_modules/@types/react-dom/package.json',
      'node_modules/@types/react/index.d.ts',
      'node_modules/@types/react/package.json',
    ]);

    const system = await functionSystem(files);
    const fromDom = resolveModuleName(
      'react',
      '/bundle/node_modules/@types/react-dom/index.d.ts',
      RESOLUTION,
      system,
    );
    const fromProject = resolveModuleName('react', '/bundle/app/page.ts', RESOLUTION, system);

    expect(fromDom.resolvedModule?.resolvedFileName).toBe(
      '/bundle/node_modules/@types/react-dom/node_modules/@types/react/index.d.ts',
    );
    expect(fromProject.resolvedModule?.resolvedFileName).toBe(
      '/bundle/node_modules/@types/react/index.d.ts',
    );
  });

  it("takes a linked types package's entry for the compiler in use from its traced manifest", async () => {
    const root = await repository();
    // As `@types/node` sends TypeScript 5.6 to `ts5.6/index.d.ts`, for the compiler running this.
    const compatible = `ts${versionMajorMinor}`;
    const node = await storedPackage(
      root,
      '@types+node@26.1.0',
      {
        name: '@types/node',
        types: 'index.d.ts',
        typesVersions: { [`<=${versionMajorMinor}`]: { '*': [`${compatible}/*`] } },
      },
      {
        'index.d.ts': 'declare var entry: "latest";\n',
        [`${compatible}/index.d.ts`]: 'declare var entry: "compatible";\n',
      },
    );
    const assets = await pnpmTrace(root, [
      [path.join(root, 'node_modules', '@types', 'node'), node],
    ]);
    const files = tracedFiles([{ assets }], root, path.join(root, '.next'));
    const system = await functionSystem(files);
    const resolved = resolveTypeReferenceDirective('node', undefined, RESOLUTION, system);

    expect(resolved.resolvedTypeReferenceDirective?.resolvedFileName).toBe(
      `/bundle/node_modules/@types/node/${compatible}/index.d.ts`,
    );
  });

  it('finds first the types package a nested app links in its own node_modules, from /bundle', async () => {
    const root = await repository();
    const project = path.join(root, 'apps', 'site');
    await mkdir(project, { recursive: true });
    const own = await storedPackage(
      root,
      '@types+node@26.1.0',
      { name: '@types/node' },
      { 'index.d.ts': 'declare var version: 26;\n' },
    );
    const workspace = await storedPackage(
      root,
      '@types+node@24.19.2',
      { name: '@types/node' },
      { 'index.d.ts': 'declare var version: 24;\n' },
    );
    // The app's own link, and the workspace root's, which the app would find only after its own.
    const assets = await pnpmTrace(root, [
      [path.join(project, 'node_modules', '@types', 'node'), own],
      [path.join(root, 'node_modules', '@types', 'node'), workspace],
    ]);
    const files = tracedFiles([{ assets }], project, path.join(project, '.next'), root);

    expect(files.map((file) => file.name)).toStrictEqual([
      'node_modules/.pnpm/@types+node@24.19.2/node_modules/@types/node/index.d.ts',
      'node_modules/@types/node/index.d.ts',
      'node_modules/@types/node/package.json',
    ]);

    const system = await functionSystem(files);
    const resolved = resolveTypeReferenceDirective('node', undefined, RESOLUTION, system);
    const entry = resolved.resolvedTypeReferenceDirective?.resolvedFileName;

    expect(getAutomaticTypeDirectiveNames(WALKED, system)).toStrictEqual(['node']);
    expect(entry).toBe('/bundle/node_modules/@types/node/index.d.ts');
    expect(system.readFile(entry!)).toBe('declare var version: 26;\n');
  });

  it("follows a held package's own dependencies, each version where its dependent finds it", async () => {
    const root = await repository();
    const react = await storedPackage(
      root,
      '@types+react@19.2.2',
      { name: '@types/react' },
      { 'index.d.ts': "export type { Property } from 'csstype';\n" },
    );
    const css = await storedPackage(
      root,
      'csstype@3.1.3',
      { name: 'csstype' },
      { 'index.d.ts': 'export declare const version: "3.1.3";\n' },
    );
    const dom = await storedPackage(
      root,
      '@types+react-dom@18.3.7_@types+react@18.3.26',
      { name: '@types/react-dom' },
      { 'index.d.ts': "export type { Property } from 'react';\n" },
    );
    const older = await storedPackage(
      root,
      '@types+react@18.3.26',
      { name: '@types/react' },
      {
        'index.d.ts':
          "export type { Property } from 'csstype';\nexport type * from 'prop-types';\n",
      },
    );
    const olderCss = await storedPackage(
      root,
      'csstype@3.1.2',
      { name: 'csstype' },
      { 'index.d.ts': 'export declare const version: "3.1.2";\n' },
    );
    const props = await storedPackage(
      root,
      '@types+prop-types@15.7.15',
      { name: '@types/prop-types' },
      { 'index.d.ts': 'export declare const checked: true;\n' },
    );
    // `@types/react-dom` 18 has pnpm's `@types/react` 18 beside it, which has `csstype` 3.1.2 and
    // `@types/prop-types` beside it in turn: what the project's own `@types/react` 19 has neither.
    const assets = await pnpmTrace(root, [
      [path.join(root, 'node_modules', '@types', 'react'), react],
      [path.join(root, 'node_modules', '@types', 'react-dom'), dom],
      [path.join(react, '..', '..', 'csstype'), css],
      [path.join(dom, '..', 'react'), older],
      [path.join(older, '..', '..', 'csstype'), olderCss],
      [path.join(older, '..', 'prop-types'), props],
    ]);
    const files = tracedFiles([{ assets }], root, path.join(root, '.next'));
    const system = await functionSystem(files);
    const nested = '/bundle/node_modules/@types/react-dom/node_modules/@types/react/index.d.ts';
    const resolved = (name: string, from: string) =>
      resolveModuleName(name, from, RESOLUTION, system).resolvedModule?.resolvedFileName;

    expect(resolved('react', '/bundle/node_modules/@types/react-dom/index.d.ts')).toBe(nested);
    expect(resolved('csstype', nested)).toBe(
      '/bundle/node_modules/@types/react-dom/node_modules/@types/react/node_modules/csstype/index.d.ts',
    );
    expect(resolved('prop-types', nested)).toBe(
      '/bundle/node_modules/@types/react-dom/node_modules/@types/prop-types/index.d.ts',
    );
    expect(resolved('csstype', '/bundle/node_modules/@types/react/index.d.ts')).toBe(
      '/bundle/node_modules/csstype/index.d.ts',
    );
  });

  it("holds the project's own version of a package a types package depends on another of", async () => {
    const root = await repository();
    const node = await storedPackage(
      root,
      '@types+node@26.1.0',
      { name: '@types/node' },
      { 'index.d.ts': "export type { Dispatcher } from 'undici-types';\n" },
    );
    const undici = await storedPackage(
      root,
      'undici-types@7.16.0',
      { name: 'undici-types' },
      { 'index.d.ts': 'export interface Dispatcher { readonly version: 7 }\n' },
    );
    const own = await storedPackage(
      root,
      'undici-types@6.21.0',
      { name: 'undici-types' },
      { 'index.d.ts': 'export interface Dispatcher { readonly version: 6 }\n' },
    );
    // The project depends on `undici-types` 6 itself; `@types/node` has 7 beside it in the store.
    const assets = await pnpmTrace(root, [
      [path.join(root, 'node_modules', '@types', 'node'), node],
      [path.join(root, 'node_modules', 'undici-types'), own],
      [path.join(node, '..', '..', 'undici-types'), undici],
    ]);
    const files = tracedFiles([{ assets }], root, path.join(root, '.next'));
    const system = await functionSystem(files);
    const resolved = (from: string) =>
      resolveModuleName('undici-types', from, RESOLUTION, system).resolvedModule?.resolvedFileName;

    expect(resolved('/bundle/app/page.ts')).toBe('/bundle/node_modules/undici-types/index.d.ts');
    expect(system.readFile('/bundle/node_modules/undici-types/index.d.ts')).toContain('version: 6');
    expect(resolved('/bundle/node_modules/@types/node/index.d.ts')).toBe(
      '/bundle/node_modules/@types/node/node_modules/undici-types/index.d.ts',
    );
  });

  it('finds the types package an ancestor of a nested app links, from /bundle', async () => {
    const root = await repository();
    const project = path.join(root, 'apps', 'group', 'site');
    await mkdir(project, { recursive: true });
    const node = await storedPackage(
      root,
      '@types+node@26.1.0',
      { name: '@types/node' },
      { 'index.d.ts': 'declare var version: 26;\n' },
    );
    // `apps/group` is a workspace package of its own, and the app inherits its `@types/node`.
    const assets = await pnpmTrace(root, [
      [path.join(root, 'apps', 'group', 'node_modules', '@types', 'node'), node],
    ]);
    const files = tracedFiles([{ assets }], project, path.join(project, '.next'), root);
    const system = await functionSystem(files);
    const resolved = resolveTypeReferenceDirective('node', undefined, RESOLUTION, system);

    expect(getAutomaticTypeDirectiveNames(WALKED, system)).toStrictEqual(['node']);
    expect(resolved.resolvedTypeReferenceDirective?.resolvedFileName).toBe(
      '/bundle/node_modules/@types/node/index.d.ts',
    );
    // No declaration beside the app resolves through `apps/group/node_modules`: none goes up there.
    expect(files.map((file) => file.name)).toStrictEqual([
      'node_modules/@types/node/index.d.ts',
      'node_modules/@types/node/package.json',
    ]);
  });

  it("finds a workspace package's own dependency from its declarations, in a nested app", async () => {
    const root = await repository();
    const project = path.join(root, 'apps', 'site');
    // A workspace package inside the app, whose declarations import what pnpm linked into its own
    // `node_modules`: the declarations go up under their path from the repository, as every one.
    const ui = path.join(project, 'packages', 'ui');
    await mkdir(ui, { recursive: true });
    await writeFile(path.join(ui, 'index.d.ts'), "export type { Schema } from 'zod';\n");
    const zod = await storedPackage(
      root,
      'zod@3.23.8',
      { name: 'zod', types: 'index.d.ts' },
      { 'index.d.ts': 'export type Schema = { version: 3 };\n' },
    );
    const assets = await pnpmTrace(root, [[path.join(ui, 'node_modules', 'zod'), zod]]);
    assets['apps/site/packages/ui/index.d.ts'] = path.join(ui, 'index.d.ts');
    const files = tracedFiles([{ assets }], project, path.join(project, '.next'), root);
    const system = await functionSystem(files);
    const resolved = resolveModuleName(
      'zod',
      '/bundle/apps/site/packages/ui/index.d.ts',
      RESOLUTION,
      system,
    );

    expect(resolved.resolvedModule?.resolvedFileName).toBe(
      '/bundle/apps/site/packages/ui/node_modules/zod/index.d.ts',
    );
  });

  it("holds none of a workspace root's types package where a nested app links its own it cannot hold", async () => {
    const root = await repository();
    const project = path.join(root, 'apps', 'site');
    await mkdir(project, { recursive: true });
    // The app's `@types/react` is an npm alias (`"@types/react": "npm:types-react@…"`), which keeps
    // its stored name; the workspace root's is a real `@types/react`, which the app never sees.
    const alias = await storedPackage(
      root,
      'types-react@19.0.0',
      { name: 'types-react' },
      { 'index.d.ts': 'declare var version: 19;\n' },
    );
    const workspace = await storedPackage(
      root,
      '@types+react@18.3.26',
      { name: '@types/react' },
      { 'index.d.ts': 'declare var version: 18;\n' },
    );
    const assets = await pnpmTrace(root, [
      [path.join(project, 'node_modules', '@types', 'react'), alias],
      [path.join(root, 'node_modules', '@types', 'react'), workspace],
    ]);
    const files = tracedFiles([{ assets }], project, path.join(project, '.next'), root);
    const system = await functionSystem(files);

    expect(files.map((file) => file.name)).toStrictEqual([
      'node_modules/.pnpm/@types+react@18.3.26/node_modules/@types/react/index.d.ts',
      'node_modules/.pnpm/types-react@19.0.0/node_modules/types-react/index.d.ts',
    ]);
    expect(getAutomaticTypeDirectiveNames(WALKED, system)).toStrictEqual([]);
  });

  it.each([path.join('node_modules', '.store'), '.pnpm'])(
    "resolves a linked types package's dependency where pnpm's virtualStoreDir is %s",
    async (store) => {
      const root = await repository();
      const stored = await storedPackage(
        root,
        '@types+node@26.1.0',
        { name: '@types/node' },
        { 'index.d.ts': "export type { Dispatcher } from 'undici-types';\n" },
      );
      await storedPackage(
        root,
        'undici-types@7.16.0',
        { name: 'undici-types' },
        { 'index.d.ts': 'export interface Dispatcher {}\n' },
      );
      // The store where `virtualStoreDir` puts it, rather than at `node_modules/.pnpm`.
      const defaultStore = path.join(root, 'node_modules', '.pnpm');
      await mkdir(path.dirname(path.join(root, store)), { recursive: true });
      await rename(defaultStore, path.join(root, store));
      const node = path.join(root, store, path.relative(defaultStore, stored));
      const undici = path.join(root, store, 'undici-types@7.16.0', 'node_modules', 'undici-types');
      const assets = await pnpmTrace(root, [
        [path.join(root, 'node_modules', '@types', 'node'), node],
        [path.join(node, '..', '..', 'undici-types'), undici],
      ]);
      const files = tracedFiles([{ assets }], root, path.join(root, '.next'));

      expect(files.map((file) => file.name)).toStrictEqual([
        'node_modules/@types/node/index.d.ts',
        'node_modules/@types/node/package.json',
        'node_modules/undici-types/index.d.ts',
        'node_modules/undici-types/package.json',
      ]);

      const system = await functionSystem(files);
      const resolved = resolveModuleName(
        'undici-types',
        '/bundle/node_modules/@types/node/index.d.ts',
        RESOLUTION,
        system,
      );

      expect(resolved.resolvedModule?.resolvedFileName).toBe(
        '/bundle/node_modules/undici-types/index.d.ts',
      );
    },
  );

  it("resolves a linked workspace package's own dependency from the name the project links it by", async () => {
    const root = await repository();
    // `node_modules/@acme/ui` links the workspace package `packages/ui`, whose own dependency pnpm
    // links into `packages/ui/node_modules`, beside none of the project's.
    const ui = path.join(root, 'packages', 'ui');
    await mkdir(ui, { recursive: true });
    await writeFile(path.join(ui, 'package.json'), JSON.stringify({ name: '@acme/ui' }));
    await writeFile(path.join(ui, 'index.d.ts'), "export type { Schema } from 'zod';\n");
    const zod = await storedPackage(
      root,
      'zod@3.23.8',
      { name: 'zod', types: 'index.d.ts' },
      { 'index.d.ts': 'export type Schema = { version: 3 };\n' },
    );
    const link = path.join(root, 'node_modules', '@acme', 'ui');
    const own = path.join(ui, 'node_modules', 'zod');
    for (const [at, target] of [
      [link, ui],
      [own, zod],
    ] as const) {
      await mkdir(path.dirname(at), { recursive: true });
      await symlink(target, at, 'dir');
    }
    const assets = {
      'node_modules/@acme/ui': link,
      'packages/ui/index.d.ts': path.join(ui, 'index.d.ts'),
      'packages/ui/node_modules/zod': own,
      'node_modules/.pnpm/zod@3.23.8/node_modules/zod/index.d.ts': path.join(zod, 'index.d.ts'),
      'node_modules/.pnpm/zod@3.23.8/node_modules/zod/package.json': path.join(zod, 'package.json'),
    };
    const files = tracedFiles([{ assets }], root, path.join(root, '.next'));
    const system = await functionSystem(files);
    const resolved = (from: string) =>
      resolveModuleName('zod', from, RESOLUTION, system).resolvedModule?.resolvedFileName;

    expect(resolved('/bundle/node_modules/@acme/ui/index.d.ts')).toBe(
      '/bundle/node_modules/zod/index.d.ts',
    );
    expect(resolved('/bundle/packages/ui/index.d.ts')).toBe(
      '/bundle/packages/ui/node_modules/zod/index.d.ts',
    );
  });

  it("resolves a dependency pnpm hoisted into its store's own node_modules, beside none", async () => {
    const root = await repository();
    // `@types/plugin` imports `tapable` without depending on it, and finds the one pnpm hoists into
    // `node_modules/.pnpm/node_modules`, which the store's packages look in after their own.
    const plugin = await storedPackage(
      root,
      '@types+plugin@1.0.0',
      { name: '@types/plugin' },
      { 'index.d.ts': "export type { Hook } from 'tapable';\n" },
    );
    const tapable = await storedPackage(
      root,
      'tapable@2.2.1',
      { name: 'tapable', types: 'index.d.ts' },
      { 'index.d.ts': 'export interface Hook {}\n' },
    );
    const assets = await pnpmTrace(root, [
      [path.join(root, 'node_modules', '@types', 'plugin'), plugin],
      [path.join(root, 'node_modules', '.pnpm', 'node_modules', 'tapable'), tapable],
    ]);
    const files = tracedFiles([{ assets }], root, path.join(root, '.next'));
    const system = await functionSystem(files);
    const resolved = resolveModuleName(
      'tapable',
      '/bundle/node_modules/@types/plugin/index.d.ts',
      RESOLUTION,
      system,
    );

    expect(resolved.resolvedModule?.resolvedFileName).toBe(
      '/bundle/node_modules/tapable/index.d.ts',
    );
  });

  it("resolves a workspace's shared declarations against its own links, beside a nested app's", async () => {
    const root = await repository();
    const project = path.join(root, 'apps', 'group', 'site');
    await mkdir(project, { recursive: true });
    // `apps/group` is a workspace package with `zod` 3; the app beside its shared declarations has
    // `zod` 4 of its own. Each declaration resolves from where it is.
    const shared = path.join(root, 'apps', 'group', 'shared', 'index.d.ts');
    await mkdir(path.dirname(shared), { recursive: true });
    await writeFile(shared, "export type { Schema } from 'zod';\n");
    const older = await storedPackage(
      root,
      'zod@3.23.8',
      { name: 'zod', types: 'index.d.ts' },
      { 'index.d.ts': 'export type Schema = { version: 3 };\n' },
    );
    const own = await storedPackage(
      root,
      'zod@4.0.0',
      { name: 'zod', types: 'index.d.ts' },
      { 'index.d.ts': 'export type Schema = { version: 4 };\n' },
    );
    const assets = await pnpmTrace(root, [
      [path.join(project, 'node_modules', 'zod'), own],
      [path.join(root, 'apps', 'group', 'node_modules', 'zod'), older],
    ]);
    assets['apps/group/shared/index.d.ts'] = shared;
    const files = tracedFiles([{ assets }], project, path.join(project, '.next'), root);
    const system = await functionSystem(files);
    const resolved = (from: string) =>
      resolveModuleName('zod', from, RESOLUTION, system).resolvedModule?.resolvedFileName;

    expect(resolved('/bundle/apps/group/shared/index.d.ts')).toBe(
      '/bundle/apps/group/node_modules/zod/index.d.ts',
    );
    expect(system.readFile('/bundle/apps/group/node_modules/zod/index.d.ts')).toContain('3');
    expect(resolved('/bundle/app/page.ts')).toBe('/bundle/node_modules/zod/index.d.ts');
    expect(system.readFile('/bundle/node_modules/zod/index.d.ts')).toContain('4');
  });

  it("keeps a package's own path where it sits in a workspace package's node_modules, not pnpm's store", async () => {
    const root = await repository();
    // `node_modules/foo` links a real package in `packages/shared/node_modules`, beside which pnpm
    // links the workspace package's `bar`. `packages/shared/index.d.ts` reaches both from its path.
    const shared = path.join(root, 'packages', 'shared');
    const foo = path.join(shared, 'node_modules', 'foo');
    await mkdir(foo, { recursive: true });
    await writeFile(path.join(shared, 'package.json'), JSON.stringify({ name: 'shared' }));
    await writeFile(
      path.join(shared, 'index.d.ts'),
      "export * from './node_modules/foo/index';\nexport type { Bar } from 'bar';\n",
    );
    await writeFile(path.join(foo, 'package.json'), JSON.stringify({ name: 'foo' }));
    await writeFile(path.join(foo, 'index.d.ts'), 'export declare const foo: true;\n');
    const bar = await storedPackage(
      root,
      'bar@1.0.0',
      { name: 'bar', types: 'index.d.ts' },
      { 'index.d.ts': 'export interface Bar {}\n' },
    );
    const assets = await pnpmTrace(root, [[path.join(shared, 'node_modules', 'bar'), bar]]);
    const link = path.join(root, 'node_modules', 'foo');
    await mkdir(path.dirname(link), { recursive: true });
    await symlink(foo, link, 'dir');
    assets['node_modules/foo'] = link;
    assets['packages/shared/index.d.ts'] = path.join(shared, 'index.d.ts');
    assets['packages/shared/node_modules/foo/index.d.ts'] = path.join(foo, 'index.d.ts');
    assets['packages/shared/node_modules/foo/package.json'] = path.join(foo, 'package.json');
    const files = tracedFiles([{ assets }], root, path.join(root, '.next'));
    const system = await functionSystem(files);
    const from = '/bundle/packages/shared/index.d.ts';
    const resolved = (name: string) =>
      resolveModuleName(name, from, RESOLUTION, system).resolvedModule?.resolvedFileName;

    expect(resolved('./node_modules/foo/index')).toBe(
      '/bundle/packages/shared/node_modules/foo/index.d.ts',
    );
    expect(resolved('bar')).toBe('/bundle/packages/shared/node_modules/bar/index.d.ts');
    expect(system.fileExists('/bundle/node_modules/foo/index.d.ts')).toBe(true);
  });

  it('drops the store path of a package in pnpm store directories whatever their ids carry', async () => {
    const root = await repository();
    // A peer suffix, and an id pnpm shortened with a hash, as it does past its length limit.
    const dom = await storedPackage(
      root,
      'react-dom@18.3.1_react@18.3.1',
      { name: 'react-dom' },
      { 'index.d.ts': 'export {};\n' },
    );
    const long = await storedPackage(
      root,
      '@scope+long-name@1.0.0_@babel+core@7.29.7_supports-color@10.2.2_530a2f5f521ab1b421cc7e2766c8b6c7',
      { name: '@scope/long-name' },
      { 'index.d.ts': 'export {};\n' },
    );
    const assets = await pnpmTrace(root, [
      [path.join(root, 'node_modules', 'react-dom'), dom],
      [path.join(root, 'node_modules', '@scope', 'long-name'), long],
    ]);
    const files = tracedFiles([{ assets }], root, path.join(root, '.next'));

    expect(files.map((file) => file.name)).toStrictEqual([
      'node_modules/@scope/long-name/index.d.ts',
      'node_modules/@scope/long-name/package.json',
      'node_modules/react-dom/index.d.ts',
      'node_modules/react-dom/package.json',
    ]);
  });
});
