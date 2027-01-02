import {
  IMPLICIT_TAG_PREFIX,
  normalizeRoutePathname,
  type RouteEntryDescriptor,
} from '@stayingupwind/core/cache';
import { TtlCache } from '@stayingupwind/core/util';

import { nowMs } from './cache/clock.ts';
import type { CurrentLookup } from './cache/current.ts';
import { invalidateNow } from './cache/handlers.ts';
import { abandon, type Leased, RegenerationError } from './cache/lease.ts';
import type { RegenerationInput, RegenerationOutcome } from './cache/regenerate.ts';
import type { CacheRuntime } from './cache/runtime.ts';

/**
 * How long an isolate answers a request for an entry with no record as the request came, once a
 * static render of the entry at a miss kept nothing — the page is dynamic here: five minutes, the
 * longest the host backs off a regeneration that failed. In that time the entry is not rendered
 * statically again first, which cost every such request a lease, and a render that kept nothing,
 * in front of its own render; nor behind a prefetch of it.
 */
const DYNAMIC_MISS_MS = 300_000;
/** How many entries found dynamic at a miss an isolate keeps at the most. */
const DYNAMIC_MISS_ENTRIES = 1024;
const KIB = 1024;
const DYNAMIC_MISS_KIB = 256;
/**
 * How many bytes their keys hold at the most: the pathnames in them are the visitors', which a
 * client of a catch-all route can make as long as it likes.
 */
const DYNAMIC_MISS_BYTES = DYNAMIC_MISS_KIB * KIB;
const UTF16_BYTES = 2;

/** The entries each isolate found dynamic here at a miss, lately (`DYNAMIC_MISS_MS`). */
type Miss = 'dynamic' | 'private-route';
const dynamicMisses = new WeakMap<CacheRuntime, TtlCache<string, Miss>>();

function missesOf(runtime: CacheRuntime): TtlCache<string, Miss> {
  let misses = dynamicMisses.get(runtime);
  if (misses === undefined) {
    misses = new TtlCache(DYNAMIC_MISS_MS, DYNAMIC_MISS_ENTRIES, nowMs, {
      maxBytes: DYNAMIC_MISS_BYTES,
      sizeOf: (_found, key) => key.length * UTF16_BYTES,
    });
    dynamicMisses.set(runtime, misses);
  }
  return misses;
}

/** An entry as a request names it: a pathname with a trailing slash names the one without. */
function keyOf(descriptor: RouteEntryDescriptor): string {
  const name = normalizeRoutePathname(descriptor.pathname);
  return descriptor.fallbackOrigin === undefined
    ? `${descriptor.route}|${name}`
    : JSON.stringify([descriptor.route, name, descriptor.fallbackOrigin]);
}

/** Whether this isolate found the entry dynamic here at a miss lately (`DYNAMIC_MISS_MS`). */
export function foundDynamic(runtime: CacheRuntime, descriptor: RouteEntryDescriptor): boolean {
  return missesOf(runtime).get(keyOf(descriptor)) !== undefined;
}

/** A fresh publication takes precedence over an earlier private response. */
export function foundPrivateRoute(
  runtime: CacheRuntime,
  descriptor: RouteEntryDescriptor,
  lookup?: CurrentLookup,
): boolean {
  if (descriptor.kind !== 'app-route') return false;
  const known = dynamicMisses.get(runtime);
  if (known === undefined) return false;
  const key = keyOf(descriptor);
  if (known.get(key) !== 'private-route') return false;
  if (lookup?.kind === 'generation' && lookup.current.validity === 'fresh') {
    known.delete(key);
    return false;
  }
  return true;
}

/** Remember only the classification, never the response or any visitor data. */
function rememberPrivateRoute(runtime: CacheRuntime, descriptor: RouteEntryDescriptor): void {
  missesOf(runtime).set(keyOf(descriptor), 'private-route');
}

/** A manual publication can make a private route public again before its next visitor. */
export function forgetDynamic(runtime: CacheRuntime, descriptor: RouteEntryDescriptor): void {
  if (descriptor.kind === 'app-route') dynamicMisses.get(runtime)?.delete(keyOf(descriptor));
}

/**
 * A formerly shared GET now sets cookies or returns coded bytes. Retire the old generation under the lease, so a
 * later publication cannot be overtaken by this invalidation. Only the manual API waits for
 * the invalidation and release. The visitor can start their own live response immediately.
 */
export function retirePrivateRoute(
  input: RegenerationInput,
  lease: Leased,
  stop: () => void,
): Promise<RegenerationOutcome> {
  const { runtime, target } = input;
  const { pathname } = target.descriptor;
  const skipped = { kind: 'skipped', render: undefined, privateRoute: true } as const;
  rememberPrivateRoute(runtime, target.descriptor);
  const retire = async (): Promise<RegenerationOutcome> => {
    let failure: RegenerationError | undefined;
    try {
      if (target.replaces !== null || lease.current) {
        const tags =
          target.retirementTags === undefined
            ? [`${IMPLICIT_TAG_PREFIX}${pathname}`]
            : await target.retirementTags();
        await invalidateNow(runtime, tags);
      }
      return skipped;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      failure = new RegenerationError(detail, { code: 'invalidation_failed', cause: error });
      runtime.log('private GET not retired', { pathname, detail });
      return { kind: 'failed', render: undefined, error: detail };
    } finally {
      stop();
      if (failure === undefined) await abandon(input, lease, 'skipped');
      else await abandon(input, lease, 'failed', { error: failure });
    }
  };
  if (target.reason === 'manual') return retire();
  input.waitUntil(retire());
  return Promise.resolve(skipped);
}

/**
 * A regeneration's outcome as it comes; one of an entry with no generation (`replaces: null`) — at a
 * miss, behind a prefetch of one, or in the foreground the edge asked for having no record — that
 * kept nothing is remembered as dynamic.
 */
export async function rememberingDynamic(
  runtime: CacheRuntime,
  descriptor: RouteEntryDescriptor,
  replaces: string | null | undefined,
  regeneration: Promise<RegenerationOutcome>,
): Promise<RegenerationOutcome> {
  const outcome = await regeneration;
  // A GET needing the original request also needs a separate Next.js invocation ID on the next
  // request. The ordinary dynamic path could reuse another visitor's short-lived response.
  // Replacements have already been classified under the lease (retirePrivateRoute).
  if (replaces !== null || outcome.kind !== 'skipped') return outcome;
  if (outcome.privateRoute === true) rememberPrivateRoute(runtime, descriptor);
  else missesOf(runtime).set(keyOf(descriptor), 'dynamic');
  return outcome;
}
