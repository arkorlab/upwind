/**
 * The site's analytics in the browser: PostHog, started once per document, for visitors this site
 * may measure, and `track()` for the rest of the code to capture with.
 *
 * `startAnalytics()` runs from `instrumentation-client.ts`, before the page hydrates, and does what
 * is cheap there: it reads the browser's time zone, and asks `/wind` what the host knows of the
 * visitor's country (`region.ts`). Only a visitor both of them clear has PostHog started, and only
 * then is anything sent to PostHog or stored. A visitor the time zone clears downloads `posthog-js`
 * — a chunk of its own, from this site, imported here and nowhere else — while `/wind` is asked,
 * rather than after: the SDK starts the sooner, and fewer readers have followed a link off the page
 * they landed on before it reads that page's URL and campaign. Loading it starts nothing — PostHog
 * starts at `init`, which a visitor the host's answer excludes never reaches. A visitor the time
 * zone excludes costs nothing, one the country excludes a request and a download from this site,
 * and `track()` is a no-op for them.
 *
 * What PostHog's documentation asks of an integration, and where it is done:
 *
 * - **One `init`, as early as possible** (`/docs/libraries/js/config`), so the first pageview carries
 *   the referrer and the campaign parameters of the URL the visitor landed on. Here that is as soon
 *   as the host has answered, with the SDK downloaded meanwhile: a reader who has already followed
 *   a link inside the site by then is first seen on the page they went to. The SDK is a singleton
 *   and `start()` runs once.
 * - **A reverse proxy** (`/docs/advanced/proxy`): `api_host` is this site's `/wind`, which the relay
 *   forwards, so a blocker that refuses PostHog's hosts by name lets these through. `ui_host` is
 *   PostHog's own, for the toolbar and links to a recording.
 * - **One identity, never split** (`/docs/product-analytics/identity-resolution`): this site has no
 *   sign-in, so a visitor stays the anonymous ID the SDK gave them, kept in the first-party cookie
 *   that `www.stayingupwind.com` and its sibling hosts share (`localStorage+cookie`,
 *   `cross_subdomain_cookie`). Nothing here calls `identify`, `alias` or `reset`, and no event names
 *   a `distinct_id` of its own — the three ways an integration splits one visitor in two, or
 *   pools many into one. Person profiles stay `identified_only`: anonymous events, which are the
 *   cheaper kind and are what web analytics, funnels and paths run on.
 * - **Events captured before the SDK is ready are not lost**, and do not overtake its first
 *   pageview: `track()` queues them, with the page each happened on, and the queue is sent once
 *   the pageview has been.
 * - **Internal traffic is marked** (`/docs/product-analytics/best-practices`, "Filter out internal
 *   users"): a visitor on any host but the site's own is an internal or test user.
 */

import type { CaptureOptions, CaptureResult, PostHog, PostHogConfig } from 'posthog-js';

import {
  ANALYTICS_ENABLED,
  POSTHOG_DEFAULTS,
  POSTHOG_HOSTS,
  POSTHOG_TOKEN,
  REGION_CHECK_PATH,
  RELAY_PATH,
  TEST_HOSTNAME,
} from './config.ts';
import { siteContext } from './context.ts';
import type { AnalyticsEventName, AnalyticsEvents } from './events.ts';
import { classifyOutbound, placementOf } from './links.ts';
import { timeZoneExcluded, verdictAllows } from './region.ts';

interface Pending {
  readonly name: AnalyticsEventName;
  readonly properties: object;
  readonly options: CaptureOptions | undefined;
  /** Where the event happened, which by the time it is sent may not be where the reader is. */
  readonly page: PageProperties;
}

/**
 * The URL properties the SDK gives an event, as they were when it happened. The SDK reads them from
 * the address bar when it captures, so an event that waited in the queue across a client-side
 * navigation would otherwise be put on the page the reader went to. Properties a capture is given
 * win over the ones the SDK reads, and `withSiteContext` reads its area and page from these.
 */
export interface PageProperties {
  readonly $current_url: string;
  readonly $host: string;
  readonly $pathname: string;
}

/** The page the reader is on now, to hand to a `track()` that will be called later (`track`). */
export function currentPage(): PageProperties {
  return {
    // Without the fragment, as the SDK's own are (`disable_capture_url_hashes`).
    $current_url: `${location.origin}${location.pathname}${location.search}`,
    $host: location.host,
    $pathname: location.pathname,
  };
}

