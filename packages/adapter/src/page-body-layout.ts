import { type FunctionModule, MAX_APP_FUNCTIONS, type Prerender } from '@stayingupwind/core/bundle';
import { compareCodeUnits } from '@stayingupwind/core/util';

import { blobModuleName } from './blobs.ts';
import { collectPrerenders, type PrerenderCollection, type ShippedBlob } from './collect.ts';
import {
  auditFunctionSize,
  type CodeContents,
  type FunctionUpload,
  MAX_FUNCTION_BYTES,
  overLimit,
} from './dependencies.ts';
import { checkPageBodyRange } from './page-bodies.ts';

/**
 * Which prerendered bodies a build's app Functions carry, as the host's `unshippedPrerenderBodies`
 * says: every one, without it; every one but those in its range, by default (`when: 'always'`); or
 * every one unless that takes an app Function past the size limit, and then every one but the
 * largest in its range, as many as it takes for the Functions to fit (`when: 'over-limit'`).
 *
 * The last is a build laid out twice at most, from the one `next build`. First as if the host had
 * not set the option, which is what a build within the limit then is, byte for byte: the same
 * bundle, the same modules, the same runtime, and no page body left to the host's reader for a
 * request to wait on. Only when a Function of that layout is past the limit are they laid out
 * again, without the bodies that what the first weighed says have to go: the largest first, until
 * every Function fits (`untilTheyFit`). A page whose body is left out waits on the host's storage
 * wherever a Function answers it, so none is that the build could be uploaded with. What the second
 * layout weighs is audited as any build's is; and where the first already says that leaving the
 * whole range out would not do, the same audit refuses the build without a second.
 *
 * The limit is the platform's, or the host's own where it takes less (`limitBytes`). The host's
 * decides the same two things, which builds are past it and how far bodies are left out, and never
 * fails one: a Function the platform would take is uploaded, for the host to judge.
 */

const KIB = 1024;
const MIB = KIB * KIB;

/**
 * How far short of the limit a Function is brought, for what the second layout adds to it: the
 * host's reader, linked by name (`generatedModulesPlugin`), and a manifest that may place a split's
 * routes in other Functions than the first did. Either is next to nothing — a runtime whose host
 * exports the reader links it already — and it costs one body more at most.
 */
const MARGIN_KIB = 64;
const MARGIN_BYTES = MARGIN_KIB * KIB;

function mib(bytes: number): string {
  return `${(bytes / MIB).toFixed(1)} MiB`;
}

/** What the app Functions carry of the prerendered bodies, and whether a body may be missing. */
export interface PageBodyLayout {
  readonly shipped: readonly ShippedBlob[];
  /**
   * Whether a body the Functions do not carry is read through the host's `createBundleBlobReader`,
   * which the runtime is then built to link (`generatedModulesPlugin`).
   */
  readonly requireBundleBlobReader?: boolean | undefined;
}

/** The layout a build starts from, and what it falls back to past the limit, where it may. */
export interface PageBodyLayouts extends PageBodyLayout {
  /**
   * What the app Functions carry with every body of the host's range left out, for a range left to
   * the limit (`when: 'over-limit'`): worked out only once a layout is past it, which most builds
   * never are. The least a build may ship, of which it leaves out only what it has to.
   */
  readonly shippedOverLimit?: (() => Promise<readonly ShippedBlob[]>) | undefined;
  /** The most the host takes a Function at, where it names one: `MAX_FUNCTION_BYTES` otherwise. */
  readonly limitBytes?: number | undefined;
  /**
   * The files every app Function carries however its bodies are laid out, which it answers itself
   * (`travelsWithFunction`): a body with the same bytes as one of them is left out of none.
   */
  readonly staticBlobs?: readonly { readonly sha256: string }[] | undefined;
}

/**
 * The bodies a layout past the limit left out of the app Functions of a route it shipped them for,
 * each blob once: whether it shipped them for no route then, or still for another.
 */
