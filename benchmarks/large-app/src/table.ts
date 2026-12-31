/**
 * Prints what `measure.ts` wrote as a table: a row for each version of each application, with the
 * median of its runs, and the least and the most of them beside it. Then what `agents.ts` wrote, the
 * same way.
 *
 *   node src/table.ts <results dir>...
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { MeasuredChanges } from './agents.ts';
import type { AppOptions } from './app.ts';
import type { Before } from './before.ts';
import type { WatchedRun } from './watched.ts';

const MIB = 1024 ** 2;
const SECOND = 1000;

/** The part of a line of `results.jsonl` a row is made of. */
export interface Measured extends Pick<
  WatchedRun,
  'bundledBytes' | 'peak' | 'phaseMs' | 'phasePeak' | 'wallMs'
> {
  /** Left out by a harness that did not count it yet. */
  readonly cpuMs?: number | undefined;
  readonly phaseCpuMs?: WatchedRun['phaseCpuMs'] | undefined;
  readonly after?: Before | undefined;
  readonly label: string;
  /** The packages that ran, each with a digest of its files. */
  readonly installed: Readonly<Record<string, { readonly version: string; readonly dist: string }>>;
  readonly bundler: string;
  /** Next.js alone ran, as in an application without Upwind. */
  readonly withoutUpwind?: boolean | undefined;
  /** The adapter alone ran, on a build that was kept; and into Functions of at most this many MiB. */
  readonly saved?: boolean | undefined;
  readonly splitMib?: string | undefined;
  readonly outcome: string;
  readonly app: Pick<AppOptions, 'handlers' | 'pages' | 'routes'>;
  readonly server: { readonly bytes: number };
}

const HEADINGS = [
  'Version',
  'Bundler',
  'Routes',
  'Pages',
  'Server JS, MiB',
  'Peak memory, MiB',
  'Peak RSS, MiB',
  'of the adapter, MiB',
  'Adapter, s',
  'Total, s',
  'CPU of the adapter, s',
  'CPU, s',
  'Result',
];

/** The middle of the runs, and how far apart they were. */
export function spread(values: readonly number[], digits: number): string {
  const sorted = values.toSorted((a, b) => a - b);
  const [least, most] = [sorted[0], sorted.at(-1)];
  if (least === undefined || most === undefined) return '-';
  const middle = sorted.length / 2;
  const median =
    ((sorted[Math.floor(middle)] ?? least) + (sorted[Math.ceil(middle) - 1] ?? least)) / 2;
  const written = (value: number): string => value.toFixed(digits);
  if (sorted.length === 1) return written(median);
  return `${written(median)} (${written(least)}–${written(most)})`;
}

const CAME_AFTER: Readonly<Record<Before, readonly string[]>> = {
  nothing: [],
  build: ['nothing changed'],
  edit: ['a page edited'],
  'edit-handler': ['a route handler edited'],
  'edit-shared': ['a module of every route edited'],
  'edit-config': ['next.config edited'],
  restore: ['a page edited', 'CI cache'],
};

/** What was run: a whole build that found nothing of another, unless it says otherwise. */
function build({ after = 'nothing', bundler, withoutUpwind, saved, splitMib }: Measured): string {
  const said = [
    ...(withoutUpwind === true ? ['without Upwind'] : []),
    ...(saved === true ? ['adapter alone'] : []),
    ...(splitMib === undefined ? [] : [`split at ${splitMib} MiB`]),
    ...CAME_AFTER[after],
  ];
  return said.length === 0 ? bundler : `${bundler} (${said.join(', ')})`;
}

function results(runs: readonly Pick<Measured, 'outcome'>[]): string {
  const counts = new Map<string, number>();
  for (const { outcome } of runs) counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
  return [...counts].map(([outcome, count]) => `${outcome} (${String(count)})`).join(', ');
}

function known(values: readonly (number | undefined)[]): number[] {
  return values.filter((value) => value !== undefined);
}

/** The most memory the builds held, with the files their processes share counted once. */
function heldBy(runs: readonly Pick<Measured, 'peak'>[]): string {
  return spread(
    known(runs.map(({ peak }) => peak.heldBytes)).map((bytes) => bytes / MIB),
    0,
  );
}

/** What ran, whatever the run was called: a median is of runs of the same programs. */
function programs({ installed }: Pick<Measured, 'installed'>): string[] {
  return Object.values(installed).map(({ version, dist }) => `${version} ${dist}`);
}

