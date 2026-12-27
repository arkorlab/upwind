import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildCache, COMPILED_FILES } from '../src/build-cache.ts';
import type { BuildContext } from '../src/collect.ts';
import { takeFilesOfAnotherCheckout } from '../src/worktree-files.ts';

/**
 * The first build of a new worktree starts from what another checkout of the repository compiled,
 * where the project has Next.js do the same with its own cache. The repositories here are Git's own:
 * where it writes what it knows of its worktrees is what the code under test reads.
 */

const FILES = '.next/cache/upwind/files';
const HOUR_MS = 3_600_000;
const FIVE_DAYS = 120;
const SEEDED: { readonly turbopackSeedCacheFromWorktree?: boolean } = {
  turbopackSeedCacheFromWorktree: true,
};

/** Runs Git as it is where nothing is configured: the tests' repositories are nobody's. */
function git(directory: string, ...args: readonly string[]): void {
  const settings = ['user.name=test', 'user.email=test@example.com', 'protocol.file.allow=always'];
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- the developer's own Git
  execFileSync('git', [...settings.flatMap((setting) => ['-c', setting]), ...args], {
    cwd: directory,
    stdio: 'pipe',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
}

/** A repository with one commit. */
async function repository(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  git(directory, 'init', '--quiet', '--initial-branch=main');
  await writeFile(path.join(directory, 'package.json'), '{}');
  git(directory, 'add', '.');
  git(directory, 'commit', '--quiet', '--message=app');
}

/** Has `project` hold these files as a build left them, `hours` ago. */
async function compiledIn(project: string, names: readonly string[], hours = 0): Promise<void> {
  const directory = path.join(project, FILES);
  await mkdir(directory, { recursive: true });
  const used = new Date(Date.now() - hours * HOUR_MS);
  for (const name of names) {
    await writeFile(path.join(directory, name), `${name} of ${path.basename(project)}`);
    await utimes(path.join(directory, name), used, used);
  }
  await utimes(directory, used, used);
}

/** The files `project` has, each with what is in it. */
async function filesOf(project: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  const names = await readdir(path.join(project, FILES));
  for (const name of names) {
    found[name] = await readFile(path.join(project, FILES, name), 'utf8');
  }
  return found;
}

/** The start of a build's Functions, in a project whose `next.config` has this under `experimental`. */
function build(project: string, experimental = SEEDED): void {
  takeFilesOfAnotherCheckout({
    distDir: path.join(project, '.next'),
    config: { experimental } as BuildContext['config'],
  });
}

describe('the server files another checkout compiled', () => {
  let root: string;
  let main: string;
  const said: string[] = [];

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-worktree-files-'));
    root = await realpath(temporary);
    main = path.join(root, 'main');
    said.length = 0;
    for (const method of ['log', 'warn'] as const) {
      vi.spyOn(console, method).mockImplementation((line: string) => {
        said.push(line);
      });
    }
    await repository(main);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  /** A new worktree of a repository, at this path beside it. */
  function worktree(name: string, of = main): string {
    const directory = path.join(root, name);
    git(of, 'worktree', 'add', '--quiet', '-b', path.basename(name), directory);
    return directory;
  }

  it('are what a new worktree starts from, without a copy of them', async () => {
    await compiledIn(main, ['a.json', 'b.json']);
    const agent = worktree('agent');
    build(agent);

    await expect(filesOf(agent)).resolves.toStrictEqual({
      'a.json': 'a.json of main',
      'b.json': 'b.json of main',
    });
    expect(said).toStrictEqual([
      `@stayingupwind/adapter: this worktree starts from the server files compiled in ${path.join(main, FILES)}`,
    ]);

    const [there, here] = await Promise.all(
      [main, agent].map((project) => stat(path.join(project, FILES, 'a.json'))),
    );

    expect(here?.ino).toBe(there?.ino);
  });

  it('are those of the checkout that was built last, whichever it is', async () => {
    const [first, second, third] = [worktree('first'), worktree('second'), worktree('third')];
    await compiledIn(main, ['old.json'], 5);
    await compiledIn(first, ['old.json', 'new.json'], 1);
    await compiledIn(second, ['old.json'], 3);
    build(third);

    await expect(filesOf(third)).resolves.toStrictEqual({
      'new.json': 'new.json of first',
      'old.json': 'old.json of first',
    });
  });

  it('are those of the last build to compile one, not to ask for one that both have', async () => {
    const [first, second] = [worktree('first'), worktree('second')];
    await compiledIn(main, ['shared.json'], 5);
    build(first);
    await writeFile(path.join(first, FILES, 'new.json'), 'new.json of first');
    // Asked for again, there or here: the two are one file, and it is the last that was.
    const now = new Date();
    await utimes(path.join(main, FILES, 'shared.json'), now, now);
    build(second);

    await expect(filesOf(second)).resolves.toStrictEqual({
      'new.json': 'new.json of first',
      'shared.json': 'shared.json of main',
    });
  });

  it('are those of a checkout that compiled them, not of one that took them and let go of some', async () => {
    const [first, second] = [worktree('first'), worktree('second')];
    await compiledIn(main, ['old.json'], FIVE_DAYS);
    await compiledIn(main, ['new.json'], 1);
    build(first);
    // Its Functions are built, of files that are all there: those of days before the last are dropped.
    buildCache(path.join(first, '.next'), COMPILED_FILES);
    build(second);

    await expect(filesOf(first)).resolves.toStrictEqual({ 'new.json': 'new.json of main' });
    await expect(filesOf(second)).resolves.toStrictEqual({
      'new.json': 'new.json of main',
      'old.json': 'old.json of main',
    });
  });

  it('are found at the same place in a monorepo', async () => {
    await compiledIn(main, ['root.json']);
    await compiledIn(path.join(main, 'apps/web'), ['web.json']);
    const agent = worktree('agent');
    build(path.join(agent, 'apps/web'));

    await expect(filesOf(path.join(agent, 'apps/web'))).resolves.toStrictEqual({
      'web.json': 'web.json of web',
    });
  });

  it('are found from a worktree inside the checkout, and from one that Git links by a relative path', async () => {
    await compiledIn(main, ['a.json']);
    const inside = worktree('main/.worktrees/agent');
    // What `git worktree add --relative-paths` writes, from Git 2.48.
    const file = path.join(inside, '.git');
    const text = await readFile(file, 'utf8');
    const gitdir = text.trim().slice('gitdir: '.length);
    // Git hides the file on Windows, which then lets nobody write over it.
    await rm(file);
    await writeFile(file, `gitdir: ${path.relative(inside, gitdir)}\n`);
    await writeFile(path.join(gitdir, 'gitdir'), `${path.relative(gitdir, file)}\n`);
    build(inside);

    await expect(filesOf(inside)).resolves.toStrictEqual({ 'a.json': 'a.json of main' });
  });

  it('are found beside a bare repository, which has no checkout of its own', async () => {
    const bare = path.join(root, 'app.git');
    git(root, 'clone', '--quiet', '--bare', main, bare);
    const [built, agent] = [worktree('built', bare), worktree('agent', bare)];
    await compiledIn(built, ['a.json']);
    build(agent);

    await expect(filesOf(agent)).resolves.toStrictEqual({ 'a.json': 'a.json of built' });
  });

  it('are left alone where the project has not said so, or has files of its own', async () => {
    await compiledIn(main, ['a.json']);
    const agent = worktree('agent');
    build(agent, { turbopackSeedCacheFromWorktree: false });
    build(agent, {});

    expect(existsSync(path.join(agent, FILES))).toBe(false);

    await compiledIn(agent, ['own.json']);
    build(agent);

    await expect(filesOf(agent)).resolves.toStrictEqual({ 'own.json': 'own.json of agent' });
    expect(said).toStrictEqual([]);
  });

  it('are not taken by the main checkout, or by another repository inside a worktree', async () => {
    const agent = worktree('agent');
    await compiledIn(agent, ['a.json']);
    build(main);

    expect(existsSync(path.join(main, FILES))).toBe(false);

    // A submodule has a file for a `.git` as well, which leads to the repository around it.
    const library = path.join(root, 'library');
    await repository(library);
    git(main, 'submodule', '--quiet', 'add', library, 'library');
    await compiledIn(main, ['a.json']);
    const nested = path.join(agent, 'nested');
    await repository(nested);
    build(path.join(main, 'library'));
    build(nested);

    expect(existsSync(path.join(main, 'library', FILES))).toBe(false);
    expect(existsSync(path.join(nested, FILES))).toBe(false);
    expect(said).toStrictEqual([]);
  });

  it('are compiled here where none can be found', async () => {
    const [agent, removed] = [worktree('agent'), worktree('removed')];
    await rm(removed, { recursive: true });
    build(agent);

    expect(existsSync(path.join(agent, FILES))).toBe(false);

    // Not a repository at all, as in a container that was given the source alone.
    const copy = path.join(root, 'copy');
    await mkdir(copy);
    build(copy);

    expect(existsSync(path.join(copy, FILES))).toBe(false);
    expect(said).toStrictEqual([]);
  });

  it('do not fail the build where they cannot be taken', async () => {
    await compiledIn(main, ['a.json']);
    const agent = worktree('agent');
    await writeFile(path.join(agent, '.next'), 'not a directory');
    build(agent);

    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/this worktree compiles every server file itself, .*ENOTDIR/u);
  });

  it('are whole or not there, after a build that was stopped as it took them', async () => {
    await compiledIn(main, ['a.json', 'b.json']);
    const agent = worktree('agent');
    const taking = path.join(agent, `${FILES}.taking`);
    await mkdir(taking, { recursive: true });
    await writeFile(path.join(taking, 'half.json'), 'half');
    build(agent);

    await expect(filesOf(agent)).resolves.toStrictEqual({
      'a.json': 'a.json of main',
      'b.json': 'b.json of main',
    });
    expect(existsSync(taking)).toBe(false);
  });
});
