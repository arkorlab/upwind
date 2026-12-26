import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { fails, judge, type Measured, type Verdict } from '../src/judge.ts';
import type { JestCase, JestSuite } from '../src/results.ts';
import { REVIEWED, type ReviewedCase } from '../src/reviewed.ts';
import { indentationOnly } from '../src/symptoms.ts';
import type { ShardVerdict } from '../src/verdicts.ts';

const RELEASE = { version: '16.4.3', commit: '29bbeab09981148ade186e8599ecdede15abc281' };
const ON_NODE: Measured = { target: 'node', next: RELEASE };
const ON_CLOUDFLARE: Measured = { target: 'cloudflare', next: RELEASE };
const ANOTHER_COMMIT: Measured = { ...ON_NODE, next: { ...RELEASE, commit: 'c'.repeat(40) } };
const ANOTHER_VERSION: Measured = { ...ON_NODE, next: { ...RELEASE, version: '16.4.4' } };
const SUITE = 'test/e2e/app-dir/feed/feed.test.ts';

const GATE_PASSED =
  'Error: Failing test passed even though it was supposed to fail. Remove `.failing` to remove error.\n' +
  '    at Object.apply (/home/runner/work/upwind/upwind/nextjs/test/lib/e2e-utils/index.ts:66:30)';

function jestCase(fullName: string, status: string, failureMessages: string[] = []): JestCase {
  return {
    ancestorTitles: ['feed'],
    title: fullName,
    fullName,
    status,
    failureMessages: status === 'failed' ? failureMessages : [],
  };
}

function suiteOf(cases: JestCase[], extra: Partial<JestSuite> = {}, at = SUITE): JestSuite {
  return {
    path: at,
    status: cases.some((entry) => entry.status === 'failed') ? 'failed' : 'passed',
    interrupted: false,
    runtimeError: false,
    cases,
    ...extra,
  };
}

const READ_HERE: readonly ReviewedCase[] = [
  { next: RELEASE, suite: SUITE, fullName: 'feed gated', reading: 'deploy-gate', record: 'gate' },
  {
    next: RELEASE,
    suite: SUITE,
    fullName: 'feed header',
    reading: 'vercel',
    symptom: (message) => message.includes('Received: null'),
    record: 'header',
  },
  {
    next: RELEASE,
    suite: SUITE,
    fullName: '*',
    targets: ['cloudflare'],
    reading: 'environment',
    symptom: (message) => message.includes('would not run'),
    record: 'native',
  },
];

function judged(cases: JestCase[], measured = ON_NODE, extra: Partial<JestSuite> = {}): Verdict {
  return judge(measured, [SUITE], new Map([[SUITE, suiteOf(cases, extra)]]), READ_HERE);
}

const HEADER_READ = { suite: SUITE, fullName: 'feed header', reading: 'vercel', record: 'header' };

describe('a shard judged against the reviewed cases', () => {
  it('counts what passed and what did not run, and fails on nothing', () => {
    const verdict = judged([jestCase('feed answers', 'passed'), jestCase('feed later', 'pending')]);

    expect(verdict.cases).toStrictEqual({
      passed: 1,
      gates: 0,
      reviewed: { vercel: 0, upstream: 0, environment: 0 },
      skipped: 1,
      failed: 0,
    });
    expect(fails(verdict)).toBe(false);
  });

  it('reads a reviewed failure that answers its symptom, and fails one that does not', () => {
    const read = judged([jestCase('feed header', 'failed', ['Expected: "HIT"\nReceived: null'])]);
    const otherwise = judged([jestCase('feed header', 'failed', ['Received: 500'])]);

    expect(read.cases.reviewed.vercel).toBe(1);
    expect(read.read).toStrictEqual([HEADER_READ]);
    expect(fails(read)).toBe(false);
    expect(otherwise.unexplained).toStrictEqual([
      {
        suite: SUITE,
        fullName: 'feed header',
        why: 'reviewed (header), but it failed otherwise than recorded',
      },
    ]);
    expect(fails(otherwise)).toBe(true);
  });

  it('reads a message without its colours', () => {
    const coloured = 'Expected: "HIT"\n\u{1B}[31mReceived: null\u{1B}[39m';

    expect(judged([jestCase('feed header', 'failed', [coloured])]).cases.reviewed.vercel).toBe(1);
  });

  it('counts a deploy gate failed by Jest’s refusal alone as passed, and fails it otherwise', () => {
    const refused = judged([jestCase('feed gated', 'failed', [GATE_PASSED])]);
    const bodyFailed = judged([jestCase('feed gated', 'passed')]);
    const failedOtherwise = judged([jestCase('feed gated', 'failed', [GATE_PASSED, 'a hook'])]);

    expect(refused.cases).toMatchObject({ passed: 0, gates: 1, failed: 0 });
    expect(fails(refused)).toBe(false);
    expect(bodyFailed.unexplained[0]?.why).toContain('its body failed');
    expect(failedOtherwise.unexplained[0]?.why).toContain("otherwise than by Jest's refusal");
  });

  it('fails a failure nobody reviewed', () => {
    const verdict = judged([jestCase('feed answers', 'failed', ['Expected: 200'])]);

    expect(verdict.unexplained).toStrictEqual([
      { suite: SUITE, fullName: 'feed answers', why: 'not reviewed' },
    ]);
    expect(verdict.cases.failed).toBe(1);
  });

  it('holds a reading to its release and to its targets', () => {
    const header = jestCase('feed header', 'failed', ['Received: null']);
    const native = jestCase('feed native', 'failed', ['the app Function would not run']);

    expect(judged([header], ANOTHER_COMMIT).unexplained[0]?.why).toBe('not reviewed');
    expect(judged([header], ANOTHER_VERSION).unexplained[0]?.why).toBe('not reviewed');
    expect(judged([native], ON_CLOUDFLARE).cases.reviewed.environment).toBe(1);
    expect(judged([native], ON_NODE).unexplained[0]?.why).toBe('not reviewed');
  });

  it('holds what was read on Cloudflare’s runtime for another adapter there, if it fails the same', () => {
    const native = jestCase('feed native', 'failed', ['the app Function would not run']);
    const otherwise = jestCase('feed native', 'failed', ['Received: 500']);
    const onVinext = { ...ON_CLOUDFLARE, target: 'vinext' } as const;

    expect(judged([native], onVinext).cases.reviewed.environment).toBe(1);
    expect(judged([otherwise], onVinext).cases.failed).toBe(1);
  });

  it('prefers a case’s own reading to its suite’s', () => {
    const header = jestCase('feed header', 'failed', ['Received: null']);

    expect(judged([header], ON_CLOUDFLARE).read).toStrictEqual([HEADER_READ]);
  });

  it('names a suite that left no result, or one that is not Jest’s', () => {
    const results = new Map<string, JestSuite | 'unreadable'>([
      ['test/e2e/broken.test.ts', 'unreadable'],
      [SUITE, suiteOf([jestCase('feed answers', 'passed')])],
    ]);
    const listed = [SUITE, 'test/e2e/never-started.test.ts', 'test/e2e/broken.test.ts'];
    const verdict = judge(ON_NODE, listed, results, READ_HERE);

    expect(verdict.suites).toStrictEqual({
      listed: 3,
      missing: ['test/e2e/never-started.test.ts'],
    });
    expect(verdict.unexplained).toStrictEqual([
      { suite: 'test/e2e/broken.test.ts', why: "its result could not be read as Jest's" },
    ]);
    expect(fails(verdict)).toBe(true);
  });

  it('fails a suite that failed outside its cases', () => {
    const passing = [jestCase('feed answers', 'passed')];

    expect(judged(passing, ON_NODE, { status: 'failed' }).unexplained).toStrictEqual([
      { suite: SUITE, why: 'the suite failed outside its cases' },
    ]);
    expect(judged(passing, ON_NODE, { interrupted: true }).unexplained[0]?.why).toBe(
      'Jest said the run was interrupted',
    );
    expect(judged(passing, ON_NODE, { runtimeError: true }).unexplained[0]?.why).toBe(
      'Jest reported an error of the file outside its cases (a hook, or the file itself)',
    );
  });

  it('does not list a case that passed where a reading covers its whole suite', () => {
    const verdict = judged([jestCase('feed native', 'passed')], ON_CLOUDFLARE);

    expect(verdict.passedAnyway).toStrictEqual([]);
  });

  it('fails a suite whose reviewed failure comes with an error of the file’s own', () => {
    const header = jestCase('feed header', 'failed', ['Received: null']);
    const verdict = judged([header], ON_NODE, { runtimeError: true });

    expect(verdict.cases.reviewed.vercel).toBe(1);
    expect(verdict.unexplained).toStrictEqual([
      {
        suite: SUITE,
        why: 'Jest reported an error of the file outside its cases (a hook, or the file itself)',
      },
    ]);
    expect(fails(verdict)).toBe(true);
  });

  it('lists a case reviewed as failing that passed', () => {
    const verdict = judged([jestCase('feed header', 'passed')]);

    expect(verdict.passedAnyway).toStrictEqual([HEADER_READ]);
    expect(fails(verdict)).toBe(false);
  });
});

const AT = '/home/runner/work/upwind/upwind/nextjs/test/e2e/app-dir';
/** The same, for a suite outside `app-dir`. */
const AT_E2E = '/home/runner/work/upwind/upwind/nextjs/test/e2e';
/** How `app-static`'s two pages answered the same value, thrown at `line` of its test. */
function sameValueAt(line: number): string {
  return `Error: expect(received).not.toBe(expected) // Object.is equality\n\nExpected: not "data: 0.30350974937330055"\n    at Object.toBe (${AT}/app-static/app-static.test.ts:${String(line)}:27)`;
}
/** A manifest's `<link>` without the `crossOrigin` Vercel's preview deployments give it. */
function noCrossOriginAt(line: number): string {
  return `Error: expect(received).toEqual(expected) // deep equality\n\n- Expected  - 1\n+ Received  + 1\n\n  Object {\n-   "crossOrigin": "use-credentials",\n+   "crossOrigin": null,\n    "href": "/api/manifest",\n  }\n    at Object.<anonymous> (${AT}/metadata/metadata.test.ts:${String(line)}:7)`;
}

