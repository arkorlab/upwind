import {
  pagesDataPathnameUnder,
  type Prerender,
  routeBodyUsesBuildHeaders,
} from '@stayingupwind/core/bundle';
import {
  type InvalidationState,
  normalizeRoutePathname,
  type RouteEntryDescriptor,
} from '@stayingupwind/core/cache';
import {
  CACHE_OUTCOME_HEADER,
  CACHE_ROUTE_ESCAPED_HEADER,
  CACHE_ROUTE_HEADER,
  CACHE_UPGRADE_HEADER,
  GENERATION_HEADER,
  isRegenerateMode,
  pathFromHeaders,
  REGENERATE_HEADER,
  type RegenerateMode,
} from '@stayingupwind/core/paas';
import { releaseStream } from '@stayingupwind/core/util';

import { afterBody } from './after-body.ts';
import {
  answerFromPublishing,
  documentWant,
  renderCompletedRscForVisitor,
  renderForVisitor,
  renderPrivateRoute,
  type Target,
  type Want,
  withOutcome,
} from './answers.ts';
import type { NodeHandler } from './app-module.ts';
import { nowMs } from './cache/clock.ts';
import { type CurrentGeneration, type CurrentLookup, currentGeneration } from './cache/current.ts';
import { generationClassShell } from './cache/generation-tags.ts';
import type { AttemptReason } from './cache/host.ts';
import { answeringAtOnce } from './cache/publishing.ts';
import { catchUp, settledWithin } from './cache/pulls.ts';
import { regenerate, type RegenerationOutcome } from './cache/regenerate.ts';
import { offeredOncePublished, standingShared } from './delivery.ts';
import { foundDynamic, foundPrivateRoute, rememberingDynamic } from './dynamic-misses.ts';
import { nodeHandlerOf } from './entries.ts';
import {
  answerFromGeneration,
  answerFromLater,
  failedInstead,
  keepable,
  keptAnswer,
  keptOnFailure,
  renderRequest,
  type Wanted,
} from './generation-answers.ts';
import { type GenerationSource, wantOf } from './generation-source.ts';
import { observationOf } from './incoming.ts';
import { lateLookup, lateRoute, renderedForLateRecord } from './late-record.ts';
import {
  entryPathnameFor,
  firstFallbackMember,
  foregroundPagesData,
  foregroundPagesPathname,
  loadingFallbackResponse,
} from './pages-fallback.ts';
import {
  answerPartialMiss,
  type PartialFallbackJob as Job,
  partialUpgrade,
  staticFallback,
  upgradePathname,
  withPartialFallbackUpgrade,
} from './partial-fallback.ts';
import { answerFromJob, holdFirstPublish, laterOf, publishOf } from './regeneration-answers.ts';
import { ROUTE_BODY, SEGMENT_PREFIX } from './representations.ts';
import { staticRenderParameters } from './route-parameters.ts';
import { bypassesPrerender, type RoutedInput } from './serve.ts';
import { entrypointKindOf, findShell, isClassShell, type Store, variesOnQuery } from './store.ts';

/**
 * The runtime cache's part in answering a request: a regeneration the edge asked for beside a
 * resume, in the foreground, or on its own; and, for what the Function answers itself — a document,
 * a Pages Router page's data, a route handler's body — the current generation rather than the
 * build's output. A resume from a generation's state the edge sent in the body is
 * `runtime-resume.ts`'s.
 *
 * A regeneration is a static render of the entry kept for everyone; a visitor's own render is
 * theirs and is never what is published: in the foreground the page is rendered twice — once
 * statically, to publish, and once resumed from that render, for the visitor.
 */

export type { GenerationSource } from './generation-source.ts';

const HTTP_ACCEPTED = 202;

export function regenerateMode(request: Request): RegenerateMode | undefined {
  const value = request.headers.get(REGENERATE_HEADER);
  return value !== null && isRegenerateMode(value) ? value : undefined;
}

/** Whether the cache may hold a generation of the entry made at request time. */
function regenerable(descriptor: RouteEntryDescriptor, shell: Prerender | undefined): boolean {
  if (shell !== undefined && descriptor.kind === 'app-route')
    return routeBodyUsesBuildHeaders(shell);
  return descriptor.kind !== 'pages' || !isClassShell(descriptor.pathname, descriptor.route);
}

