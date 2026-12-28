/**
 * Prints what `measure.ts` wrote as a table: a row for each version of each application, with the
 * median of its runs, and the least and the most of them beside it.
 *
 *   node src/table.ts <results dir>...
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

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
  restore: ['a page edited', 'CI cache'],
};

/** What was run: a whole build that found nothing of another, unless it says otherwise. */
function build({ after = 'nothing', bundler, saved, splitMib }: Measured): string {
  const said = [
    ...(saved === true ? ['adapter alone'] : []),
    ...(splitMib === undefined ? [] : [`split at ${splitMib} MiB`]),
    ...CAME_AFTER[after],
  ];
  return said.length === 0 ? bundler : `${bundler} (${said.join(', ')})`;
}

function results(runs: readonly Measured[]): string {
  const counts = new Map<string, number>();
  for (const { outcome } of runs) counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
  return [...counts].map(([outcome, count]) => `${outcome} (${String(count)})`).join(', ');
}

function known(values: readonly (number | undefined)[]): number[] {
  return values.filter((value) => value !== undefined);
}

/** What ran, whatever the run was called: a median is of runs of the same programs. */
function programs({ installed }: Measured): string[] {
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

if (import.meta.main) {
  const measured = process.argv.slice(2).flatMap((dir) =>
    readFileSync(path.join(dir, 'results.jsonl'), 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as Measured),
  );
  const written = [HEADINGS, HEADINGS.map(() => '---'), ...rows(measured)];
  process.stdout.write(`${written.map((row) => `| ${row.join(' | ')} |`).join('\n')}\n`);
}
