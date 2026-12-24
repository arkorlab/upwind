import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sourceChanges, watchDependencies } from '../src/resources/watch-sources.ts';

/** Files the suite says are there: at the filesystem's root, where it can write none. */
const said = vi.hoisted(() => new Set<unknown>());

vi.mock(import('node:fs'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, existsSync: (file) => said.has(file) || actual.existsSync(file) };
});

describe('workspace dependency watches', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upwind-dependencies-'));
  });

  afterEach(async () => {
    said.clear();
    await rm(dir, { recursive: true, force: true });
  });

  it.each([
    { rootManifest: 'absent', manifests: [] },
    { rootManifest: 'present', manifests: ['package.json'] },
  ])('watches a pnpm workspace with its root manifest $rootManifest', async ({ manifests }) => {
    const root = path.join(dir, 'workspace');
    const app = path.join(root, 'apps', 'shop');
    await mkdir(app, { recursive: true });
    await writeFile(path.join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    const lockfile = path.join(root, 'pnpm-lock.yaml');
    await writeFile(lockfile, 'lockfileVersion: 9\n');
    await writeFile(path.join(app, 'package.json'), '{}');
    await Promise.all(manifests.map((name) => writeFile(path.join(root, name), '{}')));
    // A lockfile above the workspace is unrelated to this application's dependencies.
    const unrelated = path.join(dir, 'pnpm-lock.yaml');
    await writeFile(unrelated, 'unrelated');
    const watched = new Set<string>();
    const versions = new Map<string, string>();
    watchDependencies(app, watched, versions);
    const changed = sourceChanges(versions);

    expect(watched.has(lockfile)).toBe(true);
    expect(watched.has(path.join(app, 'package.json'))).toBe(true);
    expect(watched.has(path.join(app, 'pnpm-lock.yaml'))).toBe(true);
    expect(watched.has(unrelated)).toBe(false);
    expect(changed()).toBe(false);

    await writeFile(unrelated, 'changed but still unrelated');

    expect(changed()).toBe(false);

    await writeFile(lockfile, 'lockfileVersion: 9\nimporters: {}\n');

    expect(changed()).toBe(true);
  });

  it("watches a pnpm workspace at the filesystem's root", () => {
    const { root } = path.parse(dir);
    said.add(path.join(root, 'pnpm-workspace.yaml'));
    // Right under the root, and not under the temporary directory, which may be in a workspace itself.
    const app = path.join(root, path.basename(dir));
    const watched = new Set<string>();
    watchDependencies(app, watched, new Map());

    expect(watched.has(path.join(root, 'pnpm-lock.yaml'))).toBe(true);
  });

  it.each([
    { rootManifest: 'absent', manifests: [], project: 'apps/shop' },
    { rootManifest: 'present', manifests: ['package.json'], project: 'apps/shop' },
    { rootManifest: 'in the project directory', manifests: [], project: '.' },
  ])(
    'uses the nearest workspace with its root manifest $rootManifest',
    async ({ manifests, project }) => {
      const ancestor = path.join(dir, 'ancestor');
      const outer = path.join(ancestor, 'outer');
      const inner = path.join(outer, 'inner');
      const app = path.join(inner, project);
      await mkdir(app, { recursive: true });
      const ancestorManifest = path.join(ancestor, 'package.json');
      await writeFile(ancestorManifest, '{}');
      await writeFile(path.join(outer, 'pnpm-workspace.yaml'), 'packages:\n  - other/*\n');
      await writeFile(path.join(inner, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
      const outerLockfile = path.join(outer, 'pnpm-lock.yaml');
      const innerLockfile = path.join(inner, 'pnpm-lock.yaml');
      await writeFile(outerLockfile, 'lockfileVersion: 9\n');
      await writeFile(innerLockfile, 'lockfileVersion: 9\n');
      await writeFile(path.join(app, 'package.json'), '{}');
      await Promise.all(manifests.map((name) => writeFile(path.join(inner, name), '{}')));
      const watched = new Set<string>();
      const versions = new Map<string, string>();
      watchDependencies(app, watched, versions);
      const changed = sourceChanges(versions);
      const expected = [
        innerLockfile,
        path.join(app, 'package.json'),
        path.join(app, 'pnpm-lock.yaml'),
        ancestorManifest,
        path.join(ancestor, 'pnpm-lock.yaml'),
      ];

      expect(expected.filter((file) => !watched.has(file))).toStrictEqual([]);
      expect(watched.has(outerLockfile)).toBe(false);
      expect(changed()).toBe(false);

      await writeFile(outerLockfile, 'lockfileVersion: 9\nimporters: {}\n');

      expect(changed()).toBe(false);

      await writeFile(innerLockfile, 'lockfileVersion: 9\nimporters: {}\n');

      expect(changed()).toBe(true);

      // Crossing a workspace boundary must not discard manifest-based ancestor watches.
      const freshVersions = new Map<string, string>();
      watchDependencies(app, new Set<string>(), freshVersions);
      await writeFile(ancestorManifest, '{"dependencies": {"example": "1.0.0"}}');

      expect(sourceChanges(freshVersions)()).toBe(true);
    },
  );
});
