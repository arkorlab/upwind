import { order, releaseOf } from './releases.ts';

/** The first release that streams a partially prerendered page to Googlebot. */
const STREAMED_RELEASE = '16.3.0';

/**
 * Whether a Next.js version renders a partially prerendered page whole, its metadata first, for
 * every crawler it knows: Googlebot, and the agents of its own list of HTML-limited bots, whatever
 * list the application names.
 *
 * 16.2 does (`botType && isRoutePPREnabled`, `build/templates/app-page.ts`). From 16.3 a page is
 * rendered whole for an agent the list names alone, the application's where it names one
 * (`shouldForceDynamicPPRRender`, `app-page-runtime.ts`), and any other crawler is streamed to.
 *
 * A prerelease is judged by the release it is numbered as, as the deployment's manifest judges one
 * (`crawlersStreamed`), by which the edge passes such a crawler on. A version that cannot be read
 * is taken for a later one.
 */
export function rendersWholeForCrawlers(version: string): boolean {
  const asked = releaseOf(version);
  const streamed = releaseOf(STREAMED_RELEASE);
  return asked !== undefined && streamed !== undefined && order(asked, streamed) < 0;
}
