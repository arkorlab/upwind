import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { directoryAsked } from '../src/asked.ts';
import { COMMANDS } from '../src/commands.ts';
import { renderHelp } from '../src/help.ts';
import { ownVersion } from '../src/manifest.ts';
import { inItsDirectory, wouldMake } from '../src/project-dir.ts';
import { projectWith } from './deploy/project.ts';

/**
 * That a directory which is not there is refused as that, by every command whose help says it takes
 * one, before the command does anything. Each used to go on: an installed `upwind build` made the
 * directory, and the others said what to install, set or build first in a project that was never
 * looked at.
 */

const CLI = path.join(import.meta.dirname, '../src/cli.ts');
const MISSING = 'no-such-directory';
const roots: string[] = [];

/** An empty directory of the test's own, by the path the system calls it. */
function emptyDirectory(): string {
  const made = mkdtempSync(path.join(tmpdir(), 'upwind-project-dir-'));
  // As the command itself names it: a temporary directory is a link on some systems.
  const root = realpathSync(made);
  roots.push(root);
  return root;
}

/**
 * A project with the adapter and a `next` installed: where `upwind build no-such-directory` got as
 * far as starting Next.js in a directory that is not there. The `next` is a command that only fails,
 * and that a run refused in time never starts.
 */
async function project(): Promise<string> {
  const dir = projectWith({ dir: emptyDirectory(), adapterVersion: await ownVersion() });
  const next = path.join(dir, 'node_modules', 'next');
  mkdirSync(next);
  writeFileSync(
    path.join(next, 'package.json'),
    JSON.stringify({ name: 'next', version: '16.5.3', bin: { next: './bin.js' } }),
  );
  writeFileSync(path.join(next, 'bin.js'), 'process.exit(1);\n');
  return dir;
}

/** Telemetry that records nothing, which is how a run here is unless it asks otherwise. */
const NO_TELEMETRY = { UPWIND_TELEMETRY_DISABLED: '1' };

/** Telemetry that prints what it would send and sends nothing: it keeps its state as it does. */
const PRINTED_TELEMETRY = { UPWIND_TELEMETRY_DEBUG: '1' };

/** `upwind` run in `cwd`, with a home of its own, no credential and nothing sent. */
function run(
  cwd: string,
  args: readonly string[],
  telemetry: Readonly<Record<string, string>> = NO_TELEMETRY,
): { status: number | null; stdout: string; stderr: string } {
  const home = path.join(emptyDirectory(), 'home');
  mkdirSync(home);
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      NODE_ENV: 'test',
      PATH: process.env['PATH'] ?? '',
      ...(process.env['SystemRoot'] !== undefined && { SystemRoot: process.env['SystemRoot'] }),
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      APPDATA: path.join(home, 'AppData', 'Roaming'),
      ...telemetry,
      NO_COLOR: '1',
    },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** What a command says of arguments it could not use: what was wrong, and where its help is. */
function refused(command: string, wrong: string): string {
  return `upwind: ${wrong}\nRun \`upwind ${command} --help\` for its examples and options.\n`;
}

interface Given {
  readonly called: string;
  readonly args: readonly string[];
}

/** A command's arguments under each name it answers to, with `MISSING` for its directory. */
function givenTo({ name, aliases = [], usage }: (typeof COMMANDS)[number]): Given[] {
  // `upwind inspect <path> [directory]`: the path asked comes first.
  const first = usage.some((line) => line.includes('<path>')) ? ['/'] : [];
  return [name, ...aliases].map((called) => ({ called, args: [called, ...first, MISSING] }));
}

/**
 * Every command whose usage has a directory in it: read from the definitions, so that a command
 * added with one is asked too.
 */
const GIVEN_A_DIRECTORY = COMMANDS.filter(({ usage }) =>
  usage.some((line) => line.includes('[directory]')),
).flatMap((command) => givenTo(command));