/**
 * - `idle`: not started.
 * - `deciding`: asking whether this visitor may be measured; `track()` queues.
 * - `starting`: PostHog is starting and its first pageview has not gone; `track()` queues.
 * - `on`: `track()` captures.
 * - `off`: not measured — no token, an excluded region, or the question could not be answered.
 */
type Status = 'idle' | 'deciding' | 'starting' | 'on' | 'off';

let status: Status = 'idle';
let client: PostHog | undefined;
const queue: Pending[] = [];

/** More than a reader could do before the SDK starts; a bound, should something loop. */
const QUEUE_LIMIT = 100;

/** For a capture the page may unload right after: sent at once, by a request that outlives it. */
const UNLOADING: CaptureOptions = { transport: 'sendBeacon', send_instantly: true };

/**
 * Capture one of the site's own events (`events.ts`). Safe to call from anywhere in the browser, at
 * any time: before PostHog has started it waits for it, and for a visitor who is not measured it
 * does nothing.
 *
 * `page` is where the action happened, for one whose outcome arrives later — a copy, once the
 * clipboard has answered — and the reader may have moved on by then. Take it with `currentPage()`
 * when the action starts. Left out, the event is put on the page the reader is on now.
 */
export function track<Name extends AnalyticsEventName>(
  name: Name,
  properties: AnalyticsEvents[Name],
  options?: CaptureOptions,
  page?: PageProperties,
): void {
  if (status === 'off') {
    return;
  }
  if (status === 'on' && client !== undefined) {
    client.capture(name, page === undefined ? properties : { ...properties, ...page }, options);
    return;
  }
  if (queue.length < QUEUE_LIMIT) {
    queue.push({ name, properties, options, page: page ?? currentPage() });
  }
}

/** Start measuring this document, if this visitor may be measured. Runs once; later calls do nothing. */
export function startAnalytics(): void {
  if (status !== 'idle') {
    return;
  }
  if (!ANALYTICS_ENABLED || timeZoneExcluded(browserTimeZone())) {
    stop();
    return;
  }
  status = 'deciding';
  addEventListener('click', onLinkClick, { capture: true });
  addEventListener('auxclick', onLinkClick, { capture: true });
  addEventListener('copy', onCopy, { capture: true });
  // Downloaded alongside the host's answer rather than after it, and started only on a yes.
  const library = import('posthog-js');
  // Awaited only on a yes, where a library that would not load is a no like any other failure; on a
  // no, its failure is nobody's to report.
  library.catch(() => undefined);
  measurable()
    .then(async (allowed) => {
      if (allowed) {
        await start(library);
      } else {
        stop();
      }
    })
    .catch(() => {
      // No answer is not a yes; nor is a library that would not load.
      stop();
    });
}

function stop(): void {
  status = 'off';
  queue.length = 0;
  removeEventListener('click', onLinkClick, { capture: true });
  removeEventListener('auxclick', onLinkClick, { capture: true });
  removeEventListener('copy', onCopy, { capture: true });
}

function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/**
 * The host's answer (`app/wind/route.ts`), which the time zone has already let through. A country
 * the host does not know is a no, as no answer at all is: this site has not asked for consent, so
 * it measures a visitor only where it knows it may. Except under `upwind dev` (`verdictAllows`).
 */
