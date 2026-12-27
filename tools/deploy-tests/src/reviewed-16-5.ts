/**
 * The readings of Next.js 16.5.0 to 16.5.3 (`REVIEWED.md`): those of 16.4.5 read again, and
 * those 16.5 adds. One record holds the first two, since 16.5.1 changes no suite read here and none of
 * what Next.js serves but its native Go routes. 16.5.2, the security release of 2026-12-15, holds it
 * for the suites it leaves byte for byte, not for the two it rewrites, and adds the one of images whose
 * EXIF leads back to itself (`readingsAt1652`). 16.5.3 changes neither a suite read here nor what
 * Next.js serves. At 16.5.3 we also read the previously missed reserved error route gate.
 *
 * Read from both targets: at 16.5.2 over the whole manifest under Node.js 24 (runs 49805473284 and
 * 49792639553), and over the suites it adds or changes under 26 (49805483333 and 49805490860); at
 * 16.5.1 over the whole manifest under 24 (48827780527 and 48827785317) and 26 (48840616511 and
 * 48840642097), and over what Next.js skips in deploy mode under both (48840629773 and 48840651811);
 * at 16.5.0 over the whole manifest under 24 (48249978161 and 48249982945).
 */

import { FETCHED_AGAIN_16_5 } from './reviewed-app-static.ts';
import { IMAGE_CDN_16_5, IMAGE_CDN_16_5_2 } from './reviewed-images.ts';
import {
  headerMissing,
  inOrder,
  registrationsAddedUp,
  runtimeLogsRefused,
  spansNeverRead,
} from './symptoms.ts';

const GATE = 'deploy-gate' as const;

/** The releases they hold for. */
export const NEXT_16_5_0 = {
  version: '16.5.0',
  commit: '62f94d4a9a8fc30e79a6295413cfeba462ab75ac',
};
export const NEXT_16_5_1 = {
  version: '16.5.1',
  commit: '22ab07987c4de8e903097dd651c3a8ee99816a2a',
};
export const NEXT_16_5_2 = {
  version: '16.5.2',
  commit: '48b4194cf6864e85853d656e8f0a12ad090726bc',
};
export const NEXT_16_5_3 = {
  version: '16.5.3',
  commit: '975316f40fa35190800c810527eeeeba42f09310',
};

/**
 * The records of 16.4.5 read again: their cases failed as recorded wherever each names, at the lines
 * recorded. 16.5 leaves the cases read as 16.4.5 has them, if not the whole of each suite.
 */
const CARRIED_OVER: ReadonlySet<string> = new Set([
  'a-disconnect-on-cloudflare',
  'a-manifests-crossorigin',
  'an-html-404-for-a-subresource',
  'app-router-pages-under-i18n',
  'expire-time',
  'googles-tag-manager',
  'metadata-streaming-parallel-routes',
  'native-addons-on-cloudflare',
  'prerender-encoding',
  'segment-cache-metadata',
  'slowbuffer-on-nodejs-26',
  'the-_rsc-redirect-outside-minimal-mode',
  'x-vercel-cache',
]);

const EVERY_CASE = ['*'] as const;
const RUNTIME_LOGS_RECORD = 'runtime-logs-read-with-vercels-cli';

/** What `otel-span-end`'s cases do, each under four configurations. */
const SPAN_END_METRICS = 'allows span-end metrics while rendering and revalidating cached content';
const SPAN_END_CLOCK = 'still validates application clock reads inside startActiveSpan';

/**
 * What 16.5 adds: its new deploy gates, the runtime logs its harness reads with Vercel's CLI alone, the
 * instrumentation both runtimes register in one global, compression, which Cloudflare leaves to its
 * edge, and the request a wildcard bot list leaves to the click. They name no Node.js: none of their
 * causes depends on it.
 */
