import { describe, expect, it } from 'vitest';

import type { RouteCode } from '../src/collect.ts';
import { holdsOf } from '../src/function-holds.ts';
import type { BuiltFunction } from '../src/function.ts';
import type { PlannedFunction, PlanUnit } from '../src/plan.ts';
import type { SplitAccount } from '../src/split.ts';

/** What the error that refuses a Function for its size says there is in it to act on. */

const MIB = 1024 * 1024;

/** All that is read of the one Function here: which file each of its WebAssembly modules was. */
const SINGLE: Pick<BuiltFunction, 'wasm'> = {
  wasm: [{ file: '/app/lib/codec.wasm', module: 'codec-1f.wasm' }],
};

function route(id: string, kind: RouteCode['kind'] = 'app-page'): RouteCode {
  return { id, kind, module: undefined, edge: undefined, chunks: [], wasm: [], assets: {} };
}

/**
 * An application of `units`, each its routes and the pieces it needs, every piece as large as
 * `weights` says in MiB. Every Function carries the framework's server and the middleware.
 */
function accountOf(
  units: readonly (readonly [ids: readonly string[], pieces: readonly string[]])[],
  weights: Readonly<Record<string, number>>,
  kind?: RouteCode['kind'],
): SplitAccount {
  const items = new Map(
    Object.entries(weights).map(([name, mib]) => [name, { bytes: mib * MIB, code: true }]),
  );
  return {
    input: {
      routes: units.flatMap(([ids]) => ids.map((id) => route(id, kind))),
      shipped: [],
      staticDigests: new Set(),
      manifests: [],
      single: SINGLE as BuiltFunction,
      every: new Set(),
      base: [],
      projectDir: '/app',
      distDir: '/app/.next',
      budget: { maxBytes: 40 * MIB, maxCodeBytes: 20 * MIB },
    },
    units: units.map(([ids, pieces]): PlanUnit => ({ ids, items: pieces, documents: 0 })),
    items,
    base: new Set(['c:/app/middleware.js', 'c:/app/node_modules/next/server.js']),
  };
}

function planned(ids: readonly string[], mib: number): PlannedFunction {
  return { name: 'app', ids, bytes: mib * MIB, codeBytes: mib * MIB };
}

const FRAMEWORK = { 'c:/app/node_modules/next/server.js': 3, 'c:/app/middleware.js': 1 };

describe('what a Function past the limit is said to hold', () => {
  it('is the one route it has, by its largest files, apart from what every Function carries', () => {
    const own = ['c:/app/lib/data.js', 'w:codec-1f.wasm', 'f:public/dictionary.txt'];
    const account = accountOf(
      [
        [['/a'], ['c:/app/lib/data.js']],
        [['/big'], own],
      ],
      {
        ...FRAMEWORK,
        'c:/app/lib/data.js': 40,
        'w:codec-1f.wasm': 20,
        'f:public/dictionary.txt': 5,
      },
    );

    expect(holdsOf(planned(['/big'], 70), account)).toBe(
      [
        'It holds /big alone, and a route is not divided between Workers.',
        'About 65.0 MiB is what that route needs, the largest of it lib/data.js (40.0 MiB, which 2 routes share), lib/codec.wasm (20.0 MiB), public/dictionary.txt (5.0 MiB).',
        "About 5.0 MiB is in every Worker of this application, whatever routes it holds: Next.js's server, the middleware, the instrumentation hook and the error pages, the largest of it next/server.js (3.0 MiB), middleware.js (1.0 MiB).",
      ].join(' '),
    );
  });

  it('is every route of a Function no smaller plan was found for, the first of them by name', () => {
    const ids = ['/a', '/b', '/c', '/d', '/e', '/f', '/g'];
    const shared = 'c:/app/lib/shared.js';
    const account = accountOf(
      ids.map((id) => [[id], [shared]] as const),
      { ...FRAMEWORK, [shared]: 60 },
    );
    const said = holdsOf(planned(ids, 66), account);

    expect(said).toMatch(/^It holds 7 routes \(\/a, \/b, \/c, \/d, \/e and 2 more\)\. /u);
    expect(said).toContain('lib/shared.js (60.0 MiB, which 7 routes share)');
  });

  it('is why routes of one unit stay together', () => {
    const page = 'c:/app/.next/server/app/page.js';
    const module = accountOf([[['/', '/index.rsc'], [page]]], { ...FRAMEWORK, [page]: 61 });
    const pages = accountOf([[['/', '/about'], [page]]], { ...FRAMEWORK, [page]: 61 }, 'pages');

    expect(holdsOf(planned(['/', '/index.rsc'], 66), module)).toMatch(
      /^It holds \/, \/index\.rsc, which are one module and stay in one Worker\. /u,
    );
    expect(holdsOf(planned(['/', '/about'], 66), pages)).toMatch(
      /^It holds the Pages Router \(\/, \/about\), which stays in one Worker because res\.revalidate\(\)/u,
    );
  });
});
