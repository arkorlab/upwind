import { partialFallbackUpgradeOf, type Prerender } from '@stayingupwind/core/bundle';
import {
  appPathFor,
  implicitTagsFor,
  parseCacheTagsHeader,
  tagKindOf,
} from '@stayingupwind/core/cache';

import { afterFirstBytes } from './after-body.ts';
import { answerFromRender, type Target, type Want, withOutcome } from './answers.ts';
import { currentGenerationAfterResponse, type PendingRecordLookup } from './cache/current.ts';
import { hostTagsOf } from './cache/host-tags.ts';
import type { AttemptReason } from './cache/host.ts';
import { answeringAtOnce, publishingKeyOf } from './cache/publishing.ts';
import { pulledAfresh } from './cache/pulls.ts';
import type { CacheRuntime } from './cache/runtime.ts';
import { servable } from './cache/servable.ts';
import { documentFromBuild, rscFromBuild, segmentFromBuild } from './documents.ts';
import type { GenerationSource } from './generation-source.ts';
import { namesHtmlLimitedBot } from './incoming.ts';
import { SEGMENT_PREFIX } from './representations.ts';
import type { RoutedInput } from './serve.ts';
import { findShell, generationPathname, isClassShell, type Store } from './store.ts';

export interface PartialFallbackJob {
  readonly input: RoutedInput;
  readonly store: Store;
  readonly runtime: CacheRuntime;
  readonly target: Target;
  readonly pending?: PendingRecordLookup | undefined;
}

type Schedule = (reason: AttemptReason, base: string | null) => boolean;

/** Partial upgrades share the completed shell's key rather than resolving its dynamic tail. */
export function upgradePathname(store: Store, route: string, pathname: string): string {
  if (
    store.manifest.config.cacheComponents !== true ||
    store.manifest.config.partialPrefetching !== true
  ) {
    return pathname;
  }
  const shell = findShell(store, route, pathname);
  return shell?.partialFallback === true &&
    partialFallbackUpgradeOf(store.manifest, shell) !== undefined
    ? generationPathname(shell, pathname)
    : pathname;
}

/** Only the build's explicit partial fallback may be specialized behind its initial response. */
export function partialUpgrade(job: PartialFallbackJob): boolean {
  const { store, target } = job;
  if (
    store.manifest.config.cacheComponents !== true ||
    store.manifest.config.partialPrefetching !== true
  ) {
    return false;
  }
  const { descriptor } = target;
  const shell = findShell(store, descriptor.route, descriptor.pathname);
  return (
    shell?.partialFallback === true &&
    shell.pathname !== descriptor.pathname &&
    partialFallbackUpgradeOf(store.manifest, shell) !== undefined
  );
}

const CACHE_TAGS_HEADER = 'x-next-cache-tags';

/** The tags the build's own render of `prerender` recorded, as Next.js writes them on it. */
function recordedTagsOf(prerender: Prerender): string[] {
  const recorded = prerender.initialHeaders?.[CACHE_TAGS_HEADER];
  return parseCacheTagsHeader(typeof recorded === 'string' ? recorded : recorded?.join(','));
}

/**
 * Whether what the build wrote of `shell` is still what a render of it would write: it holds no
 * value with a lifetime (`initialRevalidate: false`, no expiration) and none under a tag of the
 * application's own, and none of the route's tags or the member's was invalidated — which a
 * `revalidatePath` names, and which a cached value without a tag answers to.
 *
 * Judged by a view of the tags that holds every such invalidation: the member has no record that
 * would say it, and the build's bytes stay as they were. It is the pull the member's render would
 * have made in front of the answer (`pulledAfresh`, `regenerate`), and none is made where the view
 * holds one of these invalidations already, or where the request was held for the tags in vain as it
 * came in. Without such a view the member is left to that render.
 */
async function standsAsBuilt(
  { runtime, target, input }: PartialFallbackJob,
  shell: Prerender,
): Promise<boolean> {
  if (shell.initialRevalidate !== false || shell.initialExpiration !== undefined) return false;
  const recorded = recordedTagsOf(shell);
  if (recorded.some((tag) => tagKindOf(tag) !== 'next-implicit')) return false;
  const { kind, route, pathname } = target.descriptor;
  const tags = hostTagsOf([
    ...recorded,
    ...implicitTagsFor(appPathFor(kind, route, recorded), pathname),
  ]);
  // A mark the view let go of is none it says nothing of (`TagState.holdsWhole`).
  const untouched = (): boolean =>
    tags.every((tag) => runtime.tags.holdsWhole(tag)) && runtime.tags.staleAtOf(tags) === 0;
  if (input.tagsLate === true || !untouched()) return false;
  return (await pulledAfresh(runtime, input.waitUntil)) && untouched();
}

