import { describe, expect, it } from 'vitest';

import { AuditError } from '../src/dependencies.ts';
import { auditPlan, holdsOf, type Refusal } from '../src/plan-refusal.ts';
import type { PlannedFunction } from '../src/plan.ts';
import { functionsOf } from '../src/split.ts';
import {
  accountOf,
  type Application,
  FRAMEWORK,
  MIB,
  moduleOf,
  routesOf,
  type Units,
} from './split-accounts.ts';

/** What the errors that refuse an application for its size say there is in it to act on. */

/** The digests of two files of `public/`. */
const LOGO = 'a'.repeat(64);
const PHOTO = 'b'.repeat(64);

/** The error a plan of that application is refused with, or `undefined`. */
async function refusalOf(application: Application): Promise<unknown> {
  const refusal = await auditOf(application);
  return refusal?.error;
}

function auditOf(application: Application): Promise<Refusal | undefined> {
  const account = accountOf(application);
  return auditPlan(functionsOf(account), account);
}

const IN_EVERY =
  "is in every Worker of this application, whatever its routes: Next.js's server, the instrumentation hook, the middleware, the error pages and the small files of public/.";
const HOW = 'https://upwind.surf/docs/develop/large-apps';

describe('a plan that no Worker would take', () => {
  it('is refused for the one route too large for any, by its largest files', async () => {
    const refusal = await refusalOf({
      units: [
        [['/a'], ['c:/app/lib/data.js']],
        [['/big'], ['c:/app/lib/data.js', 'w:codec-1f.wasm', 'f:public/words.txt', 'c:/app/s.js']],
      ],
      weights: {
        ...FRAMEWORK,
        'c:/app/lib/data.js': 40,
        'w:codec-1f.wasm': 20,
        'f:public/words.txt': 5,
        'c:/app/s.js': 0.01,
      },
    });

    expect(refusal).toBeInstanceOf(AuditError);
    expect(String(refusal)).toBe(
      [
        'AuditError: @stayingupwind/adapter: /big does not fit in a Worker. With what every Worker of this application carries, it comes to about 69.0 MiB, over the 64.0 MiB limit, and a route is not divided between Workers.',
        'It needs about 65.0 MiB by itself. The largest files:',
        '  lib/data.js: 40.0 MiB, which 2 routes share',
        '  lib/codec.wasm: 20.0 MiB',
        '  public/words.txt: 5.0 MiB',
        `About 4.0 MiB ${IN_EVERY}`,
        `How to make a Function smaller, and when its routes can be split: ${HOW}`,
      ].join('\n'),
    );
  });

  it('is refused for every route too large for any, however many, by what those share', async () => {
    const { units, weights } = routesOf(300, 1);
    const sdk = 'c:/app/lib/sdk.js';
    const large = units.slice(0, 40).map(([ids, pieces]) => [ids, [...pieces, sdk]] as const);
    const own = Object.fromEntries(large.map(([, [piece]], at) => [piece, 40 - at]));
    const said = String(
      await refusalOf({
        units: [...large, ...units.slice(40)],
        weights: { ...weights, ...own, [sdk]: 60 },
      }),
    ).split('\n');

    // The least of them is past the limit by a MiB: 1 of its own beside 60 and 4.
    expect(said[0]).toBe(
      'AuditError: @stayingupwind/adapter: 40 of the 300 routes do not fit in a Worker. With what every Worker of this application carries, each comes to more than the 64.0 MiB limit, and a route is not divided between Workers:',
    );
    expect(said.slice(1, 3)).toStrictEqual(['  /r000: 104.0 MiB', '  /r001: 103.0 MiB']);
    expect(said.slice(20, 25)).toStrictEqual([
      '  /r019: 85.0 MiB',
      '  and 20 more',
      'The largest files that these routes need:',
      '  lib/sdk.js: 60.0 MiB, which 40 routes share',
      '  r000.js: 40.0 MiB',
    ]);
  });

  it('is refused for what every Worker carries, by whose it is and by its largest files', async () => {
    const said = String(
      await refusalOf({
        units: [
          [['/a'], ['c:/app/a.js']],
          [['/b'], ['c:/app/b.js']],
        ],
        weights: {
          ...FRAMEWORK,
          'c:/app/a.js': 1,
          'c:/app/b.js': 1,
          'c:/app/lib/tracing.js': 50,
          'c:/app/layout.js': 9,
        },
        modules: [
          moduleOf('runtime.json', 6),
          moduleOf('app.cjs', 1),
          moduleOf(`blobs/${LOGO}`, 0.2),
          moduleOf(`blobs/${PHOTO}`, 0.2),
        ],
        statics: [LOGO, PHOTO],
        parts: [
          ['the instrumentation hook', ['c:/app/lib/tracing.js']],
          ['the middleware', ['c:/app/middleware.js', 'c:/app/lib/tracing.js']],
          ['/_not-found', ['c:/app/layout.js', 'c:/app/lib/tracing.js']],
          ['/500', ['c:/app/layout.js']],
        ],
      }),
    ).split('\n');

    expect(said.slice(0, -1)).toStrictEqual([
      'AuditError: @stayingupwind/adapter: no split of the routes brings this application within the 64.0 MiB limit: what every Worker of it carries is past that by itself.',
      `About 70.4 MiB ${IN_EVERY} Of that, 50.0 MiB is the instrumentation hook, 1.0 MiB is the middleware, 9.0 MiB is the not-found page with its layout (/_not-found). The largest files:`,
      '  lib/tracing.js: 50.0 MiB',
      '  layout.js: 9.0 MiB',
      '  runtime.json: 6.0 MiB',
      '  next/server.js: 3.0 MiB',
      '  middleware.js: 1.0 MiB',
      '  2 static files, such as those of public/: 0.4 MiB',
    ]);
  });

  it('is refused for a Pages Router that is too large, whose pages stay together', async () => {
    const data = '/_next/data/build/about.json';
    const said = String(
      await refusalOf({
        units: [
          [
            ['/', '/about', data],
            ['c:/app/home.js', 'c:/app/about.js'],
          ],
        ],
        weights: { ...FRAMEWORK, 'c:/app/home.js': 40, 'c:/app/about.js': 40 },
        kind: 'pages',
      }),
    );

    expect(said.split('\n', 1)[0]).toBe(
      'AuditError: @stayingupwind/adapter: the Pages Router with all of its pages (/, /about) does not fit in a Worker. With what every Worker of this application carries, it comes to about 84.0 MiB, over the 64.0 MiB limit, and its pages are not divided between Workers.',
    );
  });

  it('is refused for routes that would take more Workers than a deployment has', async () => {
    const said = String(await refusalOf(routesOf(40, 50))).split('\n');

    expect(said[0]).toBe(
      'AuditError: @stayingupwind/adapter: the routes of this application do not fit in 32 Workers of 64.0 MiB, the most app Functions a deployment has. The largest routes, each by what it needs itself:',
    );
    expect(said.slice(20, 23)).toStrictEqual([
      '  /r019: 50.0 MiB',
      '  and 20 more',
      `About 4.0 MiB ${IN_EVERY}`,
    ]);
  });

  it('is not refused for what it expects to come out a little past the limit', async () => {
    // 66 MiB, and the plan may have misjudged it by 3: what is built is weighed.
    await expect(refusalOf(routesOf(3, 62))).resolves.toBeUndefined();
    await expect(refusalOf(routesOf(3, 64))).resolves.toBeInstanceOf(AuditError);
  });

  it('is not refused where leaving prerendered pages out may still bring it within', async () => {
    const application: Application = {
      units: [
        [['/a'], ['c:/app/a.js']],
        [['/big'], ['c:/app/big.js', 'b:1', 'b:2']],
      ],
      weights: { ...FRAMEWORK, 'c:/app/a.js': 1, 'c:/app/big.js': 30, 'b:1': 40, 'b:2': 40 },
    };
    const heavier = { ...application.weights, 'c:/app/big.js': 70 };

    await expect(refusalOf({ ...application, atLeast: [] })).resolves.toBeUndefined();
    expect(String(await refusalOf(application))).toContain('it comes to about 114.0 MiB');
    expect(String(await refusalOf({ ...application, weights: heavier, atLeast: [] }))).toContain(
      'it comes to about 74.0 MiB',
    );
  });

  it('is refused for the pages that are left out for none of its routes', async () => {
    const said = String(
      await refusalOf({
        units: [
          [['/a'], ['c:/app/a.js', 'b:1']],
          [['/posts'], ['b:1', 'b:2']],
        ],
        weights: { ...FRAMEWORK, 'c:/app/a.js': 1, 'b:1': 40, 'b:2': 70 },
        atLeast: [
          ['b:1', ['/a']],
          ['b:2', ['/posts']],
        ],
      }),
    );

    expect(said).toContain('/posts does not fit in a Worker.');
    expect(said).toContain('It needs about 70.0 MiB by itself.');
  });

  it('is refused by nothing of the pages that may be left out, of which it does not speak', async () => {
    const said = String(
      await refusalOf({
        units: [[['/a'], ['c:/app/a.js', 'b:1']]],
        weights: { ...FRAMEWORK, 'c:/app/a.js': 1, 'c:/app/lib/tracing.js': 70, 'b:1': 40 },
        atLeast: [],
      }),
    ).split('\n');

    expect(said.slice(1, -1)).toStrictEqual([
      `About 74.0 MiB ${IN_EVERY} The largest files:`,
      '  lib/tracing.js: 70.0 MiB',
      '  next/server.js: 3.0 MiB',
      '  middleware.js: 1.0 MiB',
    ]);
  });

  it('is not refused for the files of packages, which a Function is made without', async () => {
    const words = 'node_modules/words/words.dat';
    const units: Units = [
      [['/a'], ['c:/app/a.js']],
      [['/b'], ['c:/app/b.js', `f:${words}`]],
    ];
    const weights = { ...FRAMEWORK, 'c:/app/a.js': 1, 'c:/app/b.js': 10, [`f:${words}`]: 60 };
    const heavier = { ...weights, 'c:/app/b.js': 70 };
    const ofPackages = [words];

    expect(String(await refusalOf({ units, weights }))).toContain('it comes to about 74.0 MiB');
    await expect(refusalOf({ units, weights, ofPackages })).resolves.toBeUndefined();
    expect(String(await refusalOf({ units, weights: heavier, ofPackages }))).toMatch(
      /it comes to about 74\.0 MiB, .*\nIt needs about 70\.0 MiB by itself\. The largest files:\n {2}b\.js: 70\.0 MiB\nAbout/u,
    );
  });

  it('is not refused for those every Function has, and speaks of none of them', async () => {
    const words = 'node_modules/words/words.dat';
    const units: Units = [[['/a'], ['c:/app/a.js']]];
    const weights = { ...FRAMEWORK, 'c:/app/a.js': 1, [`f:${words}`]: 70 };
    const heavier = { ...weights, 'c:/app/lib/tracing.js': 70 };
    const ofPackages = [words];

    expect(String(await refusalOf({ units, weights }))).toContain(
      'About 74.0 MiB is in every Worker',
    );
    await expect(refusalOf({ units, weights, ofPackages })).resolves.toBeUndefined();

    const said = String(await refusalOf({ units, weights: heavier, ofPackages }));

    expect(said).toContain('About 74.0 MiB is in every Worker');
    expect(said).not.toContain('words.dat');
  });
});

