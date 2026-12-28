import { describe, expect, it } from 'vitest';

import { withRoom } from '../src/package-files.ts';
import { auditPlan } from '../src/plan-refusal.ts';
import { planWithRoom } from '../src/plan-room.ts';
import type { PlannedFunction } from '../src/plan.ts';
import { functionsOf } from '../src/split.ts';
import {
  accountOf,
  type Application,
  FRAMEWORK,
  MIB,
  moduleOfPiece,
  routesOf,
  type Units,
} from './split-accounts.ts';

/** Which routes go together where the files that packages read do not all have room beside them. */

const WORDS = 'node_modules/words/words.dat';
const MAPS = 'node_modules/maps/world.bin';
const SPANS = 'node_modules/tracing/spans.bin';
const ENGINE = 'node_modules/engine/engine.wasm';
const PAGE = 'b:1';

/** `/a` and `/b`, each of `own` MiB, and of `read` more that its package reads. */
function reading(own: number, read: number): Application {
  return {
    units: [
      [['/a'], ['f:data/a.json', `f:${WORDS}`]],
      [['/b'], ['f:data/b.json', `f:${MAPS}`]],
    ],
    weights: {
      ...FRAMEWORK,
      'f:data/a.json': own,
      'f:data/b.json': own,
      [`f:${WORDS}`]: read,
      [`f:${MAPS}`]: read,
    },
    ofPackages: [WORDS, MAPS],
  };
}

/** That application, whose instrumentation hook has a package that reads `mib`. */
function tracing({ weights, ofPackages = [], ...application }: Application, mib: number) {
  return {
    ...application,
    weights: { ...weights, [`f:${SPANS}`]: mib },
    ofPackages: [...ofPackages, SPANS],
    parts: [['the instrumentation hook', [`f:${SPANS}`]]] as const,
  };
}

/** Two pages of one body, and two routes with room for their files only apart: 61 MiB in each. */
function withinTheLimit(): Application {
  const { units, weights, ofPackages = [] } = reading(0, 57);
  const pages: Units = [
    [['/c'], ['b:1']],
    [['/d'], ['b:1']],
  ];
  return { units: [...units, ...pages], weights: { ...weights, 'b:1': 57 }, ofPackages };
}

/** That many routes of 8 MiB, which all need the same 50 of a package: 62 MiB in each alone. */
function sharing(count: number): Application {
  const { units, weights } = routesOf(count, 8);
  return {
    units: units.map(([ids, pieces]) => [ids, [...pieces, `f:${MAPS}`]]),
    weights: { ...weights, [`f:${MAPS}`]: 50 },
    ofPackages: [MAPS],
  };
}

/** What each thing of the application below weighs, and whether its page may be left out. */
interface Mix {
  readonly own: number;
  readonly read: number;
  readonly hook: number;
  readonly engine: number;
  readonly page: number;
  readonly goes: boolean;
}

/**
 * Four routes that read what `/a` and `/b` do or a `.wasm`, two of them with a page, and a hook whose
 * package reads as well.
 */
function mixed({ own, read, hook, engine, page, goes }: Mix): Application {
  const { units, weights, ofPackages = [], ...application } = reading(own, read);
  const compiling = [`f:${ENGINE}`, 'w:engine-2a.wasm'];
  const others: Units = [
    [['/c'], ['c:/app/c.js', `f:${WORDS}`, ...compiling, PAGE]],
    [['/d'], ['f:data/a.json', ...compiling]],
  ];
  return tracing(
    {
      ...application,
      units: [...units.map(([ids, pieces]) => [ids, [...pieces, PAGE]] as const), ...others],
      weights: {
        ...weights,
        'c:/app/c.js': 1,
        ...Object.fromEntries(compiling.map((piece) => [piece, engine])),
        [PAGE]: page,
      },
      ofPackages: [...ofPackages, ENGINE],
      compiled: { [ENGINE]: 'engine-2a.wasm' },
      atLeast: goes ? [[PAGE, ['/a']]] : undefined,
    },
    hook,
  );
}

/** That application with one of these of each size: all fit together in some, and few apart in most. */
function* mixes(): Generator<Application> {
  const pages = [
    { page: 0, goes: false },
    { page: 12, goes: false },
    { page: 12, goes: true },
  ];
  for (const own of [2, 20, 35]) {
    for (const read of [20, 30, 57]) {
      for (const hook of [0, 20, 40, 63]) {
        for (const engine of [5, 14, 28]) {
          yield* pages.map((page) => mixed({ own, read, hook, engine, ...page }));
        }
      }
    }
  }
}

