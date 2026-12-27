import path from 'node:path';
import { parseArgs } from 'node:util';

import { type JobLog, readLogs, type SuiteLog, suiteLogs } from './lib/logs.ts';
import { reportsOf } from './lib/messages.ts';
import { named, writeCsv, writeJson } from './lib/output.ts';
import { type Case, casesOf, readRun, type Run } from './lib/run.ts';

/**
 * Looks in runs and their logs for failures that may say more of the moment than of the adapter: a
 * wait that ran out, a connection that was lost, a process that was ended, a suite far slower than its
 * like. It proves none of them flaky, and names what to run again.
 *
 *   node flakiness.ts --run opennext=<dir> --logs opennext=<dir> ... \
 *     [--again upwind=<dir of another run of it>] --output <dir> [--prefix original-]
 *
 * `--again` names a run given with `--run` and holds another run of the same adapter against it, whole
 * or of some suites: the cases Jest's status changed for are the only flakiness measured here.
 */
const { values } = parseArgs({
  options: {
    run: { type: 'string', multiple: true },
    logs: { type: 'string', multiple: true },
    again: { type: 'string', multiple: true },
    output: { type: 'string' },
    prefix: { type: 'string', default: '' },
  },
});
const { output } = values;
if (output === undefined || values.run === undefined) {
  throw new Error('flakiness: --run <name>=<dir>, at least once, and --output are required');
}

/**
 * What a failed case's report says that a slow or lost moment would also make it say. In order: the
 * first that holds names the case. An assertion on something that never came (`page.waitForSelector`)
 * is what a missing feature looks like too, which is why these are leads and not findings.
 */
const NO_APPLICATION = 'no application: the deploy hook failed';
const NO_SIGN = 'an assertion, and no sign of time';
const SIGNALS: readonly (readonly [string, RegExp])[] = [
  [NO_APPLICATION, /Custom deploy script failed/u],
  [
    'a connection lost or refused',
    /ECONNRESET|ECONNREFUSED|EPIPE|socket hang up|fetch failed|ERR_CONNECTION|ERR_EMPTY_RESPONSE/u,
  ],
  [
    'a browser that closed or crashed',
    /Target (?:page, context or browser has been )?closed|Page crashed|tracing\.st(?:art|op)/u,
  ],
  ['Jest ended the case or a hook at its limit', /Exceeded timeout of \d+ ms/u],
  [
    'a request aborted at its time limit',
    /TimeoutError: The operation was aborted due to timeout/u,
  ],
  [
    'a page waited for an element to its limit',
    /(?:waitFor\w*|locator\.\w+): Timeout \d+ms exceeded/u,
  ],
  [
    'any other wait ran out',
    /TIMED OUT|Timed out waiting|Timeout \d+ms exceeded|weren't completely captured within|no later poll confirmed/u,
  ],
];

/** What a suite's output says of the machine or the runtime rather than of a case. */
const IN_OUTPUT: readonly (readonly [string, RegExp])[] = [
  ["workerd: the Worker's code had hung", /your Worker's code had hung/u],
  ['out of memory', /heap out of memory|ENOMEM|exceeded its memory limit/iu],
  ['a port already in use', /EADDRINUSE/u],
  ['a package that would not download', /ERR_PNPM_(?:FETCH|META)|EAI_AGAIN/u],
  ['a disk or handle limit', /ENOSPC|EMFILE/u],
  ['a process ended by a signal', /failed with signal|SIGKILL|SIGABRT|SIGSEGV/u],
];

interface Lead {
  readonly entry: Case;
  readonly signal: string;
}

function leadsOf(run: Run, logs: ReadonlyMap<string, SuiteLog>): Lead[] {
  return [...run.suites.values()].flatMap(({ path: suite, cases }) => {
    const log = logs.get(suite);
    if (log === undefined || cases.every(({ raw }) => raw !== 'failed')) {
      return [];
    }
    const reports = reportsOf(log);
    return cases
      .filter(({ raw }) => raw === 'failed')
      .map((entry): Lead => {
        const report = reports.get(entry.name)?.[entry.nth - 1];
        const signal =
          report === undefined
            ? 'its report did not reach the log whole'
            : SIGNALS.find(([, pattern]) => pattern.test(report))?.[0];
        return { entry, signal: signal ?? NO_SIGN };
      });
  });
}

/**
 * The suites whose failures one run cannot tell from a slow moment: by a report, by the suite's output
 * or by the runner having ended it. The rest fail on what an application answered, or on its build.
 */
function toRunAgain(
  run: Run,
  logs: ReadonlyMap<string, SuiteLog>,
  leads: readonly Lead[],
): string[] {
  const timed = leads.filter(({ signal }) => signal !== NO_APPLICATION && signal !== NO_SIGN);
  const printed = [...logs.values()].filter(({ output: lines }) =>
    lines.some((line) => IN_OUTPUT.some(([, pattern]) => pattern.test(line))),
  );
  return [
    ...new Set([
      ...timed.map(({ entry }) => entry.suite),
      ...printed.map(({ path: suite }) => suite),
      ...run.ended,
    ]),
  ].toSorted();
}

function minutes(job: JobLog): number {
  return (Date.parse(job.ended) - Date.parse(job.began)) / 60_000;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function tally(of: Iterable<string>): Record<string, number> {
  const counts = new Map<string, number>();
  for (const key of of) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].toSorted(([, a], [, b]) => b - a));
}

