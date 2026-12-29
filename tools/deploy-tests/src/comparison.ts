import { createHash } from 'node:crypto';

import type { Stopped } from './account/summary.ts';
import type { KeptSuite } from './results.ts';

/**
 * The adapters compared on the same cases, chosen by what Next.js's own server does with them and by
 * nothing an adapter did.
 *
 * `judge.ts` reads each run against failures of this adapter that were looked into (`reviewed.ts`):
 * right for watching this adapter, and no way to compare it with others. What was looked into is what
 * this adapter fails, so a case was set aside where it failed and another adapter's failure of
 * the next case was counted; and a case this adapter fails and another passes was set aside as well.
 *
 * Here a case counts for every adapter, or for none. It counts where `next build` and `next start`,
 * with no adapter, pass it. A case they fail asks for something Next.js does not do by itself — a
 * header or a log of Vercel's, an export `next start` does not serve — and the adapters' results of it are kept and not counted. A case
 * they pass is counted whatever made an adapter fail it, a limit of Cloudflare's runtime or of its
 * local simulation included: those are reasons to give beside a number, not to leave it out.
 *
 * A few cases upstream expects to fail once an adapter has deployed them (`test.failing`), and Jest
 * passes such a case where its body fails, and fails it where the body completes. An adapter that does
 * what Next.js does would lose a point there, and one that does not would gain it. So these stand apart,
 * read by their body: `next start` answers 404 for `/_error`, and so should whoever says the same.
 */

/** One run of one target: each suite by its path. */
export type Results = ReadonlyMap<string, KeptSuite>;

/**
 * Whether a case counts: `comparable` where Next.js's own server passed it in every run there is of
 * it, `beyond-nextjs` where it passed it in none, and `unsteady` where it did both, which says that
 * its result is not of the adapter alone. `gated` is a case upstream expects to fail once deployed
 * whose body Next.js's own server completes in every run.
 */
export type Standing = 'comparable' | 'gated' | 'beyond-nextjs' | 'unsteady';

type Outcome = 'passed' | 'failed';

export interface ComparedCase {
  readonly id: string;
  readonly suite: string;
  readonly fullName: string;
  /** Which of its suite's cases of that name it is, from 1. */
  readonly nth: number;
  readonly standing: Standing;
  /** In how many of the reference's runs it passed. */
  readonly referencePassed: number;
  /** By target, and for a case upstream expects to fail, whether its body completed. */
  readonly outcomes: Readonly<Record<string, Outcome>>;
}

export interface Count {
  readonly passed: number;
  readonly failed: number;
}

export interface TargetCounts {
  readonly comparable: Count;
  /** By the case's body, and never added to the comparable ones. */
  readonly gated: Count;
  /** Every case that ran, as Jest has it. */
  readonly raw: Count;
}

export interface Comparison {
  readonly version: 1;
  readonly references: number;
  readonly cases: {
    readonly registered: number;
    /** Skipped by Next.js itself, for every target alike. */
    readonly skipped: number;
    readonly ran: number;
    readonly standings: Readonly<Record<Standing, number>>;
  };
  readonly targets: Readonly<Record<string, TargetCounts>>;
}

const NOT_RUN: ReadonlySet<string> = new Set(['disabled', 'pending', 'skipped', 'todo']);

const ID_LENGTH = 12;
const PERCENT = 100;

/** The same in every run of the same suites, whatever ran them. */
export function caseId(suite: string, fullName: string, nth: number): string {
  return createHash('sha256')
    .update([suite, fullName, String(nth)].join('\0'))
    .digest('hex')
    .slice(0, ID_LENGTH);
}

interface Entry {
  readonly suite: string;
  readonly fullName: string;
  readonly nth: number;
  readonly status: string;
  /** Whether Jest refused it because upstream expects it to fail and its body completed. */
  readonly refused: boolean;
}

function entriesOf(results: Results): ReadonlyMap<string, Entry> {
  const entries = new Map<string, Entry>();
  for (const [suite, { cases }] of results) {
    const seen = new Map<string, number>();
    for (const { failure, fullName, status } of cases) {
      const nth = (seen.get(fullName) ?? 0) + 1;
      seen.set(fullName, nth);
      entries.set(caseId(suite, fullName, nth), {
        suite,
        fullName,
        nth,
        status,
        refused: failure === 'failing-test-passed',
      });
    }
  }
  return entries;
}

