import { answerWith, renderForVisitor, resumeRsc, type Want, withOutcome } from './answers.ts';
import type { CurrentGeneration } from './cache/current.ts';
import type { RegenerationOutcome } from './cache/regenerate.ts';
import { servable } from './cache/servable.ts';
import { offeredFromGeneration } from './delivery.ts';
import { outputOf } from './generation-outputs.ts';
import type { GenerationSource } from './generation-source.ts';
import type { PartialFallbackJob as Job } from './partial-fallback.ts';
import { resume } from './serve.ts';
import { findShell, type Store } from './store.ts';

/**
 * The visitor's answer from a record read — the entry's generation, fresh or stale, or a later one
 * the host holds — and the request rendered as it came where none answers (`generations.ts`).
 */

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
  if (header.source !== 'build') {
    return header.headers;
  }
  const built =
    store.prerendersByPathname.get(source.pathname) ??
    findShell(store, source.route, source.pathname);
  return built?.initialHeaders;
}

/**
 * The visitor's answer from a generation that may be served, fresh or stale; `undefined` where it
 * leads to no output of its own, which leaves the build's to answer. A document withheld from the
 * visitor (`Want.withheld`) is answered with the page rendered whole, as the request came.
 */
export async function answerFromGeneration(
  job: Job,
  current: CurrentGeneration,
  source: GenerationSource,
  want: Want,
): Promise<Response | undefined> {
  const { input, runtime, store } = job;
  const { pack, validity } = current;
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
    headers: pack.header.headers,
    cache: validity === 'stale' ? 'STALE' : 'HIT',
  });
  // What a host with no edge in front of it shares of this generation, as the edge would.
  return offeredFromGeneration(input, current, source.representation, answer);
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
