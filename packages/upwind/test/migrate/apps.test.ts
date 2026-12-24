import { describe, expect, it } from 'vitest';

import { runsNextHere } from '../../src/migrate/apps.ts';

describe('a script that says its package is an app', () => {
  it.each([
    'next build',
    'next',
    'next -p 3000',
    'next dev --port 3000 --turbopack',
    'NODE_ENV=production next build && node post.js',
    'dotenv -e .env -- next build',
    'upwind build',
    'next build .',
  ])('builds or serves it: %s', (script) => {
    expect(runsNextHere({ any: script })).toBe(true);
  });

  it.each([
    'tsc',
    'next build ../../apps/web',
    'next ../web',
    'cd ../web && next build',
    'pnpm --filter web next build',
    'pnpm -C ../web next build',
    'npm install next upwind',
    'upwind deploy',
    'next-sitemap',
  ])('does not: %s', (script) => {
    expect(runsNextHere({ any: script })).toBe(false);
  });
});