export interface BodiesLeftOut {
  readonly count: number;
  readonly bytes: number;
}

/**
 * The build's prerenders, and the layout its app Functions start from.
 *
 * `collectPrerenders` applies whatever range it is handed; which builds a range applies to is decided
 * here. A range left to the limit is asked only by the fallback, of the bodies the build has read
 * already, rather than every build holding a second layout that only a build past the limit would use.
 */
export async function collectPageBodies(
  collection: PrerenderCollection,
): Promise<PageBodyLayouts & { readonly prerenders: Prerender[] }> {
  const range = collection.unshippedBodies;
  checkPageBodyRange(range);
  const pastTheLimitOnly = range?.when === 'over-limit';
  const { prerenders, shipped, ...collected } = await collectPrerenders(
    pastTheLimitOnly ? { ...collection, unshippedBodies: undefined } : collection,
  );
  return {
    prerenders,
    shipped,
    requireBundleBlobReader: range !== undefined && !pastTheLimitOnly,
    shippedOverLimit: pastTheLimitOnly
      ? () => Promise.resolve(collected.shippedWithout(range))
      : undefined,
    ...(range?.limitBytes !== undefined && { limitBytes: range.limitBytes }),
  };
}

/** The app Functions of one layout, as `withinTheLimit` weighs them. */
interface LaidOut {
  readonly built: readonly {
    readonly name: string;
    /** Why no other plan would make it smaller, for the error where it is past the limit. */
    readonly holds?: string | undefined;
    readonly built: {
      readonly spec:
        | { readonly modules: FunctionUpload['modules']; readonly runtime?: undefined }
        | { readonly runtime: 'node-container' };
      readonly dependencies: CodeContents & { readonly size: FunctionUpload['size'] };
      /** The modules it has for its packages' files, and is built without past the limit (`withRoom`). */
      readonly packageModules?: ReadonlySet<string> | undefined;
    };
  }[];
  readonly bodiesLeftOut?: BodiesLeftOut | undefined;
}

/** How `withinTheLimit` has the app Functions laid out, and how it reads a layout it weighed. */
export interface FunctionLayout<T extends LaidOut> {
  /**
   * The app Functions carrying what `layout` ships. `weighOnly` has it leave every Function's size
   * to `withinTheLimit` rather than refuse the first past the limit, since that Function is what
   * decides whether to lay them out again.
   */
  readonly layOut: (layout: PageBodyLayout, weighOnly: boolean) => Promise<T>;
  /** Whether the Function of `laidOut` by that name carries `blob`, shipped for its `routes`. */
  readonly carries: (laidOut: T, name: string, blob: ShippedBlob) => boolean;
  /**
   * Whether the routes are placed by what they weigh (`functions.split`): leaving bodies out may
   * then place them in other Functions than the ones weighed, rather than only make those lighter.
   */
  readonly replans: boolean;
}

/** An app Function of the first layout, and what it comes to as bodies are left out of it. */
interface Weighed {
  readonly name: string;
  /** What it was made as: its size, and how the build log says that where it is past the limit. */
  readonly size: FunctionUpload['size'];
  readonly over: string | undefined;
  readonly holds: string | undefined;
  /** What its code is made of, which no body left out changes. */
  readonly contents: CodeContents;
  /** The modules left in it, by name, and what they weigh. */
  readonly modules: Map<string, FunctionModule>;
  bytes: number;
  /** How much of that is there for the files of its packages. */
  readonly ofPackages: number;
}

/** A Function's size as `overLimit` says it, and whose limit it is where that is the host's own. */
export function pastLimit(size: FunctionUpload['size'], limit: number): string | undefined {
  const over = overLimit(size, limit);
  return over === undefined || limit === MAX_FUNCTION_BYTES
    ? over
    : `${over} the host set (limitBytes)`;
}

