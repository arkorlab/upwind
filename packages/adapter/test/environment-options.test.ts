import { afterEach, describe, expect, it, vi } from 'vitest';

import { environmentOptions } from '../src/environment-options.ts';
import { buildSplitBudget } from '../src/function-options.ts';
import { createAdapter } from '../src/index.ts';
import type { ProjectSplit } from '../src/project-config.ts';

const KIB = 1024;
const MIB = KIB * KIB;
const HOST = '/project/.upwind/deploy/cache-host.mjs';
const WORLD = '/project/node_modules/upwind/dist/shipped/workflow-world.mjs';
/** What a build beside a named host may leave to its reader unless told otherwise. */
const OVER_LIMIT = { minBytes: 16 * KIB, maxBytes: 32 * MIB, when: 'over-limit' };
/** A host that takes a Worker at 60 MiB at most. */
const HOST_LIMIT = 60 * MIB;
const LIMIT_ERROR =
  'UPWIND_FUNCTION_LIMIT_BYTES must be a whole number of bytes from 1 to 67108864';

describe("the default export's options", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('are nothing outside a deploy', () => {
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', '');
    vi.stubEnv('UPWIND_UNSHIPPED_OUTPUTS', 'prefetch-segments');
    vi.stubEnv('UPWIND_UNSHIPPED_PRERENDER_BODIES', 'large');
    vi.stubEnv('UPWIND_FUNCTION_LIMIT_BYTES', 'not a size');

    expect(environmentOptions()).toStrictEqual({});
  });

  it('enables Go placement on a CLI that supports split routing, independently of its cache', () => {
    vi.stubEnv('UPWIND_BUILD_SPLIT_ROUTING', '1');
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', '');

    expect(environmentOptions()).toStrictEqual({ functions: { splitRouting: true } });
  });

  it('are the World the CLI runs workflows on, whether or not it names a cache', () => {
    vi.stubEnv('UPWIND_WORKFLOW_WORLD_MODULE', WORLD);
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', '');

    expect(environmentOptions()).toStrictEqual({ workflowWorldModule: WORLD });

    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);

    expect(environmentOptions()).toStrictEqual({
      workflowWorldModule: WORLD,
      cacheHostModule: HOST,
      unshippedPrerenderBodies: OVER_LIMIT,
    });
  });

  it('split routes by size only where the build is also said to be its host’s own to serve', () => {
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);
    vi.stubEnv('UPWIND_BUILD_SPLIT_ROUTING', '');
    vi.stubEnv('UPWIND_BUILD_SPLIT_BY_SIZE', '1');

    expect(environmentOptions().functions).toBeUndefined();

    vi.stubEnv('UPWIND_BUILD_SPLIT_ROUTING', '1');

    expect(environmentOptions().functions).toStrictEqual({
      splitRouting: true,
      split: { maxMiB: 40, maxCodeMiB: 20, projects: 'over-limit' },
    });

    // What a build is told by a command that says nothing of its size.
    vi.stubEnv('UPWIND_BUILD_SPLIT_BY_SIZE', '');

    expect(environmentOptions().functions).toStrictEqual({ splitRouting: true });
  });

  it('leave no Function to a Node Container on a CLI, which deploys none', () => {
    vi.stubEnv('UPWIND_BUILD_NODE_CONTAINERS', '0');
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', '');

    expect(environmentOptions()).toStrictEqual({ functions: { nodeContainers: false } });
  });

  it('are the cache host a deploy names, and what it leaves out of a Function beside it', () => {
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);

    expect(environmentOptions()).toStrictEqual({
      cacheHostModule: HOST,
      unshippedPrerenderBodies: OVER_LIMIT,
    });

    vi.stubEnv('UPWIND_UNSHIPPED_OUTPUTS', 'prefetch-segments');

    expect(environmentOptions()).toStrictEqual({
      cacheHostModule: HOST,
      unshippedOutputs: 'prefetch-segments',
      unshippedPrerenderBodies: OVER_LIMIT,
    });
  });

  it.each([
    { asked: 'auto', bodies: OVER_LIMIT },
    { asked: '', bodies: OVER_LIMIT },
    { asked: 'large', bodies: { minBytes: MIB, maxBytes: 32 * MIB } },
    { asked: 'none', bodies: undefined },
  ])('leave the page bodies $asked says to the host beside it', ({ asked, bodies }) => {
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);
    vi.stubEnv('UPWIND_UNSHIPPED_PRERENDER_BODIES', asked);

    expect(environmentOptions()).toStrictEqual({
      cacheHostModule: HOST,
      ...(bodies !== undefined && { unshippedPrerenderBodies: bodies }),
    });
  });

  it('refuse a page-body setting they do not know rather than take it for one they do', () => {
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);
    vi.stubEnv('UPWIND_UNSHIPPED_PRERENDER_BODIES', 'over-limit');

    expect(() => environmentOptions()).toThrow(
      'UPWIND_UNSHIPPED_PRERENDER_BODIES must be auto, large or none, not "over-limit"',
    );
  });

  it.each([
    { said: String(HOST_LIMIT), asked: undefined, as: 'unset', limitBytes: HOST_LIMIT },
    { said: String(HOST_LIMIT), asked: 'auto', as: 'auto', limitBytes: HOST_LIMIT },
    { said: '1', asked: '', as: 'empty', limitBytes: 1 },
    { said: String(64 * MIB), asked: undefined, as: 'unset', limitBytes: 64 * MIB },
    { said: `000${String(HOST_LIMIT)}`, asked: undefined, as: 'unset', limitBytes: HOST_LIMIT },
  ])(
    "leave bodies out to the host's own limit of $said bytes, the page bodies $as",
    ({ said, asked, limitBytes }) => {
      vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);
      vi.stubEnv('UPWIND_FUNCTION_LIMIT_BYTES', said);
      vi.stubEnv('UPWIND_UNSHIPPED_PRERENDER_BODIES', asked);

      expect(environmentOptions()).toStrictEqual({
        cacheHostModule: HOST,
        unshippedPrerenderBodies: { ...OVER_LIMIT, limitBytes },
      });
    },
  );

  it("name no limit of the host's where it says none", () => {
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);
    vi.stubEnv('UPWIND_FUNCTION_LIMIT_BYTES', '');

    expect(environmentOptions()).toStrictEqual({
      cacheHostModule: HOST,
      unshippedPrerenderBodies: OVER_LIMIT,
    });
  });

  it.each([
    { asked: 'large', bodies: { minBytes: MIB, maxBytes: 32 * MIB } },
    { asked: 'none', bodies: undefined },
  ])("go without the host's limit where $asked leaves no body to it", ({ asked, bodies }) => {
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);
    vi.stubEnv('UPWIND_FUNCTION_LIMIT_BYTES', String(HOST_LIMIT));
    vi.stubEnv('UPWIND_UNSHIPPED_PRERENDER_BODIES', asked);

    expect(environmentOptions()).toStrictEqual({
      cacheHostModule: HOST,
      ...(bodies !== undefined && { unshippedPrerenderBodies: bodies }),
    });
  });

  it.each([
    '0',
    '-1',
    '62914560.5',
    '6e7',
    '0x3c00000',
    ' 62914560',
    '62914560\n',
    '60MiB',
    String(64 * MIB + 1),
    '9'.repeat(20),
  ])("refuse a limit of the host's that is no size it can name: %j", (said) => {
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);
    vi.stubEnv('UPWIND_FUNCTION_LIMIT_BYTES', said);

    expect(() => environmentOptions()).toThrow(`${LIMIT_ERROR}, not ${JSON.stringify(said)}`);
  });

  it.each(['large', 'none'])(
    "refuse a limit of the host's that is no size with %s page bodies all the same",
    (asked) => {
      vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);
      vi.stubEnv('UPWIND_FUNCTION_LIMIT_BYTES', '60MiB');
      vi.stubEnv('UPWIND_UNSHIPPED_PRERENDER_BODIES', asked);

      expect(() => environmentOptions()).toThrow(LIMIT_ERROR);
    },
  );

  it("make an adapter of a host's limit beside split routing", () => {
    vi.stubEnv('UPWIND_BUILD_SPLIT_ROUTING', '1');
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', HOST);
    vi.stubEnv('UPWIND_FUNCTION_LIMIT_BYTES', String(HOST_LIMIT));

    const options = environmentOptions();

    expect(options).toStrictEqual({
      functions: { splitRouting: true },
      cacheHostModule: HOST,
      unshippedPrerenderBodies: { ...OVER_LIMIT, limitBytes: HOST_LIMIT },
    });
    expect(createAdapter(options).name).toBe('upwind');
  });
});