/**
 * The most a case may still fail, or pass, by chance at one confidence where every one of `runs` came
 * out alike: the rule behind how often to run a suite again.
 */
function flakeRateNotExcluded(runs: number, confidence = 0.95): number {
  return Math.round((1 - (1 - confidence) ** (1 / runs)) * 1000) / 1000;
}

const SLOWEST = 12;

const logDirs = new Map(named(values.logs, 'logs'));
const runs = named(values.run, 'run').map(([name, dir]) => readRun(name, dir));
const rows: (number | string | undefined)[][] = [];
const report: Record<string, unknown> = {};
for (const run of runs) {
  const dir = logDirs.get(run.name);
  if (dir === undefined) {
    continue;
  }
  const jobs = readLogs(dir);
  const logs = suiteLogs(jobs);
  const leads = leadsOf(run, logs);
  for (const { entry, signal } of leads) {
    rows.push([run.name, entry.suite, entry.name, entry.nth, entry.id, entry.verdict, signal]);
  }
  const shards = jobs.filter(({ suites }) => suites.size > 0);
  const slowest = [...logs.values()]
    .filter(({ seconds }) => seconds !== undefined)
    .toSorted((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0));
  const again = toRunAgain(run, logs, leads);
  report[run.name] = {
    failedCases: leads.length,
    casesBySignal: tally(leads.map(({ signal }) => signal)),
    suitesBySignal: Object.fromEntries(
      Object.keys(tally(leads.map(({ signal }) => signal))).map((signal) => [
        signal,
        new Set(leads.filter((lead) => lead.signal === signal).map(({ entry }) => entry.suite))
          .size,
      ]),
    ),
    inTheOutputOfFailedSuites: Object.fromEntries(
      IN_OUTPUT.map(([what, pattern]) => [
        what,
        [...logs.values()].flatMap(({ path: suite, output: printed }) => {
          const lines = printed.filter((line) => pattern.test(line)).length;
          return lines === 0 ? [] : [{ suite, lines }];
        }),
      ]),
    ),
    endedByTheWatchdog: run.ended,
    toRunAgain: {
      countedFailures: leads.filter(
        ({ entry }) => entry.verdict === 'failed' && again.includes(entry.suite),
      ).length,
      suites: again,
    },
    shardMinutes: {
      median: round(
        shards.map((job) => minutes(job)).toSorted((a, b) => a - b)[
          Math.floor(shards.length / 2)
        ] ?? 0,
      ),
      slowest: shards
        .toSorted((a, b) => minutes(b) - minutes(a))
        .slice(0, 5)
        .map((job) => ({ shard: job.shard, minutes: round(minutes(job)) })),
    },
    suiteSeconds: {
      sum: round([...logs.values()].reduce((sum, { seconds }) => sum + (seconds ?? 0), 0)),
      slowest: slowest.slice(0, SLOWEST).map(({ path: suite, seconds, failed }) => ({
        suite,
        seconds,
        failed,
      })),
    },
  };
}

const again = named(values.again, 'again').map(([name, dir]) => {
  const first = runs.find((run) => run.name === name);
  if (first === undefined) {
    throw new Error(`flakiness: --again ${name} names no --run`);
  }
  const second = readRun(name, dir);
  const before = new Map(casesOf(first).map((entry) => [entry.id, entry]));
  const both = casesOf(second).filter(({ id, raw }) => {
    return raw !== 'not-run' && (before.get(id)?.raw ?? 'not-run') !== 'not-run';
  });
  return {
    run: name,
    first: { id: first.identity.run.id, commit: first.identity.adapterCommit },
    second: { id: second.identity.run.id, commit: second.identity.adapterCommit },
    casesThatRanInBoth: both.length,
    changed: both
      .filter(({ id, raw }) => before.get(id)?.raw !== raw)
      .map(({ id, suite, name: title, raw }) => ({
        id,
        suite,
        case: title,
        first: before.get(id)?.raw,
        second: raw,
      })),
  };
});

writeJson(path.join(output, `${values.prefix}flakiness.json`), {
  runs: report,
  again,
  // By how many runs that all came out alike: a rate of 0.26 is a case that fails one time in four.
  flakeRateNotExcludedAt95: Object.fromEntries(
    [2, 3, 5, 10, 20, 30].map((count) => [count, flakeRateNotExcluded(count)]),
  ),
});
writeCsv(
  path.join(output, `${values.prefix}failure-signals.csv`),
  ['run', 'suite', 'case', 'nth', 'id', 'verdict', 'signal'],
  rows,
);
for (const [name, own] of Object.entries(report)) {
  console.log(name, JSON.stringify(own, undefined, 1));
}
console.log(JSON.stringify(again, undefined, 1));
