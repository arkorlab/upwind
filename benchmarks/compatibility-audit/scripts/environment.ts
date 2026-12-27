import path from 'node:path';
import { parseArgs } from 'node:util';

import { type JobLog, readLogs } from './lib/logs.ts';
import { named, writeJson } from './lib/output.ts';

/**
 * What each run ran on and with, read from its logs rather than from the workflow that was to make it
 * so, and where the runs differ.
 *
 *   node environment.ts --logs upwind=<dir> --logs opennext=<dir> ... --output <dir> [--prefix original-]
 *
 * An application's packages are in the log of a suite that failed alone, so a version is counted over
 * those, and a run where few failed names them for few.
 */
const { values } = parseArgs({
  options: {
    logs: { type: 'string', multiple: true },
    output: { type: 'string' },
    prefix: { type: 'string', default: '' },
  },
});
const { output } = values;
if (output === undefined || values.logs === undefined) {
  throw new Error('environment: --logs <name>=<dir>, at least once, and --output are required');
}

/** A fact of a shard's job: a pattern with a group `value`, looked for in every line of its log. */
const OF_THE_JOB: readonly (readonly [string, RegExp])[] = [
  ['runner image', /^Image Release: .*\/(?<value>[^/]+)$/u],
  ['runner version', /^Current runner version: '(?<value>[^']+)'$/u],
  ['cloud', /^Cloud: (?<value>.+)$/u],
  ['Node.js of the job', /^node: (?<value>v.+)$/u],
  ['Node.js of the applications', /^Node\.js (?<value>v\S+) builds and serves the application$/u],
  ['branch or tag', /^ {2}branch=(?<value>.+)$/u],
  ['Next.js checked out', /^ {2}ref: (?<value>refs\/tags\/v.+)$/u],
  ['pnpm made the default', /^Installing (?<value>pnpm@\S+?)\.\.\.$/u],
  ['Chromium', /^Chrome Headless Shell (?<value>\S+) .*downloaded to/u],
  ['suites at once', /^Running tests with concurrency: (?<value>\d+) /u],
  ['TARGET', /^ {2}ADAPTER_TEST_TARGET: (?<value>.+)$/u],
  ['NEXT_ENABLE_ADAPTER', /^ {2}NEXT_ENABLE_ADAPTER: (?<value>.+)$/u],
  ['IS_TURBOPACK_TEST', /^ {2}IS_TURBOPACK_TEST: (?<value>.+)$/u],
  ['limit of a hook', /^ {2}NEXT_E2E_TEST_TIMEOUT: (?<value>.+)$/u],
  [
    'upstream tests patched',
    /^##\[group\]Run (?<value>node adapter\/tools\/deploy-tests\/src\/prepare-upstream\.ts nextjs)$/u,
  ],
  ['commit of the results', /^ {2}ADAPTER_COMMIT: (?<value>.+)$/u],
];

/** The packages a comparison of the runs turns on, as pnpm lists what an application was given. */
const PACKAGES = new Set([
  'next',
  'react',
  'react-dom',
  'wrangler',
  'vite',
  'vinext',
  'cf',
  '@vinext/cloudflare',
  '@opennextjs/cloudflare',
  '@cloudflare/vite-plugin',
  '@vitejs/plugin-react',
  '@vitejs/plugin-rsc',
  'typescript',
]);
const INSTALLED = /^\+ (?<name>(?:@[\w.-]+\/)?[\w.-]+) (?<version>\d\S*)/u;
/** Packages of packages, which pnpm names only where it left their scripts out. */
const WORKERD = /workerd@(?<version>\d[\d.]*\d)/u;
const OPENNEXT_AWS = /^@opennextjs\/aws version: (?<version>.+)$/u;

type Counts = Map<string, number>;

function add(facts: Map<string, Counts>, what: string, value: string): void {
  let counts = facts.get(what);
  if (counts === undefined) {
    counts = new Map();
    facts.set(what, counts);
  }
  counts.set(value, (counts.get(value) ?? 0) + 1);
}

function plain(facts: ReadonlyMap<string, Counts>): Record<string, Record<string, number>> {
  return Object.fromEntries(
    [...facts].map(([what, counts]) => [
      what,
      Object.fromEntries([...counts].toSorted(([, a], [, b]) => b - a)),
    ]),
  );
}

/** Each fact once a job, however often its log repeats it. */
function jobFacts(jobs: readonly JobLog[]): Map<string, Counts> {
  const facts = new Map<string, Counts>();
  for (const { lines } of jobs) {
    for (const [what, pattern] of OF_THE_JOB) {
      const values = new Set(lines.flatMap((line) => pattern.exec(line)?.groups?.['value'] ?? []));
      for (const value of values) {
        add(facts, what, value);
      }
    }
  }
  return facts;
}

/** Each version once a suite: a suite prints its install again in the error of every case. */
function packageFacts(jobs: readonly JobLog[]): Map<string, Counts> {
  const facts = new Map<string, Counts>();
  for (const { output: printed } of jobs.flatMap(({ suites }) => [...suites.values()])) {
    const found = new Set<string>();
    for (const line of printed) {
      const installed = INSTALLED.exec(line)?.groups;
      const { name, version } = installed ?? {};
      if (name !== undefined && version !== undefined && PACKAGES.has(name)) {
        found.add(`${name}\0${version}`);
      }
      const workerd = WORKERD.exec(line)?.groups?.['version'];
      if (workerd !== undefined) {
        found.add(`workerd\0${workerd}`);
      }
      const aws = OPENNEXT_AWS.exec(line)?.groups?.['version'];
      if (aws !== undefined) {
        found.add(`@opennextjs/aws\0${aws}`);
      }
    }
    for (const entry of found) {
      const [name = '', version = ''] = entry.split('\0');
      add(facts, name, version);
    }
  }
  return facts;
}

const runs = named(values.logs, 'logs').map(([name, dir]) => {
  const jobs = readLogs(dir);
  const shards = jobs.filter(({ suites }) => suites.size > 0);
  return {
    name,
    began: jobs.map(({ began }) => began).reduce((a, b) => (a < b ? a : b)),
    ended: jobs.map(({ ended }) => ended).reduce((a, b) => (a > b ? a : b)),
    shards: shards.length,
    job: plain(jobFacts(shards)),
    packages: plain(packageFacts(shards)),
  };
});
const facts = [...new Set(runs.flatMap(({ job }) => Object.keys(job)))];
const differ = facts.filter((what) => {
  const held = runs.map(({ job }) =>
    Object.keys(job[what] ?? {})
      .toSorted()
      .join(', '),
  );
  return new Set(held).size > 1;
});
writeJson(path.join(output, `${values.prefix}environment.json`), { runs, differ });
console.log(JSON.stringify({ runs, differ }, undefined, 1));
