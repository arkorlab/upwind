import {
  NEXT_DID_POSTPONE_HEADER,
  NEXT_ROUTER_SEGMENT_PREFETCH_HEADER,
  NO_STORE_CACHE_CONTROL,
  RSC_HEADER,
  RSC_VARY,
} from '@stayingupwind/core/request';

import {
  HIDDEN_FILES,
  type StaticBody,
  type StaticPage,
  type StaticTable,
  tableKey,
} from './static-table.ts';

/**
 * How the Worker of a site `upwind deploy --static-assets` makes answers (`static.ts`): wherever
 * Cloudflare's own asset serving has no file, or would answer with one otherwise than Next.js does.
 *
 * Cloudflare looks for a file first, so a script, a stylesheet or a file of `public/` costs no
 * request of this Worker's. What reaches it is a page, which has three answers at one path — the
 * document, the payload a client's router navigates with, and the parts it prefetches — and a path
 * with nothing at it, which is redirected where Next.js would redirect it and is otherwise the
 * application's own `not-found`.
 *
 * Nothing is rendered here, and nothing is decided but which answer of the table a request is for
 * (`static-table.ts`).
 */

export interface StaticEnv {
  readonly ASSETS: Fetcher;
}

const OK = 200;
const NOT_MODIFIED = 304;
const PERMANENT_REDIRECT = 308;
const NOT_FOUND = 404;
const METHOD_NOT_ALLOWED = 405;

/** Where a build's hashed files are: one that is missing is a file, and no page's `not-found`. */
const BUILD_FILES = '/_next/static/';

/** An entry of the table; never something a plain object answers for a name it was not given. */
function entry<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * The path Next.js sends a request on to, where it does: one with its repeated slashes made one, and
 * then one without the slash at its end. Always a path of this site, since what is left starts with
 * a single slash: `//other.example/` is sent to `/other.example/`.
 */
function redirectOf(pathname: string): string | undefined {
  if (pathname.includes('//')) {
    return pathname.replaceAll(/\/{2,}/gu, '/');
  }
  return pathname !== '/' && pathname.endsWith('/') ? pathname.slice(0, -1) : undefined;
}

/**
 * The body of the table a request is for, with the status and headers the table gives it.
 *
 * Only an answer that is `200` is offered as one the browser may still hold: a `304` for any other
 * would have it show a page it was told is not there. Of the request, only that and the method go
 * with the question, so that nothing a visitor sends changes which bytes come back.
 */
async function answerWith(
  table: StaticTable,
  [answer, file]: StaticBody,
  request: Request,
  env: StaticEnv,
): Promise<Response> {
  const { status = OK, headers = {} } = table.answers[answer] ?? {};
  const held = status === OK ? request.headers.get('if-none-match') : null;
  const asset = await env.ASSETS.fetch(new URL(`${HIDDEN_FILES}${file}`, request.url), {
    method: request.method === 'HEAD' ? 'HEAD' : 'GET',
    ...(held !== null && { headers: { 'if-none-match': held } }),
  });
  if (asset.status !== OK && asset.status !== NOT_MODIFIED) {
    return asset;
  }
  const out = new Headers(headers);
  const etag = asset.headers.get('etag');
  if (etag !== null) {
    out.set('etag', etag);
  }
  return asset.status === NOT_MODIFIED
    ? new Response(null, { status: NOT_MODIFIED, headers: out })
    : new Response(asset.body, { status, headers: out });
}

/** An answer in this Worker's own words, or in none, which no cache keeps. */
function plain(
  status: number,
  text: string | null,
  headers: Record<string, string> = {},
): Response {
  return new Response(text, {
    status,
    headers: {
      'cache-control': NO_STORE_CACHE_CONTROL,
      ...(text !== null && { 'content-type': 'text/plain; charset=utf-8' }),
      ...headers,
    },
  });
}

/** What a router is told of a part of a page there is none of, or of a page there is none of. */
function noPart(): Response {
  return plain(NOT_FOUND, null, { vary: RSC_VARY, [NEXT_DID_POSTPONE_HEADER]: '2' });
}

/**
 * What a request for a path with nothing at it is answered with.
 *
 * A router is told only that nothing is there, whatever it asked for: it then loads the path as a
 * document, whose answer is the application's `not-found`. The build writes no payload of that page
 * to give it instead.
 */
function missing(
  table: StaticTable,
  request: Request,
  env: StaticEnv,
): Promise<Response> | Response {
  if (new URL(request.url).pathname.startsWith(BUILD_FILES)) {
    return plain(NOT_FOUND, 'Not Found');
  }
  if (request.headers.get(RSC_HEADER) !== '1') {
    return answerWith(table, table.notFound, request, env);
  }
  return request.headers.has(NEXT_ROUTER_SEGMENT_PREFETCH_HEADER)
    ? noPart()
    : plain(NOT_FOUND, null, { vary: RSC_VARY });
}

/** Which of a page's answers a request is for; nothing where it asks for a part there is not. */
function bodyOf(page: StaticPage, headers: Headers): StaticBody | undefined {
  if (headers.get(RSC_HEADER) !== '1') {
    return page.document;
  }
  const part = headers.get(NEXT_ROUTER_SEGMENT_PREFETCH_HEADER);
  return part === null || part === '' ? page.payload : entry(page.segments, part);
}

/** Answer a request to a site, by its table. */
export async function answerRequest(
  table: StaticTable,
  request: Request,
  env: StaticEnv,
): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const redirect = redirectOf(pathname);
  if (redirect !== undefined) {
    return new Response(null, {
      status: PERMANENT_REDIRECT,
      headers: { location: `${redirect}${search}` },
    });
  }
  const key = tableKey(pathname);
  const file = key === undefined ? undefined : entry(table.files, key);
  const page = key === undefined ? undefined : entry(table.pages, key);
  if (file === undefined && page === undefined) {
    return missing(table, request, env);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return plain(METHOD_NOT_ALLOWED, 'Method Not Allowed', { allow: 'GET, HEAD' });
  }
  const body = file ?? (page === undefined ? undefined : bodyOf(page, request.headers));
  return body === undefined ? noPart() : answerWith(table, body, request, env);
}
