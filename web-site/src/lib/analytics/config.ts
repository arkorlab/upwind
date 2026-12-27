/**
 * Where this site's analytics go, and the paths it serves them through.
 *
 * Both values come from the build's environment, under the names PostHog's own Next.js guide uses:
 *
 * - `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`: the project's `phc_…` token. It is public by design — it can
 *   only send events — and Next.js writes it into the browser code. **Unset, the site measures
 *   nothing**: no library is loaded and no request is made, which is what a local checkout, a fork
 *   and CI get.
 * - `NEXT_PUBLIC_POSTHOG_HOST`: the project's ingestion host, `https://us.i.posthog.com` (the default)
 *   or `https://eu.i.posthog.com`. The browser never calls it: it is where the relay forwards to.
 *
 * Both are read as whole `process.env.NEXT_PUBLIC_…` expressions, which is the only spelling Next.js
 * replaces with the value at build time — in browser code and in the relay's route alike.
 */
export const POSTHOG_TOKEN: string = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN ?? '';

const CONFIGURED_HOST: string = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? '';

const DEFAULT_HOST = 'https://us.i.posthog.com';

/** A hostname that names this machine, where plain HTTP never crosses a network. */
function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]'
  );
}

export interface PostHogHosts {
  readonly api: string;
  readonly assets: string;
  readonly ui: string;
}

/**
 * PostHog Cloud's hosts for a region, from its ingestion host: events and flags go to
 * `<region>.i.posthog.com`, the SDK's own scripts and remote config come from
 * `<region>-assets.i.posthog.com`, and the app — the toolbar, links to a recording — is
 * `<region>.posthog.com` (`/docs/advanced/proxy/proxy-reference`). A host that is not PostHog
 * Cloud's is a self-hosted instance, which answers all three itself.
 *
 * `undefined` for a host the relay may not send visitors' events to, which turns analytics off
 * rather than sending them somewhere else: one that is not a URL, or one reached in plain text over
 * a network. `http:` is for a PostHog on this machine only (`isLoopbackHostname`).
 */
function hostsOf(configured: string): PostHogHosts | undefined {
  let url: URL;
  try {
    url = new URL(configured === '' ? DEFAULT_HOST : configured);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && isLoopbackHostname(url.hostname))
  ) {
    return undefined;
  }
  const cloud = /^([a-z]+)\.i\.posthog\.com$/u.exec(url.hostname)?.[1];
  if (cloud === undefined) {
    return { api: url.origin, assets: url.origin, ui: url.origin };
  }
  return {
    api: `https://${cloud}.i.posthog.com`,
    assets: `https://${cloud}-assets.i.posthog.com`,
    ui: `https://${cloud}.posthog.com`,
  };
}

export const POSTHOG_HOSTS: PostHogHosts | undefined = hostsOf(CONFIGURED_HOST);

/**
 * Whether this build measures at all: a token, and a host it may send to. When it does not, the
 * browser loads nothing and the relay forwards nothing (`app/wind/[...path]/route.ts`).
 */
export const ANALYTICS_ENABLED: boolean = POSTHOG_TOKEN !== '' && POSTHOG_HOSTS !== undefined;

/**
 * The path the browser sends everything to: this site's own origin, so a blocker that refuses
 * PostHog's hosts by name has nothing to refuse (`/docs/advanced/proxy`). `app/wind/[...path]`
 * forwards it.
 *
 * Not `/analytics`, `/posthog`, `/ph` or `/ingest`, which blockers list by name — the site's own
 * word instead. The proxy's matcher leaves it alone (`middleware.ts`): a locale prefix on
 * `/wind/e/` would be a path PostHog does not answer.
 */
export const RELAY_PATH = '/wind';

/**
 * `GET /wind` answers whether this visitor may be measured (`app/wind/route.ts`). It is the bare
 * relay path because no PostHog request is ever made to it: every one of those has a path after it.
 */
export const REGION_CHECK_PATH = RELAY_PATH;

/**
 * The `posthog-js` behaviour this site was written against: the SDK's defaults as of this date,
 * pinned rather than `'latest'`, so that an SDK upgrade cannot change what is captured without a
 * change here (`PostHogConfig.defaults`). From this snapshot: pageviews on every history change,
 * URL fragments left out of captured URLs, `localhost` marked as a test user, and the shared
 * cookie trusted over a stale `localStorage`.
 */
export const POSTHOG_DEFAULTS = '2026-08-30';

/**
 * Every host but the site's own. A visitor on one of them — `localhost`, a Vercel preview, a
 * deployment's own address — is marked as an internal or test user when the SDK starts
 * (`internal_or_test_user_hostname`, which `posthog-js` tests against `location.hostname`), and
 * every insight's "Filter out internal and test users" leaves them out.
 *
 * The site's own are `upwind.surf` and `stayingupwind.com`, the domain it had before, each with and
 * without `www`. Only the first is what the site calls itself (`SITE_URL` in `lib/site.ts`); the
 * rest are here because a reader who still arrives by one of them is a reader, and marking them
 * internal would take them out of every insight for as long as those names answer.
 * `scripts/analytics-config.test.mjs` holds this to each name, and to hosts that only look like one.
 */
export const TEST_HOSTNAME = /^(?!(?:www\.)?(?:upwind\.surf|stayingupwind\.com)$)/u;
