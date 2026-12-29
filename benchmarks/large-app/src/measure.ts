/**
 * Builds a generated application and measures the build: how long each of its phases took, how much
 * memory its processes held in each, and how much JavaScript the adapter made of it.
 *
 *   node src/measure.ts <app> --out <dir> [--after nothing|build|edit|…]
 *                       [--bundler turbopack|webpack] [--runs 3] [--label name]
 *                       [--stop-above-mib 12000] [--timeout-minutes 30] [--wrap 'command before it']
 *                       [--node-options='--max-old-space-size=8192'] [--without-upwind]
 *                       [--saved [--split-mib 40]]
 *
 * The application is one `generate.ts` wrote, built with what is in its `node_modules`, by the command
 * a project runs. Each run starts from nothing, with no `.next` and no `.arkor`, or from what
 * `--after` says (`before.ts`). With `--without-upwind`, it is the `next build` of an application that
 * has none, which is what the others are to be held against. With `--saved`, the adapter alone runs,
 * on the build that `saved.ts` kept. A line of `<out>/results.jsonl` is one run, and beside it are the
 * build's output and every sample, written while the build runs.
 */
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { stopOnSignals } from '../../build-comparison/src/lib/process.ts';
import { commandEnv } from '../../build-comparison/src/lib/workspace.ts';
import { beforeOf, prepare } from './before.ts';
import { readOptions } from './generate.ts';
import { savedBuild } from './saved.ts';
import { runWatched, type WatchedRun } from './watched.ts';

const MIB = 1024 ** 2;

export type Outcome =
  | 'built'
  | 'refused: over the size limit'
  | 'out of memory'
  | 'failed'
  | 'stopped by this harness';

/** What a build came to. One this harness ended is neither a success nor a failure of the build. */
export function outcomeOf(
  run: Pick<WatchedRun, 'exitCode' | 'stopped' | 'signal'>,
  log: string,
): Outcome {
  if (run.stopped !== undefined) return 'stopped by this harness';
  if (run.exitCode === 0) return 'built';
  // One Function, or an application that no split brings within the limit (`plan-refusal.ts`). Not a
  // build that says it would be over and splits: what ends that one is something else.
  const isTooLarge =
    /server bundle is [\d.]+ MiB, over the [\d.]+ MiB limit|do(?:es)? not fit in (?:a Worker|\d+ Workers)|no split of the routes brings/u.test(
      log,
    );
  if (isTooLarge) return 'refused: over the size limit';
  const isOutOfMemory =
    /JavaScript heap out of memory|Allocation failed|memory allocation of \d+ bytes failed/u.test(
      log,
    ) || run.signal === 'SIGKILL';
  return isOutOfMemory ? 'out of memory' : 'failed';
}

interface Installed {
  readonly version: string;
  readonly path: string;
  /** Of every file of its `dist`: two installs with one digest run one program. */
  readonly dist: string;
}

function installed(appDir: string, name: string): Installed {
  const root = realpathSync(path.join(appDir, 'node_modules', name));
  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    version: string;
  };
  const hash = createHash('sha256');
  const dist = path.join(root, 'dist');
  const files = readdirSync(dist, { recursive: true, encoding: 'utf8' }).toSorted();
  for (const file of files) {
    const absolute = path.join(dist, file);
    if (statSync(absolute).isFile()) hash.update(`${file}\0`).update(readFileSync(absolute));
  }
  return { version, path: root, dist: hash.digest('hex').slice(0, 16) };
}

/** The programs of a build, by the package they are of. */
type Packages = Readonly<Record<'next' | 'upwind' | '@stayingupwind/adapter', Installed>>;

export function packagesOf(appDir: string): Packages {
  return {
    next: installed(appDir, 'next'),
    upwind: installed(appDir, 'upwind'),
    '@stayingupwind/adapter': installed(appDir, '@stayingupwind/adapter'),
  };
}

/** What a run is called in the results: as it was asked to be, or by the version of what ran. */
export function labelOf(packages: Packages, asked: string, withoutUpwind: boolean): string {
  if (asked !== '') return asked;
  return withoutUpwind ? `next ${packages.next.version}` : packages.upwind.version;
}