/**
 * Whether this isolate is publishing a render of the entry that may answer at once
 * (`answeringAtOnce`): the request's own regeneration is answered with it, the host asked nothing.
 */
async function publishingAtOnce({ runtime, target }: PartialFallbackJob): Promise<boolean> {
  const entryId = await publishingKeyOf(runtime, target.descriptor);
  return answeringAtOnce(runtime, 'miss', entryId) !== undefined;
}

/**
 * Whether a member the build left to its first request is answered with the build's static fallback,
 * and completed behind it: one that postponed nothing (`compute: 'static'`), so that the server has
 * nothing more to write for any member of it, and what is left is for the browser — a client
 * component that reads the route's parameters, say, which Next.js 16.5 has the document ask
 * `/_full` for. Next.js answers a document or a static prefetch of such a member with the fallback
 * at once and renders the member behind it (`FallbackMode.PRERENDER`, `app-page-runtime.ts`), and
 * hands a deployment the fallback for that (`PRERENDER.fallback`). Rendered first instead, the
 * member kept its first visitor waiting on a lease and a render, for bytes the bundle held.
 *
 * Only for what the fallback is an answer to: a document, or one of its segments. A navigation's
 * payload it has none of. And not for an agent Next.js sends blocking metadata to, which runs no
 * script to finish the page with, and which Next.js renders the member first for
 * (`BLOCKING_STATIC_RENDER`); nor where the fallback may be out of date (`standsAsBuilt`), or the
 * member's own page is at hand already (`publishingAtOnce`).
 *
 * Nor a class nothing of which can be prerendered further (`routeType: 'shell'`): its one entry
 * answers every member as it is (`queryCompletedShell`). Nor one whose members share an entry that
 * leaves some of their parameters open (`isClassShell`), as they do under an open root parameter
 * alone (`build-complete.ts`): a `revalidatePath` of one of them names no tag of that entry, and
 * Next.js renders such a class first itself unless the route's `paramMatching` says otherwise
 * (`calculateFallbackMode`, `build/static-paths/app.ts`).
 */
export async function staticFallback(job: PartialFallbackJob, want: Want): Promise<boolean> {
  const { input, store, target } = job;
  const { config } = store.manifest;
  const { descriptor } = target;
  if (config.cacheComponents !== true || descriptor.kind !== 'app-page') return false;
  const document = want.representation === 'html';
  if (!document && !want.representation.startsWith(SEGMENT_PREFIX)) return false;
  const shell = findShell(store, descriptor.route, descriptor.pathname);
  return (
    shell?.routeType === 'fallback' &&
    shell.compute === 'static' &&
    shell.renderingMode === 'PARTIALLY_STATIC' &&
    shell.body !== undefined &&
    shell.postponed === undefined &&
    shell.pathname !== descriptor.pathname &&
    !isClassShell(descriptor.pathname, descriptor.route) &&
    !(document && namesHtmlLimitedBot(input.request, config.htmlLimitedBots)) &&
    !(await publishingAtOnce(job)) &&
    (await standsAsBuilt(job, shell))
  );
}

/** A different request may have published the completed shell since this one read the entry. */
async function upgradeBehindResponse(job: PartialFallbackJob, schedule: Schedule): Promise<void> {
  const { runtime, target, input } = job;
  const lookup = await currentGenerationAfterResponse(
    runtime,
    target.descriptor,
    input.waitUntil,
    job.pending,
  );
  if (lookup.kind === 'none') {
    schedule('miss', null);
  } else if (lookup.kind === 'generation' && lookup.current.validity === 'stale') {
    schedule('stale', lookup.current.pack.header.generationId);
  } else if (lookup.kind === 'generation' && lookup.current.validity === 'expired') {
    schedule('expired', lookup.current.pack.header.generationId);
  }
}