/** A snapshot of Vercel's build log against Next.js's own (`use-cache-segment-configs`, 16.4.3). */
const INDENTED = [
  'Error: expect(received).toMatchInlineSnapshot(snapshot)',
  '',
  "Snapshot name: `use-cache-segment-configs it should error when using segment configs that aren't supported by useCache 1`",
  '',
  '- Snapshot  - 5',
  '+ Received  + 5',
  '',
  '  "Error: Turbopack build failed with 1 error:',
  '  ./app/runtime/page.tsx:1:14',
  "  > 1 | export const runtime = 'edge'",
  '- |              ^^^^^^^',
  '+     |              ^^^^^^^',
  '- 2 |',
  '+   2 |',
  '  Ecmascript file had an error',
  '- at ignore-listed frames"',
  '+     at ignore-listed frames"',
  `    at Object.toMatchInlineSnapshot (${AT}/use-cache-segment-configs/use-cache-segment-configs.test.ts:83:11)`,
].join('\n');

describe('a snapshot that differs in indentation alone', () => {
  it('is one whose removed and added lines are the same without their leading whitespace', () => {
    expect(indentationOnly(INDENTED)).toBe(true);
  });

  it('is not one whose words differ, nor a message that is not a snapshot’s', () => {
    expect(indentationOnly(INDENTED.replace('+   2 |', '+   3 |'))).toBe(false);
    expect(indentationOnly(INDENTED.replace('+   2 |', '+   2 |\n-'))).toBe(false);
    expect(indentationOnly('Error: expect(received).toBe(expected)')).toBe(false);
  });
});

const NATIVE_CONTAINER =
  'Error: Custom deploy script failed: Progress: resolved 1\nthe server ended before it served:\n' +
  'Error: upwind-app requires a native Node Container, which this local stack does not run';
/** The App Router suite's, whose native route is split off into a Function of its own. */
const NATIVE_SPLIT_CONTAINER =
  'Error: Custom deploy script failed: Progress: resolved 1\nthe server ended before it served:\n' +
  'Error: upwind-app-2 requires a native Node Container, which this local stack does not run';
/** What the App Router suite failed with before #388: refused at build, with no stack to start. */
const NATIVE_REFUSED =
  'Error: Custom deploy script failed: Progress: resolved 1\n> Build error occurred\n' +
  'Error [AuditError]: Unproved Next.js Turbopack consumer graph uncertified duplicate module ' +
  'registration; refusing native publication';

/** What Next.js 16.5.0's harness throws where a case asks for the deployment's runtime logs. */
const LOGS_REFUSED =
  'Error: Runtime logs are only available for deployments made or inspected with the Vercel CLI (not with NEXT_TEST_DEPLOY_SCRIPT_PATH).';
const GET_RUNTIME_LOGS =
  '    at NextDeployInstance.getRuntimeLogs (/home/runner/work/upwind/upwind/nextjs/test/lib/next-modes/next-deploy.ts:1305:13)';

/** The harness's refusal as a case's own failure, thrown in the case's own call at `frame`. */
function logsRefusedAt(frame: string): string {
  return [LOGS_REFUSED, GET_RUNTIME_LOGS, `    at getRuntimeLogs (${frame})`].join('\n');
}

/** A span capture's failure with these polls of the runtime logs, having captured `captured`. */
function spansNotCaptured(polls: readonly string[], captured = '(none)'): string {
  return [
    "Error: The spans of trace(s) ce1fb0529769845b6a1b0066141bd3d2 weren't completely captured within 360000ms.",
    'Missing expected spans: [Instrumentation.loadModule, Instrumentation.register]',
    "Spans that haven't ended: []",
    'Captured so far:',
    captured,
    'Polls:',
    ...polls,
    '    at diagnostic (/home/runner/work/upwind/upwind/nextjs/test/lib/otel-span-capture.ts:223:10)',
    `    at Object.<anonymous> (${AT}/otel-middleware-trace/otel-middleware-trace.test.ts:240:21)`,
  ].join('\n');
}

/** Every poll of a span capture refused, as each of `otel-middleware-trace`'s cases failed at 16.5.0. */
const EVERY_POLL_REFUSED = spansNotCaptured(
  [1, 2, 3].map((poll) => `poll ${String(poll)}: reading failed: ${LOGS_REFUSED}`),
);

/** A response `compression` asked gzipped for, which came uncompressed, thrown at `line`. */
function notGzippedAt(line: number, column = 54): string {
  return `Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: "gzip"\nReceived: null\n    at Object.toBe (${AT_E2E}/compression/compression.test.ts:${String(line)}:${String(column)})`;
}

/**
 * An Edge probe of `inject-instrumentation` given `injected` with the Node.js runtime's entries ahead
 * of its own, as `instrumentation` said, thrown at `line`.
 */
function registeredTwiceAt(line: number, instrumentation = 'inject'): string {
  return [
    'Error: expect(received).toEqual(expected) // deep equality',
    '',
    '- Expected  - 0',
    '+ Received  + 2',
    '',
    '  Object {',
    '    "injected": Array [',
    '      "first",',
    '      "second",',
    '+     "first",',
    '+     "second",',
    '    ],',
    `    "instrumentation": "${instrumentation}",`,
    '  }',
    `    at Object.toEqual (${AT}/inject-instrumentation/inject-instrumentation.test.ts:${String(line)}:67)`,
    '    at processTicksAndRejections (node:internal/process/task_queues:104:5)',
  ].join('\n');
}

/**
 * A "renders GTM" case whose wait for Google's script to register `GTM-XYZ` ran out, at `line` of
 * `suite`, in the retry its case began at `from`: Google answers that container with 404 (16.5.1).
 */
function tagManagerAt(suite: string, line: number, from: number): string {
  return [
    'Error: expect(received).toBe(expected) // Object.is equality',
    '',
    'Expected: true',
    'Received: false',
    `    at toBe (${AT_E2E}/${suite}.test.ts:${String(line)}:9)`,
    '    at retry (/home/runner/work/upwind/upwind/nextjs/test/lib/next-test-utils.ts:942:14)',
    `    at Object.<anonymous> (${AT_E2E}/${suite}.test.ts:${String(from)}:5)`,
  ].join('\n');
}

const WILDCARD_SUITE =
  'test/e2e/app-dir/metadata-streaming-cache-components/metadata-streaming-cache-components-wildcard-bots.test.ts';
/** The request the click made after the prefetch, which the case refused (16.5.1, `node`). */
const WILDCARD_REQUEST = [
  'Error: ',
  'Expected no network requests to be initiated.',
  '',
  'URL: http://localhost:37181/dynamic-metadata/partial?_rsc=_9yj8xTOzWgbpm4Z',
  'Headers: {"cache-control":"private, no-cache, no-store, max-age=0, must-revalidate","content-type":"text/x-component","vary":"rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch"}',
  '',
  'Response:',
  '0:{"b":"build-1","f":[["",{"children":["dynamic-metadata",{"children":["partial",{"children":["__PAGE__",{}]}]}]},null,[["$","p",null,{"children":"suspended component"}]]]]}',
  '    at act (/home/runner/work/upwind/upwind/nextjs/test/lib/router-act.ts:620:17)',
  `    at Object.<anonymous> (${AT}/metadata-streaming-cache-components/metadata-streaming-cache-components-wildcard-bots.test.ts:80:5)`,
].join('\n');

const STREAM_CANCEL = 'test/e2e/cancel-request/stream-cancel.test.ts';
/** The case of `stream-cancel` that `title` names, on one of its routes. */
function streamCase(route: string, title: string): string {
  return `streaming responses cancel inner stream after disconnect ${route} ${title}`;
}
/** What a stalled stream failed with where the request that asks about it waited for good. */
const STREAM_TIMEOUT = `Error: thrown: "Exceeded timeout of 2500 ms for a test.\nAdd a timeout value to this test to increase the timeout, if this is a long-running test. See https://jestjs.io/docs/api#testname-fn-timeout."\n    at it (${AT_E2E}/cancel-request/stream-cancel.test.ts:61:5)`;
/** And where workerd refused what it waited for, so that the route answered 500 (run 51687362033). */
function streamRefusedAt(line: number, expected: string): string {
  return [
    'Error: expect(received).toBe(expected) // Object.is equality',
    '',
    `Expected: "${expected}"`,
    'Received: "Internal Server Error (6cfec02f-a714-4f91-b645-4bc460fd8059)"',
    `    at Object.toBe (${AT_E2E}/cancel-request/stream-cancel.test.ts:${String(line)}:17)`,
    '    at processTicksAndRejections (node:internal/process/task_queues:104:5)',
  ].join('\n');
}

/**
 * What each reviewed suite failed with where it was read, at 16.4.3 or, for a suite first read whole
 * at 16.5.0, there: cut short, the parts its symptom reads.
 */