/** The packages whose files a Function of those routes is built without (`withRoom`). */
function leftOutOf(application: Application, ids: readonly string[]): string[] {
  const { units, weights, ofPackages = [], compiled = {}, parts = [], atLeast } = application;
  const held = units.filter(([own]) => own.some((id) => ids.includes(id)));
  const pieces = new Set(
    [Object.keys(FRAMEWORK), ...[...parts, ...held].map(([, own]) => own)].flat(),
  );
  // Whatever else is, a page that may be left out is before a file.
  const still = atLeast?.some(([, routes]) => routes.some((id) => ids.includes(id)));
  if (still === false) pieces.delete(PAGE);
  const modules = new Map(
    [...pieces].map((piece) => [piece, moduleOfPiece(piece, weights[piece] ?? 0)]),
  );
  const { leftOut } = withRoom([...modules.values()], {
    packageFiles: ofPackages
      .filter((name) => pieces.has(`f:${name}`))
      .map((name) => ({ name, filePath: `/app/${name}` })),
    wasm: Object.entries(compiled).flatMap(([file, name]) => {
      const module = modules.get(`w:${name}`);
      return module === undefined ? [] : [{ sha256: name, globals: [], files: [file], module }];
    }),
  });
  return leftOut.map(({ name }) => name);
}

/** What each route reads, the hook of every one included, and does not have in those Functions. */
function missingIn(
  application: Application,
  functions: readonly Pick<PlannedFunction, 'ids'>[],
): ReadonlySet<string> {
  const { units, parts = [] } = application;
  const missing = functions.flatMap(({ ids }) => {
    const leftOut = leftOutOf(application, ids);
    const held = units.filter(([own]) => own.some((id) => ids.includes(id)));
    return held.flatMap(([[id = ''], pieces]) => {
      const reads = [pieces, ...parts.map(([, each]) => each)].flat();
      return leftOut
        .filter((name) => reads.some((piece) => piece.includes(`/${name}/`)))
        .map((name) => `${id}: ${name}`);
    });
  });
  return new Set(missing);
}

/** The routes of each Function, and what it is expected to weigh, in MiB. */
function expected(functions: readonly PlannedFunction[]): [readonly string[], number][] {
  return functions.map(({ ids, bytes }) => [ids, bytes / MIB]);
}

/** The plan that counts every file, and the one that is built. */
async function plansOf(application: Application) {
  const account = accountOf(application);
  const functions = functionsOf(account);
  return { account, functions, built: await planWithRoom(functions, account) };
}