/**
 * `response`, with the completed shell's upgrade begun behind it as soon as its first bytes are on
 * their way (`afterFirstBytes`) rather than once it has ended, as Next.js begins it on the tick after
 * it has the fallback response (`scheduleOnNextTick`, `app-page-runtime.ts`). Every request for the
 * member is answered with the fallback until the upgrade is published — on this isolate, until it
 * is rendered (`answerFromPublishing`) — and the fallback's dynamic part lasts as long as the
 * slowest thing it waits for: a second, in Next.js's own shell-upgrade case. Begun behind its end,
 * the lookup, the lease, the render, the upload and the commit all came that much later, and a
 * request made a second or two after the first was answered with the fallback again.
 *
 * Nothing of the upgrade is in front of the first bytes: it is begun once a reader has taken them,
 * and what it does first — a lookup, a lease — is round trips, which hold the response up nowhere.
 * Its render, though, now runs on this isolate beside the visitor's own resume, as Next.js's runs
 * beside the response it is streaming, and the two share the isolate's time: the resume's later
 * chunks can come later by what the render costs. A stale entry's regeneration waits for the end
 * of the body for that reason (`serveFromGeneration`), but every request meanwhile is answered with
 * that entry's page whole; here it is answered with the class's fallback, and a fallback's resume
 * mostly waits on its data rather than on the isolate.
 *
 * A visitor who goes away after the first bytes calls nothing off: the upgrade is for the requests
 * after theirs. One who goes away before them has it begun there and then, as work behind a body
 * given up is begun (`afterBody`), and so does a body that fails or ends before it gave any.
 */
export function withPartialFallbackUpgrade(
  job: PartialFallbackJob,
  response: Response,
  schedule: Schedule,
): Response {
  return afterFirstBytes(response, () => {
    job.input.waitUntil(upgradeBehindResponse(job, schedule));
  });
}

/**
 * The answer from the completed shell's render this isolate is publishing, where it holds one that
 * may answer without asking the host (`answeringAtOnce`): the page every request after its publish
 * is answered with, and the one a regeneration of the member is answered with rather than asking
 * for the lease that render holds (`regenerate`). Its publish is not waited for — the request whose
 * upgrade it is waits for none of it either — and nothing is begun: the render is the upgrade.
 */
async function answerFromPublishing(
  job: PartialFallbackJob,
  want: Want,
): Promise<Response | undefined> {
  const { runtime, input, target } = job;
  const entryId = await publishingKeyOf(runtime, target.descriptor);
  const render = answeringAtOnce(runtime, 'miss', entryId)?.render;
  if (render === undefined || !servable(render.status, render.headers)) {
    return undefined;
  }
  const answered = await answerFromRender(input, target.handler, render, want);
  return answered && withOutcome(answered, 'publishing');
}

/**
 * A member of a partial fallback whose completed shell the cache holds no record of, or one of a
 * static fallback with no record of its own (`staticFallback`): answered from the render of that
 * entry this isolate is publishing, where there is one to answer from (`answerFromPublishing`), and
 * otherwise with the build's fallback, the upgrade begun behind it (`withPartialFallbackUpgrade`) —
 * save for a `HEAD`, which is sent the fallback's headers and begins nothing.
 *
 * The fallback is the entry's (`descriptor`), as it was found to have one by; the URL is the
 * handler's, which keeps the path the visitor asked for where a rewrite led here, one the route's
 * own pattern need not match (`handlerUrl`).
 *
 * `undefined` for a static fallback's segment whose bytes could not be had (`segmentFromBuild`),
 * with nothing begun: the member's render writes one, and is left to answer.
 */
export async function answerPartialMiss(
  job: PartialFallbackJob,
  source: GenerationSource,
  want: Want,
  schedule: Schedule,
): Promise<Response | undefined> {
  const publishing = await answerFromPublishing(job, want);
  if (publishing !== undefined) {
    return publishing;
  }
  const { input, store, target } = job;
  const resolved = {
    route: target.descriptor.route,
    pathname: target.descriptor.pathname,
    url: source.url,
  };
  const entry = { kind: 'node' as const, handler: target.handler };
  let response: Response | undefined;
  if (source.representation === 'html') {
    const how = { entry, status: 200, withheld: source.withheld };
    response = await documentFromBuild(input, store, resolved, how);
  } else if (partialUpgrade(job)) {
    response = await rscFromBuild(input, store, { entry, resolved });
  } else {
    response = await segmentFromBuild(input, store, resolved);
  }
  return response === undefined || input.request.method === 'HEAD'
    ? response
    : withPartialFallbackUpgrade(job, response, schedule);
}
