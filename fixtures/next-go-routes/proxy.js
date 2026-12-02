import { NextResponse } from 'next/server';

export function proxy(request) {
  if (request.nextUrl.pathname === '/coded-rewrite') {
    const url = request.nextUrl.clone();
    url.pathname = '/api/encoded';
    return NextResponse.rewrite(url, { status: 201 });
  }
  const headers = new Headers(request.headers);
  headers.set('x-go-proxy', `${headers.get('x-go-proxy') ?? ''}visited`);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ['/alias/:path*', '/api/items/:path*', '/coded-rewrite'] };