interface Build {
  readonly command: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

/**
 * The command a project builds with. For webpack the CLI has none up to 0.10.0 (`existing-app`,
 * "Webpack"), and a project without Upwind has only its own.
 */
export function buildCommand(appDir: string, bundler: string, withoutUpwind = false): Build {
  if (bundler !== 'turbopack' && bundler !== 'webpack') {
    throw new Error(`--bundler is turbopack or webpack, not ${bundler}`);
  }
  const bin = path.join(appDir, 'node_modules', '.bin');
  if (!withoutUpwind && bundler === 'turbopack') {
    return { command: [path.join(bin, 'upwind'), 'build'], env: {} };
  }
  const adapter = (): string =>
    path.join(installed(appDir, '@stayingupwind/adapter').path, 'dist', 'index.js');
  return {
    command: [path.join(bin, 'next'), 'build', ...(bundler === 'webpack' ? ['--webpack'] : [])],
    // Next.js takes an empty one for none, and then no `.env` names one either.
    env: { NEXT_ADAPTER_PATH: withoutUpwind ? '' : adapter() },
  };
}

/** The adapter alone, on the build of the application that `saved.ts` kept. */
function savedCommand(appDir: string, splitMib: string | undefined): Build {
  const replay = path.join(import.meta.dirname, 'replay.ts');
  const split = splitMib === undefined ? [] : ['--split-mib', splitMib];
  return { command: [process.execPath, replay, appDir, ...split], env: {} };
}

/** What compiled the build an application has, told as the adapter tells it (`server-bundler.ts`). */
export function builtBy(appDir: string): string {
  const runtime = path.join(appDir, '.next', 'server', 'webpack-runtime.js');
  return existsSync(runtime) ? 'webpack' : 'turbopack';
}

/** The JavaScript Next.js wrote for the server, which is what the adapter bundles. */
function serverJavaScript(appDir: string): { files: number; bytes: number } {
  const root = path.join(appDir, '.next', 'server');
  if (!existsSync(root)) return { files: 0, bytes: 0 };
  let files = 0;
  let bytes = 0;
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.js')) continue;
    files += 1;
    bytes += statSync(path.join(root, file)).size;
  }
  return { files, bytes };
}

/** What the bundle's own record says each Function weighs, where the build came to one. */
function functionSizes(appDir: string): Record<string, unknown> {
  const file = path.join(appDir, '.arkor', 'dependencies.json');
  if (!existsSync(file)) return {};
  const record = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { size?: unknown }>;
  return Object.fromEntries(
    Object.entries(record).flatMap(([name, { size }]) =>
      size === undefined ? [] : [[name, size]],
    ),
  );
}

/**
 * What a run says of the adapter's work: how large each Function is, and each file it bundled was.
 * Nothing of a build without Upwind, whatever an earlier one has left in the application's `.arkor`.
 */
export function adapterWork(
  appDir: string,
  { bundledBytes }: Pick<WatchedRun, 'bundledBytes'>,
  withoutUpwind: boolean,
): { functions: Record<string, unknown>; bundledBytes: WatchedRun['bundledBytes'] } {
  return withoutUpwind
    ? { functions: {}, bundledBytes: {} }
    : { functions: functionSizes(appDir), bundledBytes };
}

export function environment(): Record<string, unknown> {
  return {
    node: process.version,
    platform: `${process.platform} ${process.arch} ${os.release()}`,
    cpu: os.cpus()[0]?.model,
    cpus: os.availableParallelism(),
    memoryMib: Math.round(os.totalmem() / MIB),
  };
}

export function mib(bytes: number | undefined): string {
  return bytes === undefined ? '-' : (bytes / MIB).toFixed(0);
}

export function seconds(ms: number | undefined): string {
  return ms === undefined ? '-' : (ms / 1000).toFixed(1);
}