/** The kind of entry a route makes, from the entrypoint the build recorded for it. */
export function descriptorFor(store: Store, route: string, pathname: string): RouteEntryDescriptor {
  const entrypoint = entrypointKindOf(store, route);
  if (entrypoint === 'pages') {
    return { kind: 'pages', route, pathname };
  }
  return { kind: entrypoint === 'app-route' ? 'app-route' : 'app-page', route, pathname };
}

/**
 * The entry the edge names: the route header, and the entry the URL's pathname is answered from
 * — its own, or the class shell's the edge served for it; the member's own, where the class
 * shell answers it, when the edge asks for that (`concreteUpgrade`: a shell rendered for the
 * member's parameters, an entry of its own). `undefined` when the request names no entry a
 * regeneration may make: no route, a route on the edge runtime (whose render nothing here
 * captures), or a Pages Router class shell.
 */
async function targetOf(input: RoutedInput, store: Store): Promise<Target | undefined> {
  const route = pathFromHeaders(
    input.request.headers,
    CACHE_ROUTE_HEADER,
    CACHE_ROUTE_ESCAPED_HEADER,
  );
  if (route === undefined) return undefined;
  const handler = await nodeHandlerOf(input, route);
  if (handler === undefined) return undefined;
  const asked = foregroundPagesPathname(store, route, new URL(input.request.url).pathname);
  if (asked === undefined) return undefined;
  const member = input.request.headers.has(CACHE_UPGRADE_HEADER) && !isClassShell(asked, route);
  const pathname = member
    ? upgradePathname(store, route, asked)
    : entryPathnameFor(store, route, asked);
  const shell = store.prerendersByPathname.get(pathname) ?? findShell(store, route, pathname);
  if (bypassesPrerender(store, input.request, shell) || variesOnQuery(shell, route, pathname)) {
    return undefined;
  }
  const descriptor = descriptorFor(store, route, pathname);
  return regenerable(descriptor, shell) ? { descriptor, handler } : undefined;
}

async function jobOf(input: RoutedInput, store: Store): Promise<Job | undefined> {
  const runtime = input.cache;
  const target = await targetOf(input, store);
  return runtime === undefined || target === undefined
    ? undefined
    : { input, store, runtime, target };
}

/**
 * Regenerate the job's entry for `reason`, in place of the generation the request judged
 * (`replaces`: `null` for none, absent where it is not known).
 */
function runJob(
  job: Job,
  reason: AttemptReason,
  replaces?: string | null,
): Promise<RegenerationOutcome> {
  const { input, store, target } = job;
  const { descriptor } = target;
  const shell =
    store.prerendersByPathname.get(descriptor.pathname) ??
    findShell(store, descriptor.route, descriptor.pathname);
  const regeneration = regenerate({
    runtime: job.runtime,
    pendingGet: descriptor.kind === 'app-route' ? job.pending : undefined,
    request: input.request,
    handler: target.handler,
    target: {
      descriptor,
      isClass: generationClassShell(descriptor, shell),
      reason,
      replaces,
      allowHeader: shell?.allowHeader,
      observation: observationOf(input.request),
      dataPathname:
        descriptor.kind === 'pages'
          ? pagesDataPathnameUnder(
              store.manifest.buildId,
              store.manifest.config.basePath,
              descriptor.pathname,
            )
          : undefined,
      ...staticRenderParameters(store, descriptor.route, descriptor.pathname),
    },
    staticPagesManifest: store.manifest,
    previewToken: store.manifest.bypassToken,
    waitUntil: input.waitUntil,
    run: input.run,
  });
  return rememberingDynamic(job.runtime, descriptor, replaces, regeneration);
}

/**
 * Regenerate after the response, once per generation of an entry per hold: the edge asks on every
 * stale request, and one regeneration at a time is what the lease allows anyway.
 *
 * Once per generation, named by the one it replaces — the one served, or the one the edge says it
 * served (`x-arkor-generation`) — rather than once per entry: a generation a regeneration has just
 * published, invalidated in turn, asks for a regeneration of its own. Kept per entry, a
 * `revalidateTag` within the hold of the regeneration before it was answered with the page as it
 * was until the hold ran out (`non-ascii-cache-tags`).
 */
