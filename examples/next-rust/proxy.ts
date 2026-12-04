import { NextResponse, type NextRequest } from 'next/server.js';

import { rememberLocale } from './lib/locale-cookie.ts';
import { localeCookie, preferredLocale } from './lib/locale.ts';

export const config = { matcher: ['/', '/en'] };

export function proxy(request: NextRequest): NextResponse {
  if (request.method !== 'GET' && request.method !== 'HEAD') return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (pathname === '/en' || pathname === '/en/') {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    const response = NextResponse.redirect(url, 308);
    response.headers.set('Cache-Control', 'private, no-store');
    const documentNavigation =
      request.method === 'GET' &&
      request.headers.get('accept')?.toLowerCase().includes('text/html') &&
      !['sec-purpose', 'purpose', 'x-moz'].some((name) =>
        request.headers.get(name)?.toLowerCase().includes('prefetch'),
      );
    if (documentNavigation) {
      const secure =
        request.nextUrl.protocol === 'https:' ||
        request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() === 'https';
      rememberLocale(response, 'en', secure);
    }
    return response;
  }
  if (pathname !== '/') return NextResponse.next();

  const locale = preferredLocale(
    request.cookies.get(localeCookie)?.value,
    request.headers.get('accept-language'),
  );
  if (locale === 'ja') {
    const url = request.nextUrl.clone();
    url.pathname = '/ja';
    const response = NextResponse.redirect(url, 307);
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('Vary', 'Cookie, Accept-Language');
    return response;
  }

  const response = NextResponse.next();
  // A cache must check the next visitor's preference before reusing this English page.
  response.headers.set('Cache-Control', 'no-cache');
  return response;
}
