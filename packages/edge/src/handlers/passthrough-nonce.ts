import {
  DOCUMENT_ASKED_HEADER,
  DOCUMENT_ASKED_VALUE,
  DOCUMENT_MADE_HEADER,
  type DocumentMade,
  parseDocumentMade,
} from '@stayingupwind/core/paas';
import {
  documentLoadOf,
  isWebSocketUpgrade,
  NULL_BODY_STATUSES,
  renderedNonceOf,
} from '@stayingupwind/core/request';
import { isHtmlContentType } from '@stayingupwind/core/util';

import {
  acceptsNonce,
  addNonceToHeaders,
  applyNonceToHeaders,
  handNonceToRender,
  mintCspNonce,
  mintedInPolicies,
  noncedAhead,
  type NonceSetting,
  policiesOf,
  rewriteDocumentNonces,
  withoutRepresentation,
  withoutValidators,
} from './csp-nonce.ts';

/**
 * The nonce of a document the application's Function answers with, for a project that handed nonces
 * over: a page rendered for the request, a page's first visit, a stored page the edge serves none of,
 * the not-found and the error pages. A policy that asks for a nonce asks it of those as of the
 * documents the edge composes, and without one a browser runs none of their scripts.
 *
 * What wrote a script is what names it, here as there (`csp-nonce.ts`). Next.js names the scripts it
 * renders for the request, with the nonce the edge hands it on the request; the edge names those the
 * deployment had stored before the request came, which hold nothing of a visitor's. Only the
 * runtime knows which of the two an answer is, so it is asked (`DOCUMENT_ASKED_HEADER`), and says so
 * on its answer (`DOCUMENT_MADE_HEADER`). An answer that says nothing — a route handler's, another
 * origin's, a middleware's own, a runtime's from before the question — goes out as it came.
 *
 * None of it waits on anything. The nonce is a draw of sixteen random bytes as the request goes out,
 * the headers are the edge's to write, and what is stamped is stamped as it streams through.
 */

/** The nonce a request went out with. */
export interface OfferedNonce {
  readonly value: string;
  readonly setting: NonceSetting;
  /**
   * Whether the render is handed it. Not where the application's middleware put a nonce of its own
   * on the request, as Next.js documents for one that mints them: the render names its scripts, and
   * the application its own, with that one, which the policy it answers under names.
   */
  readonly handed: boolean;
}

/** What the Function is asked with, where its answer may be a document (`offerNonce`). */
interface Asked {
  readonly setting: NonceSetting | undefined;
  /** The client's own headers, and the ones the middleware the edge ran left of them. */
  readonly client: Headers;
  readonly middleware: Headers | undefined;
}

/**
 * Ask of `request`, on its way to the Function, how its document is made, and hand the render the
 * nonce it is to name its scripts with; `undefined` where the project handed no nonces over, or the
 * request is for no document.
 *
 * One a browser loads as a document goes without its validators: a 304 would have the browser keep a
 * page stamped with another answer's nonce under this one's policy, as it would of a gate's
 * (`gateRequest`). A client that says nothing of itself keeps them, whatever it is for — an API's
 * client polling a route handler among them.
 */
export function offerNonce(
  request: Request,
  { setting, client, middleware }: Asked,
): OfferedNonce | undefined {
  const { headers } = request;
  const load = documentLoadOf(headers);
  if (setting === undefined || load === 'none' || isWebSocketUpgrade(request)) {
    return undefined;
  }
  if (load === 'document') {
    withoutValidators(headers);
  }
  headers.set(DOCUMENT_ASKED_HEADER, DOCUMENT_ASKED_VALUE);
  const value = mintCspNonce();
  const handed =
    middleware === undefined ||
    policiesOf(middleware) === policiesOf(client) ||
    renderedNonceOf(middleware) === undefined;
  if (handed) {
    handNonceToRender(headers, value);
  }
  return { value, setting, handed };
}

/** The nonce an answer goes out with, and how much of its body the edge names with it. */
export interface AnsweredNonce {
  readonly value: string;
  readonly setting: NonceSetting;
  /** The whole document, its first bytes, or none of it: rendered for the request, by Next.js. */
  readonly stamps: 'all' | 'none' | number;
}

const HTTP_PARTIAL_CONTENT = 206;

/** How the Function says the document of `answer` was made, where it is a whole one's answer. */
function madeOf(answer: Response): DocumentMade | undefined {
  const { headers, status } = answer;
  const whole = status !== HTTP_PARTIAL_CONTENT && !NULL_BODY_STATUSES.has(status);
  return whole && isHtmlContentType(headers.get('content-type'))
    ? parseDocumentMade(headers.get(DOCUMENT_MADE_HEADER))
    : undefined;
}

/**
 * The nonce the Function's `answer` goes out with, put in the policies of `headers` — the answer's
 * as the client is to have them, every rule and the middleware laid; `undefined` where it goes out
 * with none.
 *
 * A document stored whole is stamped whole, and its policies name the edge's nonce in place of any
 * other, as a document the edge serves does (`applyNonceToHeaders`). Where the render named what it
 * wrote — all of it, or all past a stored shell — the nonce goes beside what the policies name
 * already (`addNonceToHeaders`): one of the application's middleware there is what the scripts of
 * that render carry, where the middleware handed it its own.
 */
export function answeredNonce(
  answer: Response,
  headers: Headers,
  offered: OfferedNonce | undefined,
): AnsweredNonce | undefined {
  const made = offered === undefined ? undefined : madeOf(answer);
  if (offered === undefined || made === undefined || !acceptsNonce(headers)) {
    return undefined;
  }
  // A render the edge's nonce never reached names it nowhere; encoded bytes hold no tag to name.
  if (made.kind === 'rendered' ? !offered.handed : headers.has('content-encoding')) {
    return undefined;
  }
  const { value, setting } = offered;
  if (made.kind === 'stored' && made.bytes === undefined) {
    applyNonceToHeaders(headers, value, setting.mode, setting.strictDynamic);
  } else {
    addNonceToHeaders(headers, value, setting);
  }
  if (!mintedInPolicies(headers, value)) {
    return undefined;
  }
  if (made.kind === 'rendered') {
    return { value, setting, stamps: 'none' };
  }
  withoutRepresentation(headers);
  return { value, setting, stamps: made.bytes ?? 'all' };
}

/**
 * `response` with the scripts the edge names of it named: what was stored of the document, as the
 * Function said, and nothing of what was rendered for the request.
 */
export function withScriptsNamed(response: Response, nonce: AnsweredNonce | undefined): Response {
  if (nonce === undefined || response.body === null || nonce.stamps === 'none') {
    return response;
  }
  if (nonce.stamps === 'all') {
    return rewriteDocumentNonces(response, nonce.value);
  }
  const contentType = response.headers.get('content-type') ?? '';
  const document = response.body as ReadableStream<Uint8Array>;
  return new Response(noncedAhead(document, contentType, nonce.value, nonce.stamps), response);
}
