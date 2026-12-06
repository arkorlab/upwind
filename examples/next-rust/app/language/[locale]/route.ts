import { NextResponse, type NextRequest } from 'next/server.js';

import { rememberLocale } from '../../../lib/locale-cookie.ts';
import { isLocale } from '../../../lib/locale.ts';

function formOrigin(request: NextRequest): string | null {
  const origin = request.headers.get('origin');
  const parsed = URL.parse(origin ?? '');
  if (!parsed || parsed.origin !== origin || !['http:', 'https:'].includes(parsed.protocol))
    return null;
  // The browser knows the public origin even behind a reverse proxy.
  const site = request.headers.get('sec-fetch-site');
  if (site !== null) return site === 'same-origin' ? origin : null;
  // Browsers on plain HTTP may omit Fetch Metadata. Compare the complete
  // origin, using Host in case next start normalized the listening hostname.
  const host = request.headers.get('host') ?? request.nextUrl.host;
  return origin === `${request.nextUrl.protocol}//${host}` ? origin : null;
}

export async function POST(request: NextRequest, context: RouteContext<'/language/[locale]'>) {
  const { locale } = await context.params;
  if (!isLocale(locale)) return new Response(null, { status: 404 });
  const origin = formOrigin(request);
  if (!origin) {
    return new Response(null, { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const destination = locale === 'ja' ? '/ja' : '/';
  // With JavaScript disabled the form action has no query; a same-origin form
  // submission still sends the document URL as its referrer.
  const referrer = URL.parse(request.headers.get('referer') ?? '');
  const search = request.nextUrl.search || (referrer?.origin === origin ? referrer.search : '');
  const response = new NextResponse(null, {
    status: 303,
    headers: {
      Location: destination + search,
      'Cache-Control': 'private, no-store',
    },
  });
  rememberLocale(response, locale, origin.startsWith('https://'));
  return response;
}
