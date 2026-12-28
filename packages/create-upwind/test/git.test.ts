import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { commitAll, describeGit, initRepository } from '../src/git.ts';

/**
 * The application's repository, with a real git: started before the install, committed after it,
 * never removed once it is there, and never anything but the new directory's own.
 *
 * Each test has a home and a git configuration of its own, so neither the machine's identity nor
 * its hooks or signing settings decide what happens; the identity a commit needs is given where it
 * is meant to be there, and taken away where it is not.
 */

const CLI = path.join(import.meta.dirname, '../src/cli.ts');
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};
const POSIX = process.platform !== 'win32';
/**
 * What would point git at another repository, as `git.ts` drops for create-upwind's own runs: taken
 * out of this test's environment too, so that its own git commands touch only its directories.
 */
const LOCATION_VARIABLES = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_NAMESPACE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_WORK_TREE',
];

/** Where this test's directories are; made new for each. */
const at = { root: '' };

/** This test's own home and git configuration, an identity to commit as, and no other repository. */
function isolate(): void {
  mkdirSync(path.join(at.root, 'home'));
  vi.stubEnv('HOME', path.join(at.root, 'home'));
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(at.root, 'home', '.gitconfig'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('UPWIND_TELEMETRY_DISABLED', '1');
  vi.stubEnv('NO_COLOR', '1');
  for (const [name, value] of Object.entries(IDENTITY)) {
    vi.stubEnv(name, value);
  }
  for (const name of LOCATION_VARIABLES) {
    vi.stubEnv(name, undefined);
  }
}

/** git, with this test's configuration and identity, in `cwd`; its stdout. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: process.env }).trim();
}

/** A directory of `at.root` with something in it, as a template would leave it. */
function writtenApp(): string {
  const target = path.join(at.root, 'app');
  mkdirSync(target, { recursive: true });
  writeFileSync(path.join(target, 'package.json'), '{"name":"app"}\n');
  return target;
}

/** A `pnpm` on a PATH of its own that does what `script` says, standing in for an install. */
function fakePnpm(script: string): string {
  const bin = path.join(at.root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'pnpm'), `#!/bin/sh\n${script}\n`);
  chmodSync(path.join(bin, 'pnpm'), 0o755);
  return bin;
}

/** `create-upwind` itself, run in `at.root` with this test's environment and `extra` over it. */
function create(
  args: readonly string[],
  extra: Readonly<Record<string, string>> = {},
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: at.root,
    encoding: 'utf8',
    env: { ...process.env, ...extra },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Simulate a terminal without inheriting a CI provider or the test runner's colour settings. */
function inTerminal(env: NodeJS.ProcessEnv) {
  const init = `Object.defineProperty(process.stdout, 'isTTY', { value: true });
    await import(${JSON.stringify(pathToFileURL(CLI).href)});`;
  return spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      init,
      '--',
      CLI,
      'app',
      '--no-git',
      '--skip-install',
      '--use-pnpm',
    ],
    {
      cwd: at.root,
      encoding: 'utf8',
      env: { TERM: 'xterm', LANG: 'C.UTF-8', UPWIND_TELEMETRY_DISABLED: '1', ...env },
    },
  );
}