const OPTIONS = {
  out: { type: 'string' },
  after: { type: 'string', default: 'nothing' },
  bundler: { type: 'string', default: 'turbopack' },
  runs: { type: 'string', default: '1' },
  label: { type: 'string', default: '' },
  'stop-above-mib': { type: 'string' },
  'timeout-minutes': { type: 'string', default: '30' },
  wrap: { type: 'string', default: '' },
  'node-options': { type: 'string', default: '' },
  'without-upwind': { type: 'boolean', default: false },
  saved: { type: 'boolean', default: false },
  'split-mib': { type: 'string' },
} as const;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ options: OPTIONS, allowPositionals: true });
  const [app, ...rest] = positionals;
  if (app === undefined || rest.length > 0 || values.out === undefined) {
    process.stderr.write('usage: node src/measure.ts <app> --out <dir> [options]\n');
    process.exit(2);
  }
  stopOnSignals();
  const appDir = path.resolve(app);
  // Before anything is taken away: a directory without this file is somebody's project, whose
  // `.upwind` holds the data of its local database.
  const asked = await readOptions(appDir);
  const after = beforeOf(values.after);
  const withoutUpwind = values['without-upwind'];
  if (withoutUpwind && values.saved) throw new Error('--saved runs the adapter, and nothing else');
  if (values.saved) savedBuild(appDir);
  const bundler = values.saved ? builtBy(appDir) : values.bundler;
  const packages = packagesOf(appDir);
  const label = labelOf(packages, values.label, withoutUpwind);
  const out = path.resolve(values.out);
  mkdirSync(out, { recursive: true });
  const stopAboveMib = Number(values['stop-above-mib'] ?? Math.floor((os.totalmem() / MIB) * 0.85));
  const { command, env } = values.saved
    ? savedCommand(appDir, values['split-mib'])
    : buildCommand(appDir, bundler, withoutUpwind);
  const wrapped = [...values.wrap.split(' ').filter((word) => word !== ''), ...command];
  for (let run = 1; run <= Number(values.runs); run += 1) {
    prepare(appDir, after, values.saved);
    const startedAt = new Date().toISOString();
    const name = `${startedAt.replaceAll(/[:.]/gu, '-')}-${label}`;
    // The build's own and no others: a shell that raises Node.js's heap limit would raise it for the
    // build, which then holds more before it collects, and does not fail where a user's would.
    const nodeOptions = values['node-options'] === '' ? undefined : values['node-options'];
    const buildEnv: Record<string, string | undefined> = {
      ...commandEnv(appDir),
      NODE_OPTIONS: nodeOptions,
    };
    mkdirSync(buildEnv['TMPDIR'] ?? os.tmpdir(), { recursive: true });
    const watched = await runWatched({
      command: wrapped,
      appDir,
      env: { ...buildEnv, ...env },
      logFile: path.join(out, `${name}.log`),
      samplesFile: path.join(out, `${name}.samples.jsonl`),
      timeoutMs: Number(values['timeout-minutes']) * 60_000,
      stopAboveBytes: stopAboveMib * MIB,
    });
    const log = readFileSync(path.join(out, `${name}.log`), 'utf8');
    const outcome = outcomeOf(watched, log);
    const result = {
      name,
      label,
      startedAt,
      outcome,
      after,
      bundler,
      withoutUpwind,
      saved: values.saved,
      splitMib: values['split-mib'],
      app: asked,
      server: serverJavaScript(appDir),
      ...watched,
      ...adapterWork(appDir, watched, withoutUpwind),
      stopAboveMib,
      nodeOptions,
      installed: packages,
      environment: environment(),
    };
    appendFileSync(path.join(out, 'results.jsonl'), `${JSON.stringify(result)}\n`);
    const bundled = Object.values(result.bundledBytes).reduce((sum, bytes) => sum + bytes, 0);
    process.stdout.write(
      `${label} ${bundler} run ${run}: ${outcome}; ` +
        `server JS ${mib(result.server.bytes)} MiB, bundled ${mib(bundled)} MiB; ` +
        `peak memory ${mib(watched.peak.heldBytes)} MiB (compile ${mib(watched.phasePeak.compile?.heldBytes)}, ` +
        `pages ${mib(watched.phasePeak.pages?.heldBytes)}, adapter ${mib(watched.phasePeak.adapter?.heldBytes)}); ` +
        `adapter ${seconds(watched.phaseMs.adapter)} s of ${seconds(watched.wallMs)} s; ` +
        `CPU ${seconds(watched.phaseCpuMs.adapter)} s of ${seconds(watched.cpuMs)} s\n`,
    );
  }
}

if (import.meta.main) {
  await main();
}
