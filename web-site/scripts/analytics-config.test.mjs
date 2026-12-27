import assert from 'node:assert/strict';
import test from 'node:test';

import { TEST_HOSTNAME } from '../src/lib/analytics/config.ts';

/** As `posthog-js` asks, when it starts: `internal_or_test_user_hostname.test(location.hostname)`. */
const isInternal = (hostname) => TEST_HOSTNAME.test(hostname);

test('counts a visitor on any of the site’s own names, the domain it had before included', () => {
  for (const hostname of [
    'upwind.surf',
    'www.upwind.surf',
    'stayingupwind.com',
    'www.stayingupwind.com',
  ]) {
    assert.equal(isInternal(hostname), false, hostname);
  }
});

test('marks a visitor on this machine, a preview or a deployment’s own address as internal', () => {
  for (const hostname of [
    'localhost',
    '127.0.0.1',
    '[::1]',
    'preview.upwind.surf',
    'preview.stayingupwind.com',
    // The same commit, built by Vercel, and a preview of a branch there.
    'stayingupwind.vercel.app',
    'stayingupwind-git-topic.vercel.app',
    'upwind.example.workers.dev',
  ]) {
    assert.equal(isInternal(hostname), true, hostname);
  }
});

test('marks a host that only looks like one of the site’s names', () => {
  for (const hostname of [
    // A name of the site as the start or the end of another.
    'upwind.surf.example.org',
    'stayingupwind.com.example.org',
    'notupwind.surf',
    'example-upwind.surf',
    // A dot the pattern left unescaped would match any character here.
    'upwindXsurf',
    'wwwXupwind.surf',
    'stayingupwindXcom',
    // `www` once, and nothing else in its place.
    'www.www.upwind.surf',
    'www2.upwind.surf',
    'upwind.surf.',
    '',
  ]) {
    assert.equal(isInternal(hostname), true, hostname);
  }
});
