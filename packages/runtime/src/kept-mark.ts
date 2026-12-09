import { KEPT_GENERATION_HEADER, KEPT_GENERATION_VALUE } from '@stayingupwind/core/paas';
import { keptByNobody } from '@stayingupwind/core/request';

import { withHeadersChanged } from './reframe.ts';

/**
 * The mark of an answer from a generation kept past its expiry, where the regeneration that was to
 * replace it failed (`keptAnswer`). Routing lays its headers over an answer once it is made — a
 * `Cache-Control` a rule of `next.config` sets for the route among them (`withRoutingHeaders`) — and
 * a host passes on an application's own `public` as it said it (`unsharedUnlessPublic`): either
 * would have let a cache hold the kept page past the regeneration that replaces it. Where the
 * answer is delivered, once all of that is laid on it, the mark makes it kept by nobody: by the
 * native server itself (`keptUnshared`), and on Workers by the Function and then by the edge, which
 * lays header rules of its own over the answer after the middleware it ran, and is told so
 * (`keptForTheEdge`, `KEPT_GENERATION_HEADER`).
 */
const KEPT = KEPT_GENERATION_HEADER;

/**
 * The mark's value: this isolate's own, which nothing outside the runtime knows — an application's
 * answer or a header rule carrying a header of the mark's name is not taken for it. Drawn the first
 * time it is needed, within a request: a Worker draws no random value outside one.
 */
const drawn: { value?: string } = {};

/** Mark `headers` as those of an answer from a generation kept past its expiry. */
export function markKept(headers: Headers): void {
  drawn.value ??= crypto.randomUUID();
  headers.set(KEPT, drawn.value);
}

/**
 * `answer`, kept by nobody — `private, no-store`, and no shared cache's own header — where it
 * carries the mark (`markKept`), whatever routing and the host laid on it since; the mark itself
 * taken off, and, where the edge is to keep it so too, the edge told (`KEPT_GENERATION_VALUE`). On
 * the way to the edge, an answer another Function of the deployment made and told the edge of
 * already — a request routed there and answered back through this one — is kept as it said. An
 * answer without the mark is passed through untouched; one with a header of its name that says
 * neither loses it, and nothing else.
 */
function unshared(answer: Response, tellTheEdge: boolean): Response {
  const mark = answer.headers.get(KEPT);
  if (mark === null) {
    return answer;
  }
  const kept = mark === drawn.value || (tellTheEdge && mark === KEPT_GENERATION_VALUE);
  return withHeadersChanged(answer, (headers) => {
    headers.delete(KEPT);
    if (!kept) return;
    keptByNobody(headers);
    if (tellTheEdge) headers.set(KEPT, KEPT_GENERATION_VALUE);
  });
}

/** `answer` as a host with no edge in front of it delivers it to the client (`unshared`). */
export function keptUnshared(answer: Response): Response {
  return unshared(answer, false);
}

/** `answer` as the Function hands it to the edge, which keeps it from caches after its own rules. */
export function keptForTheEdge(answer: Response): Response {
  return unshared(answer, true);
}