/** The Functions of a layout the limit applies to, in the order they were built: the audit's. */
function weighedFunctions(laidOut: LaidOut, limit: number): Weighed[] {
  return laidOut.built.flatMap(({ name, holds, built }): Weighed[] => {
    // The archive has its own Node artifact limit; Worker module limits cannot weigh it.
    if (built.spec.runtime === 'node-container') return [];
    const modules = new Map(built.spec.modules.map((module) => [module.name, module]));
    const contents = built.dependencies;
    const { size } = contents;
    const ofPackages = [...(built.packageModules ?? [])].reduce(
      (total, module) => total + (modules.get(module)?.blob.byteLength ?? 0),
      0,
    );
    return [
      {
        name,
        size,
        over: pastLimit(size, limit),
        holds,
        contents,
        modules,
        bytes: size.bytes,
        ofPackages,
      },
    ];
  });
}

/**
 * The bodies that may be left out, the largest first, each blob once: those one layout carries that
 * the range leaves out for a route. A blob is read by the Functions holding a route that names it
 * (`carriesBlob`), and two routes can name the same bytes, of which the range may leave out one and
 * not the other: the blob is then still shipped, and a Function of a split build that holds only
 * the route left out carries it no more. Not a body with the bytes of a file every Function carries
 * anyway (`everywhere`), which no layout leaves out of any.
 *
 * Two of one size are taken in the order of their digests, so that the same build leaves out the
 * same bodies whatever order Next.js names its outputs in.
 */
function eligible(
  carried: readonly ShippedBlob[],
  least: ReadonlyMap<string, ShippedBlob>,
  everywhere: ReadonlySet<string>,
): ShippedBlob[] {
  return carried
    .filter((blob) => {
      if (everywhere.has(blob.sha256)) {
        return false;
      }
      const still = least.get(blob.sha256);
      return still === undefined || blob.routes.some((route) => !still.routes.includes(route));
    })
    .toSorted(
      (a, b) => b.bytes.byteLength - a.bytes.byteLength || compareCodeUnits(a.sha256, b.sha256),
    );
}

/**
 * As many of `bodies` as it takes, in the order given, to bring every Function within `limit` and
 * its margin, each taken off what the Functions it is left out of weigh. A body is passed over where
 * every Function it would be left out of fits already: one that only another Function of a split
 * carries, or one that the Function too large keeps for another of its routes (`keeps`). Where they
 * are not enough, every one that helps is taken, and the Functions weigh what they would without.
 */
function untilTheyFit(
  functions: readonly Weighed[],
  bodies: readonly ShippedBlob[],
  limit: number,
  keeps: (name: string, blob: ShippedBlob) => boolean,
): ShippedBlob[] {
  const left: ShippedBlob[] = [];
  for (const blob of bodies) {
    const module = blobModuleName(blob.sha256);
    const lighter = functions.filter((each) => each.modules.has(module) && !keeps(each.name, blob));
    if (lighter.some((each) => each.bytes > limit - MARGIN_BYTES)) {
      left.push(blob);
      for (const each of lighter) {
        each.modules.delete(module);
        each.bytes -= blob.bytes.byteLength;
      }
    }
  }
  return left;
}

/** What is shipped with the bodies of `left` left out: each still for the routes it is kept for. */
function shippedWithout(
  carried: readonly ShippedBlob[],
  left: readonly ShippedBlob[],
  least: ReadonlyMap<string, ShippedBlob>,
): ShippedBlob[] {
  const out = new Set(left.map((blob) => blob.sha256));
  return carried.flatMap((blob) => {
    const kept = out.has(blob.sha256) ? least.get(blob.sha256) : blob;
    return kept === undefined ? [] : [kept];
  });
}

/**
 * What leaving bodies of the host's range out of a layout comes to: the ones that may be, the ones it
 * takes for every Function to fit, and what each Function weighs without those.
 */
