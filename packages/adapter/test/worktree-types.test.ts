import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import typescript from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { beginBuild, type BuildConfig } from '../src/build-config.ts';
import { git, repository } from './checkouts.ts';

/**
 * The type check of a new worktree's first build starts from TypeScript's record of one in another
 * checkout of the repository, where the project has Next.js start from its cache.
 */

const RECORD = '.next/cache/.tsbuildinfo';
const HOUR_MS = 3_600_000;
const SEEDED = { experimental: { turbopackSeedCacheFromWorktree: true }, typescript: {} };

const SOURCES = {
  // What TypeScript has to know of the language, in place of its own megabytes of it.
  'globals.d.ts': `interface Array<T> {}
interface Boolean {}
interface CallableFunction {}
interface Function {}
interface IArguments {}
interface NewableFunction {}
interface Number {}
interface Object {}
interface RegExp {}
interface String {}
`,
  'price.ts': 'export const price: number = 1;\n',
  'cart.ts': "import { price } from './price';\nexport const total: number = price;\n",
  'about.ts': "export const about: string = 'us';\n",
};

/** Checks a project's types as Next.js has TypeScript do it, and says which files that came to look at. */
function check(project: string): { readonly looked: Set<string>; readonly errors: string[] } {
  const program = typescript.createIncrementalProgram({
    rootNames: Object.keys(SOURCES).map((name) => path.join(project, name)),
    options: {
      noEmit: true,
      noLib: true,
      types: [],
      incremental: true,
      tsBuildInfoFile: path.join(project, RECORD),
    },
  });
  const looked = new Set<string>();
  const errors: string[] = [];
  for (;;) {
    const next = program.getSemanticDiagnosticsOfNextAffectedFile();
    if (next === undefined) break;
    if ('fileName' in next.affected) looked.add(path.basename(next.affected.fileName));
    for (const { messageText } of next.result) {
      errors.push(typescript.flattenDiagnosticMessageText(messageText, '\n'));
    }
  }
  program.emit();
  return { looked, errors };
}

/** The start of a production build of a project with this `next.config`. */
function build(project: string, config: unknown = SEEDED): void {
  // Each is a build of its own, which another process would run.
  vi.stubEnv('UPWIND_BUILD_BEGUN', '');
  beginBuild(config as BuildConfig, project);
}

/** Has `project` hold the record of a check, made `hours` ago. */
async function recordIn(project: string, text: string, hours: number): Promise<void> {
  const file = path.join(project, RECORD);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  const written = new Date(Date.now() - hours * HOUR_MS);
  await utimes(file, written, written);
}

const recordOf = async (project: string): Promise<string> =>
  readFile(path.join(project, RECORD), 'utf8');

describe('the type check of another checkout', () => {
  let root: string;
  let main: string;
  const said: string[] = [];

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-worktree-types-'));
    root = await realpath(temporary);
    main = path.join(root, 'main');
    said.length = 0;
    for (const method of ['log', 'warn'] as const) {
      vi.spyOn(console, method).mockImplementation((line: string) => {
        said.push(line);
      });
    }
    await repository(main, SOURCES);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  /** A new worktree of the repository, beside its main checkout. */
  function worktree(name: string): string {
    const directory = path.join(root, name);
    git(main, 'worktree', 'add', '--quiet', '-b', name, directory);
    return directory;
  }

  it('leaves that of a new worktree with what is different there', async () => {
    expect(check(main)).toStrictEqual({ looked: new Set(Object.keys(SOURCES)), errors: [] });

    const agent = worktree('agent');
    await writeFile(path.join(agent, 'price.ts'), "export const price: string = '1';\n");
    const before = await recordOf(main);
    build(agent);

    expect(said).toStrictEqual([
      `@stayingupwind/adapter: this worktree starts from the type check kept in ${path.join(main, RECORD)}`,
    ]);
    expect(check(agent)).toStrictEqual({
      looked: new Set(['cart.ts', 'price.ts']),
      errors: ["Type 'string' is not assignable to type 'number'."],
    });

    // The record of the worktree is one of its own: writing it wrote nothing over there.
    await expect(recordOf(main)).resolves.toBe(before);
    await expect(recordOf(agent)).resolves.not.toBe(before);
  });

  it('is that of the checkout which made one last, whichever it is', async () => {
    const [first, second, third] = [worktree('first'), worktree('second'), worktree('third')];
    await recordIn(main, 'of main', 3);
    await recordIn(first, 'of first', 1);
    build(second);

    await expect(recordOf(second)).resolves.toBe('of first');

    // The second only took one: the main checkout has made another since the first did.
    await recordIn(main, 'of main again', 0.5);
    build(third);

    await expect(recordOf(third)).resolves.toBe('of main again');
  });

  it('is as old where it was taken as where it was made', async () => {
    await recordIn(main, 'of main', 3);
    const agent = worktree('agent');
    build(agent);
    const [there, here] = await Promise.all(
      [main, agent].map((project) => stat(path.join(project, RECORD))),
    );

    expect(here?.mtime).toStrictEqual(there?.mtime);
  });

  it.each([
    ['did not say so', { experimental: {}, typescript: {} }],
    ['checks no types as it builds', { ...SEEDED, typescript: { ignoreBuildErrors: true } }],
  ])('is not taken where the project %s', async (_, config) => {
    await recordIn(main, 'of main', 1);
    const agent = worktree('agent');
    build(agent, config);

    expect(existsSync(path.join(agent, RECORD))).toBe(false);
    expect(said).toStrictEqual([]);
  });

  it('is not taken where the worktree has made one, or where there is none', async () => {
    const agent = worktree('agent');
    build(agent);

    expect(existsSync(path.join(agent, '.next'))).toBe(false);

    await recordIn(main, 'of main', 1);
    await recordIn(agent, 'its own', 2);
    build(agent);

    await expect(recordOf(agent)).resolves.toBe('its own');
    expect(said).toStrictEqual([]);
  });

  it('is made anew where the record was cut off as it was taken', async () => {
    check(main);
    const whole = await recordOf(main);
    await recordIn(main, whole.slice(0, whole.length / 2), 1);
    const agent = worktree('agent');
    build(agent);

    expect(check(agent)).toStrictEqual({ looked: new Set(Object.keys(SOURCES)), errors: [] });
  });

  it('does not fail the build where it cannot be taken', async () => {
    await recordIn(main, 'of main', 1);
    const agent = worktree('agent');
    await writeFile(path.join(agent, '.next'), 'not a directory');
    build(agent);

    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/this worktree checks the types of every file, .*ENOTDIR/u);
  });
});
