import {
  completeAppPageBody,
  type Entrypoint,
  primaryPrerenders,
  type Prerender,
} from '@stayingupwind/core/bundle';

import type { ShippedBlob } from './collect.ts';
import { MAX_FUNCTION_BYTES } from './dependencies.ts';

/** Inclusive sizes of completed page bodies the host elects to keep outside the Function. */
export interface UnshippedPrerenderBodies {
  readonly minBytes: number;
  readonly maxBytes: number;
  /**
   * Which builds the range applies to. `'always'`, the default, leaves all of those bodies out of
   * every build. `'over-limit'` leaves them out only of a build whose app Functions would otherwise be
   * past the size limit (`MAX_FUNCTION_BYTES`), and no more of them than it takes: the build lays the
   * Functions out with every body in them, exactly as it would without the option, and only when one
   * of them is past the limit lays them out again without the largest bodies in the range, as many
   * as bring every Function within it (`withinTheLimit`).
   */
  readonly when?: 'always' | 'over-limit' | undefined;
  /**
   * With `when: 'over-limit'`, the most an app Function may weigh for the host to take it, in bytes:
   * for a host that takes less than the platform does (`MAX_FUNCTION_BYTES`, where this is absent).
   * The size of a Function, where the two above are of a body in it.
   *
   * It decides which builds are past the limit, and how far bodies are left out of one. It refuses
   * none: a Function it finds too large still is built, whatever could be left out of it left out,
   * and the host is what takes it or not. The size audit stays at `MAX_FUNCTION_BYTES`.
   */
  readonly limitBytes?: number | undefined;
}

/**
 * What `when` may say. Asked of the value rather than trusted to the type, because configuration
 * need not be typed, and a misspelt `'over-limit'` read as the default would leave bodies out of
 * every build — the one outcome a host that asked for it set out to avoid.
 */
const WHEN: ReadonlySet<unknown> = new Set(['always', 'over-limit', undefined]);

export function checkPageBodyRange(range: UnshippedPrerenderBodies | undefined): void {
  if (
    range !== undefined &&
    (!Number.isSafeInteger(range.minBytes) ||
      !Number.isSafeInteger(range.maxBytes) ||
      range.minBytes < 1 ||
      range.maxBytes < range.minBytes)
  ) {
    throw new Error(
      '@stayingupwind/adapter: unshippedPrerenderBodies requires positive integer minBytes <= maxBytes',
    );
  }
  if (range !== undefined && !WHEN.has(range.when)) {
    throw new Error(
      `@stayingupwind/adapter: unshippedPrerenderBodies.when must be 'always' or 'over-limit', got ${JSON.stringify(range.when)}`,
    );
  }
  checkHostLimit(range);
}

/**
 * The host's own limit, where it names one. Not without `when: 'over-limit'`: the default leaves the
 * whole range out of every build and asks no size, so a host that names one has forgotten the
 * setting it belongs to.
 */
function checkHostLimit(range: UnshippedPrerenderBodies | undefined): void {
  if (range?.limitBytes === undefined) {
    return;
  }
  const { limitBytes, when } = range;
  if (!Number.isSafeInteger(limitBytes) || limitBytes < 1 || limitBytes > MAX_FUNCTION_BYTES) {
    throw new Error(
      `@stayingupwind/adapter: unshippedPrerenderBodies.limitBytes must be a positive integer of at most ${String(MAX_FUNCTION_BYTES)}, got ${String(limitBytes)}`,
    );
  }
  if (when !== 'over-limit') {
    throw new Error(
      "@stayingupwind/adapter: unshippedPrerenderBodies.limitBytes requires when: 'over-limit'",
    );
  }
}

/**
 * Omitted page bodies require a host reader, unlike the default that ships every body. So does a
 * range left to the limit (`when: 'over-limit'`): which builds it leaves bodies out of is decided
 * only once a build has weighed its Functions, long after a host could still name a reader.
 */
export function checkPageBodyHost(
  range: UnshippedPrerenderBodies | undefined,
  hostModule: string | undefined,
): void {
  checkPageBodyRange(range);
  if (range !== undefined && (typeof hostModule !== 'string' || hostModule.trim().length === 0)) {
    throw new Error(
      '@stayingupwind/adapter: unshippedPrerenderBodies requires a nonempty cacheHostModule exporting createBundleBlobReader',
    );
  }
}

/**
 * Decide from the build records, and from what Next.js handed over for whether a render has postponed
 * state: the same before collection turns that state into blobs as after.
 */
export function pageBodyOmission(input: {
  readonly sources: readonly { readonly prerender: Prerender; readonly hasPostponed: boolean }[];
  readonly entrypoints: readonly Entrypoint[];
  readonly nodeAppPageIds: ReadonlySet<string>;
  readonly range: UnshippedPrerenderBodies | undefined;
  readonly basePath: string;
  readonly rscSuffix: string;
}): (prerender: Prerender, byteLength: number) => boolean {
  const { range } = input;
  checkPageBodyRange(range);
  if (range === undefined) return () => false;
  const documents = primaryPrerenders(input.sources.map((source) => source.prerender));
  const postponed = new Set(
    input.sources.filter((source) => source.hasPostponed).map((source) => source.prerender.id),
  );
  const entries = new Map(input.entrypoints.map((entry) => [entry.pathname, entry]));
  const eligible = new Set(
    input.sources.flatMap(({ prerender }) => {
      const document = documents.get(prerender.id);
      return !input.nodeAppPageIds.has(prerender.parentOutputId) ||
        postponed.has(prerender.id) ||
        (document !== undefined && postponed.has(document.id)) ||
        !completeAppPageBody({
          prerender,
          document,
          entry: entries.get(prerender.route),
          basePath: input.basePath,
          rscSuffix: input.rscSuffix,
        })
        ? []
        : [prerender.id];
    }),
  );
  return (prerender, byteLength) =>
    eligible.has(prerender.id) && byteLength >= range.minBytes && byteLength <= range.maxBytes;
}

/** A blob the Function carries for one prerender: what it answers with, or the state it resumes from. */
interface CarriedBody {
  readonly prerender: Prerender;
  readonly sha256: string;
  readonly bytes: Uint8Array;
  /** Whether it is that state, which no range of page bodies leaves out. */
  readonly postponed: boolean;
}

/** What the Function carries for the prerenders of a build, as they are collected. */
export class CarriedBodies {
  readonly #bodies: CarriedBody[] = [];
  /**
   * The bytes of each blob once, as the store has them: every page of a site has a copy of the
   * layouts around it among its segments, and all of those together are a layout times the pages.
   */
  readonly #bytes = new Map<string, Uint8Array>();

  add(body: CarriedBody): void {
    const bytes = this.#bytes.get(body.sha256) ?? body.bytes;
    this.#bytes.set(body.sha256, bytes);
    this.#bodies.push({ ...body, bytes });
  }

  /** Each blob once, for every route that names it, but for the page bodies `omits` names. */
  shipped(omits: ReturnType<typeof pageBodyOmission> = () => false): ShippedBlob[] {
    const shipped = new Map<string, { bytes: Uint8Array; routes: Set<string> }>();
    for (const { prerender, sha256, bytes, postponed } of this.#bodies) {
      if (postponed || !omits(prerender, bytes.byteLength)) {
        const known = shipped.get(sha256) ?? { bytes, routes: new Set<string>() };
        known.routes.add(prerender.route);
        shipped.set(sha256, known);
      }
    }
    const blobs: ShippedBlob[] = [];
    for (const [sha256, { bytes, routes }] of shipped) {
      blobs.push({ sha256, bytes, routes: [...routes] });
    }
    return blobs;
  }
}
