import type { FunctionModule } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { blobModuleName } from '../src/blobs.ts';
import type { RouteCode } from '../src/collect.ts';
import { AuditError } from '../src/dependencies.ts';
import type { BuiltFunction } from '../src/function.ts';
import { auditPlan, holdsOf, planWithRoom, type Refusal } from '../src/plan-refusal.ts';
import type { PlannedFunction } from '../src/plan.ts';
import { baseWeight, functionsOf, type SplitAccount, type SplitInput } from '../src/split.ts';

/** What the errors that refuse an application for its size say there is in it to act on. */

const MIB = 1024 * 1024;

function route(id: string, kind: RouteCode['kind'] = 'app-page'): RouteCode {
  return { id, kind, module: undefined, edge: undefined, chunks: [], wasm: [], assets: {} };
}

function moduleOf(name: string, mib: number): FunctionModule {
  const blob = { sha256: '0'.repeat(64), byteLength: mib * MIB, contentType: 'text/plain' };
  return { name, type: 'data', blob };
}

/** The digests of two files of `public/`. */
const LOGO = 'a'.repeat(64);
const PHOTO = 'b'.repeat(64);

type Units = readonly (readonly [ids: readonly string[], pieces: readonly string[]])[];

interface Application {
  /** Each unit's routes and the pieces it needs, all of them in `weights`. */
  readonly units: Units;
  /** What each piece weighs, in MiB: a unit's, or a file every Function carries. */
  readonly weights: Readonly<Record<string, number>>;
  /** The modules of every Function besides its code. */
  readonly modules?: FunctionModule[];
  /** The digests of the static files among them. */
  readonly statics?: readonly string[];
  /** The names of those that are there for the files of packages. */
  readonly ofPackages?: readonly string[];
  /** What the hook, the middleware and each error page need, in that order. */
  readonly parts?: readonly (readonly [part: string, pieces: readonly string[]])[];
  readonly kind?: RouteCode['kind'];
}

/** What each kind of piece is in the one Function: its code, or a module of its own. */
function moduleOfPiece(piece: string, mib: number): FunctionModule {
  const name = piece.slice(piece.indexOf(':') + 1);
  if (piece.startsWith('c:')) return { ...moduleOf('app.cjs', mib), type: 'commonjs' };
  if (piece.startsWith('w:')) return { ...moduleOf(name, mib), type: 'wasm' };
  return moduleOf(piece.startsWith('b:') ? blobModuleName(name) : name, mib);
}

/** The account of an application as `planSplit` makes it. */
function accountOf(application: Application): SplitAccount {
  const { weights, modules = [], statics, ofPackages, parts = [], kind } = application;
  const pieces = Object.entries(weights);
  const items = new Map(
    pieces.map(([name, mib]) => [name, { bytes: mib * MIB, code: /^[cw]:/u.test(name) }]),
  );
  const units = application.units.map(([ids, own]) => ({ ids, items: own, documents: 0 }));
  const bodies = pieces.filter(([piece]) => piece.startsWith('b:'));
  const single: Pick<BuiltFunction, 'packageModules' | 'wasm'> & {
    spec: Pick<BuiltFunction['spec'], 'modules'>;
  } = {
    wasm: [{ file: '/app/lib/codec.wasm', module: 'codec-1f.wasm' }],
    packageModules: new Set(ofPackages),
    spec: { modules: [...modules, ...pieces.map(([piece, mib]) => moduleOfPiece(piece, mib))] },
  };
  const input: SplitInput = {
    routes: units.flatMap(({ ids }) => ids.map((id) => route(id, kind))),
    shipped: bodies.map(([piece]) => {
      const owners = units.filter((unit) => unit.items.includes(piece));
      const routes = owners.flatMap(({ ids }) => ids);
      return { sha256: piece.slice(2), bytes: new Uint8Array(), routes };
    }),
    staticDigests: new Set(statics),
    manifests: [],
    single: single as BuiltFunction,
    every: new Set(),
    base: [],
    projectDir: '/app',
    distDir: '/app/.next',
    budget: { maxBytes: 40 * MIB, maxCodeBytes: 20 * MIB, onlyOverLimit: true },
    limitBytes: 64 * MIB,
  };
  return {
    input,
    units,
    items,
    base: baseWeight(input, units, items),
    baseParts: new Map(parts.map(([part, own]) => [part, new Set(own)])),
    code: new Map(
      [...items].filter(([, { code }]) => code).map(([name, { bytes }]) => [name, bytes]),
    ),
  };
}

/** The error a plan of that application is refused with, or `undefined`. */
function refusalOf(application: Application, pagesMayGo = false): unknown {
  return auditOf(application, pagesMayGo)?.error;
}