describe('the repository', () => {
  beforeEach(() => {
    at.root = mkdtempSync(path.join(os.tmpdir(), 'create-upwind-git-'));
    isolate();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(at.root, { recursive: true, force: true });
  });

  it('is started on main, and its first commit holds everything written', async () => {
    const target = writtenApp();

    await expect(initRepository(target)).resolves.toStrictEqual({ kind: 'initialized' });
    await expect(commitAll(target)).resolves.toStrictEqual({ kind: 'committed' });
    expect(git(target, 'branch', '--show-current')).toBe('main');
    expect(git(target, 'log', '--format=%s')).toBe('Initial commit from create-upwind');
    expect(git(target, 'status', '--porcelain')).toBe('');
    expect(git(target, 'ls-files')).toBe('package.json');
  });

  it('is kept when git has no identity to commit as, and says how to make the commit', async () => {
    const target = writtenApp();
    for (const name of Object.keys(IDENTITY)) {
      vi.stubEnv(name, undefined);
    }
    vi.stubEnv('EMAIL', undefined);
    vi.stubEnv('GIT_CONFIG_COUNT', '1');
    vi.stubEnv('GIT_CONFIG_KEY_0', 'user.useConfigOnly');
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'true');

    const init = await initRepository(target);
    const commit = await commitAll(target);

    expect([init, commit]).toStrictEqual([
      { kind: 'initialized' },
      { kind: 'failed', reason: 'no-identity' },
    ]);
    expect(existsSync(path.join(target, '.git'))).toBe(true);
    expect(describeGit(init, commit).join('\n')).toContain(
      'git add -A && git commit -m "Initial commit from create-upwind"',
    );
    // Its configuration is not this program's to change: nothing was written to it.
    expect(existsSync(path.join(at.root, 'home', '.gitconfig'))).toBe(false);
  });

  it('is not made where git cannot be run, which is said with how to make it', async () => {
    const target = writtenApp();
    vi.stubEnv('PATH', path.join(at.root, 'no-git-here'));

    const init = await initRepository(target);

    expect(init).toStrictEqual({ kind: 'failed', reason: 'git-missing' });
    expect(existsSync(path.join(target, '.git'))).toBe(false);
    expect(describeGit(init, { kind: 'skipped', reason: 'no-repository' })).toContain(
      '  git init -b main && git add -A && git commit -m "Initial commit from create-upwind"',
    );
  });

  it('leaves a .git that was there as it was, whatever it is', async () => {
    const target = writtenApp();
    writeFileSync(path.join(target, '.git'), 'gitdir: /somewhere/else\n');

    await expect(initRepository(target)).resolves.toStrictEqual({
      kind: 'skipped',
      reason: 'existing-git',
    });
    expect(readFileSync(path.join(target, '.git'), 'utf8')).toBe('gitdir: /somewhere/else\n');
  });

  it('is not started inside another repository, whose index and history are left alone', async () => {
    git(at.root, 'init', '-q', '-b', 'trunk');
    writeFileSync(path.join(at.root, 'tracked.txt'), 'x\n');
    git(at.root, 'add', 'tracked.txt');
    git(at.root, 'commit', '-q', '-m', 'parent');
    const index = readFileSync(path.join(at.root, '.git', 'index'));
    const target = writtenApp();

    await expect(initRepository(target)).resolves.toStrictEqual({
      kind: 'skipped',
      reason: 'inside-repository',
    });
    expect(existsSync(path.join(target, '.git'))).toBe(false);
    expect(readFileSync(path.join(at.root, '.git', 'index'))).toStrictEqual(index);
    expect(git(at.root, 'log', '--format=%s')).toBe('parent');
  });

  it('is the new directory’s, even where GIT_DIR names another repository', async () => {
    const other = path.join(at.root, 'other');
    mkdirSync(other);
    git(other, 'init', '-q');
    const target = writtenApp();
    vi.stubEnv('GIT_DIR', path.join(other, '.git'));
    vi.stubEnv('GIT_WORK_TREE', other);

    await expect(initRepository(target)).resolves.toStrictEqual({ kind: 'initialized' });
    await expect(commitAll(target)).resolves.toStrictEqual({ kind: 'committed' });

    vi.stubEnv('GIT_DIR', undefined);
    vi.stubEnv('GIT_WORK_TREE', undefined);

    expect(git(target, 'ls-files')).toBe('package.json');
    expect(spawnSync('git', ['log'], { cwd: other }).status).not.toBe(0);
  });
});

