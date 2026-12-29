import { NextResponse } from 'next/server';

export const config = { matcher: ['/((?!_next/).*)'] };

/** What a path of `/open` leads to: a page or a file under `/kept`, which a redirect claims. */
const OPEN = /^\/open(?<rest>\/.*)?$/u;

export function proxy(request) {
  const url = request.nextUrl.clone();
  const { pathname, locale } = url;
  if (pathname.startsWith('/old')) {
    // The redirect of `next.config` for this path is answered first.
    return new Response('the proxy answered', { status: 418 });
  }
  const opened = OPEN.exec(pathname);
  if (opened !== null) {
    url.pathname = `/kept${opened.groups?.rest ?? ''}`;
  }
  const headers = new Headers(request.headers);
  headers.set('x-from-proxy', locale === '' ? 'yes' : locale);
  const response =
    opened === null
      ? NextResponse.next({ request: { headers } })
      : NextResponse.rewrite(url, { request: { headers } });
  response.headers.set('x-parity-proxy', opened === null ? 'ran' : 'rewrote');
  // Sets nothing: Next.js's router passes on a header that holds something.
  response.headers.set('x-parity-every', '');
  response.cookies.set('seen', '1');
  return response;
}