const RECORDED: Readonly<Record<string, readonly string[]>> = {
  'test/e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts': [
    `Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: "HIT"\nReceived: null\n    at toBe (${AT}/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts:565:63)`,
    `Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: "MISS"\nReceived: null\n    at Object.toBe (${AT}/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts:697:66)`,
  ],
  'test/e2e/app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts': [
    `Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: "HIT"\nReceived: null\n    at toBe (${AT}/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts:300:69)`,
  ],
  'test/e2e/app-dir/empty-generate-static-params/empty-generate-static-params.test.ts': [INDENTED],
  'test/e2e/app-dir/use-cache-segment-configs/use-cache-segment-configs.test.ts': [INDENTED],
  'test/e2e/app-dir/non-root-project-monorepo/non-root-project-monorepo.test.ts': [
    'Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: "file:///vercel/path0/apps/web/app/import-meta-url-rsc/page.tsx"\nReceived: "file:///tmp/next-test-1/apps/web/app/import-meta-url-rsc/page.tsx"',
  ],
  'test/e2e/app-dir/not-found-non-document/not-found-non-document.test.ts': [
    'Error: expect(received).toContain(expected) // indexOf\n\nExpected substring: "text/html"\nReceived string:    "text/plain; charset=utf-8"',
  ],
  'test/e2e/app-dir/next-dist-client-esm-import/next-dist-client-esm-import.test.ts': [
    "Error: Custom deploy script failed: Progress: resolved 1\n  Creating an optimized production build ...\nFATAL: An unexpected Turbopack error occurred:\n  x Expected ';', got 'ident'\n\nCaused by:\n- failed to parse source code",
  ],
  'test/e2e/app-dir/app-client-cache/client-cache.original.test.ts': [
    `page.waitForSelector: Timeout 10000ms exceeded.\nCall log:\n\u{1B}[2m  - waiting for locator('#loading') to be visible\u{1B}[22m\n\n    at waitForSelector (/home/runner/work/upwind/upwind/nextjs/test/lib/browsers/playwright.ts:585:29)\n    at Object.<anonymous> (${AT}/app-client-cache/client-cache.original.test.ts:386:34)`,
  ],
  'test/e2e/app-dir/router-autoscroll/router-autoscroll.test.ts': [
    "page.waitForSelector: Timeout 10000ms exceeded.\nCall log:\n  - waiting for locator('#loading-component') to be visible",
  ],
  'test/e2e/app-dir/segment-cache/vary-params-base-dynamic/vary-params-base-dynamic.test.ts': [
    `Error: Timed out waiting for a request to be initiated.\n    at act (${AT}/segment-cache/vary-params-base-dynamic/vary-params-base-dynamic.test.ts:104:11)`,
  ],
  'test/e2e/prerender-native-module.test.ts': [NATIVE_CONTAINER],
  'test/e2e/app-dir/turbopack-reports/turbopack-reports.test.ts': [NATIVE_SPLIT_CONTAINER],
  'test/e2e/app-dir/metadata/metadata.test.ts': [noCrossOriginAt(95), noCrossOriginAt(132)],
  'test/e2e/app-dir/searchparams-reuse-loading/searchparams-reuse-loading.test.ts': [
    `Error: Duplicate request\n    at ${AT}/searchparams-reuse-loading/searchparams-reuse-loading.test.ts:239:27`,
    `page.waitForSelector: Timeout 10000ms exceeded.\nCall log:\n  - waiting for locator('#params') to be visible\n\n    at Object.waitForElementByCss (${AT}/searchparams-reuse-loading/searchparams-reuse-loading.test.ts:287:38)`,
  ],
  'test/e2e/app-dir/i18n-hybrid/i18n-hybrid.test.ts': [
    `Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 404\nReceived: 200\n    at toBe (${AT}/i18n-hybrid/i18n-hybrid.test.ts:71:26)`,
  ],
  'test/e2e/skip-trailing-slash-redirect/index.test.ts': [
    `Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 200\nReceived: 404\n    at Object.toBe (${AT_E2E}/skip-trailing-slash-redirect/index.test.ts:35:26)`,
    `page.waitForSelector: Timeout 5000ms exceeded.\nCall log:\n  - waiting for locator('#to-another') to be visible\n\n    at Object.elementByCss (${AT_E2E}/skip-trailing-slash-redirect/index.test.ts:127:21)`,
  ],
  'test/e2e/cancel-request/stream-cancel.test.ts': [STREAM_TIMEOUT],
  'test/e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts': [EVERY_POLL_REFUSED],
  'test/e2e/app-dir/otel-span-end/otel-span-end.test.ts': [
    logsRefusedAt(`${AT}/otel-span-end/otel-span-end.test.ts:25:42`),
  ],
  'test/e2e/app-dir/on-request-error-render-scope/on-request-error-render-scope.test.ts': [
    logsRefusedAt(
      `${AT}/on-request-error-render-scope/on-request-error-render-scope.test.ts:31:52`,
    ),
  ],
  'test/e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts': [
    registeredTwiceAt(117),
    registeredTwiceAt(146, 'user'),
    registeredTwiceAt(177, 'user'),
  ],
  'test/e2e/app-dir/third-parties/basic.test.ts': [
    tagManagerAt('app-dir/third-parties/basic', 44, 41),
  ],
  'test/e2e/third-parties/index.test.ts': [tagManagerAt('third-parties/index', 41, 38)],
  [WILDCARD_SUITE]: [WILDCARD_REQUEST],
  'test/e2e/compression/compression.test.ts': [
    notGzippedAt(27),
    notGzippedAt(37),
    notGzippedAt(51, 56),
    notGzippedAt(65),
    notGzippedAt(76),
  ],
};

/** What the native suites failed with under Node.js 26: their addon, built at install, did not build. */
const NATIVE_ON_26 =
  'Error: Custom deploy script failed: Node.js v26.13.0 builds and serves the application\n' +
  '.../node_modules/native-addon install: ../addon.cc:8:35: error: ‘class v8::Context’ has no member named ‘GetIsolate’';

/** What a record's cases failed with, where it reads a suite that another record reads otherwise. */
const RECORDED_RECORDS: Readonly<Record<string, readonly string[]>> = {
  'a-fetch-keyed-by-its-tags': [sameValueAt(167)],
  'a-cache-handler-of-the-applications-own': [sameValueAt(189)],
  'native-addons-on-nodejs-26': [NATIVE_ON_26],
  'preview-mode-on-nodejs-26': [
    'Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 200\nReceived: 500',
    'Error: expect(received).toMatch(expected)\n\nMatcher error: received value must be a string\n\nReceived has value: null',
    'Error: expect(received).toEqual(expected) // deep equality\n\n- Expected  - 2\n+ Received  + 2\n\n  Object {\n-   "preview": true,\n-   "previewData": Object {},\n+   "preview": false,\n+   "previewData": null,\n  }',
    'SyntaxError: Unexpected end of JSON input\n    at JSON.parse (<anonymous>)',
  ],
  'slowbuffer-on-nodejs-26': [
    'Error: expect(received).toEqual(expected) // deep equality\n\n- Expected  -  4\n+ Received  + 13\n\n  Object {\n    "Buffer === B.Buffer": true,\n-   "exposedKeys": ArrayContaining [\n-     "constants",\n+   "exposedKeys": Array [\n+     "Buffer",\n      "kMaxLength",\n-     "Buffer",\n-     "SlowBuffer",\n+     "btoa",',
  ],
};

/** An inline snapshot's failure in the trace suite, with these lines of its diff. */
function traceDiff(...lines: string[]): string {
  return [
    'Error: expect(received).toMatchInlineSnapshot(snapshot)',
    '',
    '- Snapshot  - 2',
    '+ Received  + 2',
    '',
    ...lines,
    `    at Object.toMatchInlineSnapshot (${AT}/otel-middleware-trace/otel-middleware-trace.test.ts:206:26)`,
  ].join('\n');
}

const IN_THE_ROUTE_HANDLER = [
  '- [trace A] [remote]',
  '- └─ GET /route-handler (BaseServer.handleRequest) {http.target=/route-handler, http.route=/route-handler, next.route=/route-handler, http.status_code=200}',
];

const SVG_SUITE =
  'test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts';
const SVG_RELEASE = { version: '16.4.5', commit: '4e5335a00314be7fbb2aace5e9be56a88e64e5a8' };
const SVG_NODE_24: Measured = { target: 'node', node: '24', next: SVG_RELEASE };
/** Exact per-case messages from run 41812368398, job 126514552592. */
const SVG_FAILURES = [
  {
    label: 'ordinary SVG',
    fullName:
      'avif-svg-signature-confusion rejects an ordinary SVG when dangerouslyAllowSVG is false',
    position: '17:32',
    message: String.raw`Error: expect(received).toContain(expected) // indexOf

Expected substring: "INVALID_IMAGE_OPTIMIZE_REQUEST"
Received string:    "\"url\" parameter is valid but image type is not allowed"
    at Object.toContain (${AT}/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts:17:32)
    at processTicksAndRejections (node:internal/process/task_queues:104:5)`,
  },
  {
    label: 'prefixed SVG',
    fullName: 'avif-svg-signature-confusion rejects an SVG prefixed with <!--ftypavif-->',
    position: '34:26',
    message: `Error: expect(received).toBe(expected) // Object.is equality

Expected: 200
Received: 400
    at Object.toBe (${AT}/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts:34:26)
    at processTicksAndRejections (node:internal/process/task_queues:104:5)`,
  },
] as const;