function standingOf(passed: number, runs: number, gated: boolean): Standing {
  if (passed === runs) {
    return gated ? 'gated' : 'comparable';
  }
  return passed === 0 ? 'beyond-nextjs' : 'unsteady';
}

function outcome(entry: Entry | undefined, gated: boolean): Outcome {
  const completed = gated ? entry?.refused : entry?.status === 'passed';
  return completed === true ? 'passed' : 'failed';
}

function countOf(cases: readonly ComparedCase[], target: string): Count {
  const passed = cases.filter(({ outcomes }) => outcomes[target] === 'passed').length;
  return { passed, failed: cases.length - passed };
}

/**
 * Compares targets that ran the same cases. It refuses runs that did not: a case one of them skipped,
 * or never registered, has no result to compare, and leaving it out would choose cases by an adapter.
 */
export function compare(
  references: readonly Results[],
  targets: ReadonlyMap<string, Results>,
): { readonly comparison: Comparison; readonly cases: readonly ComparedCase[] } {
  const runs = references.map((results) => entriesOf(results));
  const [first] = runs;
  if (first === undefined) {
    throw new Error('a comparison needs a run of the reference, `next`');
  }
  const measured = new Map([...targets].map(([name, results]) => [name, entriesOf(results)]));
  const every = [
    ...runs.map((run, index) => [`next, run ${String(index + 1)}`, run] as const),
    ...measured,
  ];
  for (const [name, entries] of every) {
    const all = [...first.keys(), ...entries.keys()];
    const differing = [...new Set(all)].filter((id) => {
      const own = entries.get(id);
      const reference = first.get(id);
      return (
        own === undefined ||
        reference === undefined ||
        NOT_RUN.has(own.status) !== NOT_RUN.has(reference.status)
      );
    });
    if (differing.length > 0) {
      const entry = entries.get(differing[0] ?? '') ?? first.get(differing[0] ?? '');
      throw new Error(
        `${name} did not run the cases the reference ran: ${String(differing.length)} differ, as ${entry?.suite ?? ''} › ${entry?.fullName ?? ''}`,
      );
    }
  }

  const cases = [...first]
    .filter(([, { status }]) => !NOT_RUN.has(status))
    .map(([id, { suite, fullName, nth }]): ComparedCase => {
      // Jest says so only where a body completes, and once is enough: it is the case that is marked.
      const gated = every.some(([, entries]) => entries.get(id)?.refused === true);
      const referencePassed = runs.filter((run) => outcome(run.get(id), gated) === 'passed').length;
      return {
        id,
        suite,
        fullName,
        nth,
        standing: standingOf(referencePassed, runs.length, gated),
        referencePassed,
        outcomes: Object.fromEntries(
          [...measured].map(([name, entries]) => [name, outcome(entries.get(id), gated)]),
        ),
      };
    })
    .toSorted((a, b) => a.suite.localeCompare(b.suite) || a.fullName.localeCompare(b.fullName));

  const standing = (name: Standing): ComparedCase[] =>
    cases.filter((entry) => entry.standing === name);
  const comparable = standing('comparable');
  const gated = standing('gated');
  const counts = [...measured].map(([name, entries]) => {
    const passed = [...entries.values()].filter(({ status }) => status === 'passed').length;
    const count: TargetCounts = {
      comparable: countOf(comparable, name),
      gated: countOf(gated, name),
      raw: { passed, failed: cases.length - passed },
    };
    return [name, count] as const;
  });
  return {
    comparison: {
      version: 1,
      references: runs.length,
      cases: {
        registered: first.size,
        skipped: first.size - cases.length,
        ran: cases.length,
        standings: {
          comparable: comparable.length,
          gated: gated.length,
          'beyond-nextjs': standing('beyond-nextjs').length,
          unsteady: standing('unsteady').length,
        },
      },
      targets: Object.fromEntries(counts),
    },
    cases,
  };
}

