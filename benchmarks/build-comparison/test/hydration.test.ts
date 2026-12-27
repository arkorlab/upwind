import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { probeHydration } from '../src/probes/browser.ts';

test('an unavailable browser check cannot be counted as successful', async (t) => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'playwright') throw new Error('simulated missing dependency');
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const result = await probeHydration({});
  assert.equal(result.ok, false);
  assert.match(result.skipped, /Playwright/);
  assert.equal(result.checks.length, 0);
});
