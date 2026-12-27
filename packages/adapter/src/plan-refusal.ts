import { PRIMARY_FUNCTION } from '@stayingupwind/core/bundle';

import { blobModuleName } from './blobs.ts';
import { AuditError, displayPath, HOW_TO_FIT, MAX_FUNCTION_BYTES, mib } from './dependencies.ts';
import { appFunctionLimit, FILLED, type PlannedFunction, type PlanUnit } from './plan.ts';
import { codeModules } from './source-maps.ts';
import { baseWeight, functionsOf, PAGES_ROUTER, type SplitAccount } from './split.ts';

/**
 * What keeps an application from fitting in Workers however its routes are split: said before the
 * Functions of such a plan are built, but for the one that settles it (`auditPlan`), and of a
 * Function that came out past the limit once it was (`holdsOf`).
 *
 * The audit of a built Function names its largest modules, and the largest module of an application
 * is all of its code. What makes it large is a route, or what the routes share, and the plan weighed
 * both. So this names every route that is too large rather than the first one built: an application
 * far past the limit has hundreds, and each build that names one more takes minutes.
 *
 * In the sizes the plan expected, which differ a little from what is then built (`inputScale`).
 */

const KIB = 1024;

/** How many of each are named before the rest are only counted. */
const MOST = { listed: 20, inOneLine: 5, files: 10 } as const;

/** The least worth naming, in KiB: anything less reads as 0.0 MiB, and makes no Function large. */
const LEAST_KIB = 52;
const LEAST_BYTES = LEAST_KIB * KIB;

/** From how much of what a Function may weigh the files that every Function carries are named. */
const NOTABLE_SHARE = 0.1;

const UNDIVIDED = 'and a route is not divided between Workers';

/** Something the message gives the size of. */
interface Part {
  readonly label: string;
  readonly bytes: number;
  readonly note?: string | undefined;
}

function sizedAs(label: string, bytes: number): Part {
  return { label, bytes };
}

/**
 * What a plan is refused with, and what has to be built first to know that it is right.
 *
 * The plan goes by what each route's trace names, and a trace may name more than the route reaches
 * (`swept-traces.ts` tells of the one kind it knows). A route of 2 MiB whose trace named four
 * packages of other routes was taken for one of 94 MiB, and an application that five Workers hold
 * was refused.
 */
export interface Refusal {
  readonly error: AuditError;
  /** The smallest Function that is past the limit if the plan is right: with it, so is the plan. */
  readonly settledBy: Pick<PlannedFunction, 'name' | 'ids'>;
}

/** Why, a line each, and the routes whose Function settles it (`Refusal.settledBy`). */
interface Reason {
  readonly lines: readonly string[];
  readonly ids: readonly string[];
}

/** Whether what a plan expects to be that large is past the limit, however much it misjudged it. */
function past(bytes: number): boolean {
  return bytes * FILLED > MAX_FUNCTION_BYTES;
}

/** The heaviest first, one to a line, and how many there are besides. */
function listed(parts: readonly Part[], most: number): string[] {
  const named = parts
    .filter(({ bytes }) => bytes >= LEAST_BYTES)
    .toSorted((a, b) => b.bytes - a.bytes);
  const rest = named.length - most;
  return [
    ...named.slice(0, most).map(({ label, bytes, note = '' }) => `${label}: ${mib(bytes)}${note}`),
    ...(rest > 0 ? [`and ${String(rest)} more`] : []),
  ].map((line) => `  ${line}`);
}

/** The routes among `ids`: a page of the Pages Router has its data beside it, which is no other route. */
function routesIn(ids: readonly string[]): string[] {
  return ids.filter((id) => !id.includes('/_next/data/'));
}

function some(ids: readonly string[]): string {
  const routes = routesIn(ids);
  const rest = routes.length - MOST.inOneLine;
  const shown = routes.slice(0, MOST.inOneLine).join(', ');
  return rest > 0 ? `${shown} and ${String(rest)} more` : shown;
}

