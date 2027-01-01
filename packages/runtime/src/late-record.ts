import { renderForVisitor, type Want } from './answers.ts';
import { nowMs } from './cache/clock.ts';
import { type CurrentLookup, judged, lateGeneration } from './cache/current.ts';
import {
  answerFromGeneration,
  keepable,
  keptAnswer,
  renderRequest,
  type Wanted,
} from './generation-answers.ts';
import type { GenerationSource } from './generation-source.ts';
import { markKept } from './kept-mark.ts';
import type { PartialFallbackJob as Job } from './partial-fallback.ts';
import { withHeadersChanged } from './reframe.ts';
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

// One KV cache interval since the record was last verified (readRecordAnswer).
const PREVIOUS_ROUTE_MS = 30_000;

/** An old negative lookup has no response a visitor could reuse. */
function noPreviousGet({ runtime }: Job, entryId: string): boolean {
  const previous = runtime.recordMemo.peek(entryId)?.value;
  return (previous === undefined || previous === null) && !runtime.publishing.has(entryId);
}

/**
 * A slow read of a previously generated GET used to run the handler for one visitor and
 * revert to the stored response for the next. Only the same read, still out at the deadline,
 * can use the previous bytes. Every visitor sharing that read can use them until it lands
 * or is let go. A miss, failure, eviction, publication or known invalidation rules them out.
 * Respect the GET's own lifetime and keep the answer private to each request.
 *
 * With no record yet, a visitor would have to run the handler anyway. Use the normal static
 * render for that first GET. It can be published only after the original read has come back
 * and the nearer copy was checked too (`confirmedMiss`).
 */
export async function lateRoute(
  job: Job,
  { entryId, pending }: Extract<CurrentLookup, { kind: 'unavailable' }>,
  wanted: Wanted,
  first: (job: Job, source: GenerationSource, want: Want) => Promise<Response | undefined>,
): Promise<Response | undefined> {
  const { runtime } = job;
  if (pending === undefined || performance.now() >= pending.until || runtime.holdMs <= 0)
    return undefined;
  // A miss can settle between the deadline and this choice. land has removed the
  // in-flight read by then. A replaced or discarded read cannot confirm that miss.
  const waiting = runtime.recordReads.get(entryId) === pending.read;
  if ((waiting || pending.read.missHeld?.() === true) && noPreviousGet(job, entryId)) {
    const answer = await first({ ...job, pending }, wanted.source, wanted.want);
    // Even an explicit routing rule must not share the visitor's unconfirmed render.
    return answer && withHeadersChanged(answer, markKept);
  }
  // Reusing an old answer needs stronger evidence than rendering a new one for this visitor.
  if (invalidatedSinceDeployed(job)) return undefined;
  // A completed read or a concurrent commit can also have installed a fresh answer
  // while this request was choosing its fallback. Never take an old one from another read.
  if (!waiting && !runtime.recordMemo.has(entryId)) return undefined;
  const pack = waiting
    ? runtime.recordMemo.peekStale(entryId, PREVIOUS_ROUTE_MS - runtime.holdMs)
    : runtime.recordMemo.get(entryId);
  if (pack?.header.kind !== 'app-route' || pack.header.source !== 'runtime') return undefined;
  const current = { entryId, pack, validity: judged(runtime, pack, nowMs()) };
  if (current.validity !== 'fresh' || !keepable(current)) return undefined;
  // Only the previous bytes need the private fallback mark. A newly verified record
  // is a regular hit, including the host's decision about sharing it.
  return waiting
    ? keptAnswer(job, current, wanted, undefined)
    : answerFromGeneration(job, current, wanted.source, wanted.want);
}

/**
 * The lookup of the read still in flight, for a record that came late after an invalidation
 * (`lateGeneration`); `undefined`, decided at once, for every other lookup: one that answered, or
 * one late in a deployment nothing was invalidated in, which goes on as it did.
 */
export function lateLookup(
  job: Job,
  first: CurrentLookup,
  source: GenerationSource,
): Promise<CurrentLookup> | undefined {
  if (first.kind !== 'unavailable' || !invalidatedSinceDeployed(job)) {
    return undefined;
  }
  // The longer wait protects a visitor from an older answer. An unbuilt GET without a
  // previous response can render privately at the usual deadline and check its own tags
  // behind the response, even if another route in this deployment was invalidated.
  if (
    source.onMiss === 'render' &&
    job.target.descriptor.kind === 'app-route' &&
    noPreviousGet(job, first.entryId)
  )
    return undefined;
  return lateGeneration(job.runtime, first);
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
