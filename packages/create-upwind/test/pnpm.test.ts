import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { enclosingWorkspace, writePnpmSettings } from '../src/pnpm.ts';

describe('pnpm settings', () => {
  const temp = { root: '' };

  beforeEach(async () => {
    temp.root = await mkdtemp(path.join(os.tmpdir(), 'create-upwind-pnpm-'));
  });

  afterEach(async () => {
    await rm(temp.root, { recursive: true, force: true });
  });

  it('lets esbuild run its install script and not workerd, for one project', async () => {
    await writePnpmSettings(temp.root);
    const written = await readFile(path.join(temp.root, 'pnpm-workspace.yaml'), 'utf8');

    expect(written).toMatch(/^packages: \[\]$/mu);
    expect(written).toMatch(/^allowBuilds:\n {2}esbuild: true\n {2}workerd: false$/mu);
  });

  it('finds the pnpm workspace a project would be inside, and none where there is none', async () => {
    const app = path.join(temp.root, 'apps', 'web');
    await mkdir(app, { recursive: true });

    await expect(enclosingWorkspace(app)).resolves.toBeUndefined();

    await writeFile(path.join(temp.root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');

    await expect(enclosingWorkspace(app)).resolves.toBe(await realpath(temp.root));
  });

  it('finds the workspace a link leads into, not only the one its spelling shows', async () => {
    const apps = path.join(temp.root, 'mono', 'apps');
    await mkdir(apps, { recursive: true });
    await writeFile(path.join(temp.root, 'mono', 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    await symlink(apps, path.join(temp.root, 'link'), 'dir');

    await expect(enclosingWorkspace(path.join(temp.root, 'link', 'web'))).resolves.toBe(
      await realpath(path.join(temp.root, 'mono')),
    );
  });

  it('finds no workspace for a link that leads out of one, as pnpm finds none', async () => {
    const standalone = path.join(temp.root, 'standalone');
    await mkdir(standalone);
    await mkdir(path.join(temp.root, 'mono'));
    await writeFile(path.join(temp.root, 'mono', 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    await symlink(standalone, path.join(temp.root, 'mono', 'link'), 'dir');

    await expect(
      enclosingWorkspace(path.join(temp.root, 'mono', 'link', 'app')),
    ).resolves.toBeUndefined();
  });
});
