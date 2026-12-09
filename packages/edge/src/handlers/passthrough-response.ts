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
