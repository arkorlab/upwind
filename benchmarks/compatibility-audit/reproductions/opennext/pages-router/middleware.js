import { NextResponse } from 'next/server';

export const middleware = () => NextResponse.json({ middleware: true });

export const config = {
  matcher: [{ source: '/', has: [{ type: 'header', key: 'x-only-with-this-header' }] }],
};
