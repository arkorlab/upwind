export const dynamic = 'force-dynamic';

export function GET(request) {
  return Response.json({ handler: request.nextUrl.pathname });
}
