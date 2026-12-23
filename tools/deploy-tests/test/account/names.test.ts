import { describe, expect, it } from 'vitest';

import {
  appOf,
  appOfRoute,
  isRunId,
  mayDelete,
  mintAppName,
  readAppName,
  STALE_MS,
} from '../../src/account/names.ts';

const RUN = '20123456789';
/** 2026-12-24T12:00:00Z. */
const NOW = 1_798_113_600_000;
const DOMAIN = 'example.com';
/** Every name an adapter's command makes for an application, by its kind. */
const NAMES = {
  script: ['', '-agent', '-cache', '-cache-read', '-edge', '-prefetch'],
  bucket: ['-artifacts', '-cache'],
  kv: ['-vinext-kv-cache'],
} as const;

describe('the names of a run', () => {
  it('names an application within what a project may be called', () => {
    const name = mintAppName(RUN, NOW);

    expect(name).toMatch(/^dt-20123456789-[\da-z]{9}$/u);
    expect(name).toHaveLength(24);
    expect(readAppName(name)).toStrictEqual({ name, runId: RUN, madeAt: NOW });
  });

  it('refuses a run id that would leave no room', () => {
    expect(isRunId('123456789012')).toBe(false);
    expect(() => mintAppName('123456789012', NOW)).toThrow('1 to 11 digits');
    expect(() => mintAppName('0', NOW)).toThrow('1 to 11 digits');
  });

  it('reads the application back from everything made for it', () => {
    const name = mintAppName(RUN, NOW);
    const label = 'bi4552anfteltppecyyev2gfm';
    for (const kind of ['script', 'bucket', 'kv'] as const) {
      expect(NAMES[kind].map((end) => appOf(kind, `${name}${end}`)?.name)).toStrictEqual(
        NAMES[kind].map(() => name),
      );
    }

    expect(appOf('script', `${name}-${label}-app-12`)?.name).toBe(name);
    expect(appOf('script', `${name}-${label}-mw`)?.name).toBe(name);
    expect(appOf('kv', `upwind:${name}:edge-state`)?.name).toBe(name);
    expect(appOf('bucket', `upwind--${name}--deploy-lock`)?.name).toBe(name);
    expect(appOfRoute(`${name}.${DOMAIN}/*`, DOMAIN)?.name).toBe(name);
  });

  it.each([
    ['script', 'dt-shop'],
    ['script', 'www'],
    ['script', `dt-${RUN}-6lrojz3cm-shop`],
    ['script', `my-dt-${RUN}-6lrojz3cm`],
    ['script', `dt-${RUN}-6lrojz3cm-edge-2`],
    ['script', `dt-${RUN}-6LROJZ3CM`],
    ['script', `dt-0${RUN.slice(1)}-6lrojz3cm`],
    ['bucket', `dt-${RUN}-6lrojz3cm`],
    ['bucket', `dt-${RUN}-6lrojz3cm-backups`],
    ['kv', `upwind:shop:edge-state`],
    ['kv', `dt-${RUN}-6lrojz3cm`],
  ] as const)('leaves the %s %s to whoever made it', (kind, name) => {
    expect(appOf(kind, name)).toBeUndefined();
  });

  it.each([
    `*.${DOMAIN}/*`,
    `www.${DOMAIN}/*`,
    `${DOMAIN}/*`,
    `dt-${RUN}-6lrojz3cm.${DOMAIN}/api/*`,
    `dt-${RUN}-6lrojz3cm.other.com/*`,
    `a.dt-${RUN}-6lrojz3cm.${DOMAIN}/*`,
  ])('leaves the route %s to whoever made it', (pattern) => {
    expect(appOfRoute(pattern, DOMAIN)).toBeUndefined();
  });

  it('deletes what this run made, and what another made a day ago where it is asked to', () => {
    const reach = { runId: RUN, stale: true, now: NOW + 60_000 };
    const old = readAppName(mintAppName('111', NOW - STALE_MS - 7_200_000));
    // Made in the last minute of an hour, and less than a day old a day after that hour began.
    const recent = readAppName(mintAppName('111', NOW - STALE_MS + 3_540_000));
    const own = readAppName(mintAppName(RUN, NOW));

    expect(mayDelete(own, reach)).toBe(true);
    expect(mayDelete(old, reach)).toBe(true);
    expect(mayDelete(old, { ...reach, stale: false })).toBe(false);
    expect(mayDelete(recent, reach)).toBe(false);
    expect(mayDelete(undefined, reach)).toBe(false);
  });
});
