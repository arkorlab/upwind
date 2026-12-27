// workerd's own fetch knows `no-store` and `no-cache` alone; Next.js documents `force-cache`.
export async function GET(request: Request) {
  const response = await fetch(new URL('/data', request.url), { cache: 'force-cache' });
  return new Response(await response.text());
}
