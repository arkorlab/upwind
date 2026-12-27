import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { readLogs, suiteLogs } from './lib/logs.ts';
import { named, writeCsv, writeJson } from './lib/output.ts';
import { type Case, casesOf, countOf, type Problem, readRun, type Run } from './lib/run.ts';

/**
 * Counts runs of the deploy tests again from their artifacts, checks that they are whole and that
 * they ran the same cases, and writes every case that ran beside what each adapter made of it.
 *
 *   node aggregate.ts --run upwind=<dir> --run opennext=<dir> --run vinext=<dir> \
 *     [--partial vinext-rerun=<dir>] [--logs upwind=<dir>] [--expect published.json] --output <dir>
 *
 * `<dir>` holds one directory for each of the run's artifacts, as `gh run download <run>` leaves
 * them. A `--partial` run took some suites again: it is held against the whole run of the same
 * target, and is no column of the matrix. The logs of a run say what its artifacts do not: whether a
 * suite was started twice, and whether one that left a result was never said to have ended. It exits
 * with 1 where a run is not whole, or a number is not the published one.
 */
const { values } = parseArgs({
  options: {
    run: { type: 'string', multiple: true },
    partial: { type: 'string', multiple: true },
    logs: { type: 'string', multiple: true },
    expect: { type: 'string' },
    output: { type: 'string' },
    prefix: { type: 'string', default: '' },
  },
});
const { output } = values;
if (output === undefined || values.run === undefined) {
  throw new Error('aggregate: --run <name>=<dir>, at least once, and --output are required');
}

const logDirs = new Map(named(values.logs, 'logs'));

/** What the logs of a run say against its artifacts: a retry, a suite started twice or not at all. */
function problemsInLogs(run: Run): Problem[] {
  const dir = logDirs.get(run.name);
  if (dir === undefined) {
    return [];
  }
  const jobs = readLogs(dir);
  const logs = suiteLogs(jobs);
  const problems: Problem[] = [];
  const add = (
    kind: string,
    where: string,
    detail: string,
    severity: Problem['severity'] = 'error',
  ): void => {
    problems.push({ kind, where, detail, severity });
  };
  const shards = jobs.filter(({ suites }) => suites.size > 0).length;
  if (shards !== run.identity.run.shards) {
    add('logs-missing', dir, `logs of ${String(shards)} shards`);
  }
  for (const [suite, { shard, status }] of run.suites) {
    const log = logs.get(suite);
    if (log === undefined) {
      add('not-in-the-logs', suite, 'left a result, and no log says it started');
      continue;
    }
    if (log.starts !== 1 || log.retry > 0) {
      add('retried', suite, `started ${String(log.starts)} times, to retry ${String(log.retry)}`);
    }
    if (log.shard !== shard) {
      add('other-shard-in-the-logs', suite, `shard ${String(log.shard)}, not ${String(shard)}`);
    }
    if (log.failed !== (status === 'failed')) {
      add(
        'runner-and-result-disagree',
        suite,
        `the runner says it ${log.failed ? 'failed' : 'passed'}, and its result is ${status}`,
        'note',
      );
    }
  }
  for (const suite of logs.keys()) {
    if (!run.suites.has(suite)) {
      add('only-in-the-logs', suite, 'a log says it started, and it left no result');
    }
  }
  return problems;
}

function tally(of: Iterable<string>): Record<string, number> {
  const counts = new Map<string, number>();
  for (const key of of) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].toSorted(([a], [b]) => a.localeCompare(b)));
}

/** How the suites of a run came out, by the verdicts of the cases of theirs that ran. */
function suitesOf(run: Run): Record<string, number> {
  return tally(
    [...run.suites.values()].map(({ cases }) => {
      const ran = cases.filter(({ raw }) => raw !== 'not-run');
      if (ran.length === 0) {
        return 'no case ran';
      }
      const failed = ran.filter(({ verdict }) => verdict === 'failed').length;
      if (failed === 0) {
        return 'no case failed';
      }
      return failed === ran.length ? 'every case failed' : 'some cases failed';
    }),
  );
}