function scheduleJob(job: Job, reason: AttemptReason, base?: string | null): boolean {
  const { descriptor } = job.target;
  const served = job.input.request.headers.get(GENERATION_HEADER);
  // A request that found no generation is its own key, whatever the edge says it served: a
  // regeneration of that one, asked for within the hold, does not stand for this.
  const named = base === null ? '' : (base ?? served ?? '');
  const key = `${descriptor.route}|${descriptor.pathname}|${named}`;
  if (job.runtime.regenerationMemo.get(key) !== undefined) {
    return false;
  }
  job.runtime.regenerationMemo.set(key, true);
  // What it replaces is what the request judged, `null` for an entry it found none of; failing
  // that, what the edge says it served.
  job.input.waitUntil(runJob(job, reason, base === undefined ? (served ?? undefined) : base));
  return true;
}

function afterPartialFallback(job: Job, response: Response): Response {
  return withPartialFallbackUpgrade(job, response, (reason, base) =>
    scheduleJob(job, reason, base),
  );
}

/** Answer at once; the regeneration runs after, on its own. */
export async function handleDetached(input: RoutedInput, store: Store): Promise<Response> {
  const job = await jobOf(input, store);
  const firstMember = job !== undefined && firstFallbackMember(input, store, job.target.descriptor);
  const scheduled =
    job !== undefined &&
    scheduleJob(job, firstMember ? 'miss' : 'stale', firstMember ? null : undefined);
  return new Response(null, {
    status: HTTP_ACCEPTED,
    headers: { [CACHE_OUTCOME_HEADER]: scheduled ? 'accepted' : 'skipped' },
  });
}

/** `background`: the resume the edge asked for is answered, and the entry regenerated behind it. */
export async function withBackgroundRegeneration(
  input: RoutedInput,
  store: Store,
  response: Response,
): Promise<Response> {
  if (regenerateMode(input.request) !== 'background') {
    return response;
  }
  const job = await jobOf(input, store);
  if (job === undefined) {
    return withOutcome(response, 'skipped');
  }
  if (input.request.headers.has(CACHE_UPGRADE_HEADER) && partialUpgrade(job)) {
    return afterPartialFallback(job, withOutcome(response, 'accepted'));
  }
  return afterBody(withOutcome(response, 'accepted'), () => {
    scheduleJob(job, 'stale');
  });
}

export interface ForegroundAnswer {
  readonly response: Response | undefined;
  /** What to say of the regeneration when the usual path answers instead. */
  readonly outcome: string;
  /**
   * What the usual path, answering instead, is told of the regeneration: the entry it was begun of,
   * of which it begins no other; and whether it failed, of a generation the edge found expired, which
   * then answers, kept (`RoutedInput.regenerationFailed`).
   */
  readonly usual: Pick<RoutedInput, 'regenerated' | 'regenerationFailed'>;
}

/**
 * No valid generation exists: render one now, answer the visitor from it, and publish it behind the
 * answer. A page that cannot be regenerated, or that is not one a cache may hold, is left to the
 * usual path — and so is one whose regeneration failed, of a generation the edge found expired: the
 * usual path reads that generation and answers from it, kept (`keptAnswer`), as Next.js goes on
 * serving the last page it generated when a revalidation fails. The page is not rendered again for
 * the visitor first: the render that failed was the regeneration's, and another would fail as it
 * did. So too where the regeneration was turned away and the visitor's own render failed. The
 * request after it asks for a regeneration again, as the host's backoff of the failed one lets it.
 */
export async function handleForeground(
  input: RoutedInput,
  store: Store,
): Promise<ForegroundAnswer> {
  const job = await jobOf(input, store);
  // The generation the edge found expired; none, where it found no record at all and asked for a
  // first one, whose publish the answer waits for (`holdFirstPublish`) — unless the entry was found
  // dynamic here lately, which the usual path renders as the request came (`foundDynamic`).
  const served = input.request.headers.get(GENERATION_HEADER);
  if (job === undefined || (served === null && foundDynamic(job.runtime, job.target.descriptor))) {
    return {
      response: undefined,
      outcome: 'skipped',
      usual: { regenerated: job?.target.descriptor },
    };
  }
  const outcome = await runJob(job, 'expired', served);
  const regenerated = job.target.descriptor;
  const failed = { regenerated, regenerationFailed: true } as const;
  if (served === null) {
    holdFirstPublish(outcome, regenerated.kind);
  } else if (outcome.kind === 'failed' && outcome.renderFailed === true) {
    return { response: undefined, outcome: outcome.kind, usual: failed };
  }
  // The edge asks for a route body through the same foreground path as a document. Treating
  // it as HTML replaced the handler's media type on just the response that refreshed it.
  // Keep the visitor's search string for a private rerender. The shared key stays path-only.
  const want: Want =
    regenerated.kind === 'app-route'
      ? {
          representation: 'route-body',
          url: regenerated.pathname + new URL(input.request.url).search,
        }
      : ((await foregroundPagesData(input, store, regenerated, outcome)) ??
        documentWant(input, job.store, regenerated.route));
  const response = await answerFromJob(job, outcome, want);
  if (served !== null && response !== undefined && failedInstead(outcome.kind, response)) {
    releaseStream(response.body, 'the generation it would have replaced answers instead');
    return { response: undefined, outcome: outcome.kind, usual: failed };
  }
  return { response, outcome: outcome.kind, usual: { regenerated } };
}

