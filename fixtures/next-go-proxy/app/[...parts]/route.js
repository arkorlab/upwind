export const dynamic = 'force-dynamic';

async function respond(request, context) {
  return Response.json({
    parts: (await context.params).parts,
    body: await request.text(),
    proxyBody: request.headers.get('x-from-go'),
    rewritten: new URL(request.url).searchParams.get('rewritten'),
  });
}

export { respond as GET, respond as POST };
