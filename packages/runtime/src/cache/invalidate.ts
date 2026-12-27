import { writtenSeconds } from '@stayingupwind/core/cache';

import { nowMs } from './clock.ts';
import { requestContext } from './context.ts';
import { hostTagsOf } from './host-tags.ts';
import type { InvalidateOutcome, InvalidateRequest } from './host.ts';
import * as ownMarks from './own-marks.ts';
import type { CacheRuntime } from './runtime.ts';

const MS_PER_SECOND = 1000;

/** What Next.js hands a handler of a `revalidateTag` with a profile; nothing without one. */
export interface Durations {
  readonly expire?: number | undefined;
}

/**
 * How many seconds what an invalidation reaches may still be served for while it is made again. None
 * where Next.js names no window at all: `updateTag`, and `revalidateTag` without a profile. And no
 * end to it where a profile is named that has no `expire`: Next.js's own handlers mark such a tag
 * stale and set it no deadline (`updateTags`, in `server/lib/cache-handlers/default.ts`).
 */
export function windowOf(durations: Durations | undefined): number {
  return durations === undefined ? 0 : writtenSeconds(durations.expire ?? Infinity);
}

/**
 * Invalidate the tags `named` — at once, as `updateTag` and `revalidateTag` without a window do, or
 * within the window `durations` names — in force in this isolate before the host is asked
 * (`TagState.applyLocal`), at the moment the request puts it in force at (`own-marks.ts`), which the
 * host is told (`InvalidateRequest.inForceAt`). What the host answers stands for the mark here once
 * it comes; a call it fails leaves the mark in force all the same, and fails.
 */
export async function invalidate(
  runtime: CacheRuntime,
  named: readonly string[],
  durations: Durations | undefined,
): Promise<void> {
  if (named.length === 0) {
    return;
  }
  const tags = hostTagsOf(named);
  const now = nowMs();
  const expire = windowOf(durations);
  // The moment the request puts it in force at: no earlier than what it stamped before, and before
  // what it computes from here on (`own-marks.ts`).
  const at = ownMarks.markIn(requestContext(), now);
  // In force here before the host has answered: a read in this isolate while the call is out must
  // not be answered with what is being invalidated. What the host answers stands for it below. At
  // once means by the clock, which the moment can be ahead of.
  const call = runtime.tags.applyLocal(tags, {
    staleAt: at,
    hardExpireAt: expire > 0 ? at + expire * MS_PER_SECOND : now,
  });
  const asked: InvalidateRequest = {
    tags,
    ...(expire > 0 && { expire }),
    api: durations === undefined ? 'updateTag' : 'revalidateTag',
    // When it was put in force here: a host may record it then rather than once it has the call.
    inForceAt: at,
  };
  let outcome: InvalidateOutcome;
  try {
    outcome = await ownMarks.onceClockPasses(at, now, () => runtime.host.invalidate(asked));
  } catch (error) {
    // In force here all the same, and known at no revision: the host may never have recorded it.
    runtime.tags.settleLocal(call);
    throw error;
  }
  // And on the response, to the edge: the next request may be one it answers from what it holds.
  // Kept apart by kind, as the edge is told them (`withInvalidatedTags`). What an at-once
  // invalidation reached is rendered again before it is served; what a window reached is served
  // stale while it is regenerated behind — and an edge that held it, told nothing, served it as the
  // fresh record it had read and asked for no regeneration, until it heard of the window from the
  // host a couple of seconds on.
  const invalidated = requestContext()?.invalidated;
  if (expire > 0) {
    invalidated?.windowed.add(tags, outcome.revision);
  } else {
    invalidated?.add(tags, outcome.revision);
  }
  // In force here at once: the request that invalidated must not read what it invalidated, nor
  // may the next one in this isolate, before the delta says so.
  runtime.tags.answerLocal(call, outcome, now);
}

/** Invalidate `tags` at once, as `updateTag` does: in force for the next read anywhere, and here. */
export function invalidateNow(runtime: CacheRuntime, tags: readonly string[]): Promise<void> {
  return invalidate(runtime, tags, undefined);
}
