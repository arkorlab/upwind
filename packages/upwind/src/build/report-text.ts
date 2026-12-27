import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { took } from '../deploy/outcome.ts';
import type { BuildReport, Reused, Took } from './report.ts';
import type { PhaseName } from './trace.ts';

/**
 * A build's report (`report.ts`) as a terminal shows it: a sentence at the end of every build, and
 * with `--report` a line for each part of it, what it can be compared with, and what would make the
 * next one take less.
 */

const GUIDE = 'https://upwind.surf/docs/develop/build-performance';
const KILLED = 'https://upwind.surf/docs/resources/troubleshooting#the-build-was-killed';
const MS_PER_SECOND = 1000;
const MINUTE_MS = 60_000;
const BYTES_PER_MIB = 1_048_576;
/** The part of the memory a build may take before it is said to be close to all of it. */
const MUCH = 0.8;
/** Under this a part of the build is a row of zeros: the types of an app that has none, for one. */
const SHOWN_FROM_MS = 50;

const LABELS: Readonly<Record<PhaseName, string>> = {
  compile: 'Compile the app',
  types: 'Check the types',
  'page-data': 'Read the routes',
  prerender: 'Prerender pages',
  adapter: 'Make the deployment',
};

/** `3.2 s`, where a tenth of a second says something, and `3 min 12 s`. */
function duration(ms: number): string {
  return ms < MINUTE_MS ? `${(ms / MS_PER_SECOND).toFixed(1)} s` : took(ms);
}

function memory(bytes: number): string {
  return `${Math.round(bytes / BYTES_PER_MIB).toLocaleString('en-US')} MiB`;
}

function described({ durationMs, cpuMs, peakMemoryBytes }: Took): string {
  const used = [
    ...(cpuMs === undefined ? [] : [`${duration(cpuMs)} of CPU time`]),
    ...(peakMemoryBytes === undefined ? [] : [`at most ${memory(peakMemoryBytes)} of memory`]),
  ];
  return [duration(durationMs), used.join(' and ')].filter((part) => part !== '').join(', with ');
}

function reuseOf({ nextCache, serverFiles, allServerFiles }: Reused): string {
  const reused = [
    ...(nextCache === true ? ["Next.js's cache"] : []),
    ...((serverFiles ?? 0) > 0
      ? [`${String(serverFiles)} of ${String(allServerFiles)} server files`]
      : []),
  ];
  return reused.length === 0
    ? 'Nothing of an earlier build could be reused.'
    : `Reused from an earlier build: ${reused.join(', ')}.`;
}

/** What every build that ends well ends with. */
export function sentenceOf(report: BuildReport): string {
  const { reused } = report;
  const built = `upwind: built in ${described(report)}.`;
  return reused === undefined ? built : `${built} ${reuseOf(reused)}`;
}

type Row = readonly [label: string, duration: string, cpu: string, memory: string];

function rowOf(label: string, { durationMs, cpuMs, peakMemoryBytes }: Took): Row {
  return [
    label,
    duration(durationMs),
    cpuMs === undefined ? '' : duration(cpuMs),
    peakMemoryBytes === undefined ? '' : memory(peakMemoryBytes),
  ];
}

/** What the parts leave of the whole: starting Next.js, reading the configuration, writing manifests. */
function restOf(report: BuildReport): Took {
  let { durationMs } = report;
  let cpuMs = report.cpuMs ?? 0;
  for (const phase of report.phases) {
    durationMs -= phase.durationMs;
    cpuMs -= phase.cpuMs ?? 0;
  }
  return {
    durationMs: Math.max(0, durationMs),
    ...(report.cpuMs !== undefined && { cpuMs: Math.max(0, cpuMs) }),
  };
}

/** The rows as lines, with the labels set to the left and the figures under each other to the right. */
function linesOf(rows: readonly Row[]): string[] {
  const columns = [...(rows[0] ?? []).keys()];
  const widths = columns.map((column) => Math.max(...rows.map((row) => row[column]?.length ?? 0)));
  return rows.map((row) => {
    const cells = row.map((cell, column) => {
      const width = widths[column] ?? 0;
      return column === 0 ? cell.padEnd(width) : cell.padStart(width);
    });
    return cells.join('  ').trimEnd();
  });
}

/** Whether a directory is in a linked Git worktree, whose `.git` is a file that says where it is of. */
function isLinkedWorktree(directory: string): boolean {
  const file = path.join(directory, '.git');
  try {
    const found = statSync(file, { throwIfNoEntry: false });
    if (found !== undefined) {
      const said = found.isFile() ? readFileSync(file, 'utf8') : '';
      return /^gitdir: .*[\\/]worktrees[\\/]/u.test(said);
    }
  } catch {
    // Not for this process to read.
    return false;
  }
  const parent = path.dirname(directory);
  return parent !== directory && isLinkedWorktree(parent);
}

/** What would have the next build take less, by what this one had to do. */
function advice(report: BuildReport, projectDir: string, memoryHere: number): string[] {
  const { reused, peakMemoryBytes } = report;
  const lines: string[] = [];
  if (reused?.nextCache === false) {
    if ((process.env['CI'] ?? '') !== '') {
      lines.push(
        `A CI has to restore what the build before compiled: ${GUIDE}#keep-it-between-ci-runs`,
      );
    } else if (isLinkedWorktree(projectDir)) {
      lines.push(
        `A new worktree can start from what another checkout compiled: ${GUIDE}#start-a-new-worktree-from-another-checkout`,
      );
    }
  }
  if (peakMemoryBytes !== undefined && peakMemoryBytes > memoryHere * MUCH) {
    lines.push(
      `That is nearly all of the ${memory(memoryHere)} of memory there is here: ${KILLED}`,
    );
  }
  return lines;
}

/** What `--report` prints under that sentence. */
export function tableOf(report: BuildReport, projectDir: string, memoryHere: number): string {
  const phases = report.phases.filter(({ durationMs }) => durationMs >= SHOWN_FROM_MS);
  const rows: Row[] = [
    [
      '',
      'time',
      report.cpuMs === undefined ? '' : 'CPU time',
      report.cpuMs === undefined ? '' : 'peak memory',
    ],
    ...phases.map((phase) => rowOf(LABELS[phase.name], phase)),
    ...(phases.length > 0 ? [rowOf('All the rest', restOf({ ...report, phases }))] : []),
    rowOf('The whole build', report),
    ...(report.before === undefined ? [] : [rowOf('The build before', report.before)]),
  ];
  return ['', ...linesOf(rows), '', ...advice(report, projectDir, memoryHere)].join('\n').trimEnd();
}