/** A unit by its routes, and why no plan divides it. */
function nameOf(unit: PlanUnit, { input }: SplitAccount): { name: string; undivided: string } {
  const ids = new Set(unit.ids);
  const pages = input.routes.some((route) => ids.has(route.id) && PAGES_ROUTER.has(route.kind));
  return pages
    ? {
        name: `the Pages Router with all of its pages (${some(unit.ids)})`,
        undivided: 'and its pages are not divided between Workers',
      }
    : { name: some(unit.ids), undivided: UNDIVIDED };
}

function weightOf(pieces: Iterable<string>, { items }: SplitAccount): number {
  let bytes = 0;
  for (const piece of pieces) {
    bytes += items.get(piece)?.bytes ?? 0;
  }
  return bytes;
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

/** The heaviest files of what those units need, each with how many routes of the build need it. */
function filesOf(units: readonly PlanUnit[], account: SplitAccount): string[] {
  const labelOf = labels(account);
  const needing = new Map<string, number>();
  const needed = account.units.flatMap((unit) => [...new Set(unit.items)]);
  for (const piece of needed) {
    needing.set(piece, (needing.get(piece) ?? 0) + 1);
  }
  const parts = new Map<string, { label: string; bytes: number; note: string }>();
  const pieces = new Set(units.flatMap((unit) => unit.items));
  for (const piece of pieces) {
    const label = labelOf(piece);
    const count = needing.get(piece) ?? 0;
    const note = count > 1 ? `, which ${String(count)} routes share` : '';
    const part = parts.get(label) ?? { label, bytes: 0, note };
    part.bytes += account.items.get(piece)?.bytes ?? 0;
    parts.set(label, part);
  }
  return listed([...parts.values()], MOST.files);
}

/** The module a piece is, where it is one by itself rather than part of the code (`piecesOf`). */
function moduleOf(piece: string): string {
  const name = piece.slice(piece.indexOf(':') + 1);
  return piece.startsWith('b:') ? blobModuleName(name) : name;
}

/** Everything a route is not credited with: the files in the code, then the other modules. */
function filesOfBase({ input, units, code }: SplitAccount): string[] {
  const routed = new Set(units.flatMap((unit) => unit.items));
  const modules = new Set([...routed].map((piece) => moduleOf(piece)));
  const { app, edge } = codeModules(PRIMARY_FUNCTION);
  const others = input.single.spec.modules.filter(
    ({ name }) => name !== app && name !== edge && !modules.has(name),
  );
  // Told apart by nothing but their digests, and hundreds of them at that: one line for them all.
  const files = new Set([...input.staticDigests].map((digest) => blobModuleName(digest)));
  const [carried, rest] = partition(others, ({ name }) => files.has(name));
  return listed(
    [
      ...[...code]
        .filter(([piece]) => !routed.has(piece))
        .map(([piece, bytes]) => ({ label: displayPath(input.projectDir, piece.slice(2)), bytes })),
      ...rest.map(({ name, blob }) => ({ label: name, bytes: blob.byteLength })),
      {
        label: `${String(carried.length)} static files, such as those of public/`,
        bytes: carried.reduce((total, { blob }) => total + blob.byteLength, 0),
      },
    ],
    MOST.files,
  );
}

function partition<T>(all: readonly T[], which: (one: T) => boolean): [T[], T[]] {
  return [all.filter((one) => which(one)), all.filter((one) => !which(one))];
}

/**
 * How much of what every Function carries each part of it needs, in the order the parts come in: a
 * file two of them need counts for the first. A page's trace names the hook's files with its own,
 * and a not-found page that needs 70 MiB because the hook does is no page to look into.
 */
function needsOf({ baseParts, items }: SplitAccount): Part[] {
  const counted = new Set<string>();
  return [...baseParts].map(([part, pieces]) => {
    let bytes = 0;
    for (const piece of pieces) {
      bytes += counted.has(piece) ? 0 : (items.get(piece)?.bytes ?? 0);
      counted.add(piece);
    }
    const page = part.endsWith('/_not-found');
    return { label: page ? `the not-found page with its layout (${part})` : part, bytes };
  });
}

/** What every Function carries, and once that is enough to matter, whose it is and which files. */
function sayBase(account: SplitAccount): string[] {
  const all = `About ${mib(account.base.bytes)} is in every Worker of this application, whatever its routes: Next.js's server, the instrumentation hook, the middleware, the error pages and the small files of public/.`;
  const files = filesOfBase(account);
  if (account.base.bytes < MAX_FUNCTION_BYTES * NOTABLE_SHARE || files.length === 0) {
    return [all];
  }
  const needs = needsOf(account)
    .filter(({ bytes }) => bytes >= LEAST_BYTES)
    .map(({ label, bytes }) => `${mib(bytes)} is ${label}`);
  const needed = needs.length === 0 ? '' : ` Of that, ${needs.join(', ')}.`;
  return [`${all}${needed} The largest files:`, ...files];
}

/**
 * The account of a build without all that its Functions can be made without: the files of their
 * packages (`withRoom`), and its prerendered pages where those may be left out (`pagesMayGo`).
 */
function lightestOf(account: SplitAccount, pagesMayGo: boolean): SplitAccount {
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

/** The units of the account that a Function of those entrypoints holds. */
function unitsHeld(ids: readonly string[], { units }: SplitAccount): PlanUnit[] {
  const held = new Set(ids);
  return units.filter((unit) => unit.ids.some((id) => held.has(id)));
}

/**
 * The plan to build: `functions`, or one made as if the application's packages read no files, where
 * routes are together in it that do not fit in one Function even without those.
 *
 * The planner puts routes together past the limit where it has no other plan: each is past it by
 * itself, or there are more of them than a deployment has Functions for. What puts them past it may
 * be files that a Function is built without where it has no room for them (`withRoom`). Two routes of
 * 35 MiB, each with 30 more that its package reads, were put in one Function and refused, where a
 * Function of its own takes each.
 */
export function planWithRoom(
  functions: readonly PlannedFunction[],
  account: SplitAccount,
): readonly PlannedFunction[] {
  const { single, limitBytes = MAX_FUNCTION_BYTES } = account.input;
  if (single.packageModules.size === 0) return functions;
  const lightest = lightestOf(account, false);
  const crowded = functions.some(({ ids }) => {
    const held = unitsHeld(ids, lightest);
    const own = weightOf(new Set(held.flatMap((unit) => unit.items)), lightest);
    return held.length > 1 && lightest.base.bytes + own > limitBytes * FILLED;
  });
  return crowded ? functionsOf(lightest) : functions;
}

/** Every unit with what it weighs beside what every Function carries, the heaviest first. */
function byWeight(account: SplitAccount): { readonly unit: PlanUnit; readonly own: number }[] {
  return account.units
    .map((unit) => ({ unit, own: weightOf(unit.items, account) }))
    .toSorted((a, b) => b.own - a.own);
}

/** Why no plan of the routes comes within the limit, where what each weighs already says so. */
function tooLarge(account: SplitAccount): Reason | undefined {
  const { base, input } = account;
  const limit = `the ${mib(MAX_FUNCTION_BYTES)} limit`;
  const units = byWeight(account);
  if (past(base.bytes)) {
    return {
      ids: units.at(-1)?.unit.ids ?? [],
      lines: [
        `no split of the routes brings this application within ${limit}: what every Worker of it carries is past that by itself.`,
        ...sayBase(account),
      ],
    };
  }
  const [largest] = units;
  const least = units.findLast(({ own }) => past(base.bytes + own));
  if (largest === undefined || least === undefined) {
    return undefined;
  }
  const { ids } = least.unit;
  const large = units.filter(({ own }) => base.bytes + own > MAX_FUNCTION_BYTES);
  const files = filesOf(
    large.map(({ unit }) => unit),
    account,
  );
  const said = `With what every Worker of this application carries,`;
  if (large.length === 1) {
    const { name, undivided } = nameOf(largest.unit, account);
    const lines = [
      `${name} does not fit in a Worker. ${said} it comes to about ${mib(base.bytes + largest.own)}, over ${limit}, ${undivided}.`,
      `It needs about ${mib(largest.own)} by itself. The largest files:`,
      ...files,
      ...sayBase(account),
    ];
    return { ids, lines };
  }
  const count = routesIn(large.flatMap(({ unit }) => unit.ids)).length;
  const all = routesIn(
    input.routes.filter((route) => !input.every.has(route.id)).map((route) => route.id),
  ).length;
  const lines = [
    `${String(count)} of the ${String(all)} routes do not fit in a Worker. ${said} each comes to more than ${limit}, ${UNDIVIDED}:`,
    ...listed(
      large.map(({ unit, own }) => sizedAs(nameOf(unit, account).name, base.bytes + own)),
      MOST.listed,
    ),
    'The largest files that these routes need:',
    ...files,
    ...sayBase(account),
  ];
  return { ids, lines };
}

/** Why the plan is past the limit where each route is within it: there are too many Functions. */
function tooMany(account: SplitAccount): string[] {
  const most = appFunctionLimit(account.input.reservedFunctions);
  return [
    `the routes of this application do not fit in ${String(most)} Workers of ${mib(MAX_FUNCTION_BYTES)}, the most app Functions a deployment has. The largest routes, each by what it needs itself:`,
    ...listed(
      byWeight(account).map(({ unit, own }) => sizedAs(nameOf(unit, account).name, own)),
      MOST.listed,
    ),
    ...sayBase(account),
  ];
}

/**
 * What to refuse a plan with that has a Function past the limit, and that no other layout of the
 * build would replace with one that has none: before the Functions of the plan are built.
 *
 * Only where the plan is sure (`past`). A Function it expects a little past the limit is built, and
 * the audit goes by what it then weighs. And only what is past the limit without anything it could
 * be made without (`lightestOf`): prerendered pages may still be left out (`pagesMayGo`,
 * `withinTheLimit`), and the files its packages read are where nothing else helps.
 */
export function auditPlan(
  functions: readonly PlannedFunction[],
  account: SplitAccount,
  pagesMayGo: boolean,
): Refusal | undefined {
  if (functions.every((each) => !past(each.bytes))) {
    return undefined;
  }
  const lightest = lightestOf(account, pagesMayGo);
  let reason = tooLarge(lightest);
  if (reason === undefined) {
    const planned = functionsOf(lightest);
    const [least] = planned
      .filter((each) => past(each.bytes))
      .toSorted((a, b) => a.bytes - b.bytes);
    const full = planned.length >= appFunctionLimit(account.input.reservedFunctions);
    if (!full || least === undefined) {
      return undefined;
    }
    reason = { ids: least.ids, lines: tooMany(lightest) };
  }
  const { ids, lines } = reason;
  // Under the name the plan has for them, so that a Function it holds them in alone is not bundled
  // twice where they turn out to fit (`BundledCode`).
  const name = functions.find((each) => ids.some((id) => each.ids.includes(id)))?.name;
  return {
    error: new AuditError(
      ['@stayingupwind/adapter: '.concat(lines.join('\n')), HOW_TO_FIT].join('\n'),
    ),
    settledBy: { name: name ?? PRIMARY_FUNCTION, ids },
  };
}

/** What the error says of a built Function past the limit, after its largest modules. */
export function holdsOf(planned: PlannedFunction, account: SplitAccount): string {
  const held = unitsHeld(planned.ids, account);
  const [first] = held;
  const own = weightOf(new Set(held.flatMap((unit) => unit.items)), account);
  const alone = first === undefined || held.length > 1 ? undefined : nameOf(first, account);
  return [
    `${
      alone === undefined
        ? `It holds ${String(routesIn(planned.ids).length)} routes (${some(planned.ids)}). What they need`
        : `It holds ${alone.name} alone, ${alone.undivided}. That`
    } comes to about ${mib(own)} by itself. The largest files:`,
    ...filesOf(held, account),
    ...sayBase(account),
  ].join('\n');
}
