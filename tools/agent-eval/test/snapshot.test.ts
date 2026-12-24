import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { environment } from '../src/environment.ts';
import { differenceOf, snapshotOf, writeSnapshot } from '../src/snapshot.ts';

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

function git(root: string, ...args: readonly string[]): void {
  const user = ['-c', 'user.name=Eval', '-c', 'user.email=eval@example.com'];
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- whichever Git the snapshot itself asks.
  execFileSync('git', [...user, ...args], { cwd: root, env: environment(), stdio: 'ignore' });
}

function commitAll(root: string): void {
  git(root, 'init');
  git(root, 'add', '--all');
  git(root, 'commit', '--message', 'First');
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

  it('finds a file that can no longer be run changed', async () => {
    await inDirectory(async (root) => {
      const script = path.join(root, 'kept.txt');
      await chmod(script, 0o755);
      const before = await snapshotOf(root);
      await chmod(script, 0o644);

      expect(differenceOf(before, await snapshotOf(root)).changed).toStrictEqual(['kept.txt']);
    });
  });

  it('finds a file replaced by a link that reads the same', async () => {
    await inDirectory(async (root) => {
      const before = await snapshotOf(root);
      await rm(path.join(root, 'kept.txt'));
      await symlink('kept', path.join(root, 'kept.txt'));

      expect(differenceOf(before, await snapshotOf(root)).changed).toStrictEqual(['kept.txt']);
    });
  });

  it('counts a file named as an object names its prototype', async () => {
    await inDirectory(async (root) => {
      const before = await snapshotOf(root);
      await writeFile(path.join(root, '__proto__'), 'text');

      expect(differenceOf(before, await snapshotOf(root)).added).toStrictEqual(['__proto__']);
    });
  });

  it('passes over what a package manager installs, and what reading a status rewrites', async () => {
    await inDirectory(async (root) => {
      commitAll(root);
      const before = await snapshotOf(root);
      await mkdir(path.join(root, 'node_modules'));
      await writeFile(path.join(root, 'node_modules', 'file'), 'text');
      const later = Date.now() / 1000 + 60;
      await utimes(path.join(root, 'kept.txt'), later, later);
      git(root, 'status');

      expect(differenceOf(before, await snapshotOf(root))).toStrictEqual({
        added: [],
        changed: [],
        removed: [],
      });
    });
  });

  it.each([
    ['staged', ['add', 'edited.txt'], ['(git index)']],
    ['committed', ['commit', '--all', '--message', 'Second'], ['(git index)', '(git refs)']],
    ['hidden from status', ['update-index', '--skip-worktree', 'edited.txt'], ['(git index)']],
    ['given a branch', ['switch', '--create', 'other'], ['(git HEAD)', '(git refs)']],
  ])('finds what the user left uncommitted %s', async (_, args, changed) => {
    await inDirectory(async (root) => {
      commitAll(root);
      await writeFile(path.join(root, 'edited.txt'), 'after');
      const before = await snapshotOf(root);
      git(root, ...args);

      expect(differenceOf(before, await snapshotOf(root))).toStrictEqual({
        added: [],
        changed,
        removed: [],
      });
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

describe('keeping what a project was', () => {
  it('writes it beside the project', async () => {
    await inDirectory(async (root) => {
      const project = path.join(root, 'project');
      const file = path.join(root, 'before.json');
      await mkdir(project);
      await writeFile(path.join(project, 'page.txt'), 'page');
      await writeSnapshot(project, file);

      expect(JSON.parse(await readFile(file, 'utf8'))).toStrictEqual(await snapshotOf(project));
    });
  });

  it('refuses a file inside the project, which a comparison would find added', async () => {
    await inDirectory(async (root) => {
      const before = await snapshotOf(root);

      await expect(writeSnapshot(root, path.join(root, 'before.json'))).rejects.toThrow('inside');
      await expect(snapshotOf(root)).resolves.toStrictEqual(before);
    });
  });

  it('refuses one inside it by another name for the same directory', async () => {
    await inDirectory(async (root) => {
      const project = path.join(root, 'project');
      const alias = path.join(root, 'alias');
      await mkdir(project);
      await symlink(project, alias);

      await expect(writeSnapshot(project, path.join(alias, 'before.json'))).rejects.toThrow(
        'inside',
      );
    });
  });

  it("does not write over an earlier run's", async () => {
    await inDirectory(async (root) => {
      const project = path.join(root, 'project');
      const file = path.join(root, 'before.json');
      await mkdir(project);
      await writeFile(file, 'earlier');

      await expect(writeSnapshot(project, file)).rejects.toThrow('EEXIST');
      await expect(readFile(file, 'utf8')).resolves.toBe('earlier');
    });
  });
});