const ADDED = [
  {
    reading: GATE,
    record: 'proxy-normalization-config',
    cases: {
      'test/e2e/routing-server/router/proxy-normalization-config/proxy-normalization-config.test.ts':
        [
          'documented Proxy URL normalization: current shows Proxy the data URL as sent',
          'documented Proxy URL normalization: alias shows Proxy the data URL as sent',
        ],
    },
  },
  {
    reading: GATE,
    record: 'rsc-contract',
    cases: {
      'test/e2e/routing-server/router/rsc-contract/rsc-contract.test.ts': [
        'RSC cache discriminator validation=true runs Proxy without a matcher on image optimization',
        'RSC cache discriminator validation=false runs Proxy without a matcher on image optimization',
      ],
    },
  },
  {
    reading: 'vercel',
    record: RUNTIME_LOGS_RECORD,
    symptom: spansNeverRead,
    cases: { 'test/e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts': EVERY_CASE },
  },
  {
    reading: 'vercel',
    record: RUNTIME_LOGS_RECORD,
    symptom: runtimeLogsRefused('1305:13'),
    cases: {
      // Every case but the two that read no logs: the clock's, without Partial Prefetching.
      'test/e2e/app-dir/otel-span-end/otel-span-end.test.ts': [
        `partialPrefetching: false OpenTelemetry enabled: false ${SPAN_END_METRICS}`,
        `partialPrefetching: false OpenTelemetry enabled: true ${SPAN_END_METRICS}`,
        `partialPrefetching: true OpenTelemetry enabled: false ${SPAN_END_METRICS}`,
        `partialPrefetching: true OpenTelemetry enabled: false ${SPAN_END_CLOCK}`,
        `partialPrefetching: true OpenTelemetry enabled: true ${SPAN_END_METRICS}`,
        `partialPrefetching: true OpenTelemetry enabled: true ${SPAN_END_CLOCK}`,
      ],
      'test/e2e/app-dir/on-request-error-render-scope/on-request-error-render-scope.test.ts':
        EVERY_CASE,
    },
  },
  {
    reading: 'vercel',
    record: 'instrumentation-in-one-global',
    symptom: registrationsAddedUp('inject-instrumentation.test.ts', ['117', '146', '177']),
    cases: {
      'test/e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts': [
        'inject-instrumentation instrumentationInject without a project file runs every injected register in the Edge runtime, in order',
        'inject-instrumentation a project instrumentation file chains after the inject runs the injected registers, then the project register',
        'inject-instrumentation a project instrumentation file with a compound page extension chains instrumentation.page.ts after the inject',
      ],
    },
  },
  {
    reading: 'environment',
    record: 'compression-at-cloudflares-edge',
    targets: ['cloudflare'],
    symptom: headerMissing('compression.test.ts', ['27', '37', '51', '65', '76'], ['gzip']),
    cases: { 'test/e2e/compression/compression.test.ts': EVERY_CASE },
  },
  {
    reading: 'upstream',
    record: 'prefetches-under-a-wildcard-bot-list',
    symptom: inOrder(
      'Expected no network requests to be initiated.\n\nURL: ',
      '/dynamic-metadata/partial?_rsc=',
      '"content-type":"text/x-component"',
      '\n\nResponse:\n',
      '"children":"suspended component"',
      'metadata-streaming-cache-components-wildcard-bots.test.ts:80:',
    ),
    cases: {
      'test/e2e/app-dir/metadata-streaming-cache-components/metadata-streaming-cache-components-wildcard-bots.test.ts':
        [
          'metadata streaming with Cache Components and a wildcard bot list reuses cached segment prefetches when every user agent requires blocking metadata',
        ],
    },
  },
  // 16.4.5's readings of a URL fetched again with more tags, at the lines 16.5 asks on.
  ...FETCHED_AGAIN_16_5,
] as const;

/**
 * The records whose suites 16.5.2 rewrites: both `third-parties` suites answer Google's scripts
 * themselves there (vercel/next.js#103153), so what Google answers no longer reaches them.
 */
const REWRITTEN_AT_16_5_2: ReadonlySet<string> = new Set(['googles-tag-manager']);

/** A reading 16.5 holds to beside those of 16.4.5. */
type OfItsOwn = (typeof IMAGE_CDN_16_5)[number] | (typeof ADDED)[number];

/**
 * The readings of 16.5: those of 16.4.5 (`at1645`) read again, its image CDN readings, now on both
 * targets, and what it adds.
 */
export function readingsAt165<Group extends { readonly record: string }>(
  at1645: readonly Group[],
): readonly (Group | OfItsOwn)[] {
  return [...at1645.filter(({ record }) => CARRIED_OVER.has(record)), ...IMAGE_CDN_16_5, ...ADDED];
}

/**
 * The readings of 16.5.2 and 16.5.3: those of 16.5 (`at165`) whose suites, and the harness that runs
 * them, 16.5.2 leaves byte for byte, and what it adds.
 */
export function readingsAt1652<Group extends { readonly record: string }>(
  at165: readonly Group[],
): readonly (Group | (typeof IMAGE_CDN_16_5_2)[number])[] {
  return [...at165.filter(({ record }) => !REWRITTEN_AT_16_5_2.has(record)), ...IMAGE_CDN_16_5_2];
}

// The adapter gate in docs-route-selection was invisible until a different adapter
// satisfied the documented 404. Upstream then reported the successful body as failed.
export const RESERVED_PAGES_ERROR_ROUTE = {
  reading: GATE,
  record: 'reserved-pages-error-route',
  cases: {
    'test/e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts': [
      'documented route selection boundaries keeps the reserved Pages error route inaccessible',
    ],
  },
} as const;
