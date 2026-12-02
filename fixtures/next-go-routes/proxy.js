import { NextResponse } from 'next/server';

export function proxy(request) {
  const headers = new Headers(request.headers);
  headers.set('x-go-proxy', `${headers.get('x-go-proxy') ?? ''}visited`);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ['/alias/:path*', '/api/items/:path*'] };
