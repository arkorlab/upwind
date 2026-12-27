import { displayPath, mib } from './dependencies.ts';
import type { PlannedFunction, PlanUnit } from './plan.ts';
import { PAGES_ROUTER, type SplitAccount, type SplitInput } from './split.ts';

/**
 * What an app Function of a plan holds, as the error that refuses it for its size says it: the one
 * thing there is to act on, since no other plan would bring that Function within the limit.
 *
 * The audit names the largest modules, and the largest module of an application is all of its code.
 * What makes it large is a route, or what its routes share, and the plan weighed both: so it says
 * which routes these are, why they were not divided further, and what weighs the most among what
 * they need and among what every Function carries. In the sizes the plan expected, which differ a
 * little from what was then built (`inputScale`).
 */

/** How many routes, and how many files, are named before the rest are only counted. */
const NAMED = 5;

function some(names: readonly string[]): string {
  const rest = names.length - NAMED;
  const shown = names.slice(0, NAMED).join(', ');
  return rest > 0 ? `${shown} and ${String(rest)} more` : shown;
}

/** Which routes the Function holds, and why no plan puts them in more than one. */
function routesHeld(
  planned: PlannedFunction,
  units: readonly PlanUnit[],
  routes: SplitInput['routes'],
): string {
  const ids = new Set(planned.ids);
  const held = some(planned.ids);
  if (units.length > 1) {
    return `It holds ${String(ids.size)} routes (${held}).`;
  }
  if (ids.size === 1) {
    return `It holds ${held} alone, and a route is not divided between Workers.`;
  }
  return routes.every((route) => !ids.has(route.id) || PAGES_ROUTER.has(route.kind))
    ? `It holds the Pages Router (${held}), which stays in one Worker because res.revalidate() renders any of its pages in the Worker that calls it.`
    : `It holds ${held}, which are one module and stay in one Worker.`;
}

/**
 * What each piece is called: the file it is, or the route whose prerendered pages it is one of, which
 * are counted together as they may be a thousand of some tens of KiB.
 */
function labels({ input }: SplitAccount): (piece: string) => string {
  const pages = new Map(input.shipped.map((blob) => [`b:${blob.sha256}`, blob.routes[0]]));
  const wasm = new Map(input.single.wasm.map(({ file, module }) => [`w:${module}`, file]));
  return (piece) => {
    const route = pages.get(piece);
    return route === undefined
      ? displayPath(input.projectDir, wasm.get(piece) ?? piece.slice(piece.indexOf(':') + 1))
      : `the prerendered pages of ${route}`;
  };
}

/** The heaviest of `pieces`, each with what it weighs and how many units of the build need it. */
function heaviest(pieces: ReadonlySet<string>, account: SplitAccount): string {
  const labelOf = labels(account);
  const parts = new Map<string, { bytes: number; readonly piece: string }>();
  for (const piece of pieces) {
    const label = labelOf(piece);
    const part = parts.get(label) ?? { bytes: 0, piece };
    part.bytes += account.items.get(piece)?.bytes ?? 0;
    parts.set(label, part);
  }
  const named = [...parts].toSorted(([, a], [, b]) => b.bytes - a.bytes).slice(0, NAMED);
  const said = named.map(([label, { bytes, piece }]) => {
    const needing = account.units.filter((unit) => unit.items.includes(piece)).length;
    const shared = needing > 1 ? `, which ${String(needing)} routes share` : '';
    return `${label} (${mib(bytes)}${shared})`;
  });
  return said.length === 0 ? '' : `, the largest of it ${said.join(', ')}`;
}

/** What the error says of a Function past the limit: see the head of this file. */
export function holdsOf(planned: PlannedFunction, account: SplitAccount): string {
  const { input, units, items, base } = account;
  const ids = new Set(planned.ids);
  const held = units.filter((unit) => unit.ids.some((id) => ids.has(id)));
  const own = new Set(held.flatMap((unit) => unit.items));
  let ownBytes = 0;
  for (const piece of own) {
    ownBytes += items.get(piece)?.bytes ?? 0;
  }
  return [
    routesHeld(planned, held, input.routes),
    `About ${mib(ownBytes)} is what ${ids.size === 1 ? 'that route needs' : 'those routes need'}${heaviest(own, account)}.`,
    `About ${mib(planned.bytes - ownBytes)} is in every Worker of this application, whatever routes it holds: Next.js's server, the middleware, the instrumentation hook and the error pages${heaviest(base, account)}.`,
  ].join(' ');
}
