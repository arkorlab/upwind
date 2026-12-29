import { ADAPTERS, largestUpwindRequests, OTHER_ADAPTER_REQUESTS } from './adapter.ts';

/**
 * What a run on a Cloudflare account is, from what it was dispatched with: which adapters, how many
 * pieces, how many of them at once, and what each may ask of the API (`write-plan.ts`).
 */

/**
 * The requests a whole run makes of the API in five minutes, at the most: half of the 1,200
 * Cloudflare takes (https://developers.cloudflare.com/fundamentals/api/reference/limits/), so that
 * whatever else the account is asked meanwhile is not refused for it.
 */
const RUN_BUDGET = 600;
const MAX_SHARDS = 64;
/** The dispatch input's upper bound. The adapter can lower it further. */
const MAX_PARALLEL = 8;
/** What Cloudflare takes a Worker at, uncompressed, which is the most a Function may be held to. */
const MAX_FUNCTION_MIB = 64;
const MIB = 1_048_576;

/** A release of Next.js by its tag: a branch or a commit is code nobody has released. */
const RELEASE = /^v\d{1,3}\.\d{1,3}\.\d{1,3}(?:-(?:beta|canary|rc)\.\d{1,4})?$/u;
const SUITE = /^test\/[\w()./@[\]-]+\.test\.[jt]sx?$/u;
/** The one branch a run may be of: it holds a token that can write the whole account. */
const MAIN = 'refs/heads/main';

export interface Plan {
  readonly matrix: {
    readonly include: readonly { readonly adapter: string; readonly shard: number }[];
  };
  readonly total: number;
  readonly parallel: number;
  /** What the run may ask of the API in five minutes, and what each of its jobs may. */
  readonly budget: number;
  readonly jobBudget: number;
  readonly nextjs: string;
  readonly tests: string;
  /** The most a Function of upwind's may be, in bytes; empty for the platform's own limit. */
  readonly functionLimit: string;
}

function whole(name: string, value: string, max: number): number {
  const number = /^\d{1,2}$/u.test(value) ? Number(value) : 0;
  if (number < 1 || number > max) {
    throw new Error(`${name} must be a whole number from 1 to ${String(max)}`);
  }
  return number;
}

export function planOf(given: Readonly<Record<string, string | undefined>>): Plan {
  const valueOf = (name: string): string => (given[name] ?? '').trim();
  if (valueOf('REF') !== MAIN) {
    throw new Error('a run that deploys to the account is dispatched on `main`');
  }
  const asked = valueOf('ADAPTER');
  const adapters = ADAPTERS.filter((name) => asked === 'all' || asked === name);
  if (adapters.length === 0) {
    throw new Error(`adapter must be all, ${ADAPTERS.join(', ')}`);
  }
  const nextjs = valueOf('NEXTJS_REF');
  if (!RELEASE.test(nextjs)) {
    throw new Error('nextjsRef must be a release tag of Next.js, as `v16.5.3`');
  }
  const tests = valueOf('TESTS')
    .split(/\s+/u)
    .filter((path) => path !== '');
  if (tests.length === 0) {
    throw new Error('no tests were selected: name suites, or `all` for the whole manifest');
  }
  const isAll = tests.length === 1 && tests[0] === 'all';
  if (!isAll && tests.some((path) => !SUITE.test(path) || path.split('/').includes('..'))) {
    throw new Error('tests must be paths of suites below `test/`, or `all`');
  }
  // Three suites in sixteen pieces would be thirteen jobs that build Next.js to run nothing.
  const total = isAll ? whole('shards', valueOf('SHARDS'), MAX_SHARDS) : 1;
  const only = valueOf('ONLY');
  const shards =
    only === ''
      ? Array.from({ length: total }, (_, index) => index + 1)
      : [whole('only', only, total)];
  // A shard of every adapter before the next shard of any: a run that is stopped has compared some.
  const include = shards.flatMap((shard) => adapters.map((adapter) => ({ adapter, shard })));
  const limit = valueOf('FUNCTION_LIMIT');
  // A forced split can take more than a job's usual share. Give it room before
  // starting the CLI, whose own request timeout is shorter than the API window.
  const largest = adapters.includes('upwind')
    ? largestUpwindRequests(limit !== '')
    : OTHER_ADAPTER_REQUESTS;
  const parallel = Math.min(
    whole('parallel', valueOf('PARALLEL'), MAX_PARALLEL),
    include.length,
    Math.floor(RUN_BUDGET / largest),
  );
  return {
    matrix: { include },
    total,
    parallel,
    budget: RUN_BUDGET,
    jobBudget: Math.floor(RUN_BUDGET / parallel),
    nextjs,
    tests: tests.join(' '),
    functionLimit:
      limit === '' ? '' : String(whole('functionLimit', limit, MAX_FUNCTION_MIB) * MIB),
  };
}
