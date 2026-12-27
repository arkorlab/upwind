import assert from 'node:assert/strict';
import test from 'node:test';

import { knownPath, safeUrl, sanitize } from '../src/lib/analytics/sanitize.ts';

const ORIGIN = 'https://upwind.surf';

function sent(event, properties, rest = {}) {
  return sanitize({ uuid: 'id', event, properties, ...rest }, ORIGIN);
}

test('keeps the paths that are pages and says only which part of the site any other was under', () => {
  for (const [path, reported] of [
    ['/', '/'],
    ['/ja', '/ja'],
    ['/ja/', '/ja'],
    ['/docs', '/docs'],
    ['/docs/', '/docs'],
    ['/docs/deploy/cloudflare', '/docs/deploy/cloudflare'],
    ['/ja/docs/deploy/cloudflare/', '/ja/docs/deploy/cloudflare'],
    ['/community', '/community'],
    ['/ja/community/', '/ja/community'],
    ['/community/acme', '/(unknown)'],
    ['/SKILL.md', '/SKILL.md'],
    ['/ja/SKILL.md', '/ja/(unknown)'],
    ['/SKILL.md/acme', '/(unknown)'],
    ['/acme/app', '/(unknown)'],
    ['/japan', '/(unknown)'],
    ['/ja/acme', '/ja/(unknown)'],
    ['/docsacme', '/(unknown)'],
    ['/docs/acme', '/docs/(unknown)'],
    ['/docs/deploy/cloudflare/acme', '/docs/(unknown)'],
    ['/ja/docs/acme', '/ja/docs/(unknown)'],
  ]) {
    assert.equal(knownPath(path), reported, path);
  }
});

test('keeps no query, fragment, credentials or path of another site', () => {
  assert.equal(safeUrl(`${ORIGIN}/docs?repo=acme#acme`, ORIGIN), `${ORIGIN}/docs`);
  assert.equal(safeUrl('https://me:acme@github.com/acme/app?q=1', ORIGIN), 'https://github.com/');
  assert.equal(safeUrl('$direct', ORIGIN), '$direct');
  assert.equal(safeUrl('acme', ORIGIN), undefined);
  assert.equal(safeUrl('android-app://acme', ORIGIN), undefined);
});

test('drops an event, a property and a field nobody has named', () => {
  assert.equal(sent('$snapshot', {}), null);
  assert.equal(sent('$copy_autocapture', { $selected_content: 'acme' }), null);
  const result = sent(
    'docs:search_results_view',
    { search_query: 'acme', search_query_length: 4, $new_in_the_sdk: 'acme' },
    {
      $set: { $internal_or_test_user: true, name: 'acme' },
      $set_once: { $initial_referrer: 'acme' },
    },
  );
  assert.deepEqual(result.properties, { search_query_length: 4 });
  assert.deepEqual(result.$set, { $internal_or_test_user: true });
  assert.ok(!JSON.stringify(result).includes('acme'));
});

test('adds where on the site an event happened, from the address it is sent with', () => {
  const { properties } = sent('$pageview', { $current_url: `${ORIGIN}/ja/docs/acme?x=acme` });
  assert.deepEqual(properties, {
    $current_url: `${ORIGIN}/ja/docs/(unknown)`,
    site_area: 'docs',
    site_locale: 'ja',
    docs_slug: '(unknown)',
  });
});

test('counts the community page as an area of its own, and no address under it', () => {
  for (const [path, reported, area] of [
    ['/ja/community', '/ja/community', 'community'],
    ['/ja/community/acme', '/ja/(unknown)', 'other'],
  ]) {
    const { properties } = sent('$pageview', { $current_url: `${ORIGIN}${path}` });
    assert.deepEqual(properties, {
      $current_url: `${ORIGIN}${reported}`,
      site_area: area,
      site_locale: 'ja',
    });
  }
});

test('keeps a campaign by name and nothing else in its place', () => {
  const { properties } = sent('$pageview', {
    utm_source: 'newsletter',
    utm_medium: 'me@acme.example',
    utm_campaign: 'https://acme.example',
    utm_content: 'acme-user',
    utm_term: 'acme',
    $session_entry_utm_source: 'newsletter',
    gclid: 'acme',
  });
  assert.deepEqual(properties, {
    utm_source: 'newsletter',
    $session_entry_utm_source: 'newsletter',
  });
});

test('keeps every point of a heatmap whose addresses become one', () => {
  const { properties } = sent('$$heatmap', {
    $heatmap_data: {
      [`${ORIGIN}/docs?repo=acme`]: [
        { x: 1, y: 1, type: 'click', target_fixed: false, text: 'acme' },
      ],
      [`${ORIGIN}/docs`]: [{ x: 2, y: 2 }],
    },
  });
  assert.deepEqual(properties.$heatmap_data, {
    [`${ORIGIN}/docs`]: [
      { x: 1, y: 1, type: 'click', target_fixed: false },
      { x: 2, y: 2 },
    ],
  });
});

test("keeps an error's kind and its frames in this site's scripts, never its message", () => {
  const frame = { platform: 'web:javascript', function: 'f', lineno: 1, colno: 2, in_app: true };
  const { properties } = sent('$exception', {
    $exception_list: [
      {
        type: 'AcmeBillingError',
        value: 'acme failed',
        mechanism: { type: 'generic', handled: false, synthetic: false, source: 'acme' },
        stacktrace: {
          type: 'raw',
          frames: [
            { ...frame, filename: 'chrome-extension://acme/content.js' },
            { ...frame, filename: `${ORIGIN}/docs/acme` },
            {
              ...frame,
              filename: `${ORIGIN}/_next/static/chunks/a.js?acme`,
              context_line: 'acme',
            },
          ],
        },
      },
    ],
  });
  assert.deepEqual(properties.$exception_list, [
    {
      type: 'OtherError',
      value: 'OtherError',
      mechanism: { type: 'generic', handled: false, synthetic: false },
      stacktrace: {
        type: 'raw',
        frames: [{ ...frame, filename: `${ORIGIN}/_next/static/chunks/a.js` }],
      },
    },
  ]);
});

test("keeps an element's tag, place and classes, never its words or attributes", () => {
  const { properties } = sent('$autocapture', {
    $el_text: 'acme',
    $external_click_url: 'https://claude.ai/new?q=acme',
    $elements_chain: 'a:href="acme"',
    $elements: [
      { tag_name: 'a', nth_child: 1, attr__class: 'x', attr__href: 'acme', $el_text: 'acme' },
    ],
  });
  assert.deepEqual(properties, {
    $elements: [{ tag_name: 'a', nth_child: 1, attr__class: 'x' }],
  });
});
