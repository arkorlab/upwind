import { KEPT_GENERATION_HEADER, KEPT_GENERATION_VALUE } from '@stayingupwind/core/paas';

/** A response's routing decision stays with that response through a pointer retry. */
const reasons = new WeakMap<Response, string>();

export function markPassthrough(response: Response, reason: string): Response {
  reasons.set(response, reason);
  return response;
}

/**
 * Why the edge returned this passthrough, if it did. The decision belongs to the responding
 * handler and is independent of headers. A host's pointer can supply an opaque reason.
 */
export function passthroughReasonOf(response: Response): string | undefined {
  return reasons.get(response);
}

/** Carry the original decision onto a fresh response that only decorates the same answer. */
export function inheritPassthroughReason(source: Response, decorated: Response): Response {
  const reason = reasons.get(source);
  if (reason !== undefined) reasons.set(decorated, reason);
  return decorated;
}

/**
 * Whether a Function's answer is to be kept from every cache, the browser's included, whatever it
 * and the rules laid over it say: everything a project whose delivery is private answers with
 * (`privateDelivery`); and a page the Function kept past its expiry, its regeneration failed, which
 * it tells the edge of (`KEPT_GENERATION_HEADER`) — read off its answer as it came, since the header
 * goes with every other of the edge's protocol before the client sees the answer.
 */
export function keptFromCaches(privateDelivery: boolean | undefined, answer: Response): boolean {
  return (
    privateDelivery === true || answer.headers.get(KEPT_GENERATION_HEADER) === KEPT_GENERATION_VALUE
  );
}