/** A comparison as the job's summary has it. */
export function describeComparison({ cases, references, targets }: Comparison): string {
  const rows = Object.entries(targets).map(([name, { comparable, gated, raw }]) => {
    const share = ((PERCENT * comparable.passed) / Math.max(1, cases.standings.comparable)).toFixed(
      1,
    );
    return `| ${name} | ${String(comparable.passed)} | ${String(comparable.failed)} | ${share}% | ${String(gated.passed)} of ${String(cases.standings.gated)} | ${String(raw.passed)} | ${String(raw.failed)} |`;
  });
  return `## The adapters on the same cases

${String(cases.ran)} cases ran, and ${String(cases.skipped)} more are skipped by Next.js itself. ${String(cases.standings.comparable)} are compared: the ones \`next build\` and \`next start\` pass with no adapter (${String(references)} run(s) of them). ${String(cases.standings['beyond-nextjs'])} fail there as well and are counted for nobody, and so are ${String(cases.standings.unsteady)} that passed there in some runs only. ${String(cases.standings.gated)} upstream expects to fail once an adapter has deployed them, and Next.js's own server does what they ask: they stand apart, by whether their body completed.

| Target | Passed | Failed | Share passed | Expected to fail, and completed | Every case: passed | Every case: failed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
${rows.join('\n')}
`;
}

function cell(value: string): string {
  return /[",\n\r]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Every case that ran, a line each. */
export function csvOf(cases: readonly ComparedCase[]): string {
  const names = Object.keys(cases[0]?.outcomes ?? {});
  const header = ['id', 'suite', 'case', 'nth', 'standing', 'reference_passed', ...names];
  const lines = cases.map((entry) => {
    return [
      entry.id,
      entry.suite,
      entry.fullName,
      String(entry.nth),
      entry.standing,
      String(entry.referencePassed),
      ...names.map((name) => entry.outcomes[name] ?? ''),
    ]
      .map((value) => cell(value))
      .join(',');
  });
  return `${[header.join(','), ...lines].join('\n')}\n`;
}

/** Of a target's comparable failures, those in a suite with an application that was never served. */
export interface StoppedCount {
  /** Suites with at least one application that stopped there and a comparable failure. */
  readonly suites: readonly string[];
  readonly cases: number;
}

/**
 * How many of a target's comparable failures stand in a suite whose application was not built, or was
 * not served once built. One such stop fails every case of its suite: these are so many cases that
 * did not run against anything, and not so many things that behave otherwise.
 */
export function stoppedCounts(
  cases: readonly ComparedCase[],
  target: string,
  stopped: Readonly<Record<string, Stopped>>,
): Readonly<Record<Stopped, StoppedCount>> {
  const at = (stage: Stopped): StoppedCount => {
    const failed = cases.filter(
      ({ outcomes, standing, suite }) =>
        standing === 'comparable' && outcomes[target] === 'failed' && stopped[suite] === stage,
    );
    return { suites: [...new Set(failed.map(({ suite }) => suite))], cases: failed.length };
  };
  return { build: at('build'), deploy: at('deploy') };
}

/** What the line of a job's log with the counts of a comparison begins with. */
export const LOGGED_COMPARISON = 'comparison.json ';

/** What a line of `listingOf` begins with. */
export const LISTED_CASE = 'case ';

/**
 * Every case that some target failed or the reference did, a line each: its id, its standing, in how
 * many of the reference's runs it passed, who failed it, and its name. Any other case passed everywhere.
 */
export function listingOf(cases: readonly ComparedCase[]): string {
  const lines: string[] = [];
  for (const { fullName, id, outcomes, referencePassed, standing, suite } of cases) {
    const failed = Object.keys(outcomes).filter((name) => outcomes[name] === 'failed');
    if (standing !== 'comparable' || failed.length > 0) {
      const by = failed.length === 0 ? '-' : failed.join(',');
      const name = `${suite} › ${fullName}`.replaceAll(/\s+/gu, ' ');
      lines.push(`${LISTED_CASE}${id} ${standing} ${String(referencePassed)} ${by} ${name}`);
    }
  }
  return lines.join('\n');
}
