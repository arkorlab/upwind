import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Reads one run of the deploy tests from its downloaded artifacts, a directory a shard, and says
 * everything about them that does not add up. Written apart from `tools/deploy-tests/src`, whose
 * counts the audit checks: it shares no code with the judge or the report, so that an error of theirs
 * is not repeated here. The one thing it takes from them is the verdict each shard kept, and that as
 * a claim to compare with the statuses, never as the count.
 */

/** What Jest's own status says of a case, before anybody reads it. */
type RawStatus = 'passed' | 'failed' | 'not-run';

export interface Case {
  /** The same in every run, whatever ran: from the suite, the full name and which of that name. */
  readonly id: string;
  readonly suite: string;
  readonly name: string;
  /** From 1, for the cases of one suite that share a full name. */
  readonly nth: number;
  readonly raw: RawStatus;
  /** Failed by nothing but Jest's refusal of a `test.failing` case whose body completed. */
  readonly refused: boolean;
  /** What the shard's verdict made of it: `passed`, `gate`, `failed`, `read:<reading>:<record>`. */
  readonly verdict: string;
  /** The verdict's reason, for a failure. */
  readonly why?: string;
}

export interface Suite {
  readonly path: string;
  readonly shard: number;
  readonly status: string;
  readonly cases: readonly Case[];
  /** `build` or `deploy`, where the deploy hook recorded an application that got no further. */
  readonly stopped?: string;
}

/** Something about a run that a count of it depends on, and that is not as it should be. */
export interface Problem {
  readonly kind: string;
  readonly where: string;
  readonly detail: string;
  /** Whether it makes the counts wrong, or only has to be known when they are read. */
  readonly severity: 'error' | 'note';
}

interface Metadata {
  readonly target: string;
  readonly cache: string;
  readonly next: { readonly version: string; readonly commit: string };
  readonly adapterCommit: string;
  readonly run: {
    readonly id: number;
    readonly attempt: number;
    readonly startedAt: string;
    readonly finishedAt: string;
    readonly selection: string | readonly string[];
    readonly shards: number;
  };
  readonly shard: number;
}

export interface Run {
  readonly name: string;
  readonly identity: Omit<Metadata, 'shard' | 'run'> & {
    readonly run: Omit<Metadata['run'], 'finishedAt'> & { readonly finishedAt: string };
  };
  readonly suites: ReadonlyMap<string, Suite>;
  readonly listed: number;
  readonly runnerExitCodes: Readonly<Record<string, number>>;
  readonly ended: readonly string[];
  readonly verdictTotals: Readonly<Record<string, number>>;
  readonly problems: readonly Problem[];
}

const NOT_RUN = new Set(['disabled', 'pending', 'skipped', 'todo']);

export function caseId(suite: string, name: string, nth: number): string {
  return createHash('sha256')
    .update([suite, name, String(nth)].join('\0'))
    .digest('hex')
    .slice(0, 12);
}