async function leavingOut<T extends LaidOut>(
  layouts: PageBodyLayouts,
  laidOut: T,
  carries: FunctionLayout<T>['carries'],
): Promise<{
  readonly functions: readonly Weighed[];
  readonly bodies: readonly ShippedBlob[];
  readonly needed: readonly ShippedBlob[];
  readonly least: ReadonlyMap<string, ShippedBlob>;
}> {
  const { shippedOverLimit, limitBytes: limit = MAX_FUNCTION_BYTES } = layouts;
  const withoutAny = (await shippedOverLimit?.()) ?? layouts.shipped;
  const least = new Map(withoutAny.map((blob) => [blob.sha256, blob]));
  const everywhere = new Set(layouts.staticBlobs?.map((blob) => blob.sha256));
  const functions = weighedFunctions(laidOut, limit);
  const bodies = eligible(layouts.shipped, least, everywhere);
  const needed = untilTheyFit(functions, bodies, limit, (name, blob) => {
    const kept = least.get(blob.sha256);
    return kept !== undefined && carries(laidOut, name, kept);
  });
  return { functions, bodies, needed, least };
}

/**
 * Whether the one Function that holds every route, past the limit, is within it once `withinTheLimit`
 * has left out the bodies it may: what keeps its routes together in a build that splits them only
 * where nothing else would do (`SplitBudget.onlyOverLimit`). Asked with the arithmetic that then
 * leaves the bodies out, so that the two cannot disagree over the last few of them.
 */
export async function fitsWithoutBodies(
  layouts: PageBodyLayouts,
  whole: LaidOut['built'][number],
): Promise<boolean> {
  const { limitBytes: limit = MAX_FUNCTION_BYTES } = layouts;
  // A body still shipped for one of its routes is still in the Function that holds every route.
  const { functions } = await leavingOut(layouts, { built: [whole] }, () => true);
  return functions.every((each) => each.bytes <= limit);
}

/** How many bodies were left out, and how the build log says it. */
function tally(left: readonly ShippedBlob[]): { leftOut: BodiesLeftOut; said: string } {
  const count = left.length;
  const bytes = left.reduce((total, blob) => total + blob.bytes.byteLength, 0);
  return {
    leftOut: { count, bytes },
    said: `${String(count)} completed page ${count === 1 ? 'body' : 'bodies'} (${mib(bytes)})`,
  };
}

/**
 * Fails the build over a Function that leaving bodies out does not bring under the limit, by the
 * audit the first layout left to `withinTheLimit`: of the Function as it would be without them,
 * whose largest modules are then what there is to make smaller.
 */
function refuse(tooLarge: Weighed, left: readonly ShippedBlob[]): void {
  const { name, size, over, holds, contents, modules, bytes } = tooLarge;
  if (over !== undefined && left.length > 0) {
    console.log(
      `@stayingupwind/adapter: with every page body in it, the ${name} server bundle is ${over}. Leaving ${tally(left).said} in bundle storage, all that unshippedPrerenderBodies allows past the limit (when: 'over-limit'), does not bring it under.`,
    );
  }
  const kept = { modules: [...modules.values()], size: { ...size, bytes } };
  auditFunctionSize(name, { ...kept, contents, holds });
}

/** Says of which Function the host is left to judge, uploaded past its own limit (`limitBytes`). */
function leftToTheHost<T extends LaidOut>(laidOut: T, limit: number): T {
  const past = weighedFunctions(laidOut, limit).find((each) => each.over !== undefined);
  if (past?.over !== undefined) {
    console.warn(
      `@stayingupwind/adapter: the ${past.name} server bundle is ${past.over}, and leaving page bodies out does not bring it under. It is built all the same, for the host to take or refuse.`,
    );
  }
  return laidOut;
}

