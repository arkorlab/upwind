import { NextResponse } from 'next/server';

// Allowed in Next.js on Node.js; workerd refuses a timer outside a request.
await new Promise((resolve) => setTimeout(resolve, 1));

export function proxy() {
  return NextResponse.next();
}