function summaryOf(run: Run): Record<string, unknown> {
  const problems = [...run.problems, ...problemsInLogs(run)];
  const stopped = [...run.suites.values()].filter((suite) => suite.stopped !== undefined);
  const blocked = stopped.map(({ cases }) => cases.filter(({ verdict }) => verdict === 'failed'));
  return {
    identity: run.identity,
    suites: { listed: run.listed, withAResult: run.suites.size, byOutcome: suitesOf(run) },
    counts: countOf(casesOf(run)),
    readings: tally(
      casesOf(run).flatMap(({ verdict }) => (verdict.startsWith('read:') ? [verdict] : [])),
    ),
    totalsInTheVerdicts: run.verdictTotals,
    applicationsNotBuiltOrServed: {
      suites: stopped.length,
      byStage: tally(stopped.map((suite) => String(suite.stopped))),
      // An application that a suite means to have refused is recorded like any other.
      withNoFailedCase: blocked.filter(({ length }) => length === 0).length,
      failedCases: blocked.flat().length,
    },
    runnerExitCodes: run.runnerExitCodes,
    endedByTheWatchdog: run.ended,
    integrity: {
      whole: problems.every(({ severity }) => severity !== 'error'),
      byKind: tally(problems.map(({ kind, severity }) => `${severity}: ${kind}`)),
      errors: problems.filter(({ severity }) => severity === 'error'),
      notes: problems.filter(({ severity, kind }) => {
        return severity === 'note' && kind !== 'same-name-cases';
      }),
    },
  };
}

function idsOf(run: Run, holds: (entry: Case) => boolean): Set<string> {
  return new Set(casesOf(run).flatMap((entry) => (holds(entry) ? [entry.id] : [])));
}

/** The first few of a difference: enough to look at, where all of one would be a whole suite. */
const SHOWN = 20;

function difference(a: Run, b: Run): Record<string, unknown> {
  const all = (): boolean => true;
  const ran = ({ raw }: Case): boolean => raw !== 'not-run';
  const sets: [string, (entry: Case) => boolean][] = [
    ['cases', all],
    ['casesThatRan', ran],
  ];
  return Object.fromEntries(
    sets.map(([what, holds]) => {
      const inA = idsOf(a, holds);
      const inB = idsOf(b, holds);
      const onlyA = [...inA.difference(inB)];
      const onlyB = [...inB.difference(inA)];
      return [
        what,
        {
          [a.name]: inA.size,
          [b.name]: inB.size,
          identical: onlyA.length === 0 && onlyB.length === 0,
          [`only ${a.name}`]: { count: onlyA.length, ids: onlyA.slice(0, SHOWN) },
          [`only ${b.name}`]: { count: onlyB.length, ids: onlyB.slice(0, SHOWN) },
        },
      ];
    }),
  );
}

/** A verdict without what it was read as: what the combinations below are made of. */
function short({ verdict }: Case): string {
  return verdict.split(':')[0] ?? verdict;
}

