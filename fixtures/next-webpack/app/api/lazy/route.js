export async function GET(request) {
  const { greet } = await import('../../../lib/greet.js');
  return new Response(greet(request.headers.get('x-visitor')));
}
