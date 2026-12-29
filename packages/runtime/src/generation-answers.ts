import type { Prerender } from '@stayingupwind/core/bundle';
import { CACHE_OUTCOME_HEADER } from '@stayingupwind/core/paas';
import { releaseStream } from '@stayingupwind/core/util';

import { answerWith, renderForVisitor, resumeRsc, type Want, withOutcome } from './answers.ts';
import type { CurrentGeneration } from './cache/current.ts';
import type { RegenerationOutcome } from './cache/regenerate.ts';
import { servable } from './cache/servable.ts';
import { offeredFromGeneration } from './delivery.ts';
import { outputOf } from './generation-outputs.ts';
import type { GenerationSource } from './generation-source.ts';
import { markKept } from './kept-mark.ts';
import type { PartialFallbackJob as Job } from './partial-fallback.ts';
import { withHeadersChanged } from './reframe.ts';
import { NEXT_CACHE_HEADER, type NextCacheState, resume } from './serve.ts';
import { findShell, type Store } from './store.ts';

/**
 * The visitor's answer from a record read — the entry's generation, fresh or stale; a later one the
 * host holds; or the one an expired entry has, kept where the regeneration that was to replace it
 * failed (`keptAnswer`) — and the request rendered as it came where none answers
 * (`generations.ts`).
 */

const HTTP_SERVER_ERROR = 500;
const LINK = 'link';

/** What a request asks of an entry's generation: where it reads it, and what it wants of it. */
export interface Wanted {
  readonly source: GenerationSource;
  readonly want: Want;
}

/** How a generation's answer goes out: its mark, and whether a host may offer it as everyone's. */
interface Told {
  readonly cache: NextCacheState;
  /** Offered as the edge would offer it, by a host with no edge in front of it. */
  readonly offered: boolean;
}

/**
 * The request rendered as it came. Once a runtime generation exists, its missing/rejected output
 * must never fall back to a different generation's build artifact: this answers instead.
 */
export const renderRequest = (job: Job, url: string): Promise<Response> =>
  resume({ input: job.input, handler: job.target.handler, postponed: undefined, url });

/**
 * The headers a generation's document was stored with, as they say whether it went out without its
 * metadata (`Want.withheld`): the record's own where the Function rendered it, and the build's
 * prerender's as the bundle carries them where the build made it. A host seeds the build's record
 * through a filter (`SHELL_RESPONSE_HEADER_ALLOWLIST`), and one from before that kept the mark seeded
 * the document without it.
 */
function storedHeadersOf(
  store: Store,
  source: GenerationSource,
  current: CurrentGeneration,
): Readonly<Record<string, unknown>> | undefined {
  const { header } = current.pack;
  return header.source === 'build' ? builtHeadersOf(store, source) : header.headers;
}

/** The headers the build's prerender of an entry was recorded with, as the bundle carries them. */
function builtHeadersOf(store: Store, source: GenerationSource): Prerender['initialHeaders'] {
  const built =
    store.prerendersByPathname.get(source.pathname) ??
    findShell(store, source.route, source.pathname);
  return built?.initialHeaders;
}

/**
 * The headers a generation is answered with: as recorded, but for the `Link` of the build's. A host
 * from before it kept what a render set alone (`renderedHeaders`) seeded that record with what the
 * rules of `next.config` name for the page, their `Link` in place of the page's. Routing lays a
 * request's own ahead of whatever is here (`withRoutingHeaders`), so a rule's would go out twice,
 * and the page's preloads not at all.
 */
function answeredHeadersOf(
  store: Store,
  source: GenerationSource,
  current: CurrentGeneration,
): Readonly<Record<string, string>> {
  const { header } = current.pack;
  if (header.source !== 'build' || header.headers[LINK] === undefined) {
    return header.headers;
  }
  const built = Object.entries(builtHeadersOf(store, source) ?? {});
  const own = built.find(([name]) => name.toLowerCase() === LINK)?.[1];
  const answered: Record<string, string> = { ...header.headers };
  if (own === undefined) {
    delete answered['link'];
  } else {
    answered[LINK] = typeof own === 'string' ? own : own.join(', ');
  }
  return answered;
}

/**
 * The visitor's answer from a generation, told as `told` says; `undefined` where it leads to no
 * output of its own, which leaves the build's to answer. A document withheld from the visitor
 * (`Want.withheld`) is answered with the page rendered whole, as the request came.
 */
async function generationAnswer(
  job: Job,
  current: CurrentGeneration,
  { source, want }: Wanted,
  told: Told,
): Promise<Response | undefined> {
  const { input, runtime, store } = job;
  const { pack } = current;
  const { handler } = job.target;
  // What the record says is what the visitor would be told, and a record that cannot be answered
  // as written is not: the visitor gets a render of their own, as they would from a publish of it.
  if (!servable(pack.header.status, pack.header.headers)) {
    return (await renderForVisitor(input, job.target, want)) ?? renderRequest(job, source.url);
  }
  if (
    want.representation === 'html' &&
    want.withheld?.(storedHeadersOf(store, source, current)) === true
  ) {
    return renderRequest(job, source.url);
  }
  // Build records hold only the document's state; let rscFromBuild choose the RSC twin's own
  // state. A runtime navigation resumes directly, without reading its static RSC artifact first.
  const resumed =
    pack.header.source === 'build' ? undefined : resumeRsc(input, handler, want, pack.postponed);
  if (resumed !== undefined) {
    return resumed;
  }
  const body = await outputOf(runtime, store, pack, source);
  if (body === undefined) {
    return pack.header.source === 'runtime' ? renderRequest(job, source.url) : undefined;
  }
  const answer = answerWith(input, handler, {
    ...want,
    body,
    // The bytes name themselves: a regeneration that produced the same body leaves what a client
    // holds of it valid. Only a route handler's body is the record's primary, and it is the only
    // answer here that may be shared (`answerHeaders`).
    partial: pack.postponed !== undefined,
    postponed:
      source.representation === 'html' && pack.postponed !== undefined
        ? new TextDecoder().decode(pack.postponed)
        : undefined,
    status: pack.header.status,
    headers: answeredHeadersOf(store, source, current),
    cache: told.cache,
  });
  // What a host with no edge in front of it shares of this generation, as the edge would.
  return told.offered
    ? offeredFromGeneration(input, current, source.representation, answer)
    : answer;
}

