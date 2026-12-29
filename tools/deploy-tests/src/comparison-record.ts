import { createHash } from 'node:crypto';

import { LISTED_CASE, LOGGED_COMPARISON, type Standing, type TargetCounts } from './comparison.ts';

/** A line of `listingOf`, read back: a case some target failed, or one that is not compared. */
export interface ListedCase {
  readonly id: string;
  readonly standing: Standing;
  /** In how many of the reference's runs it passed. */
  readonly referencePassed: number;
  readonly failed: readonly string[];
  /** The suite and the case's name, with every run of white space as one space. */
  readonly name: string;
}

/** `comparison.json`, as far as a record is held to it. */
export interface LoggedComparison {
  readonly cases: {
    readonly ran: number;
    readonly standings: Readonly<Record<Standing, number>>;
  };
  readonly targets: Readonly<Record<string, TargetCounts>>;
  readonly listingSha256: string;
  readonly [key: string]: unknown;
}

export interface ComparisonRecord {
  readonly comparison: LoggedComparison;
  readonly listing: string;
}

/** GitHub puts the time before every line of a job's log. */
const LOGGED_AT = /^\u{FEFF}?\d{4}-\d{2}-\d{2}T[\d:.]+Z /u;
const LISTED = /^case ([\da-f]{12}) (comparable|gated|beyond-nextjs|unsteady) (\d+) (\S+) (.+)$/u;

export function listedCases(listing: string): ListedCase[] {
  return listing
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [, id, standing, passed, failed, name] = LISTED.exec(line) ?? [];
      if (id === undefined || failed === undefined || name === undefined) {
        throw new Error(`not a line of a comparison's listing: ${line}`);
      }
      return {
        id,
        standing: standing as Standing,
        referencePassed: Number(passed),
        failed: failed === '-' ? [] : failed.split(','),
        name,
      };
    });
}

/** What the counts of a comparison and its listing disagree on; nothing where they are of one run. */
export function disagreements({ comparison, listing }: ComparisonRecord): string[] {
  const listed = listedCases(listing);
  const { ran, standings } = comparison.cases;
  const count = (standing: Standing): number =>
    listed.filter((entry) => entry.standing === standing).length;
  const expected: [what: string, listed: number, counted: number][] = [
    ['ids', new Set(listed.map(({ id }) => id)).size, listed.length],
    ['cases beyond Next.js', count('beyond-nextjs'), standings['beyond-nextjs']],
    ['gated cases', count('gated'), standings.gated],
    ['unsteady cases', count('unsteady'), standings.unsteady],
    [
      'standings',
      standings.comparable + standings.gated + standings['beyond-nextjs'] + standings.unsteady,
      ran,
    ],
  ];
  for (const [target, { comparable, gated, raw }] of Object.entries(comparison.targets)) {
    const failures = (standing: Standing): number =>
      listed.filter((entry) => entry.standing === standing && entry.failed.includes(target)).length;
    expected.push(
      [`${target}: failures`, failures('comparable'), comparable.failed],
      [`${target}: gated failures`, failures('gated'), gated.failed],
      [`${target}: cases compared`, comparable.passed + comparable.failed, standings.comparable],
      [`${target}: every case`, raw.passed + raw.failed, ran],
    );
  }
  const wrong = expected
    .filter(([, found, counted]) => found !== counted)
    .map(([what, found, counted]) => `${what}: ${String(found)}, and not ${String(counted)}`);
  if (createHash('sha256').update(listing).digest('hex') !== comparison.listingSha256) {
    wrong.push('the listing is not the one its digest is of');
  }
  return wrong;
}

/**
 * The comparison in the log of a run's report job. A log that was cut, or changed on its way, does not
 * agree with its own counts and digest, and is refused.
 */
export function recordOf(log: string): ComparisonRecord {
  const lines = log.split(/\r?\n/u).map((line) => line.replace(LOGGED_AT, ''));
  const counts = lines.findLast((line) => line.startsWith(`${LOGGED_COMPARISON}{`));
  if (counts === undefined) {
    throw new Error('the log has no comparison: it is not of the report of a `compare` run');
  }
  const record = {
    comparison: JSON.parse(counts.slice(LOGGED_COMPARISON.length)) as LoggedComparison,
    listing: lines.filter((line) => line.startsWith(LISTED_CASE) && LISTED.test(line)).join('\n'),
  };
  const wrong = disagreements(record);
  if (wrong.length > 0) {
    throw new Error(`the log does not agree with itself:\n${wrong.join('\n')}`);
  }
  return record;
}
