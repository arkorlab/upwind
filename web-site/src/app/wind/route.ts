import { verdictForCountry, visitorCountry } from '@/lib/analytics/region.ts';

/**
 * `GET /wind`: may this visitor be measured? `{ "verdict": "measure" | "exclude" | "unknown" }`,
 * from the country the host observed for this very request (`lib/analytics/region.ts`).
 *
 * The browser asks before it loads anything of PostHog's (`lib/analytics/client.ts`). It is the one
 * thing about a visitor the pages cannot say: they are prerendered and shared, and the country is
 * this request's alone. Hence a Function of its own rather than a cookie the proxy writes on a page,
 * which would make every page one visitor's (`middleware.ts`, `rememberLocale`).
 *
 * `unknown` is a host that named no country — `upwind dev`, a host that is neither Arkor nor Vercel
 * — which the browser takes as a no, except under `upwind dev` (`verdictAllows`).
 */

export const dynamic = 'force-dynamic';

export function GET(request: Request): Response {
  return Response.json(
    { verdict: verdictForCountry(visitorCountry(request.headers)) },
    {
      headers: {
        // One visitor's answer, from one connection: no cache, shared or the browser's, may keep it.
        'cache-control': 'private, no-store',
      },
    },
  );
}