function json(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** The artifacts of one target among those of a `compare` run, which holds every target's. */
export function artifactsOf(dir: string, target: string): string[] {
  return readdirSync(dir).filter((entry) => {
    const file = path.join(dir, entry, 'metadata.json');
    return existsSync(file) && (json(file) as Metadata).target === target;
  });
}

/** The suites a listing names, and the number it says there are of them. */
function listing(text: string): { suites: string[]; total: number | undefined } {
  const lines = text.split('\n').map((line) => line.trim());
  const total = lines.find((line) => /^total: \d+$/u.test(line))?.slice('total: '.length);
  return {
    // A generator's template is a suite too, and its path has spaces and braces in it.
    suites: lines.filter((line) => /^test\/.+\.test\.(?:js|jsx|ts|tsx)$/u.test(line)),
    total: total === undefined ? undefined : Number(total),
  };
}

interface VerdictEntry {
  readonly suite: string;
  readonly fullName?: string;
  readonly why?: string;
  readonly reading?: string;
  readonly record?: string;
}

interface VerdictFile {
  readonly target: string;
  readonly shard: number;
  readonly suites: { readonly listed: number; readonly missing: readonly string[] };
  readonly cases: {
    readonly passed: number;
    readonly gates: number;
    readonly skipped: number;
    readonly failed: number;
    readonly reviewed: Readonly<Record<string, number>>;
  };
  readonly unexplained: readonly VerdictEntry[];
  readonly read: readonly VerdictEntry[];
  readonly stopped?: Readonly<Record<string, string>>;
  readonly runnerFinished?: boolean;
  readonly ended?: readonly string[];
}

interface KeptSuite {
  readonly path: string;
  readonly status: string;
  readonly interrupted: boolean;
  readonly runtimeError: boolean;
  readonly cases: readonly {
    readonly fullName: string;
    readonly status: string;
    readonly failure?: string;
  }[];
}

/** The entries of a verdict by suite and name, taken one at a time: names repeat within a suite. */
class Entries {
  readonly #waiting = new Map<string, VerdictEntry[]>();

  constructor(entries: readonly VerdictEntry[]) {
    for (const entry of entries) {
      if (entry.fullName !== undefined) {
        const key = `${entry.suite}\0${entry.fullName}`;
        const waiting = this.#waiting.get(key);
        if (waiting === undefined) {
          this.#waiting.set(key, [entry]);
        } else {
          waiting.push(entry);
        }
      }
    }
  }

  take(suite: string, name: string): VerdictEntry | undefined {
    return this.#waiting.get(`${suite}\0${name}`)?.shift();
  }

  left(): VerdictEntry[] {
    return [...this.#waiting.values()].flat();
  }
}

function rawOf(status: string): RawStatus | undefined {
  if (NOT_RUN.has(status)) {
    return 'not-run';
  }
  return status === 'passed' || status === 'failed' ? status : undefined;
}

function shardOf(
  dir: string,
  artifact: string,
  add: (problem: Problem) => void,
): { metadata: Metadata; suites: Suite[]; listed: string[]; exit?: number; verdict?: VerdictFile } {
  const at = (file: string): string => path.join(dir, artifact, file);
  const metadata = json(at('metadata.json')) as Metadata;
  const note = (
    kind: string,
    detail: string,
    severity: Problem['severity'] = 'error',
    where = `shard ${String(metadata.shard)}`,
  ): void => {
    add({ kind, where, detail, severity });
  };

  const { suites: listed, total } = listing(readFileSync(at('expected-tests.txt'), 'utf8'));
  if (total !== listed.length) {
    note('listing-total', `names ${String(listed.length)} suites and says ${String(total)}`);
  }
  const verdict = existsSync(at('verdict.json'))
    ? (json(at('verdict.json')) as VerdictFile)
    : undefined;
  if (verdict === undefined) {
    note('no-verdict', 'the shard kept no verdict');
  }
  const failed = new Entries(verdict?.unexplained ?? []);
  const read = new Entries(verdict?.read ?? []);
  for (const entry of verdict?.unexplained ?? []) {
    if (entry.fullName === undefined) {
      // Not one of the cases, so no count of cases shows it.
      note('suite-failed-as-a-whole', entry.why ?? '', 'note', entry.suite);
    }
  }

  const suites: Suite[] = [];
  const seen = new Set<string>();
  for (const suite of listed) {
    if (seen.has(suite)) {
      note('listed-twice', suite);
      continue;
    }
    seen.add(suite);
    const file = at(path.join('results', `${suite}.json`));
    if (!existsSync(file)) {
      note('no-result', 'listed, and left no result', 'error', suite);
      continue;
    }
    const kept = json(file) as KeptSuite;
    if (kept.path !== suite) {
      note('misfiled-result', `holds the result of ${kept.path}`, 'error', suite);
    }
    if (kept.interrupted) {
      note('interrupted', 'Jest said its run was interrupted', 'error', suite);
    }
    if (kept.runtimeError) {
      note('runtime-error', 'Jest reported an error outside its cases', 'note', suite);
    }
    const names = new Map<string, number>();
    const cases = kept.cases.map((entry): Case => {
      const nth = (names.get(entry.fullName) ?? 0) + 1;
      names.set(entry.fullName, nth);
      const raw = rawOf(entry.status);
      if (raw === undefined) {
        note('unknown-status', `${entry.status}: ${entry.fullName}`, 'error', suite);
      }
      // A case that Jest passed is in the verdict's failures where the judge turned it round, so a
      // passed one asks as well.
      const failure = raw === 'not-run' ? undefined : failed.take(suite, entry.fullName);
      const reading =
        raw === 'failed' && failure === undefined ? read.take(suite, entry.fullName) : undefined;
      let verdictOf = raw === 'failed' ? 'unaccounted' : (raw ?? 'unknown');
      if (failure !== undefined) {
        verdictOf = 'failed';
      } else if (reading !== undefined) {
        verdictOf =
          reading.reading === 'deploy-gate'
            ? 'gate'
            : `read:${String(reading.reading)}:${String(reading.record)}`;
      }
      if (verdictOf === 'unaccounted' && verdict !== undefined) {
        note('failure-not-in-verdict', entry.fullName, 'error', suite);
      }
      return {
        id: caseId(suite, entry.fullName, nth),
        suite,
        name: entry.fullName,
        nth,
        raw: raw ?? 'not-run',
        refused: entry.failure === 'failing-test-passed',
        verdict: verdictOf,
        ...(failure?.why !== undefined && { why: failure.why }),
      };
    });
    const repeated = [...names.values()].filter((times) => times > 1);
    if (repeated.length > 0) {
      const extra = repeated.reduce((sum, times) => sum + times - 1, 0);
      note('same-name-cases', `${String(extra)} beyond the first of their name`, 'note', suite);
    }
    const anyFailed = cases.some(({ raw }) => raw === 'failed');
    if (anyFailed !== (kept.status === 'failed')) {
      note(
        'status-and-cases-disagree',
        `the file is ${kept.status}, and ${anyFailed ? 'a' : 'no'} case of it failed`,
        'error',
        suite,
      );
    }
    const stopped = verdict?.stopped?.[suite];
    suites.push({
      path: suite,
      shard: metadata.shard,
      status: kept.status,
      cases,
      ...(stopped !== undefined && { stopped }),
    });
  }

  const resultsDir = at('results');
  if (existsSync(resultsDir)) {
    for (const file of readdirSync(resultsDir, { recursive: true, encoding: 'utf8' })) {
      const suite = file.replace(/\.json$/u, '');
      if (file.endsWith('.json') && !seen.has(suite)) {
        note('result-not-listed', 'left a result, and the shard did not list it', 'error', suite);
      }
    }
  }
  for (const entry of [...failed.left(), ...read.left()]) {
    note('verdict-names-no-case', String(entry.fullName), 'error', entry.suite);
  }
  if (verdict !== undefined) {
    const own = countOf(suites.flatMap(({ cases }) => cases));
    const claimed = {
      passed: verdict.cases.passed,
      gate: verdict.cases.gates,
      failed: verdict.cases.failed,
      read: Object.values(verdict.cases.reviewed).reduce((sum, count) => sum + count, 0),
      notRun: verdict.cases.skipped,
    };
    const actual = {
      passed: own.passed,
      gate: own.gate,
      failed: own.failed,
      read: own.read,
      notRun: own.notRun,
    };
    if (JSON.stringify(claimed) !== JSON.stringify(actual)) {
      note(
        'verdict-counts-differ',
        `says ${JSON.stringify(claimed)}, holds ${JSON.stringify(actual)}`,
      );
    }
    for (const suite of verdict.ended ?? []) {
      note(
        'ended-by-the-watchdog',
        'its Jest process did not exit after its result',
        'note',
        suite,
      );
    }
  }
  const exitFile = at('runner-exit-code.txt');
  const exit = existsSync(exitFile) ? Number(readFileSync(exitFile, 'utf8').trim()) : undefined;
  if (exit === undefined) {
    note('runner-did-not-finish', 'no exit code was kept');
  } else {
    const anyFailed = suites.some(({ status }) => status === 'failed');
    if (anyFailed !== (exit !== 0)) {
      // The runner fails for a Jest process that ended badly after its result, which no case shows.
      note(
        'exit-code-and-results-disagree',
        `the runner exited with ${String(exit)}, and ${anyFailed ? 'a' : 'no'} suite failed`,
        'note',
      );
    }
  }
  return {
    metadata,
    suites,
    listed,
    ...(exit !== undefined && { exit }),
    ...(verdict !== undefined && { verdict }),
  };
}

/** Cases by the verdict's own words, and by Jest's. */
export interface Counts {
  readonly cases: number;
  readonly notRun: number;
  readonly ran: number;
  readonly rawPassed: number;
  readonly rawFailed: number;
  /** Failed by Jest's refusal alone: the body did what upstream expects no deployment to do. */
  readonly refused: number;
  readonly passed: number;
  readonly gate: number;
  readonly failed: number;
  readonly read: number;
  /** Jest passed them, and the verdict has them as failed. */
  readonly passedButFailed: number;
}

export function countOf(cases: readonly Case[]): Counts {
  const count = (holds: (entry: Case) => boolean): number => cases.filter((c) => holds(c)).length;
  return {
    cases: cases.length,
    notRun: count(({ raw }) => raw === 'not-run'),
    ran: count(({ raw }) => raw !== 'not-run'),
    rawPassed: count(({ raw }) => raw === 'passed'),
    rawFailed: count(({ raw }) => raw === 'failed'),
    refused: count(({ refused }) => refused),
    passed: count(({ verdict }) => verdict === 'passed'),
    gate: count(({ verdict }) => verdict === 'gate'),
    failed: count(({ verdict }) => verdict === 'failed'),
    read: count(({ verdict }) => verdict.startsWith('read:')),
    passedButFailed: count(({ raw, verdict }) => raw === 'passed' && verdict === 'failed'),
  };
}

/** Reads the run whose artifacts are under `dir`, a directory each: all of them, or the ones named. */
export function readRun(name: string, dir: string, only?: readonly string[]): Run {
  const problems: Problem[] = [];
  const add = (problem: Problem): void => {
    problems.push(problem);
  };
  // `gh run download` and the download action both unpack a run's only artifact without a directory
  // of its own.
  const artifacts = existsSync(path.join(dir, 'metadata.json'))
    ? ['.']
    : (only ?? readdirSync(dir)).filter((entry) =>
        existsSync(path.join(dir, entry, 'metadata.json')),
      );
  if (artifacts.length === 0) {
    throw new Error(`${dir} holds no artifact with a metadata.json`);
  }
  const shards = artifacts
    .map((artifact) => shardOf(dir, artifact, add))
    .toSorted((a, b) => a.metadata.shard - b.metadata.shard);

  const [first] = shards;
  if (first === undefined) {
    throw new Error(`${dir} holds no shard`);
  }
  // What every shard of one run has to say alike, or the counts mix two things.
  const same: readonly (readonly [string, (metadata: Metadata) => string])[] = [
    ['run', ({ run }) => String(run.id)],
    ['attempt', ({ run }) => String(run.attempt)],
    ['number of shards', ({ run }) => String(run.shards)],
    ['selection', ({ run }) => JSON.stringify(run.selection)],
    ['target', ({ target }) => target],
    ['cache', ({ cache }) => cache],
    ['Next.js version', ({ next }) => next.version],
    ['Next.js commit', ({ next }) => next.commit],
    ['commit of this repository', ({ adapterCommit }) => adapterCommit],
  ];
  for (const [what, of] of same) {
    const values = new Set(shards.map(({ metadata }) => of(metadata)));
    if (values.size > 1) {
      add({
        kind: 'shards-differ',
        where: what,
        detail: [...values].join(', '),
        severity: 'error',
      });
    }
  }
  const { run } = first.metadata;
  const numbers = shards.map(({ metadata }) => metadata.shard);
  for (let shard = 1; shard <= run.shards; shard += 1) {
    const times = numbers.filter((number) => number === shard).length;
    if (times !== 1) {
      add({
        kind: times === 0 ? 'shard-missing' : 'shard-twice',
        where: `shard ${String(shard)}`,
        detail: `${String(times)} artifacts`,
        severity: 'error',
      });
    }
  }

  const suites = new Map<string, Suite>();
  for (const suite of shards.flatMap((shard) => shard.suites)) {
    const other = suites.get(suite.path);
    if (other === undefined) {
      suites.set(suite.path, suite);
    } else {
      add({
        kind: 'suite-in-two-shards',
        where: suite.path,
        detail: `shards ${String(other.shard)} and ${String(suite.shard)}`,
        severity: 'error',
      });
    }
  }
  const verdictTotals: Record<string, number> = {};
  for (const { verdict } of shards) {
    for (const [key, value] of Object.entries(verdict?.cases ?? {})) {
      for (const [inner, count] of typeof value === 'number'
        ? [[key, value] as const]
        : Object.entries(value).map(([reading, n]) => [`${key}.${reading}`, n] as const)) {
        verdictTotals[inner] = (verdictTotals[inner] ?? 0) + count;
      }
    }
  }
  return {
    name,
    identity: {
      target: first.metadata.target,
      cache: first.metadata.cache,
      next: first.metadata.next,
      adapterCommit: first.metadata.adapterCommit,
      run: {
        ...run,
        finishedAt: shards
          .map(({ metadata }) => metadata.run.finishedAt)
          .reduce((latest, at) => (at > latest ? at : latest)),
      },
    },
    suites,
    listed: shards.reduce((sum, { listed }) => sum + listed.length, 0),
    runnerExitCodes: Object.fromEntries(
      [...new Set(shards.map(({ exit }) => String(exit)))].map((code) => [
        code,
        shards.filter(({ exit }) => String(exit) === code).length,
      ]),
    ),
    ended: shards.flatMap(({ verdict }) => verdict?.ended ?? []),
    verdictTotals,
    problems,
  };
}

/** Every case of a run, in the order of its suites. */
export function casesOf(run: Run): Case[] {
  return [...run.suites.values()].flatMap(({ cases }) => cases);
}