describe('the plan of an application whose packages read files', () => {
  it('does without those of a route that is past the limit with them by itself', async () => {
    const { account, functions, built } = await plansOf(reading(35, 30));

    expect(expected(functions)).toStrictEqual([[['/a', '/b'], 134]]);
    expect(expected(built)).toStrictEqual([
      [['/a'], 39],
      [['/b'], 39],
    ]);
    await expect(auditPlan(built, account)).resolves.toBeUndefined();
  });

  it('puts the routes together that have no room for theirs apart either', async () => {
    const { functions, built } = await plansOf(reading(5, 60));

    expect(expected(functions)).toStrictEqual([[['/a', '/b'], 134]]);
    expect(expected(built)).toStrictEqual([[['/a', '/b'], 14]]);
  });

  it('keeps every route’s own where the hook’s leave no room in any Function', async () => {
    const { functions, built } = await plansOf(tracing(reading(2, 30), 63));

    // Together they come to 68 MiB without the hook's: one of them would lose its own as well.
    expect(expected(functions)).toStrictEqual([[['/a', '/b'], 131]]);
    expect(expected(built)).toStrictEqual([
      [['/a'], 36],
      [['/b'], 36],
    ]);
  });

  it('keeps the hook’s for the routes that have room for them', async () => {
    const { units, weights } = reading(0, 0);
    const { built } = await plansOf(
      tracing({ units, weights: { ...weights, 'f:data/a.json': 35, 'f:data/b.json': 2 } }, 40),
    );

    expect(expected(built)).toStrictEqual([
      [['/a'], 39],
      [['/b'], 46],
    ]);
  });

  it('does without the largest package first, and no more than it has to', async () => {
    const [icons, fonts] = ['node_modules/icons/icons.json', 'node_modules/fonts/fonts.bin'];
    const { units, weights, ofPackages = [] } = reading(5, 40);
    const { built } = await plansOf({
      units: units.map(([ids, pieces], at) => [ids, [...pieces, `f:${at === 0 ? icons : fonts}`]]),
      weights: { ...weights, [`f:${icons}`]: 25, [`f:${fonts}`]: 26 },
      ofPackages: [...ofPackages, icons, fonts],
    });

    expect(expected(built)).toStrictEqual([
      [['/a'], 34],
      [['/b'], 35],
    ]);
  });

  it('does without the WebAssembly that such a file is, with it', async () => {
    const { built } = await plansOf({
      units: [
        [['/a'], ['f:data/a.json', `f:${ENGINE}`, 'w:engine-2a.wasm']],
        [['/b'], ['f:data/b.json']],
      ],
      weights: {
        ...FRAMEWORK,
        'f:data/a.json': 30,
        'f:data/b.json': 30,
        [`f:${ENGINE}`]: 20,
        'w:engine-2a.wasm': 20,
      },
      ofPackages: [ENGINE],
      compiled: { [ENGINE]: 'engine-2a.wasm' },
    });

    expect(expected(built)).toStrictEqual([
      [['/a'], 34],
      [['/b'], 34],
    ]);
  });

  it('leaves every route the files that a Function of its own has room for', async () => {
    const applications = [...mixes()];
    const alone = applications.map((each) => {
      const apart = each.units.map(([ids]) => ({ ids }));
      return missingIn(each, apart);
    });
    const planned = applications.map(async (each) => {
      const { built } = await plansOf(each);
      return missingIn(each, built);
    });

    await expect(Promise.all(planned)).resolves.toStrictEqual(alone);
    // In one or another of them, every route goes without every package it reads.
    expect(new Set(alone.flatMap((each) => [...each])).size).toBe(9);
  });

  it('counts them where a page may be left out first, and there is room for them then', async () => {
    const { units, weights, ofPackages = [] } = reading(5, 30);
    const application = {
      units: units.map(([ids, own], at) => [ids, at === 0 ? [...own, PAGE] : own] as const),
      weights: { ...weights, [PAGE]: 40 },
      ofPackages,
    };
    const { functions, built } = await plansOf({ ...application, atLeast: [] });

    expect(expected(functions)).toStrictEqual([
      [['/a'], 79],
      [['/b'], 39],
    ]);
    expect(built).toBe(functions);

    const without = await plansOf(application);

    expect(expected(without.built)).toStrictEqual([
      [['/a'], 49],
      [['/b'], 39],
    ]);
  });

  it('does without them beside a page that is left out for none of its routes', async () => {
    const { units, weights, ofPackages = [] } = reading(29, 30);
    const [posts, notes] = [PAGE, 'b:2'];
    const application = {
      units: units.map(([ids, own], at) => [ids, [...own, at === 0 ? posts : notes]] as const),
      weights: { ...weights, [posts]: 2, [notes]: 2 },
      ofPackages,
    };
    const { account, functions, built } = await plansOf({
      ...application,
      atLeast: [
        [posts, ['/a']],
        [notes, ['/b']],
      ],
    });

    // Without the pages they would have room for theirs apart, and be together without: 62 MiB.
    expect(expected(functions)).toStrictEqual([[['/a', '/b'], 126]]);
    expect(expected(built)).toStrictEqual([
      [['/a'], 35],
      [['/b'], 35],
    ]);
    await expect(auditPlan(built, account)).resolves.toBeUndefined();
  });

  it.each([
    { where: 'all of them have room', application: reading(30, 30) },
    { where: 'they do past 95% of the limit alone', application: withinTheLimit() },
    { where: 'none is a file of a package', application: { ...reading(35, 30), ofPackages: [] } },
  ])('is the one that counts them all where $where', async ({ application }) => {
    const { functions, built } = await plansOf(application);

    expect(built).toBe(functions);
  });

  it('counts none of them where more routes than Functions leave some past the limit without', async () => {
    const { account, functions, built } = await plansOf(sharing(40));

    // The planner leaves 31 routes alone, and puts nine together: 76 MiB without the package's.
    expect(functions).toHaveLength(32);
    expect(Math.max(...functions.map(({ ids }) => ids.length))).toBe(9);
    expect(built.map(({ ids, bytes }) => [ids.length, bytes / MIB])).toStrictEqual(
      Array.from({ length: 20 }, () => [2, 20]),
    );
    await expect(auditPlan(built, account)).resolves.toBeUndefined();
  });

  it('counts them where those that are together are within the limit without', async () => {
    const { functions, built } = await plansOf(sharing(34));

    expect(functions).toHaveLength(32);
    expect(built).toBe(functions);
  });
});
