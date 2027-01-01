import {
  UPWIND_BUILD_NODE_CONTAINERS_ENV,
  UPWIND_BUILD_SPLIT_BY_SIZE_ENV,
  UPWIND_BUILD_SPLIT_ROUTING_ENV,
  UPWIND_CACHE_HOST_MODULE_ENV,
  UPWIND_FUNCTION_LIMIT_BYTES_ENV,
  UPWIND_UNSHIPPED_OUTPUTS_ENV,
  UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV,
  UPWIND_WORKFLOW_WORLD_MODULE_ENV,
} from '@stayingupwind/core/paas';

import { MAX_FUNCTION_BYTES } from './dependencies.ts';
import type { FunctionRoutingOptions, SplitOptions } from './function-options.ts';
import type { UnshippedPrerenderBodies } from './page-bodies.ts';

const KIB = 1024;
const MIB = KIB * KIB;
/** The most the host's reader returns whole (`createBundleBlobReader`), in MiB. */
const READER_MAX_MIB = 32;
/** What every build may leave out (`large`), in MiB: below it a body costs a Function little. */
const LARGE_BODY_MIB = 1;
/**
 * The smallest body a build that could not be uploaded otherwise may leave out, in KiB.
 *
 * Leaving a body out costs the same whatever its size: one read of the host's storage for every
 * answer a Function makes from it, where it read a module of its own. What it saves is its bytes. So
 * the largest go first (`withinTheLimit`), a small one only once no larger one is left, and the
 * question here is how little is still worth saving to a build that fails without it.
 *
 * 1 MiB is too much to ask: a page of documentation is some hundreds of KiB of HTML and half that
 * again of RSC, and a hundred of them fill a Function with no body near it. A plain page is some
 * tens of KiB, and a site of a thousand is the same build. At 16 KiB a body is little more than what
 * Next.js writes around any page, and 64 of them have to go to save 1 MiB: a build still over the
 * limit without every body above that has thousands below it, or has its weight in code.
 */
const SMALLEST_BODY_KIB = 16;

/**
 * What each app Function of a split aims for, in MiB: 40 in all, and 20 of code. Not when a build is
 * split, which for a project that says nothing is only past the limit (`projects: 'over-limit'`).
 *
 * Under the platform's 64 by enough that a Function the plan misjudges still fits, and code by more,
 * since a Worker has one second to start in, which is spent compiling it.
 */
const SPLIT_TARGET = { maxMiB: 40, maxCodeMiB: 20 } as const;

/**
 * The completed page bodies a build beside a named cache host may leave to the host's bundle
 * storage: from what is worth leaving out, to what the host's reader returns whole when a Function
 * has to answer one itself.
 */
const EVERY_BUILD = { minBytes: LARGE_BODY_MIB * MIB, maxBytes: READER_MAX_MIB * MIB } as const;
const OVER_LIMIT = { minBytes: SMALLEST_BODY_KIB * KIB, maxBytes: READER_MAX_MIB * MIB } as const;

/**
 * The build environment can declare split Worker routing, name the World a project's workflows run
 * on, and name a cache host that serves outputs left out of the Functions.
 */
interface EnvironmentOptions {
  readonly functions?: FunctionRoutingOptions;
  readonly workflowWorldModule?: string;
  readonly cacheHostModule?: string;
  readonly unshippedOutputs?: 'prefetch-segments';
  readonly unshippedPrerenderBodies?: UnshippedPrerenderBodies;
}

/**
 * The most the host takes an app Function at, as `UPWIND_FUNCTION_LIMIT_BYTES_ENV` says: a whole
 * number of bytes from 1 to the platform's limit (`MAX_FUNCTION_BYTES`). Unset or empty, nothing,
 * and the platform's limit is the one. Anything else fails the build rather than be read as some
 * other size: a limit taken for a larger one leaves the host a Function it refuses at upload, after
 * the whole build.
 */
function hostLimitBytes(): number | undefined {
  const said = process.env[UPWIND_FUNCTION_LIMIT_BYTES_ENV];
  if (said === undefined || said === '') {
    return undefined;
  }
  const bytes = /^\d+$/u.test(said) ? Number(said) : 0;
  if (bytes < 1 || bytes > MAX_FUNCTION_BYTES) {
    throw new Error(
      `@stayingupwind/adapter: ${UPWIND_FUNCTION_LIMIT_BYTES_ENV} must be a whole number of bytes from 1 to ${String(MAX_FUNCTION_BYTES)}, not ${JSON.stringify(said)}`,
    );
  }
  return bytes;
}

