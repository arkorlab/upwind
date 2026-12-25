import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import type { Miniflare } from 'miniflare';

import { functionWorker } from './function-worker.ts';
import { workerApp } from './worker-function.ts';

/**
 * Prerenders the build did not do, done by the request that asks: with Cache Components, a sequence
 * of tasks that Next.js aborts part way when they run in another order than Node.js would run them.
 *
 * Nothing a build writes shows that. The bundle is whole and the patches are in it, and the first
 * request for a new parameter is answered 500 — so the Function is run in workerd and asked for some.
 */

const ORIGIN = 'http://prerender-on-demand.test';
const REQUEST_TIMEOUT_MS = 30_000;
const HTTP_OK = 200;
/** How much of a failed answer's body a problem quotes: enough for the reason a runtime gives. */
const BODY_EXCERPT = 200;
/** Neither is in `generateStaticParams`. Two, since the first also starts the isolate. */
const PARAMETERS = ['first', 'second'];
/**
 * The page's parameter spelled as its own placeholder, which Next.js takes in minimal mode for one
 * the platform left unresolved: the page then has nothing to show, and was answered 500. It is given
 * the value escaped once more than `next start` gives it.
 */
const PLACEHOLDER = { path: '/page/%5Bid%5D', says: 'page %255Bid%255D' };
/** Each route of the fixture, and what its answer for a parameter has to hold. */
const ROUTES = [
  { path: '/page', says: 'page' },
  { path: '/api/cached', says: 'cached' },
  { path: '/api/turns', says: 'turns' },
];

async function problemsOf(runtime: Miniflare, path: string, expected: string): Promise<string[]> {
  try {
    const response = await runtime.dispatchFetch(`${ORIGIN}${path}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await response.text();
    if (response.status === HTTP_OK && body.includes(expected)) return [];
    const said = body.trim().slice(0, BODY_EXCERPT);
    return [`${path} was answered ${String(response.status)} without "${expected}": ${said}`];
  } catch (error) {
    return [`${path} was not answered: ${String(error)}`];
  }
}

export async function prerenderOnDemandHolds(
  bundle: DeploymentBundle,
  _dependencies: unknown,
  out: string,
): Promise<string[]> {
  const { Miniflare } = await import('miniflare');
  const runtime = new Miniflare({
    workers: [await functionWorker('prerender-on-demand', workerApp(bundle), out)],
  });
  try {
    const problems: string[] = [];
    // One at a time: each is about the order of its own tasks, not about another request's.
    for (const { path, says } of ROUTES) {
      for (const parameter of PARAMETERS) {
        problems.push(
          ...(await problemsOf(runtime, `${path}/${parameter}`, `${says} ${parameter}`)),
        );
      }
    }
    problems.push(...(await problemsOf(runtime, PLACEHOLDER.path, PLACEHOLDER.says)));
    return problems;
  } finally {
    await runtime.dispose();
  }
}
