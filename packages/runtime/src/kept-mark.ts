import { keptByNobody, PLATFORM_HEADER_PREFIX } from '@stayingupwind/core/request';

import { withHeadersChanged } from './reframe.ts';

/**
 * The mark of an answer from a generation kept past its expiry, where the regeneration that was to
 * replace it failed (`keptAnswer`). Routing lays its headers over an answer once it is made — a
 * `Cache-Control` a rule of `next.config` sets for the route among them (`withRoutingHeaders`) — and
 * a host passes on an application's own `public` as it said it (`unsharedUnlessPublic`): either
 * would have let a cache hold the kept page past the regeneration that replaces it. Where the
 * answer is delivered, once all of that is laid on it, the mark makes it kept by nobody
 * (`keptUnshared`), on Workers and on the native target alike.
 */
const KEPT = `${PLATFORM_HEADER_PREFIX}kept`;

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
 * `answer`, as it is delivered: kept by nobody — `private, no-store`, and no shared cache's own
 * header — where it carries the mark (`markKept`), whatever routing and the host laid on it since;
 * the mark itself never goes out. An answer without the mark is passed through untouched.
 */
export function keptUnshared(answer: Response): Response {
  const mark = answer.headers.get(KEPT);
  if (mark === null) {
    return answer;
  }
  return withHeadersChanged(answer, (headers) => {
    headers.delete(KEPT);
    if (mark === drawn.value) {
      keptByNobody(headers);
    }
  });
}
