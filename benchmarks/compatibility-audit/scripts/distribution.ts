import path from 'node:path';
import { parseArgs } from 'node:util';

import { named, writeCsv, writeJson } from './lib/output.ts';
import { type Case, readRun, type Run, type Suite } from './lib/run.ts';

/**
 * How the failures of each run lie over its suites, since one cause fails every case of a suite it
 * stops: a count of cases alone weighs a cause by how many cases Next.js happens to have written there.
 *
 *   node distribution.ts --run upwind=<dir> --run opennext=<dir> ... --output <dir> [--prefix original-]
 *
 * Runs are named as `aggregate.ts` has them. Only suites with a case that ran are counted.
 */
const { values } = parseArgs({
  options: {
    run: { type: 'string', multiple: true },
    output: { type: 'string' },
    prefix: { type: 'string', default: '' },
  },
});
const { output } = values;
if (output === undefined || values.run === undefined) {
  throw new Error('distribution: --run <name>=<dir>, at least once, and --output are required');
}

interface Tally {
  readonly suite: Suite;
  readonly ran: number;
  readonly failed: number;
  readonly read: number;
  /** Passed as the verdict has it: by Jest, or as a gate. */
  readonly passed: number;
}

function tallied(run: Run): Tally[] {
  const count = (cases: readonly Case[], holds: (verdict: string) => boolean): number =>
    cases.filter(({ verdict }) => holds(verdict)).length;
  return [...run.suites.values()].flatMap((suite) => {
    const ran = suite.cases.filter(({ raw }) => raw !== 'not-run');
    return ran.length === 0
      ? []
      : [
          {
            suite,
            ran: ran.length,
            failed: count(ran, (verdict) => verdict === 'failed'),
            read: count(ran, (verdict) => verdict.startsWith('read:')),
            passed: count(ran, (verdict) => verdict === 'passed' || verdict === 'gate'),
          },
        ];
  });
}

function quantile(sorted: readonly number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
}