/** What a case failed with where its suite's cases each failed their own way. */
const RECORDED_CASES: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(SVG_FAILURES.map(({ fullName, message }) => [fullName, [message]])),
  ...Object.fromEntries(
    ['middleware', 'edge app route handler', 'edge pages api'].flatMap((route) => {
      return [
        [streamCase(route, 'cancels stalled stream'), [STREAM_TIMEOUT, streamRefusedAt(67, '1')]],
        [
          streamCase(route, 'cancels stream that never sent data'),
          [STREAM_TIMEOUT, streamRefusedAt(76, '0')],
        ],
      ];
    }),
  ),
  'otel-middleware-trace - proxy (nodejs runtime) traces a page rendered after NextResponse.next()':
    [
      traceDiff(
        '@@ -1,10 +1,8 @@',
        '  [trace A] GET (Next.request) {http.target=/page}',
        '- │  ├─ load instrumentation module (Instrumentation.loadModule)',
        '- │  ├─ prepare route module (RouteModule.prepare)',
        '- │  ├─ register instrumentation (Instrumentation.register)',
        '+ │  ├─ prepare route module (RouteModule.prepare)',
        '  │  └─ render route (app) /page (AppRender.getBodyResult) {next.route=/page}',
      ),
    ],
  'otel-middleware-trace - proxy (nodejs runtime) traces instrumentation registration in the triggering request':
    [
      traceDiff(
        ...IN_THE_ROUTE_HANDLER,
        '+ [trace A] GET (Next.request) {http.target=/page}',
        '+ └─ middleware GET (Middleware.execute) {http.target=/page}',
        '     ├─ load instrumentation module (Instrumentation.loadModule)',
      ),
    ],
  'otel-middleware-trace - middleware (edge runtime) traces instrumentation registration in the triggering request':
    [
      traceDiff(
        ...IN_THE_ROUTE_HANDLER,
        '+ [trace A] GET (Next.request) {http.target=/page}',
        '+ └─ GET /page (BaseServer.handleRequest) {http.target=/page, http.route=/page, next.route=/page, http.status_code=200}',
        '     ├─ load instrumentation module (Instrumentation.loadModule)',
      ),
    ],
};

const EXIF_SUITE =
  'test/e2e/app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts';
const EXIF_AVIF =
  'image-optimizer-sanitize-exif optimizes avif with cyclic EXIF and preserves orientation';
/** From run 49792639553, job 153415107438, and run 49805490860, job 153450450131, alike. */
const AVIF_NOT_PASSED_ON = `Error: expect(received).toBe(expected) // Object.is equality

Expected: "image/avif"
Received: "image/webp"
    at toBe (${AT}/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts:27:49)
    at processTicksAndRejections (node:internal/process/task_queues:104:5)`;
/** Every case that failed on Cloudflare in runs 49805473284 and 49805483333. */
const GAVE_UP = 'TimeoutError: The operation was aborted due to timeout';

/** What a record's cases failed with at 16.5, where their assertions moved from where 16.4 has them. */
const RECORDED_AT_16_5: Readonly<Record<string, readonly string[]>> = {
  'a-fetch-keyed-by-its-tags': [sameValueAt(169)],
  'a-cache-handler-of-the-applications-own': [sameValueAt(191)],
  'an-avif-passed-on-by-the-image-cdn': [AVIF_NOT_PASSED_ON],
  'cyclic-exif-in-miniflares-images': [GAVE_UP],
};

/** What a reviewed case was read from: Jest's refusal for a deploy gate, else what was recorded. */
function recordedFor(entry: ReviewedCase): readonly string[] {
  if (entry.reading === 'deploy-gate') {
    return [GATE_PASSED];
  }
  const at165 = entry.next.version.startsWith('16.5.') ? RECORDED_AT_16_5[entry.record] : undefined;
  return (
    at165 ??
    RECORDED_RECORDS[entry.record] ??
    RECORDED_CASES[entry.fullName] ??
    RECORDED[entry.suite] ??
    []
  );
}

function svgVerdict(
  entry: (typeof SVG_FAILURES)[number],
  messages: string[] = [entry.message],
  measured: Measured = SVG_NODE_24,
  fullName: string = entry.fullName,
): Verdict {
  const result = suiteOf([jestCase(fullName, 'failed', messages)], {}, SVG_SUITE);
  return judge(measured, [SVG_SUITE], new Map([[SVG_SUITE, result]]), REVIEWED);
}

describe('the recorded Vercel image CDN expectations', () => {
  it.each(SVG_FAILURES)('reads the exact $label failure on its observed lane', (entry) => {
    const verdict = svgVerdict(entry);

    expect(verdict.cases).toMatchObject({ reviewed: { vercel: 1 }, failed: 0 });
    expect(fails(verdict)).toBe(false);
  });

  it.each(SVG_FAILURES)('does not extend $label to another release, target or lane', (entry) => {
    const unmeasured: Measured[] = [
      { ...SVG_NODE_24, next: RELEASE },
      {
        ...SVG_NODE_24,
        next: { version: '16.4.4', commit: 'b175f52b05a5f6c6c39ca72565ea178542be323b' },
      },
      { ...SVG_NODE_24, next: { ...SVG_RELEASE, version: '16.4.6' } },
      { ...SVG_NODE_24, next: { ...SVG_RELEASE, commit: 'c'.repeat(40) } },
      { ...SVG_NODE_24, target: 'cloudflare' },
      { ...SVG_NODE_24, node: '26' },
      { target: 'node', next: SVG_RELEASE },
    ];

    for (const measured of unmeasured) {
      expect(svgVerdict(entry, [entry.message], measured).unexplained).toHaveLength(1);
    }

    expect(
      svgVerdict(entry, [entry.message], SVG_NODE_24, `${entry.fullName} another case`).unexplained,
    ).toHaveLength(1);
  });

  it.each(SVG_FAILURES)(
    'requires the exact assertion and first stack frame for $label',
    (entry) => {
      const frame = entry.message.split('\n').find((line) => line.startsWith('    at Object.'))!;
      const differentFrame = frame.replace(entry.position, '99:99');
      const elsewhere = entry.message.replace(frame, () => differentFrame);
      const unrecorded = [
        entry.message.replace(frame, () =>
          frame.replace('avif-svg-signature-confusion.test.ts', 'other.test.ts'),
        ),
        elsewhere,
        `${elsewhere}\n${frame}`,
        entry.message.replace(frame, () => `    at helper (/tmp/another.test.ts:1:1)\n${frame}`),
        entry.message.replace(frame, () => `> 17 | ${frame}\n${frame}`),
        entry.message.replace('Error: expect', 'TypeError: expect'),
      ];

      for (const message of unrecorded) {
        expect(svgVerdict(entry, [message]).unexplained).toHaveLength(1);
      }

      expect(
        svgVerdict(entry, [entry.message, 'Error: another case error']).unexplained,
      ).toHaveLength(1);
    },
  );

  it('does not read another error body as the ordinary SVG rejection', () => {
    const entry = SVG_FAILURES[0];
    const unrecorded = [
      entry.message.replace('image type is not allowed', 'upstream image could not be fetched'),
      entry.message.replace('INVALID_IMAGE_OPTIMIZE_REQUEST', 'OTHER_IMAGE_ERROR'),
      entry.message.replace('Received string:    ', 'Received string: '),
    ];

    for (const message of unrecorded) {
      expect(svgVerdict(entry, [message]).unexplained).toHaveLength(1);
    }
  });

  it('does not read a 500 or another status as the prefixed SVG rejection', () => {
    const entry = SVG_FAILURES[1];
    for (const status of ['500', '403', '200']) {
      const message = entry.message.replace('Received: 400', () => `Received: ${status}`);

      expect(svgVerdict(entry, [message]).unexplained).toHaveLength(1);
    }
  });
});

/** A heading's anchor, as GitHub makes it. */
function anchorOf(heading: string): string {
  return heading
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s_-]/gu, '')
    .replaceAll(/\s/gu, '-');
}

/**
 * A reviewed case judged on its own, failed with `message`, under the Node.js `node` names: by
 * default the first the case is read for, or none where it is read for every one.
 */
function judgedAlone(
  entry: ReviewedCase,
  target: Measured['target'],
  message: string,
  node: Measured['node'] = entry.nodes?.[0],
): Verdict {
  const name = entry.fullName === '*' ? 'any case' : entry.fullName;
  // Beside the cases the reading needs to have passed with it, as they did in the run read.
  const beside = (entry.beside ?? []).map((other) => jestCase(other, 'passed'));
  const result = suiteOf([jestCase(name, 'failed', [message]), ...beside], {}, entry.suite);
  return judge(
    { target, ...(node !== undefined && { node }), next: entry.next },
    [entry.suite],
    new Map([[entry.suite, result]]),
    REVIEWED,
  );
}

const VERIFIED_GATES = [
  {
    suite: 'test/e2e/app-dir/prerender-encoding/prerender-encoding.test.ts',
    fullName: 'prerender-encoding should preserve an encoded slash in an open catch-all fallback',
  },
  {
    suite: 'test/e2e/app-dir/segment-cache/metadata/segment-cache-metadata.test.ts',
    fullName: 'segment cache (metadata) requests only the head when the page segments are cached',
  },
] as const;

/** One of the gates, as the unmodified deploy suite reported it. */
function gateVerdict(
  entry: Pick<ReviewedCase, 'suite' | 'fullName'>,
  measured: Measured,
  status = 'failed',
  messages = [GATE_PASSED],
): Verdict {
  const result = suiteOf([jestCase(entry.fullName, status, messages)], {}, entry.suite);
  return judge(measured, [entry.suite], new Map([[entry.suite, result]]), REVIEWED);
}

