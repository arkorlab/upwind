import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { differenceOf, snapshotOf } from '../src/snapshot.ts';

/** A new directory for one test, removed after it. */
async function inDirectory(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), 'agent-eval-'));
  try {
    await writeFile(path.join(root, 'kept.txt'), 'kept');
    await writeFile(path.join(root, 'edited.txt'), 'before');
    await writeFile(path.join(root, 'removed.txt'), 'removed');

    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('comparing a project with what it was', () => {
  it('finds nothing where nothing was touched', async () => {
    await inDirectory(async (root) => {
      const before = await snapshotOf(root);

      expect(differenceOf(before, await snapshotOf(root))).toStrictEqual({
        added: [],
        changed: [],
        removed: [],
      });
    });
  });

  it('names each file added, changed and removed, by its path', async () => {
    await inDirectory(async (root) => {
      const before = await snapshotOf(root);
      await writeFile(path.join(root, 'edited.txt'), 'after');
      await rm(path.join(root, 'removed.txt'));
      await mkdir(path.join(root, '.arkor'));
      await writeFile(path.join(root, '.arkor', 'bundle.json'), '{}');

      expect(differenceOf(before, await snapshotOf(root))).toStrictEqual({
        added: ['.arkor/bundle.json'],
        changed: ['edited.txt'],
        removed: ['removed.txt'],
      });
    });
  });

  it('passes over what git and a package manager keep', async () => {
    await inDirectory(async (root) => {
      const before = await snapshotOf(root);
      for (const dir of ['.git', 'node_modules']) {
        await mkdir(path.join(root, dir));
        await writeFile(path.join(root, dir, 'file'), 'text');
      }

      expect(differenceOf(before, await snapshotOf(root)).added).toStrictEqual([]);
    });
  });

  it('reads a link as where it points, one that points nowhere among them', async () => {
    await inDirectory(async (root) => {
      await symlink('kept.txt', path.join(root, 'link'));
      const before = await snapshotOf(root);
      await rm(path.join(root, 'link'));
      await symlink('nowhere', path.join(root, 'link'));

      expect(differenceOf(before, await snapshotOf(root)).changed).toStrictEqual(['link']);
    });
  });
});
