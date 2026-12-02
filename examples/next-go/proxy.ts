import { NextResponse, type NextRequest } from 'next/server.js';

import { rememberLocale } from './lib/locale-cookie.ts';
import { localeCookie, preferredLocale } from './lib/locale.ts';

// The English home page and the Japanese permalink are both prerendered.
// Wake the proxy on the home page only if the request might need a redirect.
export const config = {
  matcher: [
    '/en',
    { source: '/', has: [{ type: 'cookie', key: 'locale', value: 'ja' }] },
    {
      source: '/',
      has: [{ type: 'header', key: 'accept-language', value: '.*[jJ][aA].*' }],
      missing: [{ type: 'cookie', key: 'locale', value: 'en' }],
    },
  ],
};

export function proxy(request: NextRequest): NextResponse {
  if (request.method !== 'GET' && request.method !== 'HEAD') return NextResponse.next();

  const url = request.nextUrl.clone();
  if (url.pathname === '/en' || url.pathname === '/en/') {
    url.pathname = '/';
    const response = NextResponse.redirect(url, 308);
    response.headers.set('Cache-Control', 'private, no-store');
    // Next strips its router headers before Proxy. The browser's Accept and
    // prefetch headers distinguish opening a document from a speculative fetch.
    const documentNavigation =
      request.method === 'GET' &&
      request.headers.get('accept')?.toLowerCase().includes('text/html') &&
      !['sec-purpose', 'purpose', 'x-moz'].some((name) =>
        request.headers.get(name)?.toLowerCase().includes('prefetch'),
      );
    if (documentNavigation) {
      rememberLocale(response, request, 'en');
    }
    return response;
  }

  const locale = preferredLocale(
    request.cookies.get(localeCookie)?.value,
    request.headers.get('accept-language'),
  );
  if (locale === 'en') return NextResponse.next();

  url.pathname = '/ja';
  const response = NextResponse.redirect(url, 307);
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.append('Vary', 'Cookie, Accept-Language');
  return response;
}
