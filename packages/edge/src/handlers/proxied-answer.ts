import { mergeMiddlewareResponseHeaders, PROXIED_ANSWER_HEADER } from '@stayingupwind/core/paas';
import { type PassthroughResponseContext, RSC_HEADER } from '@stayingupwind/core/request';

import { routedContentType, scopedMiddlewareHeaders } from './responses.ts';

const SET_COOKIE_HEADER = 'set-cookie';
const CONTENT_TYPE_HEADER = 'content-type';
/** The path and the query a payload was rendered for, where a rewrite changed them (`rewriteHeaders`). */
const REWRITTEN_HEADERS = ['x-nextjs-rewritten-path', 'x-nextjs-rewritten-query'] as const;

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
 * which is not merged onto a body of the deployment's own, where the origin gave the body none. Not
 * what it says of its own rewrite (`REWRITTEN_HEADERS`): the origin rendered whatever this is, and
 * the client router reads that off its own answer.
 */
export function layMiddlewareOverProxied(
  headers: Headers,
  added: Headers,
  scope: PassthroughResponseContext,
  standing: ReadonlySet<string>,
): void {
  const laid = scopedMiddlewareHeaders(added, scope, standing);
  for (const name of REWRITTEN_HEADERS) laid.delete(name);
  mergeMiddlewareResponseHeaders(headers, laid, 'over');
  const type = routedContentType(added);
  if (type !== null && !standing.has(CONTENT_TYPE_HEADER)) {
    headers.set(CONTENT_TYPE_HEADER, type);
  }
}

/**
 * The path and the query a payload was rendered for (`REWRITTEN_HEADERS`), as the Function's routing
 * settled them after the middleware, for a client router's request. Read off the answer as it is
 * forwarded: a field its `Connection` names must not be restored from the raw answer.
 */
export function settledRewrite(headers: Headers, asked: Headers): Map<string, string> {
  const settled = new Map<string, string>();
  if (asked.get(RSC_HEADER) === '1') {
    for (const name of REWRITTEN_HEADERS) {
      const value = headers.get(name);
      if (value !== null) settled.set(name, value);
    }
  }
  return settled;
}
