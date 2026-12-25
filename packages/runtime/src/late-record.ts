import { renderForVisitor, type Want } from './answers.ts';
import { type CurrentLookup, lateGeneration } from './cache/current.ts';
import { renderRequest } from './generation-answers.ts';
import type { GenerationSource } from './generation-source.ts';
import type { PartialFallbackJob as Job } from './partial-fallback.ts';
import { answeredAtMiss } from './serve.ts';

/**
 * A record that did not come within the deadline a request waits for one (`currentGeneration`),
 * where something in the deployment has been invalidated since it went up.
 *
 * The build's output answers such a request otherwise, and an invalidation is what makes that an
 * answer older than the one before it: the build's page after its route was revalidated and
 * regenerated, or the whole payload of a page its regeneration made partial, which a client's
 * router takes for the page's own and prefetches nothing more of. So there the read still in
 * flight is waited for a while longer (`lateGeneration`), and a request it has not answered by
 * then is rendered rather than answered from the build (`renderedForLateRecord`). A deployment
 * nothing was invalidated in has no generation later than its build's, and is answered from the
 * build at once, as it was.
 */

/**
 * Whether something in the request's deployment has been invalidated since it went up, as its scope
 * said when the request came in (`RoutedInput.scopeInvalidated`) or this isolate's view of the tags
 * knows (`TagState.knowsOfInvalidation`). Neither asks the host anything, and neither is ever `true`
 * of a deployment nothing was invalidated in.
 */
function invalidatedSinceDeployed(job: Job): boolean {
  return job.input.scopeInvalidated === true || job.runtime.tags.knowsOfInvalidation;
}

/**
 * The lookup of the read still in flight, for a record that came late after an invalidation
 * (`lateGeneration`); `undefined`, decided at once, for every other lookup: one that answered, or
 * one late in a deployment nothing was invalidated in, which goes on as it did.
 */
export function lateLookup(job: Job, first: CurrentLookup): Promise<CurrentLookup> | undefined {
  if (first.kind !== 'unavailable' || !invalidatedSinceDeployed(job)) {
    return undefined;
  }
  return lateGeneration(job.runtime, first);
}

/**
 * Whether the entry is one of the build's that the host could not take in (`CacheHost.leftOut`),
 * which the build's output would answer. With no record to say that output has aged, or that a tag of
 * it was invalidated, it would answer for good: the entry is rendered as one the build made nothing
 * of is, and kept where its render can be.
 */
export function leftOutOfCache(job: Job, entryId: string, source: GenerationSource): boolean {
  return source.onMiss === 'build' && job.runtime.host.leftOut?.has(entryId) === true;
}

/**
 * The answer to a request whose record did not come even within the longer wait (`lateLookup`),
 * where the entry's own build output would answer it (`onMiss: 'build'`): an App Router page
 * rendered for the visitor as a regeneration would make it, and the representation they asked for
 * answered from that render (`renderForVisitor`) — the document completed for them, the payload,
 * the one segment a prefetch asked for; a route handler, a Pages Router page, and a page whose
 * render turns out dynamic here, the request rendered as it came (`renderRequest`). Said to be a
 * render at a miss either way (`x-nextjs-cache: MISS`).
 *
 * `undefined` leaves any other entry to the caller as before: one rendered at a miss is rendered
 * there already (`onRenderLeft`), and one answered with its class's fallback is answered with what
 * Next.js answers a member it has not made yet with.
 *
 * Next.js renders a page whose cache entry it cannot read, and one whose tags were expired, in
 * front of the response (`ResponseCache.handleGet`); it never answers with an entry older than the
 * one it last served. The build's output is that older entry once an invalidation has replaced it,
 * and the shape of what a route renders can change with it — a page the build made whole,
 * regenerated partial — so the record's absence is no reason to answer with it.
 */
export async function renderedForLateRecord(
  job: Job,
  source: GenerationSource,
  want: Want,
): Promise<Response | undefined> {
  if (source.onMiss !== 'build') {
    return undefined;
  }
  // A page alone is rendered as a regeneration renders it: the representation asked for is taken
  // out of that render. A route handler's or a Pages Router page's render is the answer as it stands,
  // its own headers and encoding with it.
  const captured =
    job.target.descriptor.kind === 'app-page'
      ? await renderForVisitor(job.input, job.target, want)
      : undefined;
  return answeredAtMiss(captured ?? (await renderRequest(job, source.url)));
}
