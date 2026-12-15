import { startAnalytics } from '@/lib/analytics/client.ts';

/**
 * Runs once per document, after the HTML has loaded and before React hydrates it (Next.js,
 * "instrumentation-client.js") — the earliest a client-side analytics library can start, which is
 * where PostHog's Next.js guide starts it.
 *
 * What runs here is only what is cheap: a time zone read and one request. PostHog itself is
 * imported after that request answers, and only for a visitor this site may measure
 * (`lib/analytics/client.ts`), so it is never in the way of hydration.
 */
startAnalytics();