describe('the reviewed cases', () => {
  const record = readFileSync(path.resolve(import.meta.dirname, '../REVIEWED.md'), 'utf8');
  const headings = record.split('\n').filter((line) => line.startsWith('#'));
  const anchors = new Set(headings.map((line) => anchorOf(line.replace(/^#+\s*/u, ''))));

  it('each have a heading of REVIEWED.md', () => {
    const unrecorded = REVIEWED.filter(({ record: anchor }) => !anchors.has(anchor));

    expect(unrecorded).toStrictEqual([]);
  });

  it('read a deploy gate by Jest’s refusal alone, and every other case by a symptom', () => {
    const misread = REVIEWED.filter(
      ({ reading, symptom }) => (reading === 'deploy-gate') === (symptom !== undefined),
    );

    expect(misread).toStrictEqual([]);
  });

  it('read no case twice on one target under one Node.js', () => {
    const keys = REVIEWED.flatMap((entry) => {
      return (entry.targets ?? ['cloudflare', 'node']).map(
        (target) =>
          `${entry.next.commit} ${target} ${entry.nodes?.join(',') ?? 'every'} ${entry.suite} ${entry.fullName}`,
      );
    });

    expect(keys).toHaveLength(new Set(keys).size);
  });

  it.each(VERIFIED_GATES)(
    'reads $fullName only on verified targets at the recorded release and exact name',
    (entry) => {
      expect(gateVerdict(entry, ON_CLOUDFLARE).cases).toMatchObject({ gates: 1, failed: 0 });
      expect(gateVerdict(entry, { ...ON_NODE, node: '24' }).cases).toMatchObject({
        gates: 1,
        failed: 0,
      });
      // Read on both lanes since the night's run of 2026-11-01; a run that names no lane, on neither.
      expect(gateVerdict(entry, { ...ON_NODE, node: '26' }).cases).toMatchObject({
        gates: 1,
        failed: 0,
      });
      expect(gateVerdict(entry, ON_NODE).cases).toMatchObject({ gates: 0, failed: 1 });
      expect(
        gateVerdict(entry, { ...ON_CLOUDFLARE, next: ANOTHER_COMMIT.next }).cases,
      ).toMatchObject({ gates: 0, failed: 1 });
      expect(
        gateVerdict(entry, { ...ON_CLOUDFLARE, next: ANOTHER_VERSION.next }).cases,
      ).toMatchObject({ gates: 0, failed: 1 });
      expect(
        gateVerdict({ ...entry, fullName: `${entry.fullName} another case` }, ON_CLOUDFLARE).cases,
      ).toMatchObject({ gates: 0, failed: 1 });
    },
  );

  it.each(VERIFIED_GATES)(
    'fails $fullName when its body fails or it has multiple case errors',
    (entry) => {
      expect(gateVerdict(entry, ON_CLOUDFLARE, 'passed').cases).toMatchObject({
        gates: 0,
        failed: 1,
      });
      expect(
        gateVerdict(entry, ON_CLOUDFLARE, 'failed', ['Error: the body failed']).cases,
      ).toMatchObject({ gates: 0, failed: 1 });
      expect(
        gateVerdict(entry, ON_CLOUDFLARE, 'failed', [GATE_PASSED, 'Error: another case error'])
          .cases,
      ).toMatchObject({ gates: 0, failed: 1 });
    },
  );

  it.each(VERIFIED_GATES)('fails the suite when $fullName has a separate hook error', (entry) => {
    const result = suiteOf(
      [jestCase(entry.fullName, 'failed', [GATE_PASSED])],
      { runtimeError: true },
      entry.suite,
    );
    const verdict = judge(ON_CLOUDFLARE, [entry.suite], new Map([[entry.suite, result]]), REVIEWED);

    expect(verdict.cases).toMatchObject({ gates: 1, failed: 0 });
    expect(verdict.unexplained).toStrictEqual([
      {
        suite: entry.suite,
        why: 'Jest reported an error of the file outside its cases (a hook, or the file itself)',
      },
    ]);
    expect(fails(verdict)).toBe(true);
  });

  it('read no other failure of the build-directory cases than the directory', () => {
    const entry = REVIEWED.find(({ record: anchor }) => anchor === 'vercels-build-directory');
    const expected =
      'Expected: "file:///vercel/path0/apps/web/app/import-meta-url-encoded-rsc/with%20space.ts"';

    expect(entry).toBeDefined();

    for (const received of [
      'Received: undefined',
      'Received: "file:///tmp/next-test-1/apps/web/app/import-meta-url-encoded-rsc/with space.ts"',
      'Received: "file:///tmp/next-test-1/apps/web/app/another-file.ts"',
    ]) {
      const { unexplained } = judgedAlone(entry!, 'node', `${expected}\n${received}`);

      expect(unexplained).toHaveLength(1);
    }
  });

  it('read no other change of a trace than where instrumentation was registered', () => {
    const entry = REVIEWED.find(({ fullName }) => fullName.endsWith('after NextResponse.next()'));
    const changed = traceDiff(
      '- │  ├─ load instrumentation module (Instrumentation.loadModule)',
      '- │  ├─ prepare route module (RouteModule.prepare)',
      '- │  ├─ register instrumentation (Instrumentation.register)',
      '- │  └─ render route (app) /page (AppRender.getBodyResult) {next.route=/page}',
      '+ │  ├─ prepare route module (RouteModule.prepare)',
    );

    expect(entry).toBeDefined();
    expect(judgedAlone(entry!, 'cloudflare', changed).unexplained).toHaveLength(1);
  });

  it('no longer read the App Router suite refused at build', () => {
    const entry = REVIEWED.find(({ suite }) => suite.endsWith('turbopack-reports.test.ts'));

    expect(entry).toBeDefined();
    expect(judgedAlone(entry!, 'cloudflare', NATIVE_REFUSED).unexplained).toHaveLength(1);
  });

  /**
   * Under Node.js 26 the native suites fail at install, before they get as far as the refusal the
   * reading for every Node.js records on `cloudflare`: the lane's own reading is tried first.
   */
  it("read a lane's own failure before the one recorded for every Node.js", () => {
    const entry = REVIEWED.find(
      ({ suite, record: anchor }) =>
        suite === 'test/e2e/prerender-native-module.test.ts' && anchor.includes('cloudflare'),
    );

    expect(entry).toBeDefined();
    expect(judgedAlone(entry!, 'cloudflare', NATIVE_ON_26, '26').unexplained).toStrictEqual([]);
    expect(judgedAlone(entry!, 'cloudflare', NATIVE_ON_26, '24').unexplained).toHaveLength(1);
    expect(judgedAlone(entry!, 'cloudflare', NATIVE_CONTAINER, '24').unexplained).toStrictEqual([]);
  });

  it('read no lane-specific entry under another Node.js, nor where the run names none', () => {
    const lanes = REVIEWED.filter(({ nodes }) => nodes !== undefined);
    // An entry read on both lanes has no other lane to be refused under.
    const oneLane = lanes.filter(({ nodes }) => nodes?.length === 1);

    expect(oneLane).not.toHaveLength(0);

    for (const entry of oneLane) {
      const target = entry.targets?.[0] ?? 'node';
      const [message = ''] = recordedFor(entry);
      const other = entry.nodes?.includes('24') === true ? '26' : '24';

      expect(judgedAlone(entry, target, message, other).unexplained).toHaveLength(1);
    }
    const [preview] = lanes;
    const result = suiteOf(
      [jestCase(preview!.fullName, 'failed', [...recordedFor(preview!)])],
      {},
      preview!.suite,
    );
    const { unexplained } = judge(
      { target: 'node', next: preview!.next },
      [preview!.suite],
      new Map([[preview!.suite, result]]),
      REVIEWED,
    );

    expect(unexplained).toHaveLength(1);
  });

  it('read the failures they were read from', () => {
    for (const entry of REVIEWED) {
      const messages = recordedFor(entry);
      const targets = entry.targets ?? (['cloudflare', 'node'] as const);

      expect(messages).not.toHaveLength(0);

      for (const target of targets) {
        for (const message of messages) {
          const { unexplained } = judgedAlone(entry, target, message);

          expect({ suite: entry.suite, unexplained }).toStrictEqual({
            suite: entry.suite,
            unexplained: [],
          });
        }
      }
    }
  });
});

/** `stream-cancel` on `cloudflare`: the `stalled` stream of a route beside its `progressing` one. */
function streamCancelVerdict(route: string, stalled: string, progressing: JestCase): Verdict {
  const result = suiteOf(
    [jestCase(streamCase(route, 'cancels stalled stream'), 'failed', [stalled]), progressing],
    {},
    STREAM_CANCEL,
  );
  return judge(ON_CLOUDFLARE, [STREAM_CANCEL], new Map([[STREAM_CANCEL, result]]), REVIEWED);
}

const RELEASE_16_5_0 = { version: '16.5.0', commit: '62f94d4a9a8fc30e79a6295413cfeba462ab75ac' };
const RELEASE_16_5_1 = { version: '16.5.1', commit: '22ab07987c4de8e903097dd651c3a8ee99816a2a' };
const RELEASE_16_5_2 = { version: '16.5.2', commit: '48b4194cf6864e85853d656e8f0a12ad090726bc' };
const RELEASE_16_5_3 = { version: '16.5.3', commit: '975316f40fa35190800c810527eeeeba42f09310' };
const OTEL_SUITE = 'test/e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts';
const SPAN_END_SUITE = 'test/e2e/app-dir/otel-span-end/otel-span-end.test.ts';
const SPAN_END_METRICS =
  'partialPrefetching: true OpenTelemetry enabled: true allows span-end metrics while rendering and revalidating cached content';
const COMPRESSION_SUITE = 'test/e2e/compression/compression.test.ts';
const INJECT_SUITE = 'test/e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts';

/** Where 16.5 was read: each target, under Node.js 24 at 16.5.0 and under both at 16.5.1. */
const CLOUDFLARE_24: Omit<Measured, 'next'> = { target: 'cloudflare', node: '24' };
const NODE_24: Omit<Measured, 'next'> = { target: 'node', node: '24' };
const NODE_26: Omit<Measured, 'next'> = { target: 'node', node: '26' };

/** Where a case is judged: the target and lane, the release, and the cases passed beside it. */
interface Where extends Omit<Measured, 'next'> {
  readonly release?: Measured['next'];
  readonly passed?: readonly string[];
}

/** One case of `suite` failed with `messages` at 16.5.0, or the release `where` names. */
function judgedAt1650(suite: string, fullName: string, messages: string[], where: Where): Verdict {
  const { release = RELEASE_16_5_0, passed = [], ...lane } = where;
  const cases = [
    jestCase(fullName, 'failed', messages),
    ...passed.map((other) => jestCase(other, 'passed')),
  ];
  const result = suiteOf(cases, {}, suite);
  return judge({ ...lane, next: release }, [suite], new Map([[suite, result]]), REVIEWED);
}

/** The readings of a release, each without the release it holds for. */
function readingsOf(version: string): string[] {
  return REVIEWED.filter(({ next }) => next.version === version).map((entry) =>
    JSON.stringify(entry, (key, value: unknown) => (key === 'next' ? undefined : value)),
  );
}

describe('the readings of 16.5', () => {
  it('hold for 16.5.0 and 16.5.1 alike, and for no other commit', () => {
    const at1651 = REVIEWED.filter(({ next }) => next.version === '16.5.1');

    expect(readingsOf('16.5.1')).not.toHaveLength(0);
    expect(readingsOf('16.5.1')).toStrictEqual(readingsOf('16.5.0'));

    for (const entry of at1651) {
      expect(entry.next).toStrictEqual(RELEASE_16_5_1);

      const [message = ''] = recordedFor(entry);
      const elsewhere = { ...entry, next: { ...RELEASE_16_5_1, commit: 'c'.repeat(40) } };
      const target = entry.targets?.[0] ?? 'node';

      expect(judgedAlone(elsewhere, target, message).unexplained).toHaveLength(1);
    }
  });

  it('hold for 16.5.2 but for the suites it rewrites, and for no other commit', () => {
    const at1652 = REVIEWED.filter(({ next }) => next.version === '16.5.2');
    const rewritten = new Set([
      'test/e2e/app-dir/third-parties/basic.test.ts',
      'test/e2e/third-parties/index.test.ts',
    ]);
    const kept = REVIEWED.filter(
      ({ next, suite }) => next.version === '16.5.1' && !rewritten.has(suite),
    );
    const held = at1652.filter(({ suite }) => suite !== EXIF_SUITE);

    expect(held).not.toHaveLength(0);
    expect(held).toStrictEqual(kept.map((entry) => ({ ...entry, next: RELEASE_16_5_2 })));

    // 16.5.2's suites answer Google's scripts themselves, so the wait read at 16.5.1 has no reading.
    const lane = { ...NODE_24, passed: ['@next/third-parties basic usage renders GA'] };
    const read = judgedAt1650(
      'test/e2e/app-dir/third-parties/basic.test.ts',
      '@next/third-parties basic usage renders GTM',
      [tagManagerAt('app-dir/third-parties/basic', 44, 41)],
      { ...lane, release: RELEASE_16_5_2 },
    );

    expect(read.unexplained).toHaveLength(1);
  });

  it('hold for 16.5.3 as they do for 16.5.2', () => {
    const at1653 = REVIEWED.filter(({ next }) => next.version === '16.5.3');

    expect(readingsOf('16.5.3')).not.toHaveLength(0);
    expect(readingsOf('16.5.3')).toStrictEqual(readingsOf('16.5.2'));

    for (const entry of at1653) expect(entry.next).toStrictEqual(RELEASE_16_5_3);
  });

  it.each([RELEASE_16_5_2, RELEASE_16_5_3])(
    'read the images of cyclic EXIF at $version, each target by its own failure',
    (release) => {
      const other = 'image-optimizer-sanitize-exif optimizes png with cyclic EXIF';

      for (const node of ['24', '26'] as const) {
        const onNode = { target: 'node', node, release } as const;
        const onCloudflare = { target: 'cloudflare', node, release } as const;

        for (const [name, message, where] of [
          [EXIF_AVIF, AVIF_NOT_PASSED_ON, onNode],
          [EXIF_AVIF, GAVE_UP, onCloudflare],
          [other, GAVE_UP, onCloudflare],
        ] as const) {
          expect(judgedAt1650(EXIF_SUITE, name, [message], where).unexplained).toStrictEqual([]);
          expect(
            judgedAt1650(EXIF_SUITE, name, [message], { ...where, release: RELEASE_16_5_1 })
              .unexplained,
          ).toHaveLength(1);
        }

        // The server's own optimizer held by an image is a failure of it, and so is another answer.
        for (const [name, message, where] of [
          [EXIF_AVIF, GAVE_UP, onNode],
          [other, GAVE_UP, onNode],
          [EXIF_AVIF, AVIF_NOT_PASSED_ON.replace('image/webp', 'image/jpeg'), onNode],
          [EXIF_AVIF, AVIF_NOT_PASSED_ON, onCloudflare],
          [other, `${GAVE_UP}\n    at fetch (node:internal/deps/undici/undici:1:1)`, onCloudflare],
        ] as const) {
          expect(judgedAt1650(EXIF_SUITE, name, [message], where).unexplained).toHaveLength(1);
        }
      }
    },
  );

  it("read Google's tag manager only where the same suite's Google Analytics passed", () => {
    const suite = 'test/e2e/app-dir/third-parties/basic.test.ts';
    const name = '@next/third-parties basic usage renders GTM';
    const analytics = '@next/third-parties basic usage renders GA';
    const recorded = tagManagerAt('app-dir/third-parties/basic', 44, 41);

    for (const release of [RELEASE_16_5_0, RELEASE_16_5_1, SVG_RELEASE]) {
      for (const where of [CLOUDFLARE_24, NODE_24, NODE_26]) {
        const read = judgedAt1650(suite, name, [recorded], {
          ...where,
          release,
          passed: [analytics],
        });

        expect(read.cases.reviewed).toMatchObject({ upstream: 1 });
      }
    }

    expect(
      judgedAt1650(suite, name, [recorded], { ...NODE_24, release: RELEASE_16_5_1 }).unexplained,
    ).toHaveLength(1);

    for (const message of [
      tagManagerAt('app-dir/third-parties/basic', 45, 41),
      tagManagerAt('app-dir/third-parties/other', 44, 41),
      recorded.replace('Received: false', 'Received: undefined'),
      recorded.replace('    at toBe (', '    at elementByCss (/tmp/a.ts:1:1)\n    at toBe ('),
    ]) {
      expect(
        judgedAt1650(suite, name, [message], {
          ...NODE_24,
          release: RELEASE_16_5_1,
          passed: [analytics],
        }).unexplained,
      ).toHaveLength(1);
    }
  });

  it('read the prefetch a wildcard bot list leaves to the click only at the line recorded', () => {
    const name =
      'metadata streaming with Cache Components and a wildcard bot list reuses cached segment prefetches when every user agent requires blocking metadata';

    for (const where of [CLOUDFLARE_24, NODE_24, NODE_26]) {
      expect(
        judgedAt1650(WILDCARD_SUITE, name, [WILDCARD_REQUEST], {
          ...where,
          release: RELEASE_16_5_1,
        }).unexplained,
      ).toStrictEqual([]);
    }
    for (const message of [
      WILDCARD_REQUEST.replace('wildcard-bots.test.ts:80:', 'wildcard-bots.test.ts:95:'),
      WILDCARD_REQUEST.replace('/dynamic-metadata/partial?_rsc=', '/dynamic-metadata/full?_rsc='),
      WILDCARD_REQUEST.replace('"children":"suspended component"', '"children":"metadata"'),
      WILDCARD_REQUEST.replace('text/x-component', 'text/html'),
    ]) {
      expect(
        judgedAt1650(WILDCARD_SUITE, name, [message], { ...NODE_24, release: RELEASE_16_5_1 })
          .unexplained,
      ).toHaveLength(1);
    }
  });

  it('read compression on cloudflare alone, and only the header missing where recorded', () => {
    const name = 'Compression should compress responses by default';

    expect(
      judgedAt1650(COMPRESSION_SUITE, name, [notGzippedAt(27)], CLOUDFLARE_24).cases.reviewed,
    ).toMatchObject({ environment: 1 });
    // On node, upwind start is to compress as next start does: nothing is read there.
    expect(
      judgedAt1650(COMPRESSION_SUITE, name, [notGzippedAt(27)], NODE_24).unexplained,
    ).toStrictEqual([{ suite: COMPRESSION_SUITE, fullName: name, why: 'not reviewed' }]);

    for (const message of [
      notGzippedAt(30),
      notGzippedAt(27).replace('"gzip"', '"br"'),
      notGzippedAt(27).replace('Received: null', 'Received: "deflate"'),
    ]) {
      expect(
        judgedAt1650(COMPRESSION_SUITE, name, [message], CLOUDFLARE_24).unexplained,
      ).toHaveLength(1);
    }
  });

  it('read the Edge probe only where it received the Node.js registrations ahead of its own', () => {
    const name =
      'inject-instrumentation a project instrumentation file chains after the inject runs the injected registers, then the project register';
    const recorded = registeredTwiceAt(146, 'user');

    for (const where of [CLOUDFLARE_24, NODE_24]) {
      expect(judgedAt1650(INJECT_SUITE, name, [recorded], where).cases.reviewed).toMatchObject({
        vercel: 1,
      });
    }
    for (const message of [
      registeredTwiceAt(144, 'user'),
      recorded.replace('+ Received  + 2', '+ Received  + 3'),
      recorded.replace('+     "second",\n    ],', '+     "second",\n+     "first",\n    ],'),
      recorded.replace('+     "first",\n+     "second",', '+     "second",\n+     "first",'),
      recorded.replace('inject-instrumentation.test.ts:146', 'probe.test.ts:146'),
    ]) {
      expect(judgedAt1650(INJECT_SUITE, name, [message], NODE_24).unexplained).toHaveLength(1);
    }
    // The Node.js probe's cases are not read.
    const node =
      'inject-instrumentation instrumentationInject without a project file runs every injected register in Node.js, in order';

    expect(judgedAt1650(INJECT_SUITE, node, [recorded], NODE_24).unexplained).toHaveLength(1);
  });

  it('read a span capture only where every poll of the runtime logs was refused', () => {
    const name =
      'otel-middleware-trace - proxy (nodejs runtime) traces a page rendered after NextResponse.next()';
    const refused = `poll 1: reading failed: ${LOGS_REFUSED}`;
    const readFailed = 'poll 2: reading failed: Error: vercel logs exited with code 1';

    for (const where of [CLOUDFLARE_24, NODE_24]) {
      expect(judgedAt1650(OTEL_SUITE, name, [EVERY_POLL_REFUSED], where).unexplained).toStrictEqual(
        [],
      );
    }
    for (const message of [
      spansNotCaptured([refused, 'poll 2: 1 span(s), 0 not ended, missing [Next.request]']),
      spansNotCaptured([refused, readFailed]),
      spansNotCaptured([refused], '[trace A] GET (Next.request) {http.target=/page}'),
      spansNotCaptured([]),
      spansNotCaptured([`poll 2: reading failed: ${LOGS_REFUSED}`]),
      logsRefusedAt(`${AT}/otel-middleware-trace/otel-middleware-trace.test.ts:240:21`),
    ]) {
      expect(judgedAt1650(OTEL_SUITE, name, [message], NODE_24).unexplained).toHaveLength(1);
    }
  });

  it('read a case’s own call for the runtime logs only where the harness refused it as recorded', () => {
    const recorded = logsRefusedAt(`${AT}/otel-span-end/otel-span-end.test.ts:25:42`);

    expect(
      judgedAt1650(SPAN_END_SUITE, SPAN_END_METRICS, [recorded], CLOUDFLARE_24).unexplained,
    ).toStrictEqual([]);

    for (const message of [
      recorded.replace(':1305:13', ':1306:13'),
      recorded.replace('Vercel CLI', 'CLI'),
      `${LOGS_REFUSED}\n    at elsewhere (/tmp/next-deploy.ts:1305:13)`,
      EVERY_POLL_REFUSED,
    ]) {
      expect(
        judgedAt1650(SPAN_END_SUITE, SPAN_END_METRICS, [message], NODE_24).unexplained,
      ).toHaveLength(1);
    }
    // The clock's case without Partial Prefetching reads no logs, and is not read.
    const clock =
      'partialPrefetching: false OpenTelemetry enabled: true still validates application clock reads inside startActiveSpan';

    expect(judgedAt1650(SPAN_END_SUITE, clock, [recorded], NODE_24).unexplained).toHaveLength(1);
  });

  it('read the image CDN on both targets under either Node.js, and not where no lane is named', () => {
    for (const { fullName, message } of SVG_FAILURES) {
      for (const where of [CLOUDFLARE_24, NODE_24, { target: 'cloudflare', node: '26' } as const]) {
        expect(judgedAt1650(SVG_SUITE, fullName, [message], where).unexplained).toStrictEqual([]);
      }

      expect(
        judgedAt1650(SVG_SUITE, fullName, [message], { target: 'node' }).unexplained,
      ).toHaveLength(1);
    }
  });

  it('read the fetch keyed by its tags at the lines 16.5 asks on, and not at 16.4’s', () => {
    const suite = 'test/e2e/app-dir/app-static/app-static.test.ts';
    const name =
      'app-dir static/dynamic handling new tags have been specified on subsequent fetch should not fetch from memory cache';

    expect(
      judgedAt1650(suite, name, [sameValueAt(169)], { ...NODE_26, release: RELEASE_16_5_1 })
        .unexplained,
    ).toStrictEqual([]);
    expect(
      judgedAt1650(suite, name, [sameValueAt(167)], { ...NODE_26, release: RELEASE_16_5_1 })
        .unexplained,
    ).toHaveLength(1);
  });

  it('read none of 16.4.5’s other readings', () => {
    const carried = new Set([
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
      'svg-rejection-by-the-image-optimizer',
      'the-_rsc-redirect-outside-minimal-mode',
      'x-vercel-cache',
    ]);
    const dropped = REVIEWED.filter(
      ({ next, record: anchor }) => next.version === '16.4.5' && !carried.has(anchor),
    );

    expect(dropped).not.toHaveLength(0);

    for (const entry of dropped) {
      const targets = entry.targets ?? (['cloudflare', 'node'] as const);

      for (const target of targets) {
        for (const message of recordedFor(entry)) {
          const { unexplained } = judgedAlone({ ...entry, next: RELEASE_16_5_0 }, target, message);

          expect({ record: entry.record, unexplained: unexplained.length }).toStrictEqual({
            record: entry.record,
            unexplained: 1,
          });
        }
      }
    }
  });
});

describe('a reading that needs another case to have passed beside it', () => {
  const PROGRESSING = streamCase('middleware', 'cancels stream making progress');
  const FAILURES = [
    { how: 'timed out', message: STREAM_TIMEOUT },
    { how: 'answered 500', message: streamRefusedAt(67, '1') },
  ];

  it.each(FAILURES)(
    'reads a stalled stream that $how where the route’s progressing stream passed',
    ({ message }) => {
      const verdict = streamCancelVerdict('middleware', message, jestCase(PROGRESSING, 'passed'));

      expect(verdict.unexplained).toStrictEqual([]);
      expect(verdict.cases.reviewed.environment).toBe(1);
    },
  );

  /** The same failure where the route's requests themselves fail: no cancellation is to blame. */
  it.each(FAILURES)('reads nothing where the progressing stream $how too', ({ message }) => {
    const progressing = jestCase(PROGRESSING, 'failed', [message]);
    const verdict = streamCancelVerdict('middleware', message, progressing);

    expect(verdict.unexplained).toStrictEqual([
      {
        suite: STREAM_CANCEL,
        fullName: streamCase('middleware', 'cancels stalled stream'),
        why: `reviewed (a-disconnect-on-cloudflare), but "${PROGRESSING}" did not pass beside it`,
      },
      { suite: STREAM_CANCEL, fullName: PROGRESSING, why: 'not reviewed' },
    ]);
  });

  it('reads nothing where the progressing stream did not run', () => {
    const progressing = jestCase(PROGRESSING, 'skipped');
    const verdict = streamCancelVerdict('middleware', STREAM_TIMEOUT, progressing);

    expect(verdict.unexplained).toHaveLength(1);
  });

  it('reads no 500 but where the case asks how much of its own stream was written', () => {
    const progressing = jestCase(PROGRESSING, 'passed');

    for (const message of [streamRefusedAt(65, '1'), streamRefusedAt(67, '0')]) {
      expect(streamCancelVerdict('middleware', message, progressing).unexplained).toHaveLength(1);
    }
  });

  /** workerd refuses the promise on the edge routes alone: a 500 on another is a failure of its own. */
  it('reads no 500 of a Node.js route', () => {
    const route = 'node app route handler';
    const progressing = jestCase(streamCase(route, 'cancels stream making progress'), 'passed');

    expect(streamCancelVerdict(route, STREAM_TIMEOUT, progressing).unexplained).toStrictEqual([]);
    expect(
      streamCancelVerdict(route, streamRefusedAt(67, '1'), progressing).unexplained,
    ).toHaveLength(1);
  });
});

const GATED = 'test/e2e/app-dir/expire-time/expire-time.test.ts';
const GATED_CASE = {
  ancestorTitles: ['expire-time'],
  title: 'should do a blocking revalidation when the cache entry has expired',
  fullName: 'expire-time should do a blocking revalidation when the cache entry has expired',
  status: 'failed',
  failureMessages: [GATE_PASSED],
};

/** The gated suite's result as the run writes it (`<suite>.results.json`). */
function gatedResult(cases: unknown[], runtimeErrors = 0) {
  return {
    numRuntimeErrorTestSuites: runtimeErrors,
    wasInterrupted: false,
    testResults: [
      { name: `/home/runner/work/nextjs/${GATED}`, status: 'failed', assertionResults: cases },
    ],
  };
}

describe('a shard judged by the workflow', () => {
  const dirs: string[] = [];
  const script = path.resolve(import.meta.dirname, '../src/judge-results.ts');

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function shard(
    results: Record<string, unknown>,
    listed = Object.keys(results),
    runnerFinished = true,
    {
      ended = [],
      population = '',
      target = 'node',
      records = [],
    }: {
      ended?: readonly string[];
      population?: string;
      target?: string;
      records?: readonly { readonly suite: string; readonly stage: string }[];
    } = {},
  ) {
    const base = mkdtempSync(path.join(os.tmpdir(), 'upwind-judge-results-'));
    dirs.push(base);
    const nextDir = path.join(base, 'nextjs');
    const output = path.join(base, 'deploy-results');
    const summary = path.join(base, 'summary.md');
    mkdirSync(path.join(nextDir, 'packages/next'), { recursive: true });
    writeFileSync(path.join(nextDir, 'packages/next/package.json'), '{"version":"16.4.3"}');
    mkdirSync(output);
    writeFileSync(path.join(output, 'expected-tests.txt'), `${listed.join('\n')}\n`);
    if (runnerFinished) {
      writeFileSync(path.join(output, 'runner-exit-code.txt'), '1\n');
    }
    if (ended.length > 0) {
      writeFileSync(path.join(output, 'watchdog.json'), JSON.stringify({ ended }));
    }
    for (const [suite, body] of Object.entries(results)) {
      mkdirSync(path.join(nextDir, path.dirname(suite)), { recursive: true });
      writeFileSync(path.join(nextDir, `${suite}.results.json`), JSON.stringify(body));
    }
    const recorded = path.join(base, 'deploy-records');
    mkdirSync(recorded);
    for (const [index, record] of records.entries()) {
      writeFileSync(path.join(recorded, `${String(index)}.json`), JSON.stringify(record));
    }
    const args = [script, '--next-dir', nextDir, '--results', output, '--records', recorded];
    const run = spawnSync(process.execPath, args, {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'],
        TARGET: target,
        SHARD: '3',
        NEXT_COMMIT: RELEASE.commit,
        GITHUB_STEP_SUMMARY: summary,
        POPULATION: population,
      },
    });
    return { run, output, summary };
  }

  it('passes a shard whose failures are all read, and keeps its verdict beside its results', () => {
    const { run, output, summary } = shard({ [GATED]: gatedResult([GATED_CASE]) });
    const verdict = JSON.parse(
      readFileSync(path.join(output, 'verdict.json'), 'utf8'),
    ) as ShardVerdict;

    expect(run.status).toBe(0);
    expect(verdict).toMatchObject({
      target: 'node',
      shard: 3,
      next: RELEASE,
      cases: { passed: 0, gates: 1, failed: 0 },
      read: [{ suite: GATED, reading: 'deploy-gate', record: 'expire-time' }],
    });
    expect(JSON.stringify(verdict)).not.toContain('Failing test passed');
    expect(readFileSync(summary, 'utf8')).toContain('### `node`, Next.js 16.4.3 (29bbeab09981)');
  });

  it('heads a shard of what Next.js skips in deploy mode so, and reads its cases the same', () => {
    const { run, output, summary } = shard({ [GATED]: gatedResult([GATED_CASE]) }, [GATED], true, {
      population: 'skipped',
    });
    const verdict = JSON.parse(
      readFileSync(path.join(output, 'verdict.json'), 'utf8'),
    ) as ShardVerdict;

    expect(run.status).toBe(0);
    expect(verdict).toMatchObject({ population: 'skipped', cases: { gates: 1, failed: 0 } });
    expect(readFileSync(summary, 'utf8')).toContain(
      '### `node`, Next.js 16.4.3 (29bbeab09981): what Next.js skips in deploy mode',
    );
  });

  it('says nothing of a population in the verdict of a shard of the manifest’s suites', () => {
    const { output } = shard({ [GATED]: gatedResult([GATED_CASE]) });
    const verdict = JSON.parse(readFileSync(path.join(output, 'verdict.json'), 'utf8')) as Record<
      string,
      unknown
    >;

    expect(verdict).not.toHaveProperty('population');
  });

  it('fails a shard whose read failure comes with an error of the file’s own', () => {
    // As Jest 29.7 writes an `afterAll` hook's error beside a failed case: the file's runtime error.
    const { run, summary } = shard({ [GATED]: gatedResult([GATED_CASE], 1) });

    expect(run.status).toBe(1);
    expect(readFileSync(summary, 'utf8')).toContain(
      `- \`${GATED}\`: Jest reported an error of the file outside its cases`,
    );
  });

  it('fails a shard whose runner did not finish, though every suite left a result', () => {
    // As on 2026-10-27: every suite's result written, and the runner stopped at its time limit.
    const { run, output, summary } = shard({ [GATED]: gatedResult([GATED_CASE]) }, [GATED], false);
    const verdict = JSON.parse(
      readFileSync(path.join(output, 'verdict.json'), 'utf8'),
    ) as ShardVerdict;

    expect(run.status).toBe(1);
    expect(verdict).toMatchObject({ runnerFinished: false, unexplained: [] });
    expect(readFileSync(summary, 'utf8')).toContain('**1 shard whose runner did not finish:** 3.');
  });

  it('names a suite whose Jest process the watchdog ended, without failing the shard for it', () => {
    const { run, output, summary } = shard({ [GATED]: gatedResult([GATED_CASE]) }, [GATED], true, {
      ended: [GATED],
    });
    const verdict = JSON.parse(
      readFileSync(path.join(output, 'verdict.json'), 'utf8'),
    ) as ShardVerdict;

    expect(run.status).toBe(0);
    expect(verdict.ended).toStrictEqual([GATED]);
    expect(readFileSync(summary, 'utf8')).toContain(
      `whose Jest process did not exit after its result, and was ended`,
    );
  });

  it('fails a shard with a failure nobody reviewed, or a suite that left no result', () => {
    const unread = {
      ...GATED_CASE,
      fullName: 'expire-time something else',
      failureMessages: ['Error: 500'],
    };
    const listed = [GATED, 'test/e2e/never-started.test.ts'];
    const { run, summary } = shard({ [GATED]: gatedResult([unread]) }, listed);
    const text = readFileSync(summary, 'utf8');

    expect(run.status).toBe(1);
    expect(text).toContain(`- \`${GATED}\` › expire-time something else: not reviewed (shard 3)`);
    expect(text).toContain('- `test/e2e/never-started.test.ts`: left no result (shard 3)');
  });

  const UNREAD = {
    ...GATED_CASE,
    fullName: 'expire-time something else',
    failureMessages: ['Error: 500'],
  };

  it('names what another adapter failed, and what it did not build, without failing its shard', () => {
    const { run, output, summary } = shard({ [GATED]: gatedResult([UNREAD]) }, [GATED], true, {
      target: 'opennext',
      records: [
        { suite: GATED, stage: 'build' },
        { suite: 'test/e2e/of-another-shard.test.ts', stage: 'build' },
      ],
    });
    const verdict = JSON.parse(
      readFileSync(path.join(output, 'verdict.json'), 'utf8'),
    ) as ShardVerdict;
    const text = readFileSync(summary, 'utf8');

    expect(run.status).toBe(0);
    expect(verdict).toMatchObject({ target: 'opennext', cases: { failed: 1 } });
    expect(verdict.stopped).toStrictEqual({ [GATED]: 'build' });
    expect(text).toContain(`- \`${GATED}\` › expire-time something else: not reviewed (shard 3)`);
    expect(text).toContain(`- \`${GATED}\`: not built (shard 3)`);
  });

  it('fails another adapter’s shard where a suite left no result, or none that can be read', () => {
    const listed = [GATED, 'test/e2e/never-started.test.ts'];
    const missing = shard({ [GATED]: gatedResult([GATED_CASE]) }, listed, true, {
      target: 'vinext',
    });
    const unreadable = shard({ [GATED]: 'not a result of Jest’s' }, [GATED], true, {
      target: 'vinext',
    });

    expect(missing.run.status).toBe(1);
    expect(unreadable.run.status).toBe(1);
  });
});

function verdictOf(shard: number, passed: number): ShardVerdict {
  return {
    version: 1,
    target: 'node',
    next: RELEASE,
    shard,
    suites: { listed: 2, missing: [] },
    cases: {
      passed,
      gates: 1,
      reviewed: { vercel: 2, upstream: 0, environment: 0 },
      skipped: 1,
      failed: 0,
    },
    unexplained: [],
    read: [],
    passedAnyway: [],
  };
}

describe('a run’s verdicts summed for its report', () => {
  const dirs: string[] = [];
  const script = path.resolve(import.meta.dirname, '../src/report-results.ts');

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('sums each target’s shards and names those that left no verdict', () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'upwind-report-results-'));
    dirs.push(base);
    for (const [name, verdict] of [
      ['deploy-results-7-1-node-1', verdictOf(1, 10)],
      ['deploy-results-7-1-node-3', verdictOf(3, 5)],
    ] as const) {
      mkdirSync(path.join(base, name));
      writeFileSync(path.join(base, name, 'verdict.json'), JSON.stringify(verdict));
    }
    const matrix = { include: [1, 2, 3].map((shard) => ({ target: 'node', shard })) };
    const run = spawnSync(process.execPath, [script, '--dir', base], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'], MATRIX: JSON.stringify(matrix) },
    });

    expect(run.status).toBe(0);
    expect(run.stdout).toContain('| 4 | 15 | 2 | 4 | 0 | 0 | 2 | 0 |');
    expect(run.stdout).toContain('**1 shard left no verdict:** 2.');
  });

  /** A night's run has a lane for each Node.js: one target's shards under each are summed apart. */
  it('sums each lane apart, a target under each Node.js the run names', () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'upwind-report-results-'));
    dirs.push(base);
    for (const [name, verdict] of [
      ['deploy-results-7-1-node-node24-1', { ...verdictOf(1, 10), node: '24' }],
      ['deploy-results-7-1-node-node26-1', { ...verdictOf(1, 3), node: '26' }],
    ] as const) {
      mkdirSync(path.join(base, name));
      writeFileSync(path.join(base, name, 'verdict.json'), JSON.stringify(verdict));
    }
    const matrix = {
      include: ['24', '26'].flatMap((node) =>
        [1, 2].map((shard) => ({ target: 'node', node, shard })),
      ),
    };
    const run = spawnSync(process.execPath, [script, '--dir', base], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'], MATRIX: JSON.stringify(matrix) },
    });
    const [under24, under26] = run.stdout.split('### ').slice(1);

    expect(run.status).toBe(0);
    expect(under24).toContain('`node, Node.js 24`');
    expect(under24).toContain('| 2 | 10 | 1 | 2 | 0 | 0 | 1 | 0 |');
    expect(under24).toContain('**1 shard left no verdict:** 2.');
    expect(under26).toContain('`node, Node.js 26`');
    expect(under26).toContain('| 2 | 3 | 1 | 2 | 0 | 0 | 1 | 0 |');
    expect(under26).toContain('**1 shard left no verdict:** 2.');
  });

  it('finds the one artifact a run kept, unpacked without a directory of its own', () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'upwind-report-results-'));
    dirs.push(base);
    mkdirSync(path.join(base, 'results'));
    writeFileSync(path.join(base, 'verdict.json'), JSON.stringify(verdictOf(1, 7)));
    writeFileSync(path.join(base, 'results', 'feed.test.ts.json'), '{}');
    const matrix = { include: [{ target: 'node', shard: 1 }] };
    const run = spawnSync(process.execPath, [script, '--dir', base], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'], MATRIX: JSON.stringify(matrix) },
    });

    expect(run.status).toBe(0);
    expect(run.stdout).toContain('| 2 | 7 | 1 | 2 | 0 | 0 | 1 | 0 |');
    expect(run.stdout).not.toContain('left no verdict');
  });
});
