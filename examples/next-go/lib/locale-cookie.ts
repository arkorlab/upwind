import type { NextRequest, NextResponse } from 'next/server';

import { localeCookie, type Locale } from './locale.ts';

export function rememberLocale(response: NextResponse, request: NextRequest, locale: Locale): void {
  response.cookies.set(localeCookie, locale, {
    httpOnly: true,
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
    path: '/',
    maxAge: 365 * 24 * 60 * 60,
  });
}
