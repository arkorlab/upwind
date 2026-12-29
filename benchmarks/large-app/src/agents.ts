/**
 * Measures what several changes to one application cost, each made and built in a Git worktree of its
 * own: coding agents that work side by side, or pull requests that come one after another.
 *
 *   node src/agents.ts <app> --out <dir> [--changes 4] [--at-once 4] [--builds 1] [--runs 1]
 *                      [--seeded] [--without-upwind] [--label name] [--wrap 'systemd-run …']
 *                      [--stop-above-mib 12000] [--timeout-minutes 30]
 *
 * The application is one `generate.ts` wrote, with what builds it installed. It becomes a repository,
 * and is built once, which is not counted: the checkout the changes start from. Each change is then
 * given a new worktree beside it and an install from the lockfile, edits a route of its own, and is
 * built, `--builds` times over. With `--seeded`, the application has Next.js start a new worktree
 * from another checkout's cache (`experimental.turbopackSeedCacheFromWorktree`). With
 * `--without-upwind`, all of them are its own `next build`, as of an application without Upwind.
 *
 * A line of `<out>/agents.jsonl` is one run: how long all of the builds took together, their
 * processor time, and the most memory they held between them. A run in which a build failed, or came
 * out with another change's edit in it, says so.
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

import { stopOnSignals } from '../../build-comparison/src/lib/process.ts';
import { commandEnv } from '../../build-comparison/src/lib/workspace.ts';
import type { AppOptions } from './app.ts';
import { type Ended, outputOf, type Work } from './at-once.ts';
import { routePage } from './before.ts';
import { readOptions } from './generate.ts';
import { buildCommand, environment, labelOf, mib, packagesOf, seconds } from './measure.ts';
import { runWatched, type WatchedRun } from './watched.ts';

const AT_ONCE = path.join(import.meta.dirname, 'at-once.ts');
const MIB = 1024 ** 2;
const KIB = 1024;
const CONFIG = 'next.config.mjs';
const SEED = '  experimental: { turbopackSeedCacheFromWorktree: true },\n';
const NOT_SOURCE = ['node_modules', '.next', '.arkor', '.upwind', 'next-env.d.ts', 'handed.v8'];

function run(directory: string, command: string, ...args: readonly string[]): string {
  return execFileSync(command, args, {
    cwd: directory,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
}

function commit(directory: string): void {
  run(directory, 'git', 'add', '--all');
  const identity = ['-c', 'user.name=benchmark', '-c', 'user.email=benchmark@example.com'];
  run(directory, 'git', ...identity, 'commit', '--quiet', '--allow-empty', '--message=benchmark');
}

/** Makes the application the main checkout of a repository, whose worktrees are seeded or are not. */
export function asRepository(appDir: string, seeded: boolean): void {
  if (!existsSync(path.join(appDir, '.git'))) {
    writeFileSync(path.join(appDir, '.gitignore'), `${NOT_SOURCE.join('\n')}\n`);
    run(appDir, 'git', 'init', '--quiet');
  }
  const config = path.join(appDir, CONFIG);
  const plain = readFileSync(config, 'utf8').replace(SEED, '');
  const seeding = plain.replace('export default {\n', (start) => `${start}${SEED}`);
  if (seeding === plain) throw new Error(`${config} is not as generate.ts wrote it`);
  writeFileSync(config, seeded ? seeding : plain);
  commit(appDir);
}

function removeWorktree(appDir: string, checkout: string): void {
  run(appDir, 'git', 'worktree', 'remove', '--force', checkout);
}

/** Where so many changes are made, each beside the application and with a route of its own to edit. */
export function checkoutsFor(appDir: string, changes: number): string[] {
  const places = Array.from({ length: changes }, (_, place) => place);
  const routes = places.filter((place) => existsSync(routePage(appDir, place))).length;
  if (routes < changes) {
    throw new Error(`${changes} changes edit a route each, and ${appDir} has ${routes}`);
  }
  const checkouts = places.map((place) => `${appDir}-change-${String(place)}`);
  const there = checkouts.filter((checkout) => existsSync(checkout));
  if (there.length > 0) {
    // Not for this to remove: a run that was stopped leaves its own, but so may anybody else.
    throw new Error(
      `${there.join(', ')}: there already. Where a run that was stopped left it, \`git worktree remove --force\` it`,
    );
  }
  return checkouts;
}