function auditOf(application: Application, pagesMayGo = false): Refusal | undefined {
  const account = accountOf(application);
  return auditPlan(functionsOf(account), account, pagesMayGo);
}

const FRAMEWORK = { 'c:/app/node_modules/next/server.js': 3, 'c:/app/middleware.js': 1 };
const IN_EVERY =
  "is in every Worker of this application, whatever its routes: Next.js's server, the instrumentation hook, the middleware, the error pages and the small files of public/.";
const HOW = 'https://upwind.surf/docs/develop/large-apps';

/** That many routes, each of a file of its own as heavy. */
function routesOf(count: number, mib: number): Application {
  const names = Array.from({ length: count }, (_, at) => `r${String(at).padStart(3, '0')}`);
  return {
    units: names.map((name) => [[`/${name}`], [`c:/app/${name}.js`]] as const),
    weights: {
      ...FRAMEWORK,
      ...Object.fromEntries(names.map((name) => [`c:/app/${name}.js`, mib])),
    },
  };
}

describe('a plan that no Worker would take', () => {
  it('is refused for the one route too large for any, by its largest files', () => {
    const refusal = refusalOf({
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

  it('is refused for every route too large for any, however many, by what those share', () => {
    const { units, weights } = routesOf(300, 1);
    const sdk = 'c:/app/lib/sdk.js';
    const large = units.slice(0, 40).map(([ids, pieces]) => [ids, [...pieces, sdk]] as const);
    const own = Object.fromEntries(large.map(([, [piece]], at) => [piece, 40 - at]));
    const said = String(
      refusalOf({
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

  it('is refused for what every Worker carries, by whose it is and by its largest files', () => {
    const said = String(
      refusalOf({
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

  it('is refused for a Pages Router that is too large, whose pages stay together', () => {
    const data = '/_next/data/build/about.json';
    const said = String(
      refusalOf({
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

  it('is refused for routes that would take more Workers than a deployment has', () => {
    const said = String(refusalOf(routesOf(40, 50))).split('\n');

    expect(said[0]).toBe(
      'AuditError: @stayingupwind/adapter: the routes of this application do not fit in 32 Workers of 64.0 MiB, the most app Functions a deployment has. The largest routes, each by what it needs itself:',
    );
    expect(said.slice(20, 23)).toStrictEqual([
      '  /r019: 50.0 MiB',
      '  and 20 more',
      `About 4.0 MiB ${IN_EVERY}`,
    ]);
  });

  it('is not refused for what it expects to come out a little past the limit', () => {
    // 66 MiB, and the plan may have misjudged it by 3: what is built is weighed.
    expect(refusalOf(routesOf(3, 62))).toBeUndefined();
    expect(refusalOf(routesOf(3, 64))).toBeInstanceOf(AuditError);
  });

  it('is not refused where leaving prerendered pages out may still bring it within', () => {
    const application: Application = {
      units: [
        [['/a'], ['c:/app/a.js']],
        [['/big'], ['c:/app/big.js', 'b:1', 'b:2']],
      ],
      weights: { ...FRAMEWORK, 'c:/app/a.js': 1, 'c:/app/big.js': 30, 'b:1': 40, 'b:2': 40 },
    };
    const heavier = { ...application.weights, 'c:/app/big.js': 70 };

    expect(refusalOf(application, true)).toBeUndefined();
    expect(String(refusalOf(application))).toContain('it comes to about 114.0 MiB');
    expect(String(refusalOf({ ...application, weights: heavier }, true))).toContain(
      'it comes to about 74.0 MiB',
    );
  });

  it('is refused by nothing of the pages that may be left out, of which it does not speak', () => {
    const said = String(
      refusalOf(
        {
          units: [[['/a'], ['c:/app/a.js', 'b:1']]],
          weights: { ...FRAMEWORK, 'c:/app/a.js': 1, 'c:/app/lib/tracing.js': 70, 'b:1': 40 },
        },
        true,
      ),
    ).split('\n');

    expect(said.slice(1, -1)).toStrictEqual([
      `About 74.0 MiB ${IN_EVERY} The largest files:`,
      '  lib/tracing.js: 70.0 MiB',
      '  next/server.js: 3.0 MiB',
      '  middleware.js: 1.0 MiB',
    ]);
  });

  it('is not refused for the files of packages, which a Function is made without', () => {
    const words = 'node_modules/words/words.dat';
    const units: Units = [
      [['/a'], ['c:/app/a.js']],
      [['/b'], ['c:/app/b.js', `f:${words}`]],
    ];
    const weights = { ...FRAMEWORK, 'c:/app/a.js': 1, 'c:/app/b.js': 10, [`f:${words}`]: 60 };
    const heavier = { ...weights, 'c:/app/b.js': 70 };
    const ofPackages = [words];

    expect(String(refusalOf({ units, weights }))).toContain('it comes to about 74.0 MiB');
    expect(refusalOf({ units, weights, ofPackages })).toBeUndefined();
    expect(String(refusalOf({ units, weights: heavier, ofPackages }))).toMatch(
      /it comes to about 74\.0 MiB, .*\nIt needs about 70\.0 MiB by itself\. The largest files:\n {2}b\.js: 70\.0 MiB\nAbout/u,
    );
  });

  it('is not refused for those every Function has, and speaks of none of them', () => {
    const words = 'node_modules/words/words.dat';
    const units: Units = [[['/a'], ['c:/app/a.js']]];
    const weights = { ...FRAMEWORK, 'c:/app/a.js': 1, [`f:${words}`]: 70 };
    const heavier = { ...weights, 'c:/app/lib/tracing.js': 70 };
    const ofPackages = [words];

    expect(String(refusalOf({ units, weights }))).toContain('About 74.0 MiB is in every Worker');
    expect(refusalOf({ units, weights, ofPackages })).toBeUndefined();

    const said = String(refusalOf({ units, weights: heavier, ofPackages }));

    expect(said).toContain('About 74.0 MiB is in every Worker');
    expect(said).not.toContain('words.dat');
  });
});

/** `/a` and `/b`, each of `own` MiB, and of `read` more that its package reads. */
function reading(own: number, read: number): Application {
  const [words, maps] = ['node_modules/words/words.dat', 'node_modules/maps/world.bin'];
  return {
    units: [
      [['/a'], ['f:data/a.json', `f:${words}`]],
      [['/b'], ['f:data/b.json', `f:${maps}`]],
    ],
    weights: {
      ...FRAMEWORK,
      'f:data/a.json': own,
      'f:data/b.json': own,
      [`f:${words}`]: read,
      [`f:${maps}`]: read,
    },
    ofPackages: [words, maps],
  };
}

/** The routes of each Function, and what it is expected to weigh, in MiB. */
function expected(functions: readonly PlannedFunction[]): [readonly string[], number][] {
  return functions.map(({ ids, bytes }) => [ids, bytes / MIB]);
}

describe('the plan that is built for an application whose packages read files', () => {
  it('is made without them where routes are together that do not fit even so', () => {
    const account = accountOf(reading(35, 30));
    const functions = functionsOf(account);
    const built = planWithRoom(functions, account);

    expect(expected(functions)).toStrictEqual([[['/a', '/b'], 134]]);
    expect(expected(built)).toStrictEqual([
      [['/a'], 39],
      [['/b'], 39],
    ]);
    expect(auditPlan(built, account, false)).toBeUndefined();
  });

  it('is made without those every Function has, where no route fits beside them', () => {
    const { units, weights } = reading(35, 0);
    const spans = 'node_modules/tracing/spans.bin';
    const account = accountOf({
      units,
      weights: { ...weights, [`f:${spans}`]: 40 },
      ofPackages: [spans],
    });
    const functions = functionsOf(account);

    expect(expected(functions)).toStrictEqual([[['/a', '/b'], 114]]);
    expect(expected(planWithRoom(functions, account))).toStrictEqual([
      [['/a'], 39],
      [['/b'], 39],
    ]);
  });

  it.each([
    { where: 'the routes that are together fit without them', application: reading(5, 60) },
    { where: 'no routes are together past the limit', application: reading(30, 30) },
    {
      where: 'what they do not fit with is no file of a package',
      application: { ...reading(35, 30), ofPackages: [] },
    },
  ])('is the one made with them where $where', ({ application }) => {
    const account = accountOf(application);
    const functions = functionsOf(account);

    expect(planWithRoom(functions, account)).toBe(functions);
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

  it('is the smallest of the routes too large for any, under the name the plan has for it', () => {
    const settled = auditOf({ units, weights: { ...FRAMEWORK, ...own } })?.settledBy;

    expect(settled).toStrictEqual({ name: 'app-3', ids: ['/large'] });
  });

  it('is the smallest route there is where what every Worker carries is past the limit', () => {
    const weights = { ...FRAMEWORK, ...own, 'c:/app/lib/tracing.js': 70 };

    expect(auditOf({ units, weights })?.settledBy.ids).toStrictEqual(['/a']);
  });

  it('is what the plan puts together where only the number of Workers is the matter', () => {
    // 31 Functions of a route each, and the last of the 32 with the nine left.
    expect(auditOf(routesOf(40, 50))?.settledBy.ids).toHaveLength(9);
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