/**
 * The visitor's answer from a generation that may be served, fresh or stale; `undefined` where it
 * leads to no output of its own, which leaves the build's to answer. A document withheld from the
 * visitor (`Want.withheld`) is answered with the page rendered whole, as the request came.
 */
export function answerFromGeneration(
  job: Job,
  current: CurrentGeneration,
  source: GenerationSource,
  want: Want,
): Promise<Response | undefined> {
  const cache = current.validity === 'stale' ? 'STALE' : 'HIT';
  return generationAnswer(job, current, { source, want }, { cache, offered: true });
}

/**
 * The visitor's answer from a later generation the host holds that a regeneration came back with
 * (`laterOf`), as from any record read (`answerFromGeneration`): `undefined` where it leads to no
 * output of its own, which leaves the build's to answer.
 */
export async function answerFromLater(
  job: Job,
  later: { readonly kind: RegenerationOutcome['kind']; readonly generation: CurrentGeneration },
  source: GenerationSource,
  want: Want,
): Promise<Response | undefined> {
  const answered = await answerFromGeneration(job, later.generation, source, want);
  return answered && withOutcome(answered, later.kind);
}

/**
 * Whether the generation an expired entry has is one to keep answering with where the regeneration
 * that was to replace it fails: one a visitor may be answered with as it says (`servable`). One that
 * is not leaves the visitor their own render, as ever.
 */
export function keepable(current: CurrentGeneration): boolean {
  const { header } = current.pack;
  return servable(header.status, header.headers);
}

/**
 * The visitor's answer from the generation an expired entry has, where the regeneration that was to
 * replace it failed — its render threw or answered a server error, or it was turned away and the
 * visitor's own render failed as well: kept, as Next.js keeps the entry it had when a revalidation
 * fails (`retainPreviousCacheEntry`, in its response cache) and its platform goes on serving the
 * page it last generated, and marked stale, as the answer from a stale generation is. Nothing of the
 * failed render is published, and the request after this one regenerates the entry again, as soon
 * as the host's backoff of the failed attempt lets it.
 *
 * Never offered as everyone's, as a host with no edge in front of it offers a generation's answer
 * (`offeredFromGeneration`): a page past its expiry is not one for a cache to keep for the requests
 * after. It is marked so (`markKept`), and goes out `private, no-store` whatever routing lays on it
 * after (`keptUnshared`, as it is delivered). Said of with `outcome` where it is given
 * (`CACHE_OUTCOME_HEADER`). `undefined` where it leads to no output of its own — a build's
 * generation, whose outputs the build holds — which leaves the build's to answer, as for any record
 * read; the caller is told (`onKeptFromBuild`), and marks that answer as this one (`keptFromBuild`).
 */
export async function keptAnswer(
  job: Job,
  current: CurrentGeneration,
  wanted: Wanted,
  outcome: string | undefined,
): Promise<Response | undefined> {
  const answered = await generationAnswer(job, current, wanted, { cache: 'STALE', offered: false });
  if (answered === undefined) {
    wanted.source.onKeptFromBuild?.();
    return undefined;
  }
  return withHeadersChanged(answered, (headers) => {
    markKept(headers);
    if (outcome !== undefined) headers.set(CACHE_OUTCOME_HEADER, outcome);
  });
}

/**
 * The build's answer where it stands for a generation kept past its expiry (`onKeptFromBuild`): a
 * build's generation answers a navigation's payload from the bundle (`rscFromBuild`), which says
 * `HIT` of it, and a page's data where its record names none. It is that kept generation's, marked
 * stale as its own answer would be, and marked kept (`markKept`), so that no cache holds it whatever
 * routing lays on it.
 */
export function keptFromBuild(answer: Response): Response {
  return withHeadersChanged(answer, (headers) => {
    markKept(headers);
    if (headers.has(NEXT_CACHE_HEADER)) headers.set(NEXT_CACHE_HEADER, 'STALE');
  });
}

/**
 * Whether `answer`, what a request for an expired entry came to, is a failure that the generation the
 * entry has answers in place of: a server error, where the request's regeneration published nothing
 * (`outcome`; `undefined` for one in front of the request, which the usual path is not told of). Not
 * where it published one: the visitor's failure is then their own, and the generation it published
 * answers the requests after.
 */
export function failedInstead(
  outcome: RegenerationOutcome['kind'] | undefined,
  answer: Response,
): boolean {
  return answer.status >= HTTP_SERVER_ERROR && outcome !== 'accepted';
}

/**
 * `answer`, or — where it is a failure the generation the entry has answers in place of
 * (`failedInstead`) — that generation's answer, kept (`keptAnswer`), and the failure let go of.
 */
export async function keptOnFailure(
  job: Job,
  current: CurrentGeneration,
  wanted: Wanted,
  failure: { readonly outcome: RegenerationOutcome['kind'] | undefined; readonly answer: Response },
): Promise<Response | undefined> {
  const { outcome, answer } = failure;
  if (!failedInstead(outcome, answer) || !keepable(current)) {
    return answer;
  }
  releaseStream(answer.body, 'the generation the entry has answers in its place');
  return keptAnswer(job, current, wanted, outcome);
}