/** A new worktree of the repository, with its packages installed. */
function addWorktree(appDir: string, checkout: string): void {
  run(appDir, 'git', 'worktree', 'add', '--quiet', '--detach', checkout);
  run(checkout, 'pnpm', 'install', '--frozen-lockfile', '--prefer-offline');
}

/** The edits in the files of a directory, in source or as a bundler writes them. */
function editsIn(directory: string): Set<string> {
  const found = new Set<string>();
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const text = readFileSync(path.join(entry.parentPath, entry.name), 'latin1');
    for (const [, at = ''] of text.matchAll(/data-edited["'`:=\s]+(\d+-\d+)/gu)) found.add(at);
  }
  return found;
}

/** What is wrong with a run: nothing, where every build passed and holds the edits its source had. */
export function faultsOf(work: Work, builds: readonly Ended[]): string[] {
  const failed = builds.filter(({ exitCode }) => exitCode !== 0);
  const faults = failed.map(({ checkout, build }) => `${path.basename(checkout)} #${build} failed`);
  const expected = work.checkouts.length * work.builds;
  if (builds.length !== expected) faults.push(`${builds.length} of ${expected} builds ended`);
  if (faults.length > 0) return faults;
  for (const { checkout, build, edited } of builds) {
    // The source is as the last build found it, and each before that had an edit in place of the last.
    const written = editsIn(path.join(checkout, 'app'));
    const last = builds.find(
      (each) => each.checkout === checkout && each.build === work.builds - 1,
    );
    if (last !== undefined) written.delete(last.edited);
    written.add(edited);
    const built = editsIn(outputOf(work, checkout, build));
    const wrong = [
      ...[...written].filter((at) => !built.has(at)),
      ...[...built].filter((at) => !written.has(at)),
    ];
    if (wrong.length === 0) continue;
    faults.push(
      `${path.basename(checkout)} #${build} is not what its source said (${wrong.join(', ')})`,
    );
  }
  return faults;
}

/**
 * What the builds of the checkouts take on disk beside the main one's: a linked file is there once.
 * The outputs moved aside for `faultsOf` are not counted: outside of a run, each build writes over
 * the output of the one before.
 */
function diskBytes(appDir: string, checkouts: readonly string[]): number {
  const built = (each: string): string[] =>
    ['.next', '.arkor'].map((name) => path.join(each, name)).filter((name) => existsSync(name));
  const totalOf = (directories: readonly string[]): number => {
    const lines = run(appDir, 'du', '-skc', ...directories).trimEnd();
    return Number.parseInt(lines.slice(lines.lastIndexOf('\n') + 1), 10) * KIB;
  };
  return totalOf([...built(appDir), ...checkouts.flatMap(built)]) - totalOf(built(appDir));
}

/** A line of `agents.jsonl`: one run. */
export interface MeasuredChanges extends Omit<WatchedRun, 'bundledBytes' | 'command'> {
  readonly name: string;
  readonly label: string;
  readonly startedAt: string;
  /** Left out by a harness that had no such option yet. */
  readonly withoutUpwind?: boolean | undefined;
  readonly seeded: boolean;
  readonly changes: number;
  readonly atOnce: number;
  /** How many times each change was edited and built. */
  readonly builds: number;
  readonly app: AppOptions;
  /** Empty, where every build passed and holds its own change. */
  readonly faults: readonly string[];
  /** Making the worktrees and installing in them, before anything is measured. */
  readonly setUpMs: number;
  readonly diskBytes: number;
  readonly each: readonly Ended[];
  readonly stopAboveMib: number;
  readonly installed: Readonly<Record<string, { readonly version: string; readonly dist: string }>>;
  readonly environment: ReturnType<typeof environment>;
}

const OPTIONS = {
  out: { type: 'string' },
  changes: { type: 'string', default: '4' },
  'at-once': { type: 'string', default: '4' },
  builds: { type: 'string', default: '1' },
  runs: { type: 'string', default: '1' },
  seeded: { type: 'boolean', default: false },
  'without-upwind': { type: 'boolean', default: false },
  label: { type: 'string', default: '' },
  wrap: { type: 'string', default: '' },
  'stop-above-mib': { type: 'string' },
  'timeout-minutes': { type: 'string', default: '30' },
} as const;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ options: OPTIONS, allowPositionals: true });
  const [app, ...rest] = positionals;
  if (app === undefined || rest.length > 0 || values.out === undefined) {
    process.stderr.write('usage: node src/agents.ts <app> --out <dir> [options]\n');
    process.exit(2);
  }
  stopOnSignals();
  const appDir = path.resolve(app);
  const wrap = values.wrap.split(' ').filter((word) => word !== '');
  const asked = await readOptions(appDir);
  const out = path.resolve(values.out);
  const { seeded, 'without-upwind': withoutUpwind } = values;
  const packages = packagesOf(appDir);
  const label = labelOf(packages, values.label, withoutUpwind);
  const env: Record<string, string | undefined> = {
    ...commandEnv(appDir),
    NODE_OPTIONS: undefined,
  };
  mkdirSync(env['TMPDIR'] ?? os.tmpdir(), { recursive: true });
  const stopAboveMib = Number(values['stop-above-mib'] ?? Math.floor((os.totalmem() / MIB) * 0.85));

  // Before anything is built, and again before each run.
  checkoutsFor(appDir, Number(values.changes));
  asRepository(appDir, seeded);
  const first = buildCommand(appDir, 'turbopack', withoutUpwind);
  const [program = '', ...args] = first.command;
  execFileSync(program, args, {
    cwd: appDir,
    stdio: 'ignore',
    env: { ...env, ...first.env } as NodeJS.ProcessEnv,
  });
  for (let at = 1; at <= Number(values.runs); at += 1) {
    const startedAt = new Date().toISOString();
    const name = `${startedAt.replaceAll(/[:.]/gu, '-')}-${label}`;
    const logs = path.join(out, name);
    mkdirSync(logs, { recursive: true });
    const setUp = performance.now();
    const checkouts = checkoutsFor(appDir, Number(values.changes));
    for (const checkout of checkouts) addWorktree(appDir, checkout);
    const work: Work = {
      checkouts,
      atOnce: Number(values['at-once']),
      builds: Number(values.builds),
      withoutUpwind,
      logs,
    };
    const setUpMs = Math.round(performance.now() - setUp);
    const logFile = path.join(logs, 'builds.log');
    const watched = await runWatched({
      command: [...wrap, process.execPath, AT_ONCE, JSON.stringify(work)],
      appDir,
      env,
      logFile,
      samplesFile: path.join(logs, 'samples.jsonl'),
      timeoutMs: Number(values['timeout-minutes']) * 60_000,
      stopAboveBytes: stopAboveMib * MIB,
    });
    const builds = readFileSync(logFile, 'utf8')
      .split('\n')
      .flatMap((line) =>
        line.endsWith('}') ? [JSON.parse(line.slice(line.indexOf('{'))) as Ended] : [],
      );
    const faults = faultsOf(work, builds);
    const disk = diskBytes(appDir, work.checkouts);
    const { command: _command, bundledBytes: _bundled, ...measured } = watched;
    const result: MeasuredChanges = {
      name,
      label,
      startedAt,
      withoutUpwind,
      seeded,
      changes: work.checkouts.length,
      atOnce: work.atOnce,
      builds: work.builds,
      app: asked,
      faults,
      setUpMs,
      diskBytes: disk,
      each: builds,
      ...measured,
      stopAboveMib,
      installed: packages,
      environment: environment(),
    };
    appendFileSync(path.join(out, 'agents.jsonl'), `${JSON.stringify(result)}\n`);
    process.stdout.write(
      `${label}${seeded ? ' seeded' : ''} run ${at}: ${work.checkouts.length} changes, ${work.atOnce} at once, ` +
        `${work.builds} builds each: ${faults.length === 0 ? 'all built' : faults.join('; ')}; ` +
        `${seconds(watched.wallMs)} s, CPU ${seconds(watched.cpuMs)} s, peak memory ${mib(watched.peak.heldBytes)} MiB, ` +
        `disk ${mib(disk)} MiB\n`,
    );
    for (const checkout of work.checkouts) removeWorktree(appDir, checkout);
  }
}

if (import.meta.main) {
  await main();
}
