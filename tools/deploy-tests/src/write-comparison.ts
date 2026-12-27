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

import { compare, csvOf, describeComparison, type Results } from './comparison.ts';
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
}

function shardsIn(artifacts: string): Shard[] {
  const kept = readdirSync(artifacts)
    .map((name) => path.join(artifacts, name))
    .filter((shard) => existsSync(path.join(shard, 'metadata.json')));
  return kept.map((shard) => {
    const metadata = path.join(shard, 'metadata.json');
    const { target, next, adapterCommit, upwind } = JSON.parse(readFileSync(metadata, 'utf8')) as {
      readonly target: string;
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
    .map(({ upwind }) => upwind ?? 'as the harness has it'),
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
const measured = {
  next: [...releases][0],
  harness: [...harnesses][0],
  upwind: [...upwinds][0],
  ...comparison,
};
writeFileSync(path.join(output, 'comparison.json'), `${JSON.stringify(measured, undefined, 2)}\n`);
writeFileSync(path.join(output, 'comparison.csv'), csvOf(cases));
const text = describeComparison(comparison);
console.log(text);
const summary = process.env['GITHUB_STEP_SUMMARY'];
if (summary !== undefined && summary !== '') {
  appendFileSync(summary, text);
}
