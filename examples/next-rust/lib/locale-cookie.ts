import type { NextResponse } from 'next/server';

import { localeCookie, type Locale } from './locale.ts';

export function rememberLocale(response: NextResponse, locale: Locale, secure: boolean): void {
  response.cookies.set(localeCookie, locale, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: 365 * 24 * 60 * 60,
  });
}
