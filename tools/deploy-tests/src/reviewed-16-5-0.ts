/**
 * The readings of Next.js 16.5.0 (`REVIEWED.md`), read from both targets under Node.js 24 in runs
 * 48249978161 (`node`) and 48249982945 (`cloudflare`): those of 16.4.5 it reads again, and those it
 * adds. `reviewed.ts` holds them beside the readings of every other release.
 */

import { IMAGE_CDN_16_5_0 } from './reviewed-images.ts';
import {
  headerMissing,
  registrationsAddedUp,
  runtimeLogsRefused,
  spansNeverRead,
} from './symptoms.ts';

/** The release they hold for. */
export const NEXT_16_5_0 = {
  version: '16.5.0',
  commit: '62f94d4a9a8fc30e79a6295413cfeba462ab75ac',
};

/**
 * The records of 16.4.5 read again at 16.5.0: 16.5.0 leaves each one's suites byte for byte as 16.4.5
 * has them, and both targets failed their cases as recorded.
 */
const CARRIED_OVER: ReadonlySet<string> = new Set([
  'an-html-404-for-a-subresource',
  'expire-time',
  'metadata-streaming-parallel-routes',
  'prerender-encoding',
  'segment-cache-metadata',
  'x-vercel-cache',
]);

const EVERY_CASE = ['*'] as const;
const RUNTIME_LOGS_RECORD = 'runtime-logs-read-with-vercels-cli';

/** What `otel-span-end`'s cases do, each under four configurations. */
const SPAN_END_METRICS = 'allows span-end metrics while rendering and revalidating cached content';
const SPAN_END_CLOCK = 'still validates application clock reads inside startActiveSpan';

/**
 * What 16.5.0 adds: its new deploy gates, the runtime logs its harness reads with Vercel's CLI alone,
 * the instrumentation both runtimes register in one global, and compression, which Cloudflare leaves
 * to its edge. They name no Node.js: none of their causes depends on it.
 */
const ADDED = [
  {
    reading: 'deploy-gate',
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
    reading: 'deploy-gate',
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
] as const;

/** A reading 16.5.0 holds to beside those of 16.4.5. */
type OfItsOwn = (typeof IMAGE_CDN_16_5_0)[number] | (typeof ADDED)[number];

/**
 * The readings of 16.5.0: those of 16.4.5 (`at1645`) whose suites it leaves as they were, its image
 * CDN reading, now on both targets, and what it adds.
 */
export function readingsAt1650<Group extends { readonly record: string }>(
  at1645: readonly Group[],
): readonly (Group | OfItsOwn)[] {
  return [
    ...at1645.filter(({ record }) => CARRIED_OVER.has(record)),
    ...IMAGE_CDN_16_5_0,
    ...ADDED,
  ];
}
