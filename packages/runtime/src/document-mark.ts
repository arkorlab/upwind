import {
  DOCUMENT_ASKED_HEADER,
  DOCUMENT_ASKED_VALUE,
  DOCUMENT_MADE_HEADER,
  type DocumentMade,
  documentMadeValue,
} from '@stayingupwind/core/paas';
import { renderedNonceOf } from '@stayingupwind/core/request';

import { isRegeneration, requestContext } from './cache/context.ts';
import { withHeadersChanged } from './reframe.ts';
import { entrypointKindOf, type Store } from './store.ts';

/**
 * The mark of how a document's markup came about, for an edge that mints a nonce for it
 * (`DocumentMade`): said where the document is made, and told the edge where the answer is delivered
 * (`madeForTheEdge`).
 *
 * The edge names every script of what the mark says was stored, so nothing but the runtime may say
 * so: an application's own answer, or a header rule, may carry a header of the mark's name, with a
 * visitor's markup behind it. Until the answer is delivered the mark therefore goes with a value of
 * this isolate's own, and one without it is nobody's word. Drawn the first time it is needed, within
 * a request, as a Worker draws no random value outside one.
 */
const MADE = DOCUMENT_MADE_HEADER;
/** Where Next.js reads the nonce it renders with, and the edge puts it (`handNonceToRender`). */
const POLICY = 'content-security-policy';
const drawn: { value?: string } = {};

/** What a header is set on: an answer's `Headers`, or a Node.js render's own response. */
interface HeaderTarget {
  readonly set: (name: string, value: string) => void;
}

/**
 * The request being answered, where the edge asked how its document is made. A regeneration renders
 * for no visitor, and what it keeps carries no word of the request it was asked with.
 */
function askedWith(): Request | undefined {
  const request = isRegeneration() ? undefined : requestContext()?.request;
  return request?.headers.get(DOCUMENT_ASKED_HEADER) === DOCUMENT_ASKED_VALUE ? request : undefined;
}

function markOf(made: DocumentMade): string {
  drawn.value ??= crypto.randomUUID();
  return `${drawn.value};${documentMadeValue(made)}`;
}

/** What the mark on `headers` says; `undefined` for none, and for a header that is not the mark. */
function saidOn(headers: Headers): string | undefined {
  const value = headers.get(MADE);
  const mine = drawn.value === undefined ? undefined : `${drawn.value};`;
  return mine !== undefined && value?.startsWith(mine) === true
    ? value.slice(mine.length)
    : undefined;
}

/**
 * Mark the headers of a document that was stored before the request: whole, or in its first `bytes`
 * alone, where what follows them is rendered for the request.
 */
export function markStored(headers: HeaderTarget, bytes?: number): void {
  if (askedWith() !== undefined) {
    headers.set(MADE, markOf({ kind: 'stored', bytes }));
  }
}

/**
 * Leave the nonce the edge handed the render on `headers`, the request as the application's
 * middleware sends it on, unless they name one of its own. What a middleware answers with is put on
 * the request too (`withAnswered`, `@stayingupwind/core/paas`), and a policy it sets there takes the
 * place of the edge's: one that names no nonce, `script-src 'self'` set for every page among them,
 * would have Next.js name its scripts with none, under a policy the edge adds one to.
 */
export function keepNonce(headers: Headers | undefined): void {
  const policy = askedWith()?.headers.get(POLICY) ?? null;
  if (policy !== null && headers !== undefined && renderedNonceOf(headers) === undefined) {
    headers.set(POLICY, policy);
  }
}

/**
 * `answer`, a page's answer to a request rendered with `given`, marked as rendered for the request
 * where nothing it was made of says it was stored (`markStored`): with the policy the edge put on
 * the request still on it, which a middleware may have replaced with one that names a nonce of its
 * own (`given`, `keepNonce`), or a client's own request, which the edge handed on without a nonce,
 * never had.
 */
export function markRendered(answer: Response, given: Request): Response {
  const policy = askedWith()?.headers.get(POLICY);
  if (
    policy === undefined ||
    policy === null ||
    saidOn(answer.headers) !== undefined ||
    given.headers.get(POLICY) !== policy
  ) {
    return answer;
  }
  return withHeadersChanged(answer, (headers) => {
    headers.set(MADE, markOf({ kind: 'rendered' }));
  });
}

/**
 * What answered a request for `route`, marked as rendered for it (`markRendered`) where the route is
 * a page, of either router: Next.js names a page's own scripts with the nonce of the request's
 * policy, and nothing names those of the HTML a handler may answer with.
 */
export function markPage(store: Store, route: string, answer: Response, given: Request): Response {
  const kind = entrypointKindOf(store, route);
  return kind === 'app-page' || kind === 'pages' ? markRendered(answer, given) : answer;
}

/**
 * `answer` as the Function hands it to the edge: the mark in the words the edge reads, and a header
 * of its name that is not the mark taken off. One that carries neither is passed through untouched.
 */
export function madeForTheEdge(answer: Response): Response {
  if (!answer.headers.has(MADE)) {
    return answer;
  }
  const said = saidOn(answer.headers);
  return withHeadersChanged(answer, (headers) => {
    headers.delete(MADE);
    if (said !== undefined) {
      headers.set(MADE, said);
    }
  });
}
