import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { pinned } from './account/manifest.ts';
import type { Stopped } from './account/summary.ts';
import {
  compare,
  csvOf,
  describeComparison,
  listingOf,
  LOGGED_COMPARISON,
  type Results,
  stoppedCounts,
} from './comparison.ts';
import type { KeptSuite } from './results.ts';

/**
 * Writes the comparison of a run of every target (`comparison.ts`): `comparison.json`, its counts, and
 * `comparison.csv`, every case that ran with what each target made of it.
 *
 *   node src/write-comparison.ts --dir <artifacts> [--reference <artifacts>]... --output <dir>
 *
 * `--dir` holds the run's artifacts, one directory each, as the download action and `gh run download`
 * leave them; it has every target, the reference (`next`) among them. A `--reference` holds another
 * run's, and only its reference is read: a case that server passes in one run and fails in another is
 * no measure of an adapter. All of them have to be of one release of Next.js, and what is compared of
 * one commit of this harness, and of one release of Upwind where the run named one.
 *
 * The job's log gets every case some target failed, by its id, with the SHA-256 of those lines and of
 * `comparison.csv`. A run's artifacts are gone in three months, and a log can be read where they cannot
 * be downloaded: a record is made from it (`src/record-comparison.ts`), held to the first digest.
 */
const { values } = parseArgs({
  options: {
    dir: { type: 'string' },
    reference: { type: 'string', multiple: true, default: [] },
    output: { type: 'string' },
  },
});
const { dir, output } = values;
if (dir === undefined || output === undefined) {
  throw new Error('write-comparison: --dir and --output are both required');
}

interface Shard {
  readonly target: string;
  readonly next: string;
  readonly harness: string;
  /** The release of Upwind it is of, and `undefined` where it is of the commit's own. */
  readonly upwind: string | undefined;
  readonly suites: readonly KeptSuite[];
  readonly run: Run;
  readonly finishedAt: string;
  readonly vinextCache: string | undefined;
  readonly stopped: Readonly<Record<string, Stopped>>;
}

interface Run {
  readonly id: number;
  readonly attempt: number;
  readonly startedAt: string;
}

/** The suites a shard had an application stop in, from its verdict; none where it left no verdict. */
function stoppedIn(shard: string): Readonly<Record<string, Stopped>> {
  const file = path.join(shard, 'verdict.json');
  if (!existsSync(file)) {
    return {};
  }
  const { stopped = {} } = JSON.parse(readFileSync(file, 'utf8')) as {
    readonly stopped?: Readonly<Record<string, Stopped>>;
  };
  return stopped;
}

function shardsIn(artifacts: string): Shard[] {
  const kept = readdirSync(artifacts)
    .map((name) => path.join(artifacts, name))
    .filter((shard) => existsSync(path.join(shard, 'metadata.json')));
  return kept.map((shard) => {
    const metadata = path.join(shard, 'metadata.json');
    const { target, next, adapterCommit, upwind, vinextCache, run } = JSON.parse(
      readFileSync(metadata, 'utf8'),
    ) as {
      readonly target: string;
      readonly run: Run & { readonly finishedAt: string };
      readonly vinextCache?: string;
      readonly next: { readonly version: string; readonly commit: string };
      readonly adapterCommit: string;
      readonly upwind?: string;
    };
    const results = path.join(shard, 'results');
    const files = existsSync(results)
      ? readdirSync(results, { recursive: true, encoding: 'utf8' })
      : [];
    return {
      target,
      next: `${next.version} (${next.commit})`,
      harness: adapterCommit,
      upwind,
      run: { id: run.id, attempt: run.attempt, startedAt: run.startedAt },
      finishedAt: run.finishedAt,
      vinextCache,
      stopped: stoppedIn(shard),
      suites: files
        .filter((file) => file.endsWith('.json'))
        .map((file) => JSON.parse(readFileSync(path.join(results, file), 'utf8')) as KeptSuite),
    };
  });
}

function resultsOf(shards: readonly Shard[], target: string): Results {
  const results = new Map<string, KeptSuite>();
  const suites = shards.filter((shard) => shard.target === target).flatMap((shard) => shard.suites);
  for (const suite of suites) {
    if (results.has(suite.path)) {
      throw new Error(`${target} ran ${suite.path} in two shards`);
    }
    results.set(suite.path, suite);
  }
  return results;
}

const compared = shardsIn(dir);
const others = values.reference.map((directory) => shardsIn(directory));
const releases = new Set([...compared, ...others.flat()].map(({ next }) => next));
const harnesses = new Set(compared.map(({ harness }) => harness));
const upwinds = new Set(
  compared
    .filter(({ target }) => target === 'cloudflare')
    .map(({ upwind = 'as the harness has it' }) => upwind),
);
if (releases.size !== 1 || harnesses.size !== 1 || upwinds.size > 1) {
  throw new Error(
    `not one measurement: Next.js ${[...releases].join(', ')}, harness ${[...harnesses].join(', ')}, Upwind ${[...upwinds].join(', ')}`,
  );
}
/** The target the cases are chosen by. */
const REFERENCE = 'next';

const targets = [...new Set(compared.map(({ target }) => target))]
  .filter((target) => target !== REFERENCE)
  .toSorted((a, b) => a.localeCompare(b));
const { comparison, cases } = compare(
  [compared, ...others].map((shards) => resultsOf(shards, REFERENCE)),
  new Map(targets.map((target) => [target, resultsOf(compared, target)])),
);

mkdirSync(output, { recursive: true });
/** What a target's shards recorded of applications that stopped, all of them together. */
function stoppedOf(target: string): Readonly<Record<string, Stopped>> {
  const own = compared.filter((shard) => shard.target === target);
  return Object.fromEntries(own.flatMap(({ stopped }) => Object.entries(stopped)));
}

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

const csv = csvOf(cases);
const listing = listingOf(cases);
const measured = {
  run: {
    ...compared[0]?.run,
    finishedAt: compared
      .map(({ finishedAt }) => finishedAt)
      .toSorted((a, b) => a.localeCompare(b))
      .at(-1),
  },
  next: [...releases][0],
  harness: [...harnesses][0],
  upwind: [...upwinds][0],
  opennext: pinned('opennext'),
  vinext: pinned('vinext'),
  vinextCache: compared.find(({ target }) => target === 'vinext')?.vinextCache,
  ...comparison,
  stopped: Object.fromEntries(
    targets.map((target) => [target, stoppedCounts(cases, target, stoppedOf(target))]),
  ),
  csvSha256: sha256(csv),
  listingSha256: sha256(listing),
};
writeFileSync(path.join(output, 'comparison.json'), `${JSON.stringify(measured, undefined, 2)}\n`);
writeFileSync(path.join(output, 'comparison.csv'), csv);
const text = describeComparison(comparison);
console.log(text);
console.log(`${LOGGED_COMPARISON}${JSON.stringify(measured)}`);
console.log(listing);
const summary = process.env['GITHUB_STEP_SUMMARY'];
if (summary !== undefined && summary !== '') {
  appendFileSync(summary, text);
}
