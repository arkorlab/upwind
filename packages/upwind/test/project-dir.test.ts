import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ensureIdentity, statePath } from '@stayingupwind/telemetry';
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

  // What the link leads to is what telemetry made, which made a directory of the link.
  it('is what a link to nothing is, with telemetry kept in what the link leads to', async () => {
    const dir = await project();
    symlinkSync('gone', path.join(dir, 'linked'), 'dir');
    const before = readdirSync(dir, { recursive: true });
    const result = run(dir, ['build', 'linked'], {
      ...PRINTED_TELEMETRY,
      UPWIND_TELEMETRY_CONFIG_DIR: path.join('gone', '.telemetry'),
    });

    expect(result).toStrictEqual({
      status: 1,
      stdout: '',
      stderr: refused('build', `there is no directory at ${path.join(dir, 'linked')}`),
    });
    expect(readdirSync(dir, { recursive: true })).toStrictEqual(before);
  });

  // Telemetry reads the `..` as it is written, so its state is in the directory that is not there;
  // the system would read it after the link, and find the state in `real`.
  it('is said with telemetry kept past a `..` that follows a link, too', async () => {
    const dir = await project();
    mkdirSync(path.join(dir, 'real', 'child'), { recursive: true });
    symlinkSync(path.join('real', 'child'), path.join(dir, 'linked'), 'dir');
    const before = readdirSync(dir, { recursive: true });
    const result = run(dir, ['build', MISSING], {
      ...PRINTED_TELEMETRY,
      UPWIND_TELEMETRY_CONFIG_DIR: ['linked', '..', MISSING, '.telemetry'].join(path.sep),
    });

    expect(result).toStrictEqual({
      status: 1,
      stdout: '',
      stderr: refused('build', `there is no directory at ${path.join(dir, MISSING)}`),
    });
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

  // Nothing is made beneath a file, so telemetry told to keep its state there is started all the
  // same: it has nowhere to keep an ID, and the run is one more refused run.
  it('is not what a file is: its run is counted with telemetry kept beneath the file, too', async () => {
    const dir = await project();
    const result = run(dir, ['build', 'package.json'], {
      ...PRINTED_TELEMETRY,
      UPWIND_TELEMETRY_CONFIG_DIR: path.join('package.json', '.telemetry'),
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      refused('build', `${path.join(dir, 'package.json')} is not a directory`),
    );
    expect(result.stderr).toContain('[upwind telemetry] command completed');
    expect(result.stderr).toContain('"usage_error": true');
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

/**
 * A place for `wouldMake` to be asked of: the directories and the links (`[what it says, where]`)
 * that are there, then what telemetry is told to keep its state in and the directory a command was
 * given. Each path is within the test's own directory, and a link that says `/…` says a whole path.
 */
interface Place {
  readonly made: boolean;
  readonly name: string;
  readonly dirs?: readonly string[];
  readonly files?: readonly string[];
  readonly links?: readonly (readonly [says: string, at: string])[];
  readonly kept: string;
  readonly projectDir: string;
}

const PLACES: readonly Place[] = [
  { made: true, name: 'what is kept is the directory', kept: 'app', projectDir: 'app' },
  { made: true, name: 'it is beneath the directory', kept: 'app/a/b', projectDir: 'app' },
  { made: false, name: 'it is above the directory', kept: '.telemetry', projectDir: 'app' },
  { made: false, name: 'it is beside the directory', kept: 'app-state', projectDir: 'app' },
  { made: false, name: 'the directory is there', dirs: ['app'], kept: 'app/a', projectDir: 'app' },
  { made: false, name: 'a file is there', files: ['app'], kept: 'app/a', projectDir: 'app' },
  { made: false, name: 'it is beneath a file', files: ['f'], kept: 'f/app/a', projectDir: 'f/app' },
  {
    made: true,
    name: 'the directory is spelt through a link',
    dirs: ['real'],
    links: [['/real', 'linked']],
    kept: 'real/app/a',
    projectDir: 'linked/app',
  },
  {
    made: true,
    name: 'what is kept is spelt through a link',
    dirs: ['real'],
    links: [['/real', 'linked']],
    kept: 'linked/app/a',
    projectDir: 'real/app',
  },
  {
    made: true,
    name: 'the directory is a link to nothing, and what is kept is in what it leads to',
    links: [['/gone', 'linked']],
    kept: 'gone/a',
    projectDir: 'linked',
  },
  {
    made: true,
    name: 'a link to nothing says a name beside it',
    links: [['gone', 'linked']],
    kept: 'gone/a',
    projectDir: 'linked',
  },
  {
    made: true,
    name: 'one link to nothing leads to the next',
    links: [
      ['second', 'linked'],
      ['/gone', 'second'],
    ],
    kept: 'gone/a',
    projectDir: 'linked',
  },
  {
    made: true,
    name: 'the directory is beneath a link to nothing',
    links: [['/gone', 'linked']],
    kept: 'gone/app/a',
    projectDir: 'linked/app',
  },
  {
    made: false,
    name: 'what is kept is beside what a link to nothing leads to',
    links: [['/gone', 'linked']],
    kept: 'other/a',
    projectDir: 'linked',
  },
  {
    made: false,
    name: 'it is in what the link leads to, and the directory is beneath that elsewhere',
    links: [['/gone', 'linked']],
    kept: 'gone/a',
    projectDir: 'linked/app',
  },
  {
    made: true,
    name: 'a link to nothing says `..` in a directory that is reached by a link',
    dirs: ['deep/real'],
    links: [
      ['/deep/real', 'short'],
      ['../gone', 'deep/real/linked'],
    ],
    kept: 'deep/gone/a',
    projectDir: 'short/linked',
  },
  {
    made: true,
    name: 'a link to nothing says `..` after a link',
    dirs: ['far/child'],
    links: [
      ['/far/child', 'near'],
      ['near/../gone', 'linked'],
    ],
    kept: 'far/gone/a',
    projectDir: 'linked',
  },
  {
    made: false,
    name: 'that link is read as one path, which is not where it leads',
    dirs: ['far/child'],
    links: [
      ['/far/child', 'near'],
      ['near/../gone', 'linked'],
    ],
    kept: 'gone/a',
    projectDir: 'linked',
  },
  {
    made: true,
    name: 'what is kept says `..` after a link, which telemetry reads as it is written',
    dirs: ['real/child'],
    links: [['/real/child', 'linked']],
    kept: 'linked/../app/a',
    projectDir: 'app',
  },
  {
    made: false,
    name: 'that `..` is read after the link, as the system would',
    dirs: ['real/child'],
    links: [['/real/child', 'linked']],
    kept: 'linked/../app/a',
    projectDir: 'real/app',
  },
  {
    made: false,
    name: 'what is kept is spelt through a link to nothing, which nothing is made through',
    links: [['/app', 'linked']],
    kept: 'linked/a',
    projectDir: 'app',
  },
  {
    made: false,
    name: 'the directory is a link to itself',
    links: [['/loop', 'loop']],
    kept: 'loop/a',
    projectDir: 'loop',
  },
];

/** A path of a place as this system writes it, with every `..` left as it is written. */
function written(parts: string): string {
  return parts.split('/').join(path.sep);
}

function within(dir: string, parts: string): string {
  return `${dir}${path.sep}${written(parts)}`;
}

/** Lay a place out in a directory of its own, and return that directory. */
function laidOut({ dirs = [], files = [], links = [] }: Place): string {
  const dir = emptyDirectory();
  for (const made of dirs) {
    mkdirSync(within(dir, made), { recursive: true });
  }
  for (const file of files) {
    writeFileSync(within(dir, file), '');
  }
  for (const [says, at] of links) {
    const whole = says.startsWith('/') ? within(dir, says.slice(1)) : written(says);
    // Each is a link to a directory, which Windows has to be told of one that leads to nothing.
    symlinkSync(whole, within(dir, at), 'dir');
  }
  return dir;
}

function isDirectory(target: string): boolean {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}

/** Whether telemetry, started with its state kept in `kept`, made a directory of `projectDir`. */
function madeByTelemetry(kept: string, projectDir: string): boolean {
  const was = isDirectory(projectDir);
  // What a run does to the disk where it starts telemetry: the state's directory, then the state.
  ensureIdentity(statePath(kept));
  return !was && isDirectory(projectDir);
}

describe('wouldMake', () => {
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(PLACES)('is $made, as telemetry then does, where $name', async (place) => {
    const dir = laidOut(place);
    const kept = within(dir, place.kept);
    const projectDir = within(dir, place.projectDir);
    const said = await wouldMake(kept, projectDir);

    expect({ said, done: madeByTelemetry(kept, projectDir) }).toStrictEqual({
      said: place.made,
      done: place.made,
    });
  });

  it('is false for a command that takes no directory', async () => {
    const kept = path.join(emptyDirectory(), MISSING);

    await expect(wouldMake(kept, undefined)).resolves.toBe(false);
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