export function outcomeOn(response: Response, outcome: string): Response {
  return withOutcome(response, outcome);
}

/**
 * The entry a request may be answered from, and the cache it is kept in; `undefined` where no
 * generation answers: no cache, a route the build prerendered nothing of, a draft or a bypass
 * condition, an output that depends on a query its route does not name (no one generation stands
 * for it), or an entry never regenerated.
 *
 * A route with no prerender — no output of its own, no shell of its class — is one Next.js renders
 * for every request, and no generation of it is ever seeded or made: its record was asked for all
 * the same, on every navigation's payload, and each of them waited on that read, up to its
 * deadline, for an answer that could only say there was none.
 */
function answerableEntry(input: RoutedInput, store: Store, source: GenerationSource) {
  const runtime = input.cache;
  const shell =
    store.prerendersByPathname.get(source.pathname) ??
    findShell(store, source.route, source.pathname);
  if (
    runtime === undefined ||
    shell === undefined ||
    bypassesPrerender(store, input.request, shell, source.url) ||
    variesOnQuery(shell, source.route, source.pathname)
  ) {
    return;
  }
  const descriptor = descriptorFor(store, source.route, source.pathname);
  return regenerable(descriptor, shell) ? { runtime, descriptor } : undefined;
}

/**
 * The same entry, as the cache keys it (`keyDescriptorFor`): a pathname with a trailing slash names
 * the entry without one. The foreground regenerates the entry by the pathname the edge asked for,
 * which keeps the slash in an application that keeps its pages there (`trailingSlash`); the usual
 * path routes it without.
 */
