/**
 * How the markup of a document a Function answers with came about: what an edge that mints a nonce
 * for it (`deploy.cspNonce`) has to know before it names a script with one.
 *
 * A nonce is a server's word that it wrote a script. The deployment wrote what it stored before the
 * request came — a page the build rendered, a generation, an error page — so the edge names every
 * script of that. What was rendered for the request carries whatever a visitor got into it, and only
 * the render can tell its own scripts apart: Next.js names those with the nonce the edge handed it
 * on the request (`content-security-policy`), and the edge names none. Of a document whose shell
 * was stored and whose rest was rendered for the request, the edge names the scripts of the shell.
 *
 * Only the runtime knows which of these an answer is. An edge asks, on a request that may be a
 * document's; a runtime from before the question answers without the header, and its answer goes out
 * as it always did.
 */

/** Set by the edge on a request it hands on: say on the answer how its document was made. */
export const DOCUMENT_ASKED_HEADER = 'x-arkor-document-asked';
export const DOCUMENT_ASKED_VALUE = '1';
/**
 * The runtime's word for it (`DocumentMade`), on the answer to a request that asked, where the
 * answer is a page of the deployment. Never for a route handler's answer, a file of `public/`, a
 * middleware's own answer or another origin's. Removed before anything reaches a client, as every
 * header of the platform's is.
 */
export const DOCUMENT_MADE_HEADER = 'x-arkor-document-made';

export type DocumentMade =
  | {
      /** Every byte of it was stored before the request, or its first `bytes` were. */
      readonly kind: 'stored';
      readonly bytes?: number | undefined;
    }
  /**
   * Rendered for the request, with the `content-security-policy` the edge put on it still there:
   * a middleware the Function ran may have set one of its own, and then nothing is said.
   */
  | { readonly kind: 'rendered' };

const STORED = 'stored';
const RENDERED = 'rendered';
const STORED_BYTES = /^stored=(\d{1,15})$/u;

export function documentMadeValue(made: DocumentMade): string {
  if (made.kind === 'rendered') {
    return RENDERED;
  }
  return made.bytes === undefined ? STORED : `${STORED}=${made.bytes}`;
}

/** What `documentMadeValue` wrote; `undefined` for anything else, which says nothing. */
export function parseDocumentMade(value: string | null): DocumentMade | undefined {
  if (value === RENDERED || value === STORED) {
    return { kind: value };
  }
  const bytes = STORED_BYTES.exec(value ?? '')?.[1];
  return bytes === undefined ? undefined : { kind: STORED, bytes: Number(bytes) };
}
