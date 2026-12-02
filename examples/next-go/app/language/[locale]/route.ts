import { NextResponse, type NextRequest } from 'next/server';

import { isLocale } from '../../../lib/locale';
import { rememberLocale } from '../../../lib/locale-cookie';

export async function POST(request: NextRequest, context: RouteContext<'/language/[locale]'>) {
  const { locale } = await context.params;
  if (!isLocale(locale)) return new Response(null, { status: 404 });

  const destination = locale === 'ja' ? '/ja' : '/';
  // With JavaScript disabled the form action has no query; a same-origin form
  // submission still sends the document URL as its referrer.
  const referrer = URL.parse(request.headers.get('referer') ?? '');
  const fromSameOrigin =
    referrer !== null &&
    (referrer.origin === request.nextUrl.origin ||
      (request.headers.get('sec-fetch-site') === 'same-origin' &&
        referrer.origin === request.headers.get('origin')));
  const search = request.nextUrl.search || (fromSameOrigin ? referrer.search : '');
  const response = new NextResponse(null, {
    status: 303,
    headers: {
      Location: destination + search,
      'Cache-Control': 'private, no-store',
    },
  });
  rememberLocale(response, request, locale);
  return response;
}
