// Asked for nothing of a request, so answered at build.
export const dynamic = 'force-static';

export function GET() {
  return Response.json({ made: 'at build' });
}
