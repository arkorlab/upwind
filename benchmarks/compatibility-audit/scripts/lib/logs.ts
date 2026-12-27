import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Reads the job logs of a run (`gh api repos/<repo>/actions/jobs/<id>/logs`, a file a job). They hold
 * what the kept results leave out: how long a suite took, whether one was retried, and all a suite
 * that failed printed. The runner prints nothing of a suite that passed but its time.
 */

/** What the runner said of one suite. */
export interface SuiteLog {
  readonly path: string;
  readonly shard: number;
  /** How often the runner started it, and the highest retry it named. */
  readonly starts: number;
  readonly retry: number;
  /** By the runner's own clock where the suite passed, by Jest's where it failed. */
  readonly seconds?: number;
  readonly failed: boolean;
  /** Everything the suite printed; empty for one that passed. */
  readonly output: readonly string[];
}

export interface JobLog {
  readonly file: string;
  /** `opennext 1/64 (Node.js 24)`, as the workflow named the job. */
  readonly job: string;
  readonly shard?: number;
  /** When the job's log begins and ends, as the runner stamped its lines. */
  readonly began: string;
  readonly ended: string;
  readonly lines: readonly string[];
  readonly suites: ReadonlyMap<string, SuiteLog>;
}

// eslint-disable-next-line no-control-regex -- the escape sequences are what is taken out
const ANSI = /\u{1B}\[[\d;]*[A-Za-z]/gu;
const STAMP = /^\u{FEFF}?(?<at>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z) ?/u;

const STARTING = /^Starting (?<suite>test\/.+\.test\.[jt]sx?) retry (?<retry>\d+)\/\d+$/u;
const FINISHED =
  /^(?<suite>test\/.+\.test\.[jt]sx?) finished on retry \d+\/\d+ in (?<seconds>[\d.]+)s$/u;
// Not from the line's start: the runner says this on standard error while a long output may still be
// half written to the same pipe, and it lands in the middle of one of its lines.
const FAILED =
  /(?<suite>test\/(?:(?!test\/e2e\/).)+\.test\.[jt]sx?) failed to pass within \d+ retries$/u;
const OPENING = /^(?:##\[group\])?❌ (?<suite>test\/.+\.test\.[jt]sx?) output:?$/u;
const CLOSING = /^end of (?<suite>test\/.+\.test\.[jt]sx?) output$/u;

/** Jest's `Time:` line, which is seconds alone under a minute or so and minutes beside them past it. */
function jestSeconds(output: readonly string[]): number | undefined {
  const line = output.findLast((entry) => /^Time:\s/u.test(entry));
  if (line === undefined) {
    return undefined;
  }
  const seconds = /(?<seconds>[\d.]+) s\b/u.exec(line)?.groups?.['seconds'];
  return seconds === undefined ? undefined : Number(seconds);
}

export function readJob(file: string): JobLog {
  const stamped = readFileSync(file, 'utf8').split('\n');
  const stamps = stamped.flatMap((line) => STAMP.exec(line)?.groups?.['at'] ?? []);
  const lines = stamped.map((line) =>
    line.replace(STAMP, '').replaceAll(ANSI, '').replace(/\r$/u, ''),
  );
  const job =
    lines
      .find((line) => line.startsWith('Complete job name: '))
      ?.slice('Complete job name: '.length) ?? path.basename(file, '.log');
  const shard = /(?<shard>\d+)\/\d+/u.exec(job)?.groups?.['shard'];
  const number = shard === undefined ? undefined : Number(shard);

  const found = new Map<
    string,
    { starts: number; retry: number; seconds?: number; failed: boolean; output: string[] }
  >();
  const of = (suite: string) => {
    let entry = found.get(suite);
    if (entry === undefined) {
      entry = { starts: 0, retry: 0, failed: false, output: [] };
      found.set(suite, entry);
    }
    return entry;
  };
  let open: string | undefined;
  for (const line of lines) {
    const failed = FAILED.exec(line)?.groups?.['suite'];
    if (failed !== undefined) {
      of(failed).failed = true;
    }
    if (open !== undefined) {
      if (CLOSING.exec(line)?.groups?.['suite'] === open) {
        open = undefined;
      } else {
        of(open).output.push(line);
      }
      continue;
    }
    const opening = OPENING.exec(line)?.groups?.['suite'];
    if (opening !== undefined) {
      open = opening;
      continue;
    }
    const starting = STARTING.exec(line)?.groups;
    if (starting?.['suite'] !== undefined) {
      const entry = of(starting['suite']);
      entry.starts += 1;
      entry.retry = Math.max(entry.retry, Number(starting['retry']));
      continue;
    }
    const finished = FINISHED.exec(line)?.groups;
    if (finished?.['suite'] !== undefined) {
      of(finished['suite']).seconds = Number(finished['seconds']);
    }
  }
  const suites = new Map(
    [...found].map(([suite, entry]): [string, SuiteLog] => {
      const seconds = entry.seconds ?? jestSeconds(entry.output);
      return [
        suite,
        {
          path: suite,
          shard: number ?? 0,
          starts: entry.starts,
          retry: entry.retry,
          ...(seconds !== undefined && { seconds }),
          failed: entry.failed,
          output: entry.output,
        },
      ];
    }),
  );
  return {
    file,
    job,
    ...(number !== undefined && { shard: number }),
    began: stamps[0] ?? '',
    ended: stamps.at(-1) ?? '',
    lines,
    suites,
  };
}

/** Every job of a run, the ones around its shards (`plan`, `report`) included. */
export function readLogs(dir: string): JobLog[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.log'))
    .map((file) => readJob(path.join(dir, file)))
    .toSorted((a, b) => (a.shard ?? 0) - (b.shard ?? 0));
}

/** The suites of every job, by path. */
export function suiteLogs(jobs: readonly JobLog[]): Map<string, SuiteLog> {
  return new Map(jobs.flatMap(({ suites }) => [...suites]));
}