describe('create-upwind and its repository', () => {
  beforeEach(() => {
    at.root = mkdtempSync(path.join(os.tmpdir(), 'create-upwind-run-'));
    isolate();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(at.root, { recursive: true, force: true });
  });

  it('marks success once and separates the dev commands from the optional preview', () => {
    const result = inTerminal({ FORCE_COLOR: '1' });

    expect(result.status).toBe(0);
    expect(result.stdout.split('🐬')).toHaveLength(2);
    expect(result.stdout).toContain('\u{1B}[1m🐬 Created app.');
    expect(result.stdout).toContain('\u{1B}[36mpnpm dev');
    expect(result.stdout).toContain('Try Workers locally');
    expect(result.stdout).toContain('pnpm preview --check');
  });

  it('keeps the heading and copyable commands with NO_COLOR', () => {
    const result = inTerminal({ NO_COLOR: '1' });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('🐬 Created app.');
    expect(result.stdout).not.toContain('\u{1B}');
    expect(result.stdout).toContain('  pnpm install\n  pnpm dev\n');
  });

  it.each([{ CI: '1' }, { TERM: 'dumb' }, { LC_ALL: 'C' }, { LC_CTYPE: 'en_US.ISO-8859-1' }])(
    'leaves out the dolphin for %j',
    (env) => {
      const result = inTerminal(env);

      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain('🐬');
    },
  );

  it('does not celebrate a failed run in a terminal', () => {
    writtenApp();
    const result = inTerminal({ NO_COLOR: '1' });

    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toContain('🐬');
  });

  it.runIf(POSIX)(
    'starts it before the install, and commits the lockfile the install wrote',
    () => {
      // The install sees the repository already there, and leaves a lockfile behind.
      const bin = fakePnpm(
        'test -d .git && echo started-first > install-saw-git; echo "lockfileVersion: 9" > pnpm-lock.yaml',
      );

      const run = create(['app', '--use-pnpm', '--no-agents-md'], {
        PATH: `${bin}${path.delimiter}${process.env['PATH'] ?? ''}`,
      });
      const app = path.join(at.root, 'app');

      expect(run.status).toBe(0);
      expect(run.stdout).toContain("Let's set up a Next.js app with Upwind");
      expect(run.stdout).toContain("If you're outside a Git repo");
      expect(run.stdout).toContain('Installing dependencies with pnpm.');
      expect(run.stdout).toContain('Git: a new repository on main, with a first commit.');
      expect(git(app, 'ls-files').split('\n')).toContain('pnpm-lock.yaml');
      expect(git(app, 'ls-files').split('\n')).toContain('install-saw-git');
      expect(git(app, 'status', '--porcelain')).toBe('');
    },
    60_000,
  );

  it.runIf(POSIX)(
    'keeps it when the install fails, says so, and exits 1 rather than reporting success',
    () => {
      const bin = fakePnpm('echo "install broke" >&2; exit 1');

      const run = create(['app', '--use-pnpm'], {
        PATH: `${bin}${path.delimiter}${process.env['PATH'] ?? ''}`,
      });
      const app = path.join(at.root, 'app');

      expect(run.status).toBe(1);
      expect(run.stdout).not.toContain('Created app.');
      expect(run.stderr).toContain('app was written, but the install did not finish.');
      expect(run.stderr).toContain('  pnpm install\n  git add -A && git commit -m');
      expect(existsSync(path.join(app, '.git'))).toBe(true);
      expect(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: app }).status).not.toBe(0);
    },
    60_000,
  );

  it('explains how to resume or migrate without changing an existing app', () => {
    const target = writtenApp();
    const run = create(['app', '--use-bun', '--skip-install']);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain('rerun just the install');
    expect(run.stderr).toContain('/docs/get-started/existing-app');
    expect(readFileSync(path.join(target, 'package.json'), 'utf8')).toBe('{"name":"app"}\n');
    expect(existsSync(path.join(target, 'app'))).toBe(false);
  });

  it.each([
    ['npm', 'npm run', '-- --check'],
    ['bun', 'bun run', '--check'],
    ['pnpm', 'pnpm', '--check'],
    ['yarn', 'yarn', '--check'],
  ])(
    'gives the %s commands for both ways of previewing the build',
    (manager, run, flag) => {
      const result = create(['app', '--no-git', '--skip-install', `--use-${manager}`]);

      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain('🐬');
      expect(result.stdout).not.toContain("If you're outside a Git repo");
      expect(result.stdout).not.toContain('Installing dependencies');
      expect(result.stdout).toContain(
        `${run} dev\n\nThat starts your usual Next.js dev server. Open /__upwind`,
      );
      expect(result.stdout).toContain('run these locally. No login needed.');
      expect(result.stdout).toContain(`${run} build\n  ${run} preview\n`);
      expect(result.stdout).toContain(`${run} preview ${flag}`);
    },
    60_000,
  );

  it('makes none with --no-git, and commits at once with --skip-install', () => {
    const none = create(['none', '--no-git', '--skip-install', '--use-pnpm']);
    const now = create(['now', '--skip-install', '--use-pnpm']);

    expect(none.status).toBe(0);
    expect(none.stdout).toContain('Git: no repository was made (--no-git).');
    expect(existsSync(path.join(at.root, 'none', '.git'))).toBe(false);
    expect(now.status).toBe(0);
    expect(git(path.join(at.root, 'now'), 'log', '--format=%s')).toBe(
      'Initial commit from create-upwind',
    );
    expect(now.stdout).toContain('Next:\n  cd now\n  pnpm install\n  pnpm dev');
  }, 60_000);
});
