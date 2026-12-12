import {
  UPWIND_BUILD_SPLIT_ROUTING_ENV,
  UPWIND_CACHE_HOST_MODULE_ENV,
  UPWIND_UNSHIPPED_OUTPUTS_ENV,
  UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV,
} from '@stayingupwind/core/paas';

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
 * The completed page bodies a build beside a named cache host may leave to the host's bundle
 * storage: from what is worth leaving out, to what the host's reader returns whole when a Function
 * has to answer one itself.
 */
const EVERY_BUILD = { minBytes: LARGE_BODY_MIB * MIB, maxBytes: READER_MAX_MIB * MIB } as const;
const OVER_LIMIT = { minBytes: SMALLEST_BODY_KIB * KIB, maxBytes: READER_MAX_MIB * MIB } as const;

/**
 * The build environment can declare split Worker routing and name a cache host that serves
 * outputs left out of the Functions.
 */
interface EnvironmentOptions {
  readonly functions?: { readonly splitRouting: true };
  readonly cacheHostModule?: string;
  readonly unshippedOutputs?: 'prefetch-segments';
  readonly unshippedPrerenderBodies?: UnshippedPrerenderBodies;
}

/**
 * Which page bodies a build beside a named cache host leaves out of its Functions, as
 * `UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV` says: unset or `auto`, as many as it takes of those from 16
 * KiB, the largest first, and only in a build that could not be uploaded with them (`when:
 * 'over-limit'`), which leaves every build within the size limit exactly as it was and lets the rest
 * be uploaded at all; `large`, all of those from 1 MiB, in every build; `none`, no body. Anything
 * else fails the build rather than be taken for one of them.
 */
function unshippedPrerenderBodies(): UnshippedPrerenderBodies | undefined {
  const asked = process.env[UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV];
  if (asked === undefined || asked === '' || asked === 'auto') {
    return { ...OVER_LIMIT, when: 'over-limit' };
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
 * The CLI declares split routing so the default adapter can give Go and Rust handlers their own Workers
 * in a mixed app. Independently, a named cache host can serve prefetch segments and completed
 * page bodies from bundle storage. Its `createBundleBlobReader` handles bodies that would put a
 * Function over its size limit. Hosts without a reader set `UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV`
 * to `none`.
 */
export function environmentOptions(): EnvironmentOptions {
  const routing: EnvironmentOptions =
    process.env[UPWIND_BUILD_SPLIT_ROUTING_ENV] === '1'
      ? { functions: { splitRouting: true } }
      : {};
  const cacheHostModule = process.env[UPWIND_CACHE_HOST_MODULE_ENV];
  if (cacheHostModule === undefined || cacheHostModule === '') {
    return routing;
  }
  const unshipped = process.env[UPWIND_UNSHIPPED_OUTPUTS_ENV];
  const bodies = unshippedPrerenderBodies();
  return {
    ...routing,
    cacheHostModule,
    ...(unshipped === 'prefetch-segments' && { unshippedOutputs: unshipped }),
    ...(bodies !== undefined && { unshippedPrerenderBodies: bodies }),
  };
}