function sameEntry(a: RouteEntryDescriptor | undefined, b: RouteEntryDescriptor): boolean {
  return (
    a?.kind === b.kind &&
    a.route === b.route &&
    normalizeRoutePathname(a.pathname) === normalizeRoutePathname(b.pathname)
  );
}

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
async function renderSpeculative(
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

/**
 * A miss rendered now, its publish the entry's first generation: answered from the render, or from a
 * later generation the host holds; and what a host with no edge in front of it shares of the first
 * generation once it is one (`offeredOncePublished`).
 */
async function answerFirstRender(
  job: Job,
  source: GenerationSource,
  want: Want,
): Promise<Response | undefined> {
  const outcome = await runJob(job, 'miss', null);
  holdFirstPublish(outcome, job.target.descriptor.kind);
  const later = laterOf(outcome);
  if (later !== undefined) {
    return answerFromLater(job, { kind: outcome.kind, generation: later }, source, want);
  }
  const answered = await answerFromJob(job, outcome, want);
  const published = publishOf(outcome);
  const first = {
    runtime: job.runtime,
    descriptor: job.target.descriptor,
    published,
    elsewhere: outcome.kind === 'busy' && published === undefined,
    fromRecord: (current: CurrentGeneration) => answerFromGeneration(job, current, source, want),
  };
  return answered && offeredOncePublished(job.input, first, source.representation, answered);
}

/**
 * An entry the cache holds no record of, as the request's `onMiss` says: rendered now and kept,
 * and the visitor answered from that render; rendered behind the build's answer; or left to the
 * build. A partial fallback's member, and one of a static fallback that would be rendered now, are
 * answered with the build's fallback and completed behind it instead (`answerPartialMiss`).
 * `undefined` leaves the build's answer to the caller — and so does an entry a regeneration
 * of this request has already had (`once`), or one found dynamic here at a miss lately, which the
 * caller renders as the request came (`foundDynamic`).
 */
async function answerMiss(
  job: Job,
  source: GenerationSource,
  want: Want,
  once: boolean,
): Promise<Response | undefined> {
  const onMiss = missedBy(job, source);
  if (once && (partialUpgrade(job) || (onMiss === 'render' && (await staticFallback(job, want))))) {
    const schedule = (reason: AttemptReason, base: string | null) => scheduleJob(job, reason, base);
    const fallback = await answerPartialMiss(job, source, want, schedule);
    if (fallback !== undefined) return fallback;
  }
  if (once && onMiss === 'behind' && source.pagesFallback === true) {
    return loadingFallbackResponse(job, source, () => {
      scheduleJob(job, 'miss', null);
    });
  }
  if (onMiss === 'render' && once) {
    return answerFirstRender(job, source, want);
  }
  if (onMiss === 'behind' && once) {
    scheduleJob(job, 'miss', null);
  }
  return undefined;
}

/**
 * What the Function answers itself, from the entry's current generation: fresh or stale it is
 * served (stale, regenerated behind); expired, it is regenerated first, or rendered for a prefetch
 * and regenerated behind; missing, rendered now where the build made none. `undefined` leaves the
 * build's own output to answer: no generation where the build has one, a host out of reach (an
 * answer is still given, and the record asked for again on the next hold) where this isolate is
 * publishing no regeneration of the entry, a Pages Router class shell, or an entry dynamic here.
 *
 * A record that did not come in time is waited for longer where something in the deployment has
 * been invalidated since it went up (`lateLookup`), and where it does not come then either, an
 * entry the build's output would answer is rendered for the request instead
 * (`renderedForLateRecord`): the build's output may be what the invalidation replaced.
 */
export async function serveFromGeneration(
  input: RoutedInput,
  store: Store,
  source: GenerationSource,
  handler: NodeHandler,
): Promise<Response | undefined> {
  const member = failedMember(input, store, source);
  const kept = member === undefined ? undefined : await keptMember(input, store, member, handler);
  if (kept !== undefined) {
    return kept;
  }
  const answerable = answerableEntry(input, store, source);
  if (answerable === undefined) {
    return undefined;
  }
  const { runtime, descriptor } = answerable;
  const first = await currentGeneration(runtime, descriptor, nowMs(), input.waitUntil);
  const job: Job = { input, store, runtime, target: { descriptor, handler } };
  const want = wantOf(source);
  // Only a record that came late, and only after an invalidation: everything else is answered as
  // the record it read says, with nothing more asked or waited for.
  const late = lateLookup(job, first, source);
  const lookup = late === undefined ? first : await late;
  // One regeneration of an entry a request. A foreground one that answered nothing has had it
  // (`routeRequest`), and found the entry dynamic here, which is all another would find: what is
  // left is a render of the request as it came — the build's path, for an entry with no record.
  const once = !sameEntry(input.regenerated, descriptor);
  if (foundPrivateRoute(runtime, descriptor, lookup)) {
    return renderPrivateRoute(input, handler, source.url);
  }
  if (lookup.kind === 'none') return answerMiss(job, source, want, once);
  if (lookup.kind === 'unavailable') {
    const answered = await answerUnavailable(job, lookup, { source, want, once });
    return answered ?? (late === undefined ? undefined : renderedForLateRecord(job, source, want));
  }
  const { pack, validity } = lookup.current;
  if (validity === 'expired') {
    return answerExpired(job, lookup.current, { source, want, once });
  }
  const answer = await answerFromStanding(job, lookup.current, source, want);
  // A stale one is regenerated once the answer has gone out in full, as it is behind a resume the
  // edge dispatched (`withBackgroundRegeneration`). Begun at once, the regeneration rendered on
  // this isolate beside the visitor's own render — their resume, where the page has one — and the
  // two shared its time. Where the generation leads to no output, the build's answers instead,
  // from the caller, and nothing here sees that answer end: the regeneration is begun at once.
  //
  // A prefetch's too, where Next.js 16.3.6 answers a stale entry to a prefetch and revalidates
  // nothing (`ResponseCache.handleGet`, `!isStale || isPrefetch`), and leaves it to the
  // navigation after. Kept on purpose: it costs the prefetch nothing, begun after its answer and
  // once a generation, and a page whose visitors mostly prefetch it — a link on every page,
  // seldom followed — would otherwise be prefetched as it was until it expired, and then cost
  // every prefetch a render of its own.
  const behind = (): boolean => once && scheduleJob(job, 'stale', pack.header.generationId);
  if (validity === 'stale' && answer !== undefined) {
    return afterBody(answer, behind);
  }
  if (validity === 'stale') {
    behind();
  }
  return answer;
}

/**
 * The member's own entry, where the regeneration in front of the request was of it
 * (`runtimeCache.concreteUpgrade`: the edge served the member's record rather than its class
 * shell's, and asked for it as the member's, `CACHE_UPGRADE_HEADER`) and failed: the usual path
 * reads the entry the class's shell stands for (`documentGenerationSource`), and the member's record
 * is the generation to keep answering with. Only where routing landed on the same route and member;
 * `undefined` otherwise — and at once for any request whose regeneration did not fail.
 */
function failedMember(
  input: RoutedInput,
  store: Store,
  source: GenerationSource,
): GenerationSource | undefined {
  const { regenerated } = input;
  if (input.regenerationFailed !== true || regenerated?.route !== source.route) {
    return undefined;
  }
  // The entry the usual path reads is the one regenerated: `answerExpired` keeps it.
  if (normalizeRoutePathname(regenerated.pathname) === normalizeRoutePathname(source.pathname)) {
    return undefined;
  }
  const asked = new URL(source.url, input.request.url).pathname;
  const member = upgradePathname(store, source.route, asked);
  return !isClassShell(asked, source.route) &&
    normalizeRoutePathname(member) === normalizeRoutePathname(regenerated.pathname)
    ? { ...source, pathname: regenerated.pathname }
    : undefined;
}

/**
 * The visitor's answer from the member's own generation (`failedMember`), as the request may be
 * answered from any entry (`answerableEntry`): kept where it has expired (`keptAnswer`), and as it
 * stands where another request has published one since. `undefined` where it has none to answer
 * with, which leaves the class's shell to answer, as it would have without the member's record.
 */
async function keptMember(
  input: RoutedInput,
  store: Store,
  source: GenerationSource,
  handler: NodeHandler,
): Promise<Response | undefined> {
  const answerable = answerableEntry(input, store, source);
  if (answerable === undefined || !sameEntry(input.regenerated, answerable.descriptor)) {
    return undefined;
  }
  const { runtime, descriptor } = answerable;
  const lookup = await currentGeneration(runtime, descriptor, nowMs(), input.waitUntil);
  if (lookup.kind !== 'generation' || !keepable(lookup.current)) {
    return undefined;
  }
  const job: Job = { input, store, runtime, target: { descriptor, handler } };
  const want = wantOf(source);
  return lookup.current.validity === 'expired'
    ? keptAnswer(job, lookup.current, { source, want }, undefined)
    : answerFromGeneration(job, lookup.current, source, want);
}

/**
 * What a request asks of an entry: where it reads it, what it wants of it, and whether it may
 * regenerate it.
 */
interface Asked extends Wanted {
  readonly once: boolean;
}

/**
 * An entry whose generation has expired: regenerated first and answered from the render; rendered
 * for a prefetch and regenerated behind it (`renderSpeculative`); or rendered as the request came,
 * where the regeneration in front of the request has been had already (`once`).
 *
 * Where the regeneration fails — its render threw, or answered a server error — the generation it
 * would have replaced answers instead, kept (`keptAnswer`): the render that failed is the
 * regeneration's, and one made again for the visitor would fail as it did. So too where it published
 * nothing and what the visitor was answered with instead is a server error (`keptOnFailure`). Not a
 * prefetch's, which no visitor waits on: the navigation after it asks again.
 */
async function answerExpired(
  job: Job,
  current: CurrentGeneration,
  asked: Asked,
): Promise<Response | undefined> {
  const { source, want, once } = asked;
  const { pack } = current;
  if (!once) {
    // The regeneration in front of the request failed (`handleForeground`): not a third render.
    if (job.input.regenerationFailed === true && keepable(current)) {
      return keptAnswer(job, current, asked, undefined);
    }
    const answer = await renderRequest(job, source.url);
    return keptOnFailure(job, current, asked, { outcome: undefined, answer });
  }
  if (speculative(want)) {
    return afterBody(await renderSpeculative(job, want, source, pack.header.invalidation), () => {
      scheduleJob(job, 'expired', pack.header.generationId);
    });
  }
  const outcome = await runJob(job, 'expired', pack.header.generationId);
  const later = laterOf(outcome);
  if (later !== undefined) {
    return answerFromLater(job, { kind: outcome.kind, generation: later }, source, want);
  }
  if (outcome.kind === 'failed' && outcome.renderFailed === true && keepable(current)) {
    return keptAnswer(job, current, asked, outcome.kind);
  }
  const answer =
    (await answerFromJob(job, outcome, want)) ?? (await renderRequest(job, source.url));
  return keptOnFailure(job, current, asked, { outcome: outcome.kind, answer });
}

/** What a miss of the entry comes to: `source.onMiss`, but the build's for an entry found dynamic. */
function missedBy(job: Job, source: GenerationSource): GenerationSource['onMiss'] {
  return foundDynamic(job.runtime, job.target.descriptor) ? 'build' : source.onMiss;
}

/**
 * A visitor whose record did not come in time: a partial fallback's member, as one whose entry has
 * no record is (`answerMiss`); otherwise from the render this isolate is publishing of the entry,
 * where it may answer at once (`answeringAtOnce`) — the page every request after the publish is
 * answered with — and only failing that from the build's own output, or a completed class render
 * for an RSC navigation (`renderCompletedRscForVisitor`). A regeneration lets go of the record it
 * replaces as its render is made, and the isolate's next request reads the host for it: answered
 * with the build's page where that read was late, a visitor was sent a page older than the one the
 * request before them was. A GET can still have its last fresh response (`lateRoute`).
 * A render left to the caller is the request's own, as at a miss (`onRenderLeft`).
 */
async function answerUnavailable(
  job: Job,
  lookup: Extract<CurrentLookup, { readonly kind: 'unavailable' }>,
  { source, want, once }: Asked,
): Promise<Response | undefined> {
  if (once && partialUpgrade(job)) {
    return answerMiss({ ...job, pending: lookup.pending }, source, want, once);
  }
  // Asked as a request that found no record would ask: none came in time.
  const publishing = answeringAtOnce(job.runtime, 'miss', lookup.entryId)?.render;
  const answered =
    (await answerFromPublishing(job.input, job.target.handler, publishing, want)) ??
    (await renderCompletedRscForVisitor(job, source, once));
  // Where the entry is rendered at a miss, the caller's answer is that render, for this request. Not
  // on a second look, after this request's foreground regeneration answered nothing (`once`): that
  // found the entry dynamic here, and a dynamic render says nothing of the cache, as `answerMiss`
  // leaves such a look to the build's path without one.
  if (answered === undefined && once && missedBy(job, source) === 'render') {
    if (want.representation === ROUTE_BODY)
      return lateRoute(job, lookup, { source, want }, answerFirstRender);
    source.onRenderLeft?.();
  }
  return answered;
}

/**
 * The visitor's answer from the entry's generation, fresh or stale (`answerFromGeneration`) — or,
 * for a stale one this isolate is regenerating already, from the render that regeneration is
 * publishing, once it is made and where it may answer at once (`answeringAtOnce`): the page every
 * request after the publish is answered with, as Next.js answers the requests after a revalidation
 * from its render as soon as that is set. The uploads and the commit behind the render are round
 * trips to the host, and until they had settled each request of the isolate was answered with the
 * generation the render replaces, for as long as those took.
 *
 * But for a request the standing generation is everyone's for (`standingShared`): the edge serves
 * it the standing record as it is, bytes and headers alike, whatever is regenerating it
 * (`serveCurrentPage`), and only a request it leaves to the Function meets the render — as the
 * visitor's. A render is never offered as everyone's by the record it is to replace: its bytes
 * would go out under another generation's headers and admission (Codex, greptile).
 */
async function answerFromStanding(
  job: Job,
  current: CurrentGeneration,
  source: GenerationSource,
  want: Want,
): Promise<Response | undefined> {
  const publishing =
    current.validity === 'stale' && !standingShared(job.input, current, source.representation)
      ? answeringAtOnce(job.runtime, 'stale', current.entryId)?.render
      : undefined;
  return (
    (await answerFromPublishing(job.input, job.target.handler, publishing, want)) ??
    answerFromGeneration(job, current, source, want)
  );
}
