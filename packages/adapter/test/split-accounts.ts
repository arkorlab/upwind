import type { FunctionModule } from '@stayingupwind/core/bundle';

import { blobModuleName } from '../src/blobs.ts';
import type { RouteCode, ShippedBlob } from '../src/collect.ts';
import type { BuiltFunction } from '../src/function.ts';
import { baseWeight, type SplitAccount, type SplitInput } from '../src/split.ts';

/** Applications to plan a split of, by what their routes need and what each piece of it weighs. */

export const MIB = 1024 * 1024;

function route(id: string, kind: RouteCode['kind'] = 'app-page'): RouteCode {
  return { id, kind, module: undefined, edge: undefined, chunks: [], wasm: [], assets: {} };
}

export function moduleOf(name: string, mib: number): FunctionModule {
  const blob = { sha256: '0'.repeat(64), byteLength: mib * MIB, contentType: 'text/plain' };
  return { name, type: 'data', blob };
}

export type Units = readonly (readonly [ids: readonly string[], pieces: readonly string[]])[];

export interface Application {
  /** Each unit's routes and the pieces it needs, all of them in `weights`. */
  readonly units: Units;
  /** What each piece weighs, in MiB: a unit's, or a file every Function carries. */
  readonly weights: Readonly<Record<string, number>>;
  /** The modules of every Function besides its code. */
  readonly modules?: FunctionModule[];
  /** The digests of the static files among them. */
  readonly statics?: readonly string[];
  /** The names of those that are files of packages, by their paths in the project. */
  readonly ofPackages?: readonly string[];
  /** The module that each `.wasm` among them is as well, by its name, which weighs in as `w:`. */
  readonly compiled?: Readonly<Record<string, string>>;
  /** The pages shipped with every one left out that may be, and the routes each is for still. */
  readonly atLeast?: readonly (readonly [page: string, routes: readonly string[]])[] | undefined;
  /** What the hook, the middleware and each error page need, in that order. */
  readonly parts?: readonly (readonly [part: string, pieces: readonly string[]])[];
  readonly kind?: RouteCode['kind'];
}

/** What each kind of piece is in the one Function: its code, or a module of its own. */
export function moduleOfPiece(piece: string, mib: number): FunctionModule {
  const name = piece.slice(piece.indexOf(':') + 1);
  if (piece.startsWith('c:')) return { ...moduleOf('app.cjs', mib), type: 'commonjs' };
  if (piece.startsWith('w:')) return { ...moduleOf(name, mib), type: 'wasm' };
  return moduleOf(piece.startsWith('b:') ? blobModuleName(name) : name, mib);
}

/** A page, whose size is that of its piece. */
function shippedFor(piece: string, routes: readonly string[]): ShippedBlob {
  return { sha256: piece.slice(2), bytes: new Uint8Array(), routes: [...routes] };
}

/** The account of an application as `planSplit` makes it. */
export function accountOf(application: Application): SplitAccount {
  const { weights, modules = [], statics, parts = [], kind } = application;
  const { ofPackages = [], compiled = {}, atLeast } = application;
  const pieces = Object.entries(weights);
  const items = new Map(
    pieces.map(([name, mib]) => [name, { bytes: mib * MIB, code: /^[cw]:/u.test(name) }]),
  );
  const units = application.units.map(([ids, own]) => ({ ids, items: own, documents: 0 }));
  const bodies = pieces.filter(([piece]) => piece.startsWith('b:'));
  const single: Pick<BuiltFunction, 'packageFiles' | 'packageModules' | 'wasm'> & {
    spec: Pick<BuiltFunction['spec'], 'modules'>;
  } = {
    wasm: [
      { file: '/app/lib/codec.wasm', module: 'codec-1f.wasm' },
      ...Object.entries(compiled).map(([name, module]) => ({ file: `/app/${name}`, module })),
    ],
    packageFiles: ofPackages.map((name) => ({ name, filePath: `/app/${name}` })),
    packageModules: new Set([ofPackages, Object.values(compiled)].flat()),
    spec: { modules: [...modules, ...pieces.map(([piece, mib]) => moduleOfPiece(piece, mib))] },
  };
  const input: SplitInput = {
    routes: units.flatMap(({ ids }) => ids.map((id) => route(id, kind))),
    shipped: bodies.map(([piece]) => {
      const owners = units.filter((unit) => unit.items.includes(piece));
      return shippedFor(
        piece,
        owners.flatMap(({ ids }) => ids),
      );
    }),
    shippedAtLeast:
      atLeast && (() => Promise.resolve(atLeast.map(([piece, ids]) => shippedFor(piece, ids)))),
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

/** What every Function of the applications below carries: 4 MiB of code. */
export const FRAMEWORK = { 'c:/app/node_modules/next/server.js': 3, 'c:/app/middleware.js': 1 };

/** That many routes, each of a file of its own as heavy. */
export function routesOf(count: number, mib: number): Application {
  const names = Array.from({ length: count }, (_, at) => `r${String(at).padStart(3, '0')}`);
  return {
    units: names.map((name) => [[`/${name}`], [`c:/app/${name}.js`]] as const),
    weights: {
      ...FRAMEWORK,
      ...Object.fromEntries(names.map((name) => [`c:/app/${name}.js`, mib])),
    },
  };
}