describe('the Function that settles whether a plan is refused', () => {
  const own = { 'c:/app/a.js': 1, 'c:/app/b.js': 2, 'c:/app/large.js': 70, 'c:/app/larger.js': 80 };
  const units: Units = [
    [['/a'], ['c:/app/a.js']],
    [['/b'], ['c:/app/b.js']],
    [['/large'], ['c:/app/large.js']],
    [['/larger'], ['c:/app/larger.js']],
  ];

  it('is the smallest of the routes too large for any, under the name the plan has for it', async () => {
    const refusal = await auditOf({ units, weights: { ...FRAMEWORK, ...own } });
    const settled = refusal?.settledBy;

    expect(settled).toStrictEqual({ name: 'app-3', ids: ['/large'] });
  });

  it('is the smallest route there is where what every Worker carries is past the limit', async () => {
    const weights = { ...FRAMEWORK, ...own, 'c:/app/lib/tracing.js': 70 };

    await expect(auditOf({ units, weights })).resolves.toMatchObject({
      settledBy: { ids: ['/a'] },
    });
  });

  it('is what the plan puts together where only the number of Workers is the matter', async () => {
    // 31 Functions of a route each, and the last of the 32 with the nine left.
    const refusal = await auditOf(routesOf(40, 50));

    expect(refusal?.settledBy.ids).toHaveLength(9);
  });
});

