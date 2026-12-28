import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { type KeptSuite, listedSuites } from '../results.ts';
import type { AdapterName } from './adapter.ts';
import { pinned } from './manifest.ts';
import { type AccountShard, type Expected, type ShardResults, summarize } from './summary.ts';

/**
 * Sums what the shards of a run on a Cloudflare account kept, downloaded into `--dir`, into the
 * job's summary (`summary.ts`), and fails where the run itself did not do what it was to.
 *
 *   MATRIX=… UPWIND_COMMIT=… NEXTJS_REF=… FUNCTION_LIMIT_BYTES=… \
 *     node src/account/summarize.ts --dir <directory>
 */

const { values } = parseArgs({ options: { dir: { type: 'string' } } });
const { dir } = values;
if (dir === undefined) {
  throw new Error('summarize: --dir is required');
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** A shard's directory, whose `account.json` is there: what else is not was never kept. */
function shardIn(directory: string): ShardResults & { readonly attempt: number } {
  const account = readJson(path.join(directory, 'account.json')) as AccountShard;
  const { shard, run } = readJson(path.join(directory, 'metadata.json')) as {
    readonly shard: number;
    readonly run: { readonly attempt: number };
  };
  const listed = listedSuites(readFileSync(path.join(directory, 'expected-tests.txt'), 'utf8'));
  const suites = listed.flatMap((suite) => {
    const file = path.join(directory, 'results', `${suite}.json`);
    return existsSync(file) ? [readJson(file) as KeptSuite] : [];
  });
  return { ...account, shard, listed, suites, attempt: run.attempt };
}

/** The packages an adapter is, at the versions this checkout pins. */
function packages(adapter: AdapterName, names: readonly string[]): string {
  const versions = pinned(adapter);
  return names.map((name) => `\`${name}@${versions[name] ?? '?'}\``).join(', ');
}

const { include: expected } = JSON.parse(process.env['MATRIX'] ?? '{"include":[]}') as {
  readonly include: readonly Expected[];
};
// One artifact a directory where the run kept several, and its files in `--dir` itself where it kept
// one: the download action unpacks a single match without a directory of its own.
const files = existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: 'utf8' }) : [];
const kept = files
  .filter((file) => path.basename(file) === 'account.json')
  .map((file) => shardIn(path.join(dir, path.dirname(file))))
  .toSorted((a, b) => a.attempt - b.attempt);
// Of a shard that was run again, its last attempt.
const shards = new Map(kept.map((shard) => [`${shard.adapter} ${String(shard.shard)}`, shard]));
const images = 'no image optimization';
const MIB = 1_048_576;
const limit = process.env['FUNCTION_LIMIT_BYTES'] ?? '';
const held = limit === '' ? '' : `; no Function over ${String(Number(limit) / MIB)} MiB`;
const { text, problems } = summarize([...shards.values()], expected, {
  upwind: `this checkout, \`${process.env['UPWIND_COMMIT'] ?? '?'}\`, by \`upwind deploy\`${held}; ${images}`,
  opennext: `${packages('opennext', ['@opennextjs/cloudflare', 'wrangler'])}; R2 for cached pages, Durable Objects for the queue and the tags; ${images}`,
  vinext: `${packages('vinext', ['vinext', '@vinext/cloudflare', 'cf'])}; KV for cached data; ${images}`,
});
// A shard that was run again and left nothing is a failed job, and is not told apart here from one
// that was not run again: so which attempt a result is of is said.
const latest = Number(process.env['GITHUB_RUN_ATTEMPT'] ?? '1');
const earlier = [...shards]
  .filter(([, { attempt }]) => attempt < latest)
  .map(([name, { attempt }]) => `${name} (${String(attempt)})`)
  .join(', ');
const attempts =
  earlier === ''
    ? ''
    : `\nThis is attempt ${String(latest)}. The results of these shards are of an earlier one: ${earlier}.\n`;
const whole = `${text}\nNext.js ${process.env['NEXTJS_REF'] ?? '?'}, each application on Workers of its own with a hostname of its own.\n${attempts}`;
console.log(whole);
const summary = process.env['GITHUB_STEP_SUMMARY'];
if (summary !== undefined && summary !== '') {
  appendFileSync(summary, whole);
}
if (problems.length > 0) {
  console.error(`summarize: ${String(problems.length)} problem(s) with the run itself`);
  process.exitCode = 1;
}
