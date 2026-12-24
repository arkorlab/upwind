import { toHex } from '@stayingupwind/core/util';
import { applyNonceToHeaders, rewriteDocumentNonces } from '@stayingupwind/edge/handlers/csp-nonce';
import { cspNonceModeSchema } from '@stayingupwind/host/delivery';

import {
  BACKSTAGE_ROUTES,
  NONCE_PARAMS,
  type NoncedPolicies,
  type StampedDigest,
} from './protocol.ts';

/**
 * What the backstage (`./edge.ts`) makes of a nonce the edge minted, by the edge's own code
 * (`./protocol.ts`).
 */

/** The bytes sent, with `nonce` stamped in them as the edge stamps a document it composes. */
async function stamped(request: Request, nonce: string): Promise<Response> {
  const document = new Response(request.body, { headers: { 'content-type': 'text/html' } });
  return new Response(await rewriteDocumentNonces(document, nonce).arrayBuffer());
}

/**
 * The digest and length of a document sent, with `nonce` stamped in it as the edge stamps one it
 * composes: read as it streams, and held nowhere whole, as a document is as long as its
 * application makes it.
 */
async function stampedDigest(request: Request, nonce: string): Promise<Response> {
  const document = new Response(request.body, { headers: { 'content-type': 'text/html' } });
  const digest = new crypto.DigestStream('SHA-256');
  const { body } = rewriteDocumentNonces(document, nonce);
  await (body === null ? digest.close() : body.pipeTo(digest));
  const sha256 = toHex(new Uint8Array(await digest.digest));
  const answer: StampedDigest = { sha256, length: Number(digest.bytesWritten) };
  return Response.json(answer);
}

/** Policies as sent: an object of strings, by the names of the headers they go out under. */
function isPolicies(sent: unknown): sent is NoncedPolicies {
  return (
    typeof sent === 'object' &&
    sent !== null &&
    Object.values(sent).every((value) => typeof value === 'string')
  );
}

/** The policies sent, with `nonce` put in them as the edge puts it under the setting asked for. */
async function nonced(request: Request, asked: URLSearchParams, nonce: string): Promise<Response> {
  const mode = cspNonceModeSchema.safeParse(asked.get(NONCE_PARAMS.mode));
  const sent: unknown = await request.json();
  if (!mode.success || !isPolicies(sent)) {
    return new Response('a nonce mode and policies are to be sent', { status: 400 });
  }
  const policies = new Headers(Object.entries(sent));
  applyNonceToHeaders(policies, nonce, mode.data, asked.get(NONCE_PARAMS.strict) === '1');
  return Response.json(Object.fromEntries(policies));
}

/** What the backstage makes of a nonce posted to it, by the route it is posted to. */
const NONCE_ANSWERS: ReadonlyMap<
  string,
  (request: Request, nonce: string, asked: URLSearchParams) => Promise<Response>
> = new Map([
  [
    BACKSTAGE_ROUTES.nonced,
    (request: Request, nonce: string, asked: URLSearchParams) => nonced(request, asked, nonce),
  ],
  [BACKSTAGE_ROUTES.stamp, (request: Request, nonce: string) => stamped(request, nonce)],
  [
    BACKSTAGE_ROUTES.stampedDigest,
    (request: Request, nonce: string) => stampedDigest(request, nonce),
  ],
]);

/**
 * What the edge makes of a nonce it minted (`BACKSTAGE_ROUTES.stamp`, `.stampedDigest`,
 * `.nonced`), if asked it.
 */
export function nonceAnswer(url: URL, request: Request): Promise<Response> | undefined {
  const { pathname, searchParams } = url;
  const answering = NONCE_ANSWERS.get(pathname);
  if (answering === undefined) {
    return undefined;
  }
  const nonce = searchParams.get(NONCE_PARAMS.nonce);
  if (nonce === null || request.method !== 'POST') {
    return Promise.resolve(new Response('a nonce is to be posted', { status: 400 }));
  }
  return answering(request, nonce, searchParams);
}