describe('a directory that is not there', () => {
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('is asked of every command that takes a directory', () => {
    expect(GIVEN_A_DIRECTORY.map(({ called }) => called)).toStrictEqual([
      'dev',
      'build',
      'preview',
      'inspect',
      'start',
      'deploy',
      'deployments',
      'rollback',
      'destroy',
      'try',
      'migrate',
      'init',
    ]);
  });

  // Telemetry is on here, with its state kept in the directory that is not there, named from where
  // the run is as the directory is. It starts before a command reads its arguments and makes the
  // directory its state is kept in, so it made the one the command was given, which the command
  // then took for a project and went on in.
  it.each(GIVEN_A_DIRECTORY)(
    'is what `upwind $called` says, and nothing is made: not by telemetry, kept in it, either',
    async ({ called, args }) => {
      const dir = await project();
      const before = readdirSync(dir, { recursive: true });
      const result = run(dir, args, {
        ...PRINTED_TELEMETRY,
        UPWIND_TELEMETRY_CONFIG_DIR: path.join(MISSING, '.telemetry'),
      });

      expect(result).toStrictEqual({
        status: 1,
        stdout: '',
        stderr: refused(called, `there is no directory at ${path.join(dir, MISSING)}`),
      });
      expect(readdirSync(dir, { recursive: true })).toStrictEqual(before);
    },
  );

  it('is a run counted as any refused one is, where telemetry keeps its state elsewhere', async () => {
    const dir = await project();
    const before = readdirSync(dir, { recursive: true });
    const result = run(dir, ['build', MISSING], PRINTED_TELEMETRY);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      refused('build', `there is no directory at ${path.join(dir, MISSING)}`),
    );
    expect(result.stderr).toContain('[upwind telemetry] command completed');
    expect(result.stderr).toContain('"usage_error": true');
    expect(readdirSync(dir, { recursive: true })).toStrictEqual(before);
  });

  it('is said before a build for Node.js starts one, too', async () => {
    const dir = await project();
    const result = run(dir, ['build', MISSING, '--target=node']);

    expect(result.stderr).toBe(
      refused('build', `there is no directory at ${path.join(dir, MISSING)}`),
    );
    expect(existsSync(path.join(dir, MISSING))).toBe(false);
  });

  it('is the result a program that asked for JSON gets', async () => {
    const dir = await project();
    const result = run(dir, ['deploy', MISSING, '--dry-run', '--json']);
    const message = `there is no directory at ${path.join(dir, MISSING)}\nRun \`upwind deploy --help\` for its examples and options.`;

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toStrictEqual({
      command: 'deploy',
      ok: false,
      exitCode: 1,
      error: { message },
    });
    expect(result.stderr).toBe(`upwind: ${message}\n`);
  });

  it('is no error where help is asked: an answer reads no project', async () => {
    const dir = await project();
    const result = run(dir, ['build', MISSING, '--help']);

    expect(result).toStrictEqual({
      status: 0,
      stdout: renderHelp('build', { color: false, width: 80 }),
      stderr: '',
    });
  });

  it('is told apart from a file, which is named as one that is no directory', async () => {
    const dir = await project();
    const result = run(dir, ['build', 'package.json']);

    expect(result).toStrictEqual({
      status: 1,
      stdout: '',
      stderr: refused('build', `${path.join(dir, 'package.json')} is not a directory`),
    });
  });
});