async function measurable(): Promise<boolean> {
  const response = await fetch(REGION_CHECK_PATH, {
    cache: 'no-store',
    credentials: 'omit',
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    return false;
  }
  const body: unknown = await response.json();
  const verdict: unknown =
    typeof body === 'object' && body !== null && 'verdict' in body ? body.verdict : undefined;
  return (verdict === 'measure' || verdict === 'unknown') && verdictAllows(verdict);
}

const CONFIG: Partial<PostHogConfig> = {
  api_host: RELAY_PATH,
  // Defined whenever this runs: without hosts, `ANALYTICS_ENABLED` is false and nothing starts.
  ui_host: POSTHOG_HOSTS?.ui ?? null,
  defaults: POSTHOG_DEFAULTS,
  // No sign-in: every visitor is anonymous, and stays a profile-less, anonymous-event visitor.
  person_profiles: 'identified_only',
  // Clicks, form changes and rage clicks, plus what a reader copies by hand — on this site, commands
  // and configuration out of the documentation.
  autocapture: { capture_copied_text: true },
  // Set here rather than left to the project's settings, so that what this site captures is what
  // this file says (`/docs/libraries/js/config`, "Explicit values you pass to init win").
  capture_heatmaps: true,
  capture_dead_clicks: true,
  capture_exceptions: true,
  capture_performance: { web_vitals: true, network_timing: true },
  internal_or_test_user_hostname: TEST_HOSTNAME,
  before_send: withSiteContext,
};

async function start(library: Promise<typeof import('posthog-js')>): Promise<void> {
  const { default: posthog } = await library;
  status = 'starting';
  posthog.init(POSTHOG_TOKEN, CONFIG);
  client = posthog;

  // The SDK captures its first pageview a moment after `init`, after `loaded` has run — or, in a
  // tab opened in the background, once the tab is first shown. What this site queued meanwhile goes
  // after it, so that a funnel that starts at the pageview sees it. A pageview the SDK never sends —
  // a user agent it takes for a bot, which drops everything — leaves the queue unsent with it.
  let unsubscribe: (() => void) | undefined;
  const release = (): void => {
    if (status !== 'starting') {
      return;
    }
    unsubscribe?.();
    status = 'on';
    for (const pending of queue.splice(0)) {
      posthog.capture(pending.name, { ...pending.properties, ...pending.page }, pending.options);
    }
  };
  unsubscribe = posthog.on('eventCaptured', (captured: CaptureResult) => {
    if (captured.event === '$pageview') {
      // Not from inside the SDK's own capture.
      setTimeout(release, 0);
    }
  });
}

/** `before_send`: the page's area, language and documentation page, on every event (`context.ts`). */
function withSiteContext(event: CaptureResult | null): CaptureResult | null {
  if (event === null) {
    return null;
  }
  // The URL the event was captured on — for a `$pageleave` on a client-side navigation, the page
  // being left — rather than the one in the address bar now.
  const captured = event.properties['$current_url'];
  let pathname = location.pathname;
  if (typeof captured === 'string') {
    try {
      pathname = new URL(captured, location.href).pathname;
    } catch {
      // The address bar's, then.
    }
  }
  return { ...event, properties: { ...event.properties, ...siteContext(pathname) } };
}

/**
 * Every followed link, on the whole site, from one listener (`links.ts`): which region of the page
 * it was in, and — for one that leaves the site — where it goes. A middle click counts; a click
 * with a button that opens a menu does not.
 *
 * Captured as the click happens, before the browser leaves, and sent with a beacon when the page
 * may be unloading. Not for a link inside `data-track-ignore`, whose own control captures something
 * more specific (a search result).
 */
function onLinkClick(event: MouseEvent): void {
  if (event.button !== (event.type === 'auxclick' ? 1 : 0)) {
    return;
  }
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const anchor = target.closest('a[href]');
  if (!(anchor instanceof HTMLAnchorElement) || anchor.closest('[data-track-ignore]') !== null) {
    return;
  }
  let url: URL;
  try {
    url = new URL(anchor.href);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return;
  }
  const isNewTab =
    event.type === 'auxclick' ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    anchor.target === '_blank';
  const placement = placementOf(anchor);
  const options = isNewTab ? undefined : UNLOADING;

  if (url.origin !== location.origin) {
    const { target: linkTarget, packageName } = classifyOutbound(url);
    track(
      'site:outbound_link_click',
      {
        link_target: linkTarget,
        link_placement: placement,
        destination_url: url.href,
        destination_host: url.host,
        ...(packageName === undefined ? {} : { package_name: packageName }),
        is_new_tab: isNewTab,
      },
      options,
    );
    return;
  }
  const hash = url.hash.slice(1);
  track(
    'site:internal_link_click',
    {
      link_placement: placement,
      destination_path: url.pathname,
      ...(hash === '' ? {} : { destination_hash: hash }),
      is_same_page: hash !== '' && url.pathname === location.pathname,
      is_new_tab: isNewTab,
    },
    options,
  );
}

/**
 * A copy out of an element marked `data-track-copy`: the landing page's `pnpm create upwind`, which
 * has no button and is copied by selecting it. Read from where the selection starts, which is the
 * part of the page the reader copied from whatever has focus.
 */
function onCopy(): void {
  const node = document.getSelection()?.anchorNode;
  const element = node instanceof Element ? node : node?.parentElement;
  const marked = element?.closest('[data-track-copy]');
  if (marked?.getAttribute('data-track-copy') === 'create_command') {
    track('landing:create_command_copy', { command: (marked.textContent ?? '').trim() });
  }
}
