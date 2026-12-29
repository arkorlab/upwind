import type { InvalidationState } from '@stayingupwind/core/cache';

import { renderForVisitor, type Want } from './answers.ts';
import { catchUp, settledWithin } from './cache/pulls.ts';
import { renderRequest } from './generation-answers.ts';
import type { GenerationSource } from './generation-source.ts';
import type { PartialFallbackJob as Job } from './partial-fallback.ts';
import { SEGMENT_PREFIX } from './representations.ts';

/**
 * A prefetch of a page or of one of its segments: asked for ahead of a navigation that may not
 * come.
 */
export function speculative(want: Want): boolean {
  return want.prefetch === true || want.representation.startsWith(SEGMENT_PREFIX);
}

/** How long an expired prefetch waits for the tag delta it is behind (`renderSpeculative`). */
const SPECULATIVE_TAG_SYNC_MS = 1000;

/**
 * A prefetch's answer where the entry's generation has expired: a static render of the page made
 * for it and kept by no one, the regeneration left to after the answer.
 *
 * Next.js 16.3.6 answers such a prefetch the way it answers a document: an entry past its `expire`
 * is never early-resolved, stale bytes and all, but revalidated in the foreground, and the
 * prefetch is sent the fresh render (`ResponseCache.handleGet`, `isStale === -1`; a prefetch that
 * finds no entry runs its own render, `isPrefetch`). What the visitor is sent here is that same
 * render — the expired record is not served — but the lease, the pull of the tag delta and the
 * publish behind it are not made in front of a request the client makes speculatively, many at a
 * time, one for each segment of a page it may never visit: those segments' requests each held the
 * lease or found it held, and every one of them waited for that before it rendered. The
 * regeneration begins once the answer has gone out in full, once per generation of the entry
 * (`scheduleJob`), as a stale one's does.
 *
 * The pull is made where the invalidation that expired the entry is one this isolate's view of the
 * tags is behind (`revision`): the render reads its data values through that view, and a value the
 * invalidation reached would be taken for current and sent to the navigation that adopts the
 * prefetch. Pulled first, as a regeneration pulls it — joined with any pull out, so a page's
 * segments prefetched together pull it once, and again where a pull left the view short of the
 * record (`catchUp`) — for a second at the most (`SPECULATIVE_TAG_SYNC_MS`), past which the render
 * reads the view as it stands. A pull still out then is kept going behind the answer for as long as
 * the prefetches after it may join it (the hold), so that they join one that answers rather than one
 * cut off with this request; no longer, so that a gateway that does not answer is not left with a
 * pull kept going for each hold that passes.
 */
export async function renderSpeculative(
  job: Job,
  want: Want,
  source: GenerationSource,
  invalidation: InvalidationState | undefined,
): Promise<Response> {
  const { runtime } = job;
  if (invalidation !== undefined && invalidation.revision > runtime.tags.revision) {
    const until = performance.now() + SPECULATIVE_TAG_SYNC_MS;
    const caughtUp = catchUp(runtime, invalidation.revision, until);
    job.input.waitUntil(settledWithin(caughtUp, runtime.holdMs));
    await settledWithin(caughtUp, SPECULATIVE_TAG_SYNC_MS);
  }
  return (
    (await renderForVisitor(job.input, job.target, want)) ?? (await renderRequest(job, source.url))
  );
}
