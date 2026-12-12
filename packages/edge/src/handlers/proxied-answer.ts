import { mergeMiddlewareResponseHeaders, PROXIED_ANSWER_HEADER } from '@stayingupwind/core/paas';
import type { PassthroughResponseContext } from '@stayingupwind/core/request';

import { routedContentType, scopedMiddlewareHeaders } from './responses.ts';

const SET_COOKIE_HEADER = 'set-cookie';
const CONTENT_TYPE_HEADER = 'content-type';

/**
 * The fields of another origin's answer, proxied by a Function for an external rewrite, that stand
 * over what the edge lays on it: the origin's own, as on an answer the edge proxies itself
 * (`layRouted`), and those a later routing phase set in the Function (`later`). The origin's are the
 * ones on the answer as the edge hands it on (`headers`, before any rule is laid there) but for what
 * the Function laid, which the answer names (`PROXIED_ANSWER_HEADER`). Not its cookies: both sides'
 * go out. `undefined` for an answer of the deployment's own.
 */
export function standingOnProxied(
  answer: Response,
  headers: Headers,
  later: ReadonlySet<string> | undefined,
): ReadonlySet<string> | undefined {
  const said = answer.headers.get(PROXIED_ANSWER_HEADER);
  if (said === null) return undefined;
  // The first is the header's own value (`PROXIED_ANSWER_VALUE`), and names nothing.
  const laid = new Set([SET_COOKIE_HEADER, ...said.split(',').slice(1)]);
  const standing = new Set(later);
  for (const name of headers.keys()) {
    if (!laid.has(name)) standing.add(name);
  }
  return standing;
}

/**
 * Lay a middleware's headers on another origin's answer the Function proxied: where neither the
 * origin nor a later routing phase names one (`standing`), in place of a rule's. Its `Link` too,
 * which goes ahead of a page's own only because the page appends it (`LinkLaying`); and its type,
 * which is not merged onto a body of the deployment's own, where the origin gave the body none.
 */
export function layMiddlewareOverProxied(
  headers: Headers,
  added: Headers,
  scope: PassthroughResponseContext,
  standing: ReadonlySet<string>,
): void {
  mergeMiddlewareResponseHeaders(headers, scopedMiddlewareHeaders(added, scope, standing), 'over');
  const type = routedContentType(added);
  if (type !== null && !standing.has(CONTENT_TYPE_HEADER)) {
    headers.set(CONTENT_TYPE_HEADER, type);
  }
}