describe('inItsDirectory', () => {
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns the request where its directory is one, or a link to one', async () => {
    const dir = emptyDirectory();
    mkdirSync(path.join(dir, 'app'));
    symlinkSync(path.join(dir, 'app'), path.join(dir, 'linked'));
    const direct = { answer: undefined, options: { projectDir: path.join(dir, 'app') } };
    const linked = { answer: undefined, options: { projectDir: path.join(dir, 'linked') } };

    await expect(inItsDirectory(direct)).resolves.toBe(direct);
    await expect(inItsDirectory(linked)).resolves.toBe(linked);
  });

  it('returns a request for an answer as it is: it names no directory to look at', async () => {
    const request = { answer: 'help' as const };

    await expect(inItsDirectory(request)).resolves.toBe(request);
  });

  it('refuses a path nothing is at, one beneath a file, and a link to nothing', async () => {
    const dir = emptyDirectory();
    writeFileSync(path.join(dir, 'file.txt'), '');
    symlinkSync(path.join(dir, 'gone'), path.join(dir, 'dangling'));

    for (const name of ['gone', path.join('file.txt', 'app'), 'dangling']) {
      const projectDir = path.join(dir, name);

      await expect(inItsDirectory({ answer: undefined, options: { projectDir } })).rejects.toThrow(
        new Error(`there is no directory at ${projectDir}`),
      );
    }
  });

  it('says what the system said of a path that leads nowhere it can follow', async () => {
    const dir = emptyDirectory();
    const projectDir = path.join(dir, 'loop');
    symlinkSync(projectDir, projectDir);

    await expect(inItsDirectory({ answer: undefined, options: { projectDir } })).rejects.toThrow(
      `the directory at ${projectDir} cannot be read: ELOOP`,
    );
  });

  it('refuses a file, and says that it is one', async () => {
    const dir = emptyDirectory();
    const projectDir = path.join(dir, 'file.txt');
    writeFileSync(projectDir, '');

    await expect(inItsDirectory({ answer: undefined, options: { projectDir } })).rejects.toThrow(
      new Error(`${projectDir} is not a directory`),
    );
  });
});

describe('wouldMake', () => {
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('holds where nothing is at the directory, and what is kept is that path or beneath it', async () => {
    const projectDir = path.join(emptyDirectory(), MISSING);

    await expect(wouldMake(projectDir, projectDir)).resolves.toBe(true);
    await expect(wouldMake(path.join(projectDir, '.telemetry'), projectDir)).resolves.toBe(true);
    await expect(wouldMake(path.join(projectDir, 'a', 'b'), projectDir)).resolves.toBe(true);
  });

  it('holds by where the two lead, whichever was spelt through a link', async () => {
    const dir = emptyDirectory();
    mkdirSync(path.join(dir, 'real'));
    symlinkSync(path.join(dir, 'real'), path.join(dir, 'linked'));
    const real = path.join(dir, 'real', MISSING);
    const linked = path.join(dir, 'linked', MISSING);

    await expect(wouldMake(path.join(linked, '.telemetry'), real)).resolves.toBe(true);
    await expect(wouldMake(path.join(real, '.telemetry'), linked)).resolves.toBe(true);
  });

  it('does not hold for what is kept above the directory or beside it', async () => {
    const dir = emptyDirectory();
    const projectDir = path.join(dir, MISSING);

    await expect(wouldMake(dir, projectDir)).resolves.toBe(false);
    await expect(wouldMake(`${projectDir}-state`, projectDir)).resolves.toBe(false);
    await expect(wouldMake(path.join(dir, 'config', 'upwind'), projectDir)).resolves.toBe(false);
  });

  it('does not hold where the directory is there, or the command takes none', async () => {
    const dir = emptyDirectory();

    await expect(wouldMake(path.join(dir, '.telemetry'), dir)).resolves.toBe(false);
    await expect(wouldMake(path.join(dir, '.telemetry'), undefined)).resolves.toBe(false);
  });
});

describe('directoryAsked', () => {
  it('is the directory a command was given, and where the run is where it was given none', () => {
    expect(directoryAsked('build', ['app', '--target=node'])).toBe(path.resolve('app'));
    expect(directoryAsked('init', ['--dry-run', 'app'])).toBe(path.resolve('app'));
    expect(directoryAsked('deploy', ['--', '--help'])).toBe(path.resolve('--help'));
    expect(directoryAsked('dev', ['--port', '3000'])).toBe(path.resolve('.'));
  });

  it('is what follows the path that `upwind inspect` is asked', () => {
    expect(directoryAsked('inspect', ['/blog', 'app'])).toBe(path.resolve('app'));
    expect(directoryAsked('inspect', ['/blog'])).toBe(path.resolve('.'));
  });

  it('is nothing for an answer, for arguments not understood, and for a command that takes none', () => {
    expect(directoryAsked('build', ['app', '--version'])).toBeUndefined();
    expect(directoryAsked('build', ['app', '--no-such-option'])).toBeUndefined();
    expect(directoryAsked('telemetry', ['status'])).toBeUndefined();
    expect(directoryAsked('no-such-command', ['app'])).toBeUndefined();
  });
});