interface Published {
  readonly suites: number;
  readonly runs: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/** Each published number beside this count of it, the ones that differ included. */
function against(published: Published, runs: readonly Run[]): Record<string, unknown>[] {
  return runs.flatMap((run) => {
    const claims = published.runs[run.name];
    if (claims === undefined) {
      return [];
    }
    const counts = countOf(casesOf(run));
    const own: Record<string, number> = {
      suites: run.suites.size,
      passed: counts.passed + counts.gate,
      failed: counts.failed,
      notCounted: counts.read,
      total: counts.ran,
      gates: counts.gate,
      suitesNotBuiltOrServed: [...run.suites.values()].filter(({ stopped }) => stopped).length,
    };
    return Object.entries({ suites: published.suites, ...claims }).map(([what, value]) => ({
      run: run.name,
      what,
      published: value,
      counted: own[what],
      same: own[what] === value,
    }));
  });
}

const runs = named(values.run, 'run').map(([name, dir]) => readRun(name, dir));
const partials = named(values.partial, 'partial').map(([name, dir]) => readRun(name, dir));

const byId = runs.map((run) => new Map(casesOf(run).map((entry) => [entry.id, entry])));
const ids = new Map<string, Case>();
for (const cases of byId) {
  for (const [id, entry] of cases) {
    if (!ids.has(id)) {
      ids.set(id, entry);
    }
  }
}
// A hash cut to twelve digits names one case of ten thousand with near certainty, and near is not
// what a table keyed by it stands on.
for (const cases of byId) {
  for (const [id, entry] of cases) {
    const first = ids.get(id);
    if (first?.suite !== entry.suite || first.name !== entry.name || first.nth !== entry.nth) {
      throw new Error(`two cases have the id ${id}`);
    }
  }
}
for (const [index, run] of runs.entries()) {
  if (byId[index]?.size !== casesOf(run).length) {
    throw new Error(`two cases of ${run.name} have one id`);
  }
}

const matrix = [...ids]
  .filter(([id]) => byId.some((cases) => (cases.get(id)?.raw ?? 'not-run') !== 'not-run'))
  .toSorted(([, a], [, b]) => a.suite.localeCompare(b.suite) || a.name.localeCompare(b.name));
writeCsv(
  path.join(output, `${values.prefix}case-matrix.csv`),
  [
    'id',
    'suite',
    'case',
    'nth',
    ...runs.flatMap(({ name }) => [`${name} jest`, `${name} verdict`]),
  ],
  matrix.map(([id, entry]) => [
    id,
    entry.suite,
    entry.name,
    entry.nth,
    ...byId.flatMap((cases) => {
      const own = cases.get(id);
      if (own === undefined) {
        return ['absent', ''];
      }
      // `failed*` is Jest's refusal of a case upstream expects to fail, whose body completed.
      return [own.refused ? 'failed*' : own.raw, own.raw === 'not-run' ? '' : own.verdict];
    }),
  ]),
);

const pairs = runs.flatMap((a, index) => runs.slice(index + 1).map((b) => [a, b] as const));
const expected =
  values.expect === undefined
    ? undefined
    : against(JSON.parse(readFileSync(values.expect, 'utf8')) as Published, runs);
const summaries = Object.fromEntries(runs.map((run) => [run.name, summaryOf(run)]));

const summary = {
  runs: summaries,
  caseSets: Object.fromEntries(
    pairs.map(([a, b]) => [`${a.name} and ${b.name}`, difference(a, b)]),
  ),
  // How often the runs came to each combination of verdicts, in the order of `runs`.
  combinations: Object.entries(
    tally(
      matrix.map(([id]) =>
        byId
          .map((cases) => cases.get(id))
          .map((entry) => (entry === undefined ? 'absent' : short(entry)))
          .join(' / '),
      ),
    ),
  )
    .map(([verdicts, cases]) => ({ verdicts, cases }))
    .toSorted((a, b) => b.cases - a.cases),
  partial: Object.fromEntries(
    partials.map((partial) => {
      const whole = runs.find(({ identity }) => identity.target === partial.identity.target);
      const before = new Map(whole === undefined ? [] : casesOf(whole).map((c) => [c.id, c]));
      return [
        partial.name,
        {
          ...summaryOf(partial),
          against: whole?.name,
          cases: casesOf(partial).map(({ id, suite, name, raw, verdict }) => ({
            id,
            suite,
            name,
            before: before.get(id)?.verdict,
            after: verdict,
            changed: before.get(id)?.raw !== raw,
          })),
        },
      ];
    }),
  ),
  ...(expected !== undefined && { published: expected }),
};
writeJson(path.join(output, `${values.prefix}summary.json`), summary);

for (const run of runs) {
  const counts = countOf(casesOf(run));
  console.log(
    `${run.name}: ${String(run.suites.size)} suites, ${String(counts.cases)} cases, ${String(counts.ran)} ran; ` +
      `Jest: ${String(counts.rawPassed)} passed, ${String(counts.rawFailed)} failed (${String(counts.refused)} by its refusal alone); ` +
      `verdicts: ${String(counts.passed)} passed + ${String(counts.gate)} gates, ${String(counts.failed)} failed ` +
      `(${String(counts.passedButFailed)} of them passed by Jest), ${String(counts.read)} read`,
  );
}
const notWhole = [...runs, ...partials].filter((run) =>
  [...run.problems, ...problemsInLogs(run)].some(({ severity }) => severity === 'error'),
);
for (const run of notWhole) {
  console.error(`aggregate: ${run.name} is not whole: its errors are in the summary`);
}
const differing = expected?.filter(({ same }) => same !== true) ?? [];
for (const { run, what, published, counted } of differing) {
  console.error(
    `aggregate: ${String(run)}, ${String(what)}: published ${String(published)}, counted ${String(counted)}`,
  );
}
if (notWhole.length > 0 || differing.length > 0) {
  process.exitCode = 1;
}
