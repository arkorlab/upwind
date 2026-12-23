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
 *   MATRIX=… UPWIND_COMMIT=… NEXTJS_REF=… node src/account/summarize.ts --dir <directory>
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
function shardIn(directory: string): ShardResults {
  const account = readJson(path.join(directory, 'account.json')) as AccountShard;
  const { shard } = readJson(path.join(directory, 'metadata.json')) as {
    readonly shard: number;
  };
  const listed = listedSuites(readFileSync(path.join(directory, 'expected-tests.txt'), 'utf8'));
  const suites = listed.flatMap((suite) => {
    const file = path.join(directory, 'results', `${suite}.json`);
    return existsSync(file) ? [readJson(file) as KeptSuite] : [];
  });
  return { ...account, shard, listed, suites };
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
const shards = files
  .filter((file) => path.basename(file) === 'account.json')
  .map((file) => shardIn(path.join(dir, path.dirname(file))));
const images = 'no image optimization';
const { text, problems } = summarize(shards, expected, {
  upwind: `this checkout, \`${process.env['UPWIND_COMMIT'] ?? '?'}\`, by \`upwind deploy\`; ${images}`,
  opennext: `${packages('opennext', ['@opennextjs/cloudflare', 'wrangler'])}; R2 for cached pages, Durable Objects for the queue and the tags; ${images}`,
  vinext: `${packages('vinext', ['vinext', '@vinext/cloudflare', 'cf'])}; KV for cached data; ${images}`,
});
const whole = `${text}\nNext.js ${process.env['NEXTJS_REF'] ?? '?'}, each application on Workers of its own with a hostname of its own.\n`;
console.log(whole);
const summary = process.env['GITHUB_STEP_SUMMARY'];
if (summary !== undefined && summary !== '') {
  appendFileSync(summary, whole);
}
if (problems.length > 0) {
  console.error(`summarize: ${String(problems.length)} problem(s) with the run itself`);
  process.exitCode = 1;
}