function sum(numbers: readonly number[]): number {
  return numbers.reduce((total, number) => total + number, 0);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** How many of the largest take half of all, a plain measure of how few suites the count hangs on. */
function forHalf(descending: readonly number[]): number {
  const half = sum(descending) / 2;
  let reached = 0;
  let taken = 0;
  for (const number of descending) {
    if (reached >= half) {
      break;
    }
    reached += number;
    taken += 1;
  }
  return taken;
}

const TOP = 10;

function describe(run: Run): Record<string, unknown> {
  const tallies = tallied(run);
  const failing = tallies
    .filter(({ failed }) => failed > 0)
    .toSorted((a, b) => b.failed - a.failed || a.suite.path.localeCompare(b.suite.path));
  const failed = failing.map((tally) => tally.failed);
  const ascending = failed.toSorted((a, b) => a - b);
  const total = sum(failed);
  const stopped = failing.filter(({ suite }) => suite.stopped !== undefined);
  // What a suite came to where every read case is left out, as the published table leaves it out.
  const judged = tallies.filter(({ passed, failed: count }) => passed + count > 0);
  const counted = sum(judged.map((tally) => tally.passed + tally.failed));
  return {
    failedCases: total,
    suitesWithACaseThatRan: tallies.length,
    suites: {
      everyCaseThatRanPassed: tallies.filter(({ passed, ran }) => passed === ran).length,
      noneFailedAndSomeRead: tallies.filter((t) => t.failed === 0 && t.read > 0).length,
      someFailed: failing.filter((t) => t.failed < t.ran).length,
      everyCaseThatRanFailed: failing.filter((t) => t.failed === t.ran).length,
    },
    failedCasesInASuite: {
      suites: failing.length,
      median: quantile(ascending, 0.5),
      p90: quantile(ascending, 0.9),
      most: ascending.at(-1) ?? 0,
      suitesWithOne: failed.filter((count) => count === 1).length,
      suitesThatHoldHalf: forHalf(failed),
    },
    [`top${String(TOP)}`]: {
      failedCases: sum(failed.slice(0, TOP)),
      share: total === 0 ? 0 : round(sum(failed.slice(0, TOP)) / total),
      suites: failing.slice(0, TOP).map((tally) => ({
        suite: tally.suite.path,
        failed: tally.failed,
        ran: tally.ran,
        ...(tally.suite.stopped !== undefined && { stopped: tally.suite.stopped }),
      })),
    },
    byWhatRan: {
      inSuitesWithoutAnApplication: {
        suites: stopped.length,
        cases: sum(stopped.map((tally) => tally.failed)),
      },
      inSuitesWithOne: {
        suites: failing.length - stopped.length,
        cases: total - sum(stopped.map((tally) => tally.failed)),
      },
    },
    passRate: {
      // By cases, a suite of 200 weighs as 200 of one; by suites, each weighs the same.
      byCases: round(sum(judged.map((tally) => tally.passed)) / counted),
      bySuitesFullyPassed: round(judged.filter((t) => t.failed === 0).length / judged.length),
      meanOfTheSuitesOwn: round(
        sum(judged.map((tally) => tally.passed / (tally.passed + tally.failed))) / judged.length,
      ),
    },
  };
}

/** The same numbers in every run of this script, so that its results can be diffed (mulberry32). */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const RESAMPLES = 10_000;

/**
 * Two runs' difference, and how far it moves when the suites are drawn again with replacement. The
 * suites are no sample of applications, so the interval is no confidence in which adapter is better:
 * it says whether the sign of the difference hangs on a few suites happening to be in the list.
 */
function between(first: Run, second: Run): Record<string, unknown> {
  const others = new Map(tallied(second).map((tally) => [tally.suite.path, tally]));
  const pairs = tallied(first).flatMap((tally) => {
    const other = others.get(tally.suite.path);
    return other === undefined
      ? []
      : [
          {
            cases: tally.passed - other.passed,
            suites: Number(tally.failed === 0) - Number(other.failed === 0),
          },
        ];
  });
  const random = generator(1);
  const drawn = Array.from({ length: RESAMPLES }, () => {
    let cases = 0;
    let suites = 0;
    for (let count = 0; count < pairs.length; count += 1) {
      const pair = pairs[Math.floor(random() * pairs.length)];
      cases += pair?.cases ?? 0;
      suites += pair?.suites ?? 0;
    }
    return { cases, suites };
  });
  const interval = (of: 'cases' | 'suites'): number[] => {
    const sorted = drawn.map((draw) => draw[of]).toSorted((a, b) => a - b);
    return [quantile(sorted, 0.025), quantile(sorted, 0.975)];
  };
  return {
    morePassedCases: sum(pairs.map((pair) => pair.cases)),
    morePassedCases95: interval('cases'),
    moreSuitesWithoutAFailure: sum(pairs.map((pair) => pair.suites)),
    moreSuitesWithoutAFailure95: interval('suites'),
  };
}

const runs = named(values.run, 'run').map(([name, dir]) => readRun(name, dir));
writeJson(path.join(output, `${values.prefix}distribution.json`), {
  ...Object.fromEntries(runs.map((run) => [run.name, describe(run)])),
  between: Object.fromEntries(
    runs.flatMap((run, at) =>
      runs
        .slice(at + 1)
        .map((other) => [`${run.name} over ${other.name}`, between(run, other)] as const),
    ),
  ),
});

const tables = runs.map((run) => new Map(tallied(run).map((tally) => [tally.suite.path, tally])));
const paths = [...new Set(tables.flatMap((table) => [...table.keys()]))].toSorted((a, b) =>
  a.localeCompare(b),
);
writeCsv(
  path.join(output, `${values.prefix}suites.csv`),
  [
    'suite',
    'cases that ran',
    ...runs.flatMap(({ name }) => [
      `${name} passed`,
      `${name} failed`,
      `${name} read`,
      `${name} no application`,
    ]),
  ],
  paths.map((suite) => [
    suite,
    Math.max(...tables.map((table) => table.get(suite)?.ran ?? 0)),
    ...tables.flatMap((table) => {
      const own = table.get(suite);
      return [own?.passed, own?.failed, own?.read, own?.suite.stopped];
    }),
  ]),
);
for (const run of runs) {
  console.log(run.name, JSON.stringify(describe(run), undefined, 2));
}
