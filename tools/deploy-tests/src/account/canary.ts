import { type Ask, json, resultOf } from './cloudflare.ts';
import type { Ledger } from './ledger.ts';
import { hostOf, routeOf } from './names.ts';
import { deleteBucket, Emptying, type Place, takeDown } from './teardown.ts';

/**
 * One tiny application, made and deleted before a run: whether the token may write what a deployment
 * writes, whether the domain reaches a Worker, and whether the zone leaves an answer alone.
 *
 * Reading the account says none of that — a token that may only read passes every read — and
 * finding it out from the suite means building Next.js first, for a run whose every deployment
 * fails for the same reason. So each kind of thing a deployment makes is made once here.
 */

/** What the canary answers with: what a zone's features rewrite in a page, one of each. */
export const PAGE =
  '<!doctype html><html><head><title>dt</title><script src="/a.js"></script></head>' +
  '<body><a href="mailto:dt@example.com">dt@example.com</a></body></html>';

const MODULE = `export default { fetch() { return new Response(${JSON.stringify(PAGE)}, { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } }); } };`;
const COMPATIBILITY_DATE = '2026-12-01';
const ASK_MS = 10_000;
const POLL_MS = 3000;
/** How long the route and its certificate may take to be there. */
const WAIT_MS = 180_000;
const OK = 200;

export interface CanaryOptions {
  readonly ask: Ask;
  readonly place: Place;
  readonly ledger: Ledger;
  readonly domain: string;
  readonly fetch: typeof fetch;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly now: () => number;
}

/** The page as the domain answers it, once it does; why it never did, where it did not. */
async function served(options: CanaryOptions, url: string): Promise<string> {
  const until = options.now() + WAIT_MS;
  let last = 'no answer';
  while (options.now() < until) {
    try {
      const response = await options.fetch(url, {
        // A browser names itself, and so does every request the suites make but a few: those are
        // what a zone that checks browsers refuses.
        headers: { 'user-agent': '' },
        redirect: 'manual',
        signal: AbortSignal.timeout(ASK_MS),
      });
      const text = await response.text();
      if (response.status === OK) {
        return text;
      }
      last = `status ${String(response.status)}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await options.wait(POLL_MS);
  }
  throw new Error(
    `a Worker with a route below DEPLOY_TESTS_DOMAIN did not answer (${last}): the zone needs a proxied wildcard DNS record, and no feature that stops a request before a Worker`,
  );
}

/** Make the canary, ask it, and delete it. */
export async function runCanary(options: CanaryOptions): Promise<void> {
  const { ask, place, ledger, domain } = options;
  const made = ledger.claim(options.now());
  const { name } = made;
  const emptying = new Emptying(ask, place);
  let failure: Error | undefined;
  try {
    const form = new FormData();
    form.set(
      'metadata',
      new Blob(
        [
          JSON.stringify({
            main_module: 'index.mjs',
            compatibility_date: COMPATIBILITY_DATE,
            bindings: [],
          }),
        ],
        { type: 'application/json' },
      ),
    );
    form.set(
      'index.mjs',
      new Blob([MODULE], { type: 'application/javascript+module' }),
      'index.mjs',
    );
    made.scripts.add(name);
    await resultOf(ask, 'PUT', `${place.account}/workers/scripts/${name}`, { body: form });
    const title = `${name}-vinext-kv-cache`;
    made.asked.kv.add(title);
    const { id } = await resultOf<{ readonly id: string }>(
      ask,
      'POST',
      `${place.account}/storage/kv/namespaces`,
      json({ title }),
    );
    made.kv.set(id, title);
    made.asked.kv.delete(title);
    const bucket = `${name}-cache`;
    made.buckets.add(bucket);
    await resultOf(ask, 'POST', `${place.account}/r2/buckets`, json({ name: bucket }));
    // Nothing is in it, so it goes at once.
    if (await deleteBucket(ask, place, bucket)) {
      made.buckets.delete(bucket);
    }
    const pattern = routeOf(name, domain);
    made.asked.route = pattern;
    const route = await resultOf<{ readonly id: string }>(
      ask,
      'POST',
      `${place.zone}/workers/routes`,
      json({ pattern, script: name }),
    );
    made.route = route.id;
    made.asked.route = undefined;
    if ((await served(options, `https://${hostOf(name, domain)}/`)) !== PAGE) {
      throw new Error(
        'the zone rewrites the HTML of a page: turn that off for hosts that begin with `dt-` (Web Analytics, Email Obfuscation, Rocket Loader and the like), or suites fail on what it adds',
      );
    }
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
  }
  const problems = await takeDown(ask, place, made, emptying);
  if (failure !== undefined) {
    throw failure;
  }
  if (problems.length > 0) {
    throw new Error(`the token cannot delete what it made: ${problems.join('; ')}`);
  }
}
