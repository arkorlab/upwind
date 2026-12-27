import { compareCodeUnits } from '@stayingupwind/core/util';

import { blobModuleName } from './blobs.ts';
import { MAX_FUNCTION_BYTES, packageRootOf } from './dependencies.ts';
import type { PlannedFunction, PlanUnit } from './plan.ts';
import { baseWeight, functionsOf, type SplitAccount, type SplitInput } from './split.ts';

/**
 * What the Functions of a plan have room for, of what one can be made without: its prerendered
 * pages, where the host may read those from elsewhere (`withinTheLimit`), and then the files its
 * packages read, the largest package first (`withRoom`).
 *
 * A route that reads such a file fails without it. So no plan is to cost a route a file that a
 * Function of its own has room for, and none is to go by the weight of one that no Function has.
 */

/** The module a piece is, where it is one by itself rather than part of the code (`piecesOf`). */
export function moduleOf(piece: string): string {
  const name = piece.slice(piece.indexOf(':') + 1);
  return piece.startsWith('b:') ? blobModuleName(name) : name;
}

export function weightOf(pieces: Iterable<string>, { items }: SplitAccount): number {
  let bytes = 0;
  for (const piece of pieces) {
    bytes += items.get(piece)?.bytes ?? 0;
  }
  return bytes;
}

/** The units of the account that a Function of those entrypoints holds. */
export function unitsHeld(ids: readonly string[], { units }: SplitAccount): PlanUnit[] {
  const held = new Set(ids);
  return units.filter((unit) => unit.ids.some((id) => held.has(id)));
}

/**
 * The account of a build without all that its Functions can be made without: the files of their
 * packages, and its prerendered pages where those may be left out (`pagesMayGo`).
 */
export function lightestOf(account: SplitAccount, pagesMayGo: boolean): SplitAccount {
  const { single, shipped, staticDigests } = account.input;
  const pages = pagesMayGo ? shipped.filter(({ sha256 }) => !staticDigests.has(sha256)) : [];
  const gone = new Set(single.packageModules);
  for (const { sha256 } of pages) gone.add(blobModuleName(sha256));
  const modules = single.spec.modules.filter(({ name }) => !gone.has(name));
  const input = { ...account.input, single: { ...single, spec: { ...single.spec, modules } } };
  const units = account.units.map((unit) => {
    const items = unit.items.filter((piece) => !gone.has(moduleOf(piece)));
    return { ...unit, items };
  });
  return { ...account, input, units, base: baseWeight(input, units, account.items) };
}

/** The pieces that are there for the files of a package alone, each by where that is installed. */
function packagePieces({ single }: SplitInput): ReadonlyMap<string, string> {
  const files = [
    ...single.packageFiles.map(({ name, filePath }) => [`f:${name}`, filePath] as const),
    ...single.wasm.map(({ file, module }) => [`w:${module}`, file] as const),
  ];
  return new Map(
    files.flatMap(([piece, file]) => {
      const root = packageRootOf(file);
      const spare = root !== undefined && single.packageModules.has(moduleOf(piece));
      return spare ? [[piece, root] as const] : [];
    }),
  );
}

/** The packages that `pieces` are files of, the largest first, in the order `withRoom` takes them. */
function largestFirst(
  pieces: readonly string[],
  packages: ReadonlyMap<string, string>,
  account: SplitAccount,
): string[] {
  const weights = new Map<string, number>();
  for (const piece of pieces) {
    const root = packages.get(piece);
    if (root !== undefined) {
      weights.set(root, (weights.get(root) ?? 0) + weightOf([piece], account));
    }
  }
  return [...weights]
    .toSorted(([one, a], [other, b]) => b - a || compareCodeUnits(one, other))
    .map(([root]) => root);
}

/**
 * The account with each unit as a Function of its own would be built: without the files of the
 * packages it has no room for, and with every other. What the packages of the hook, the middleware
 * and the error pages read is each unit's here, rather than what every Function carries: one may
 * have no room for it where the next has.
 */
function eachWithRoom(account: SplitAccount, pagesMayGo: boolean): SplitAccount {
  const { input, units, baseParts } = account;
  // By the limit `withRoom` holds to: past the host's own, a Function is built with all of them.
  const fits = ({ bytes }: SplitAccount['base'], pieces: readonly string[]): boolean => {
    const staying = pagesMayGo ? pieces.filter((piece) => !piece.startsWith('b:')) : pieces;
    return bytes + weightOf(staying, account) <= MAX_FUNCTION_BYTES;
  };
  if (units.every((unit) => fits(account.base, unit.items))) return account;
  const packages = packagePieces(input);
  const inEvery = new Set(
    [...baseParts.values()].flatMap((pieces) => [...pieces].filter((piece) => packages.has(piece))),
  );
  const { base } = lightestOf(account, false);
  return {
    ...account,
    base,
    units: units.map((unit) => {
      let kept: readonly string[] = [...unit.items, ...inEvery];
      for (const root of largestFirst(kept, packages, account)) {
        if (fits(base, kept)) break;
        kept = kept.filter((piece) => packages.get(piece) !== root);
      }
      return { ...unit, items: kept };
    }),
  };
}

/**
 * The plan to build, for an application whose packages read files: `functions`, which was made with
 * all of them, or one made with what each route has room for by itself (`eachWithRoom`).
 *
 * With all of them, routes that are past the limit apart may be put together past it, as the planner
 * has no size left to hold to. Two of 35 MiB, each with 30 more that its package reads, were in one
 * Function and refused, where a Function of its own takes each.
 *
 * Only where there are more routes than Functions for them, so that some are together which do not
 * fit in one without a single such file, is the plan made as if there were none.
 */
export function planWithRoom(
  functions: readonly PlannedFunction[],
  account: SplitAccount,
  pagesMayGo: boolean,
): readonly PlannedFunction[] {
  const { single, limitBytes = MAX_FUNCTION_BYTES } = account.input;
  if (single.packageModules.size === 0) return functions;
  const roomy = eachWithRoom(account, pagesMayGo);
  const planned = roomy === account ? functions : functionsOf(roomy);
  const lightest = lightestOf(account, pagesMayGo);
  const crowded = planned.some(({ ids }) => {
    const held = unitsHeld(ids, lightest);
    const own = weightOf(new Set(held.flatMap((unit) => unit.items)), lightest);
    return held.length > 1 && lightest.base.bytes + own > limitBytes;
  });
  return crowded ? functionsOf(lightest) : planned;
}