/**
 * The app Functions of the layout a build starts from — or, where the host left its range to the
 * limit and a Function of that layout is past it, of the one that leaves out the largest bodies of
 * the range until every Function fits.
 *
 * The second layout is not weighed here: it is what the build uploads, and `layOut` holds it to the
 * limit as it would any build's. Where a Function would be past the limit even with the whole range
 * left out, a build whose Functions stay the ones weighed is refused now. One whose routes are
 * placed by weight (`replans`) is laid out without any of the range all the same: the routes that
 * shared that Function may then be placed in two.
 *
 * So is one placed by weight in as many Functions as a bundle may have. A plan that would come to
 * more puts routes together past the budgets until it does not (`planFunctions`), and which ones
 * depends on what each weighs: without a few bodies it may put others together than the first did,
 * past the limit, and what the first weighed does not say. Short of that many, routes share a
 * Function only within the budgets, or within the limit where no route meets those by itself, and
 * with less in them they still do. Nor is a budget ever past the host's own limit
 * (`checkSplitOptions`), so what shares one is within that as well.
 *
 * A host's own limit (`limitBytes`) moves bodies, and splits routes that would otherwise stay in one
 * Function (`SplitBudget.onlyOverLimit`), and refuses nothing. A Function neither brings under it,
 * and that the platform takes, is laid out without what helps, or as it is where nothing does. And
 * where the first layout could be uploaded as it was, a second that could not, its routes put
 * together otherwise, is dropped for it: no build fails by a limit the audit does not hold.
 */
export async function withinTheLimit<T extends LaidOut>(
  layouts: PageBodyLayouts,
  { layOut, carries, replans }: FunctionLayout<T>,
): Promise<T> {
  const { shippedOverLimit: fallback, limitBytes: limit = MAX_FUNCTION_BYTES } = layouts;
  if (fallback === undefined) {
    return leftToTheHost(await layOut(layouts, false), limit);
  }
  const first = await layOut(layouts, true);
  const past = weighedFunctions(first, limit).find((each) => each.over !== undefined);
  if (past?.over === undefined) {
    return first;
  }
  const { functions, bodies, needed, least } = await leavingOut(layouts, first, carries);
  const tooLarge = functions.find((each) => each.bytes - each.ofPackages > MAX_FUNCTION_BYTES);
  if (tooLarge !== undefined && (!replans || bodies.length === 0)) {
    refuse(tooLarge, needed);
  }
  // But for the files of its packages, for which no body of another Function makes room.
  const enough = functions.every((each) => each.bytes - each.ofPackages <= limit);
  const mayCrowd = first.built.length >= MAX_APP_FUNCTIONS;
  const left = replans && (!enough || mayCrowd) ? bodies : needed;
  const uploadable = functions.every((each) => each.size.bytes <= MAX_FUNCTION_BYTES);
  if (left.length === 0) {
    // No body helps: what a Function past the platform's limit does without is files of its packages.
    return leftToTheHost(uploadable ? first : await layOut(layouts, false), limit);
  }
  const { leftOut, said } = tally(left);
  console.log(
    `@stayingupwind/adapter: with every page body in it, the ${past.name} server bundle is ${past.over}. Building the app Functions again with ${said} left in bundle storage, the largest first, as unshippedPrerenderBodies allows past the limit (when: 'over-limit'): a Function that answers one of those pages itself reads its body through the host's createBundleBlobReader.`,
  );
  const without = {
    shipped: shippedWithout(layouts.shipped, left, least),
    requireBundleBlobReader: true,
    // What a third layout could leave out: there is none, so a Function still past the limit in this
    // one is split or refused, and never kept whole for bodies that nobody would take out of it.
    shippedOverLimit: undefined,
  };
  const second = await layOut(without, uploadable);
  const refused = weighedFunctions(second, MAX_FUNCTION_BYTES).find(
    (each) => each.over !== undefined,
  );
  if (refused?.over !== undefined) {
    console.log(
      `@stayingupwind/adapter: without them, the ${refused.name} server bundle is ${refused.over}: the app Functions stay as they were, with every page body in them.`,
    );
    return leftToTheHost({ ...first, bodiesLeftOut: { count: 0, bytes: 0 } }, limit);
  }
  return leftToTheHost({ ...second, bodiesLeftOut: leftOut }, limit);
}
