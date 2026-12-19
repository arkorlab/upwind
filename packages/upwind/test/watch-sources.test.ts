import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { sourceChanges, watchDependencies } from '../src/resources/watch-sources.ts';

describe('workspace dependency watches', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upwind-dependencies-'));
  });

  afterEach(async () => {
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
});
