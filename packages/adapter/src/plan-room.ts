import { compareCodeUnits } from '@stayingupwind/core/util';

import { blobModuleName } from './blobs.ts';
import { MAX_FUNCTION_BYTES, packageRootOf } from './dependencies.ts';
import type { PlannedFunction, PlanUnit } from './plan.ts';
import { baseWeight, functionsOf, type SplitAccount, type SplitInput } from './split.ts';

/**
 * What the Functions of a plan have room for, of what one can be made without: the page bodies that
 * may be left out of it (`withinTheLimit`), and then the files its packages read, the largest
 * package first (`withRoom`).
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
 * packages, and the page bodies that may be left out of them. A body that is left out for one route
 * may be shipped for another still, and a small one, or a postponed one, is left out for none.
 */
export async function lightestOf(account: SplitAccount): Promise<SplitAccount> {
  const { single, shipped, shippedAtLeast, staticDigests } = account.input;
  const least = (await shippedAtLeast?.()) ?? shipped;
  const still = new Map(least.map(({ sha256, routes }) => [`b:${sha256}`, routes]));
  const units = account.units.map((unit) => {
    const items = unit.items.filter((piece) => {
      return piece.startsWith('b:')
        ? still.get(piece)?.some((route) => unit.ids.includes(route)) === true
        : !single.packageModules.has(moduleOf(piece));
    });
    return { ...unit, items };
  });
  const gone = new Set(single.packageModules);
  for (const { sha256 } of shipped) {
    if (!still.has(`b:${sha256}`) && !staticDigests.has(sha256)) gone.add(blobModuleName(sha256));
  }
  const modules = single.spec.modules.filter(({ name }) => !gone.has(name));
  const input = { ...account.input, single: { ...single, spec: { ...single.spec, modules } } };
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
 * packages it has no room for beside what no Function is made without (`lightest`), and with every
 * other. What the packages of the hook, the middleware and the error pages read is each unit's here,
 * rather than what every Function carries: one may have no room for it where the next has.
 */
function eachWithRoom(account: SplitAccount, lightest: SplitAccount): SplitAccount {
  const packages = packagePieces(account.input);
  const inEvery = new Set([...account.baseParts.values()].flatMap((pieces) => [...pieces]));
  const ofEvery = [...inEvery].filter((piece) => packages.has(piece));
  const units = account.units.map((unit, at) => {
    const own = weightOf(lightest.units[at]?.items ?? [], account) + lightest.base.bytes;
    const all = [...unit.items, ...ofEvery];
    let items = all;
    for (const root of largestFirst(all, packages, account)) {
      const files = items.filter((piece) => packages.has(piece));
      // By the limit `withRoom` holds to: past the host's own, a Function is built with all of them.
      if (own + weightOf(files, account) <= MAX_FUNCTION_BYTES) break;
      items = items.filter((piece) => packages.get(piece) !== root);
    }
    return { unit: { ...unit, items }, hasAll: items === all };
  });
  if (units.every(({ hasAll }) => hasAll)) return account;
  return { ...account, units: units.map(({ unit }) => unit), base: lightest.base };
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
export async function planWithRoom(
  functions: readonly PlannedFunction[],
  account: SplitAccount,
): Promise<readonly PlannedFunction[]> {
  const { single, limitBytes = MAX_FUNCTION_BYTES } = account.input;
  const roomForAll = functions.every(({ bytes }) => bytes <= limitBytes);
  if (roomForAll || single.packageModules.size === 0) return functions;
  const lightest = await lightestOf(account);
  const roomy = eachWithRoom(account, lightest);
  const planned = roomy === account ? functions : functionsOf(roomy);
  const crowded = planned.some(({ ids }) => {
    const held = unitsHeld(ids, lightest);
    const own = weightOf(new Set(held.flatMap((unit) => unit.items)), lightest);
    return held.length > 1 && lightest.base.bytes + own > limitBytes;
  });
  return crowded ? functionsOf(lightest) : planned;
}