/** A Function a plan expected within the limit, and which came out a MiB past it. */
function planned(ids: readonly string[]): PlannedFunction {
  return { name: 'app', ids, bytes: 64 * MIB, codeBytes: 64 * MIB };
}

describe('what a Function built past the limit is said to hold', () => {
  it('is its one route, by the largest files', () => {
    const account = accountOf({
      units: [[['/big'], ['c:/app/big.js']]],
      weights: { ...FRAMEWORK, 'c:/app/big.js': 61 },
    });

    expect(holdsOf(planned(['/big']), account)).toBe(
      [
        'It holds /big alone, and a route is not divided between Workers. That comes to about 61.0 MiB by itself. The largest files:',
        '  big.js: 61.0 MiB',
        `About 4.0 MiB ${IN_EVERY}`,
      ].join('\n'),
    );
  });

  it('is its routes, the first of them by name, and what they share once', () => {
    const ids = ['/a', '/b', '/c', '/d', '/e', '/f', '/g'];
    const shared = 'c:/app/lib/shared.js';
    const account = accountOf({
      units: ids.map((id) => [[id], [shared]] as const),
      weights: { ...FRAMEWORK, [shared]: 61 },
    });

    expect(holdsOf(planned(ids), account).split('\n').slice(0, 2)).toStrictEqual([
      'It holds 7 routes (/a, /b, /c, /d, /e and 2 more). What they need comes to about 61.0 MiB by itself. The largest files:',
      '  lib/shared.js: 61.0 MiB, which 7 routes share',
    ]);
  });
});