/** A row for each version, build and application among `measured`, in the order they first ran. */
export function rows(measured: readonly Measured[]): string[][] {
  const groups = Map.groupBy(measured, (run) =>
    JSON.stringify([run.label, programs(run), build(run), run.app]),
  );
  return [...groups.values()].map((runs) => {
    const [first] = runs as [Measured, ...Measured[]];
    return [
      first.label,
      build(first),
      String(first.app.routes + first.app.handlers),
      String(first.app.pages),
      (Math.max(...runs.map(({ server }) => server.bytes)) / MIB).toFixed(0),
      heldBy(runs),
      spread(
        runs.map(({ peak }) => peak.rssBytes / MIB),
        0,
      ),
      spread(
        known(runs.map(({ phasePeak }) => phasePeak.adapter?.rssBytes)).map((bytes) => bytes / MIB),
        0,
      ),
      spread(
        known(runs.map(({ phaseMs }) => phaseMs.adapter)).map((ms) => ms / SECOND),
        1,
      ),
      spread(
        runs.map(({ wallMs }) => wallMs / SECOND),
        1,
      ),
      spread(
        known(runs.map(({ phaseCpuMs }) => phaseCpuMs?.adapter)).map((ms) => ms / SECOND),
        1,
      ),
      spread(
        known(runs.map(({ cpuMs }) => cpuMs)).map((ms) => ms / SECOND),
        1,
      ),
      results(runs),
    ];
  });
}

const CHANGES_HEADINGS = [
  'Version',
  'A new worktree starts from',
  'Changes',
  'At once',
  'Builds of each',
  'All of them, s',
  'One build, s',
  'CPU, s',
  'Peak memory, MiB',
  'Peak RSS, MiB',
  'Disk, MiB',
  'Result',
];

/** A row for each version and each way the changes were built, in the order they first ran. */
export function rowsOfChanges(measured: readonly MeasuredChanges[]): string[][] {
  const groups = Map.groupBy(measured, (run) =>
    JSON.stringify([
      [run.label, run.withoutUpwind === true, run.seeded, run.changes, run.atOnce, run.builds],
      programs(run),
      run.app,
    ]),
  );
  return [...groups.values()].map((runs) => {
    const [first] = runs as [MeasuredChanges, ...MeasuredChanges[]];
    const outcomes = runs.map(({ faults }) => ({
      outcome: faults.length === 0 ? 'built' : faults.join('; '),
    }));
    return [
      first.withoutUpwind === true ? `${first.label} (without Upwind)` : first.label,
      first.seeded ? 'another checkout' : 'nothing',
      String(first.changes),
      String(first.atOnce),
      String(first.builds),
      spread(
        runs.map(({ wallMs }) => wallMs / SECOND),
        1,
      ),
      spread(
        runs.flatMap(({ each }) => each.map(({ ms }) => ms / SECOND)),
        1,
      ),
      spread(
        runs.map(({ cpuMs }) => cpuMs / SECOND),
        1,
      ),
      heldBy(runs),
      spread(
        runs.map(({ peak }) => peak.rssBytes / MIB),
        0,
      ),
      spread(
        runs.map(({ diskBytes }) => diskBytes / MIB),
        0,
      ),
      results(outcomes),
    ];
  });
}

/** What the runs of either kind wrote, where there were any. */
function linesOf<Line>(name: string): Line[] {
  return process.argv
    .slice(2)
    .map((dir) => path.join(dir, name))
    .filter((file) => existsSync(file))
    .flatMap((file) => readFileSync(file, 'utf8').trimEnd().split('\n'))
    .map((line) => JSON.parse(line) as Line);
}

function tableOf(headings: readonly string[], body: readonly string[][]): string {
  const written = [headings, headings.map(() => '---'), ...body];
  return `${written.map((row) => `| ${row.join(' | ')} |`).join('\n')}\n`;
}

if (import.meta.main) {
  const builds = rows(linesOf<Measured>('results.jsonl'));
  const changes = rowsOfChanges(linesOf<MeasuredChanges>('agents.jsonl'));
  const tables = [
    ...(builds.length > 0 ? [tableOf(HEADINGS, builds)] : []),
    ...(changes.length > 0 ? [tableOf(CHANGES_HEADINGS, changes)] : []),
  ];
  // An empty line apart: Markdown reads the second as more rows of the first otherwise.
  process.stdout.write(tables.join('\n'));
}
