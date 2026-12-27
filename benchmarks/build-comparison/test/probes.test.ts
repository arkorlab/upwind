/**
 * The probes, held to a server that is right and to servers that are each wrong in one way.
 *
 *   node --test test/
 *
 * Every case that names a fault names the features that must fail because of it, and requires
 * every other feature to keep passing: a probe that fails on the wrong thing is as much a bug as
 * one that passes on it.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { type FixtureName, runProbes } from '../src/probes/index.ts';
import { type Fault, startFakeApp } from './fake-app.ts';

async function failedFeatures(
  fixture: FixtureName,
  faults: readonly Fault[],
  expectedToken = 'bench-edit-initial',
): Promise<string[]> {
  const app = await startFakeApp(fixture, { faults });
  try {
    const report = await runProbes(fixture, {
      baseUrl: app.baseUrl,
      serverStartedAtMs: app.startedAtMs,
      editToken: expectedToken,
      fixtureDir: path.join(import.meta.dirname, '..', 'fixtures', fixture),
      browser: false,
    });
    const failed = report.features
      .filter((feature) => !feature.ok)
      .map((feature) => feature.feature);
    assert.equal(report.ok, failed.length === 0);
    return failed.sort();
  } finally {
    await app.close();
  }
}

const CORE_CASES: readonly (readonly [Fault, readonly string[]])[] = [
  ['http-500', ['assets', 'cookie-page', 'og-image', 'source-edit', 'static-page']],
  ['truncated-document', ['assets', 'cookie-page', 'source-edit', 'static-page']],
  ['document-as-text', ['cookie-page', 'static-page']],
  ['later-documents-cut', ['cookie-page', 'static-page']],
  ['static-rendered-on-demand', ['static-page']],
  ['cookie-response-shared', ['cookie-page']],
  ['cookie-publicly-cacheable', ['cookie-page']],
  ['og-truncated', ['og-image']],
  ['og-blank', ['og-image']],
  ['og-ignores-title', ['og-image']],
  ['stale-edit-token', ['source-edit']],
  ['missing-asset', ['assets']],
  ['asset-answered-with-a-page', ['assets']],
];

const CACHE_COMPONENTS_CASES: readonly (readonly [Fault, readonly string[]])[] = [
  [
    'http-500',
    [
      'assets',
      'cache-components',
      'source-edit',
      'shell-arrival',
      'shell-entry-age',
      'streaming',
      'tag-revalidation',
    ],
  ],
  [
    'truncated-document',
    [
      'assets',
      'cache-components',
      'source-edit',
      'shell-arrival',
      'shell-entry-age',
      'streaming',
      'tag-revalidation',
    ],
  ],
  [
    'document-as-text',
    ['cache-components', 'shell-arrival', 'shell-entry-age', 'streaming', 'tag-revalidation'],
  ],
  ['buffered-document', ['shell-arrival', 'streaming']],
  ['shell-rendered-on-demand', ['shell-entry-age']],
  ['dynamic-parts-prerendered', ['streaming']],
  ['entries-not-cached', ['cache-components', 'tag-revalidation']],
  ['revalidation-ignored', ['tag-revalidation']],
  ['revalidation-clears-everything', ['tag-revalidation']],
  ['stale-prerendered-shell', ['source-edit']],
  ['stale-edit-token', ['source-edit']],
  ['missing-asset', ['assets']],
  ['asset-answered-with-a-page', ['assets']],
];

test('a correct core build passes every probe', async () => {
  assert.deepEqual(await failedFeatures('core', []), []);
});

test('a correct cache-components build passes every probe', async () => {
  assert.deepEqual(await failedFeatures('cache-components', []), []);
});

for (const [fault, expected] of CORE_CASES) {
  test(`core: ${fault} fails ${expected.join(', ')} and nothing else`, async () => {
    assert.deepEqual(await failedFeatures('core', [fault]), [...expected].sort());
  });
}

for (const [fault, expected] of CACHE_COMPONENTS_CASES) {
  test(`cache-components: ${fault} fails ${expected.join(', ')} and nothing else`, async () => {
    assert.deepEqual(await failedFeatures('cache-components', [fault]), [...expected].sort());
  });
}

test('a build of an older source fails when the harness expects the new edit token', async () => {
  assert.deepEqual(await failedFeatures('core', [], 'bench-edit-r1-0123abcd'), ['source-edit']);
});
