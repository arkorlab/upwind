import { order, releaseOf } from './releases.ts';

/** The first release whose `use cache` wrapper revalidates a stale entry apart from the response. */
const DETACHED_RELEASE = '16.4.0';

/**
 * Whether a Next.js version's `use cache` wrapper takes a stale entry a handler answers with as one
 * to serve at once and compute again behind the response, so that a handler may keep serving one
 * past its `revalidate` until its `expire`, as the remote handler of a deployment on Vercel does.
 *
 * From 16.4.0 it does: the revalidation is work of its own, begun once a key in an isolate
 * (`backgroundRevalidations`) and handed to the request's pending writes, and a consumer that keeps
 * what it computes in a server cache — a prerender, an enclosing `use cache` — computes the entry
 * again in front instead (`willConsumerServerCache`). Before it, 16.2 computes the entry again in
 * front of the stale answer, and 16.3 revalidates every stale read of a key on its own and lets an
 * enclosing cache inherit the stale entry's `revalidate`.
 *
 * A canary numbered 16.4.0 is not taken for the release, since which of them has the change is not
 * known here; a later one is. A version that cannot be read is taken for a later one, as
 * `rendersWholeForCrawlers` takes one.
 */
export function revalidatesStaleUseCacheBehind(version: string): boolean {
  const asked = releaseOf(version);
  const detached = releaseOf(DETACHED_RELEASE);
  if (asked === undefined || detached === undefined) {
    return true;
  }
  const ordered = order(asked, detached);
  return ordered > 0 || (ordered === 0 && asked.canary === undefined);
}
