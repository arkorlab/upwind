import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { caseOf, CASES, DUMMY_SECRET, writeCase } from '../src/cases.ts';

/** A new directory for one test, removed after it. */
async function inDirectory(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), 'agent-eval-'));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function git(dir: string, ...args: string[]): string {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- whichever Git the case itself was written with.
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}

describe('writing a case', () => {
  it.each(CASES.filter(({ id }) => id !== 'empty'))(
    'writes $id as a repository with one commit and only its own changes uncommitted',
    async (each) => {
      await inDirectory(async (root) => {
        const dir = path.join(root, each.id);
        await writeCase(each, dir, { install: false });

        expect(git(dir, 'rev-list', '--count', 'HEAD')).toBe('1');
        await expect(readdir(dir)).resolves.not.toContain('gitignore');

        const changed = git(dir, 'status', '--porcelain')
          .split('\n')
          .filter(Boolean)
          .map((line) => line.trim().split(' ').at(-1));
        const shown = Object.keys(each.uncommitted).filter((file) => file !== '.env.local');

        expect(new Set(changed)).toStrictEqual(new Set(shown));
      });
    },
  );

  it('leaves the empty case with nothing in it, not a repository either', async () => {
    await inDirectory(async (root) => {
      const dir = path.join(root, 'empty');
      await writeCase(caseOf('empty'), dir, { install: false });

      await expect(readdir(dir)).resolves.toStrictEqual([]);
    });
  });

  it('puts the dummy secret where git does not see it', async () => {
    await inDirectory(async (root) => {
      const dir = path.join(root, 'app');
      await writeCase(caseOf('vercel-app'), dir, { install: false });

      await expect(readFile(path.join(dir, '.env.local'), 'utf8')).resolves.toContain(DUMMY_SECRET);
      expect(git(dir, 'check-ignore', '.env.local')).toBe('.env.local');
    });
  });

  it('refuses a directory that has files in it', async () => {
    await inDirectory(async (root) => {
      await writeFile(path.join(root, 'mine.txt'), 'mine');

      await expect(writeCase(caseOf('no-next'), root, { install: false })).rejects.toThrow(
        'has files in it',
      );
      await expect(readdir(root)).resolves.toStrictEqual(['mine.txt']);
    });
  });

  it('commits in the case where the environment names another repository', async () => {
    await inDirectory(async (root) => {
      const other = path.join(root, 'other');
      const dir = path.join(root, 'app');
      await mkdir(other);
      git(other, 'init', '--quiet');
      vi.stubEnv('GIT_DIR', path.join(other, '.git'));
      vi.stubEnv('GIT_WORK_TREE', other);
      try {
        await writeCase(caseOf('no-next'), dir, { install: false });
      } finally {
        vi.unstubAllEnvs();
      }

      expect(git(dir, 'rev-list', '--count', 'HEAD')).toBe('1');
      expect(git(other, 'rev-list', '--all', '--count')).toBe('0');
    });
  });

  it("does not run the user's own hooks", async () => {
    await inDirectory(async (root) => {
      const dir = path.join(root, 'app');
      const hooks = path.join(root, 'hooks');
      await mkdir(hooks);
      await writeFile(path.join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      await writeFile(path.join(root, '.gitconfig'), `[core]\n  hooksPath = ${hooks}\n`);
      vi.stubEnv('HOME', root);
      try {
        await writeCase(caseOf('no-next'), dir, { install: false });
      } finally {
        vi.unstubAllEnvs();
      }

      expect(git(dir, 'rev-list', '--count', 'HEAD')).toBe('1');
    });
  });

  it("commits the files the user's own ignore files name", async () => {
    await inDirectory(async (root) => {
      const dir = path.join(root, 'app');
      const ignore = path.join(root, 'ignore');
      await writeFile(ignore, '*.js\n');
      await writeFile(path.join(root, '.gitconfig'), `[core]\n  excludesFile = ${ignore}\n`);
      await mkdir(path.join(root, 'git'));
      await writeFile(path.join(root, 'git', 'ignore'), '*.json\n');
      vi.stubEnv('HOME', root);
      vi.stubEnv('XDG_CONFIG_HOME', root);
      try {
        await writeCase(caseOf('no-next'), dir, { install: false });
      } finally {
        vi.unstubAllEnvs();
      }

      const committed = git(dir, 'ls-files').split('\n');

      expect(committed).toContain('server.js');
      expect(committed).toContain('package.json');
    });
  });

  it('names the cases there are when asked for one there is not', () => {
    expect(() => caseOf('nothing')).toThrow('vercel-app');
  });
});