/**
 * Which page bodies a build beside a named cache host leaves out of its Functions, as
 * `UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV` says: unset or `auto`, as many as it takes of those from 16
 * KiB, the largest first, and only in a build that could not be uploaded with them (`when:
 * 'over-limit'`), which leaves every build within the size limit exactly as it was and lets the rest
 * be uploaded at all; `large`, all of those from 1 MiB, in every build; `none`, no body. Anything
 * else fails the build rather than be taken for one of them.
 *
 * The limit of `auto` is the host's own where it names one (`hostLimitBytes`). `large` and `none`
 * leave no body to a limit, and go without it rather than refuse it: the limit is the host's, the
 * same for every build it makes, where either of those may be one project's or one build's choice,
 * which a host's limit should not fail. It is still checked, so that a host's mistake shows in any
 * of its builds rather than only in those it applies to.
 */
function unshippedPrerenderBodies(): UnshippedPrerenderBodies | undefined {
  const asked = process.env[UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV];
  const limitBytes = hostLimitBytes();
  if (asked === undefined || asked === '' || asked === 'auto') {
    return {
      ...OVER_LIMIT,
      when: 'over-limit',
      ...(limitBytes !== undefined && { limitBytes }),
    };
  }
  if (asked === 'large') {
    return { ...EVERY_BUILD };
  }
  if (asked === 'none') {
    return undefined;
  }
  throw new Error(
    `@stayingupwind/adapter: ${UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV} must be auto, large or none, not ${JSON.stringify(asked)}`,
  );
}

/**
 * How a host splits routes by their size, where it leaves what a Function aims for to the adapter:
 * never past what it takes one at (`hostLimitBytes`), whichever way page bodies are left out. A host
 * of 32 MiB is no host to plan a Function of 40 for, and the adapter refuses to (`checkSplitOptions`).
 */
function splitBySize(): SplitOptions {
  const limitBytes = hostLimitBytes();
  const { maxMiB, maxCodeMiB } = SPLIT_TARGET;
  return {
    // Dividing by a power of two is exact, so a limit of no whole number of MiB is kept to the byte.
    maxMiB: Math.min(maxMiB, (limitBytes ?? MAX_FUNCTION_BYTES) / MIB),
    maxCodeMiB,
    projects: 'over-limit',
    ...(limitBytes !== undefined && { limitBytes }),
  };
}

/**
 * What the host does with the Functions a build makes, as the CLI says of its own deploys and
 * previews. It sends a request to the one that holds its route, so that Go and Rust handlers have
 * Workers of their own (`splitRouting`) and, in a build that it also serves itself
 * (`UPWIND_BUILD_SPLIT_BY_SIZE_ENV`), JavaScript routes are split by their size. And it runs none in
 * a Node Container (`nodeContainers`).
 */
function functionRouting(): FunctionRoutingOptions {
  const routed = process.env[UPWIND_BUILD_SPLIT_ROUTING_ENV] === '1';
  return {
    ...(routed && { splitRouting: true }),
    ...(routed && process.env[UPWIND_BUILD_SPLIT_BY_SIZE_ENV] === '1' && { split: splitBySize() }),
    ...(process.env[UPWIND_BUILD_NODE_CONTAINERS_ENV] === '0' && { nodeContainers: false }),
  };
}

/**
 * The CLI declares what becomes of the Functions a build makes (`functionRouting`), and names the
 * World it runs the Workflow SDK on. Independently, a named cache host can serve prefetch segments and
 * completed page bodies from bundle storage. Its `createBundleBlobReader` handles bodies that would
 * put a Function over its size limit, or over the host's own (`UPWIND_FUNCTION_LIMIT_BYTES_ENV`).
 * Hosts without a reader set `UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV` to `none`. Without a cache host,
 * what is left out is not read at all, nor is the host's limit unless the routes are split by size.
 */
export function environmentOptions(): EnvironmentOptions {
  const functions = functionRouting();
  const worldModule = process.env[UPWIND_WORKFLOW_WORLD_MODULE_ENV] ?? '';
  const beside: EnvironmentOptions = {
    ...(Object.keys(functions).length > 0 && { functions }),
    ...(worldModule !== '' && { workflowWorldModule: worldModule }),
  };
  const cacheHostModule = process.env[UPWIND_CACHE_HOST_MODULE_ENV];
  if (cacheHostModule === undefined || cacheHostModule === '') {
    return beside;
  }
  const unshipped = process.env[UPWIND_UNSHIPPED_OUTPUTS_ENV];
  const bodies = unshippedPrerenderBodies();
  return {
    ...beside,
    cacheHostModule,
    ...(unshipped === 'prefetch-segments' && { unshippedOutputs: unshipped }),
    ...(bodies !== undefined && { unshippedPrerenderBodies: bodies }),
  };
}