/** What a host may say it takes a Function at, in bytes; the platform's limit where it says nothing. */
const LIMITS = [
  { said: undefined, as: 'no limit of its own' },
  { said: 64 * MIB, as: 'the 64 MiB of the platform' },
  { said: 40 * MIB, as: '40 MiB' },
  { said: 32 * MIB, as: '32 MiB' },
  { said: 32 * MIB + 1, as: '32 MiB and one byte' },
  { said: 30 * MIB, as: '30 MiB' },
  { said: 19 * MIB, as: '19 MiB' },
];

/** What a build beside its own host says of page bodies, and whether it names a cache host at all. */
const BODIES = [
  { policy: 'auto', cacheHost: HOST },
  { policy: 'large', cacheHost: HOST },
  { policy: 'none', cacheHost: HOST },
  { policy: 'auto', cacheHost: '' },
];

/**
 * Every host limit with every way page bodies are left out, for every way a project asks: the adapter
 * refused a host of less than 40 MiB, of any project, split or not, once it was told to split by size.
 */
describe.each(LIMITS)('a build split by size on a host that names $as', ({ said }) => {
  const limitBytes = said ?? 64 * MIB;

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(BODIES)(
    'plans no Function past it, with $policy page bodies and the cache host "$cacheHost"',
    ({ policy, cacheHost }) => {
      vi.stubEnv('UPWIND_BUILD_SPLIT_ROUTING', '1');
      vi.stubEnv('UPWIND_BUILD_SPLIT_BY_SIZE', '1');
      vi.stubEnv('UPWIND_CACHE_HOST_MODULE', cacheHost);
      vi.stubEnv('UPWIND_UNSHIPPED_PRERENDER_BODIES', policy);
      vi.stubEnv('UPWIND_FUNCTION_LIMIT_BYTES', said === undefined ? '' : String(said));
      const options = environmentOptions();
      const budgetOf = (split: ProjectSplit | undefined): unknown =>
        buildSplitBudget(options, { file: 'upwind.jsonc', crons: [], split });

      expect(createAdapter(options).name).toBe('upwind');
      expect(options.functions?.split?.limitBytes).toBe(said);
      expect(budgetOf(undefined)).toStrictEqual({
        maxBytes: Math.min(40 * MIB, limitBytes),
        maxCodeBytes: 20 * MIB,
        onlyOverLimit: true,
      });
      expect(budgetOf(false)).toBeUndefined();
      expect(budgetOf(true)).toStrictEqual({
        maxBytes: Math.min(40 * MIB, limitBytes),
        maxCodeBytes: 20 * MIB,
      });
      expect(budgetOf({ maxMiB: 30, maxCodeMiB: 15 })).toStrictEqual({
        maxBytes: Math.min(30 * MIB, limitBytes),
        maxCodeBytes: 15 * MIB,
      });
      // A project's own budgets are not held to the host's targets, and never go past its limit.
      expect(budgetOf({ maxMiB: 1000, maxCodeMiB: 1000 })).toStrictEqual({
        maxBytes: limitBytes,
        maxCodeBytes: 1000 * MIB,
      });
    },
  );
});
