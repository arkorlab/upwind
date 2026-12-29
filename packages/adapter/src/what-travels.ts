import type { Prerender } from '@stayingupwind/core/bundle';

import type { EdgeEntry } from './edge.ts';
import type { RuntimeTarget } from './native/target.ts';
import { securityNotice } from './security-notice.ts';

/** A build that has been written, as far as its reader is told what is in it. */
export interface WrittenBuild {
  readonly target: RuntimeTarget;
  readonly nextVersion: string;
  /** A static export, which carries none of Next.js's server code. */
  readonly exported: boolean;
  readonly prerenders: readonly Pick<Prerender, 'routeType'>[];
  /** Its routes on the edge runtime. */
  readonly edgeEntries: readonly Pick<EdgeEntry, 'id'>[];
}

/** What becomes of a route on the edge runtime on each target. */
const EDGE_CODE: Readonly<Record<RuntimeTarget, string>> = {
  cloudflare:
    "Their code travels in the Function's own edge bundle, and a page among them is answered in full — the edge serves no shell ahead of a route that cannot resume one.",
  node: "Their code runs from the server's own edge bundle.",
};

/**
 * What a reader of the build is told once it is written, rather than in the middle of it.
 *
 * A page on the edge runtime renders with no postponed state, so nothing of it can be served ahead
 * of its render the way a Node.js page's shell is.
 *
 * And a build before 16.3 classifies none of its prerenders, which is a thing worth saying once:
 * what the platform makes of such a bundle is read off the outputs themselves
 * (`@stayingupwind/core/bundle`, `documentPrerenders`), and while that answers the same as the
 * classification wherever there is one to compare it with, there is no classification here to
 * compare it with.
 *
 * And a Next.js older than the newest release that carried security fixes (`SECURITY_FLOOR`, or
 * `SECURITY_CANARY_FLOOR` for a canary numbered past it; `@stayingupwind/core/next`) is said here
 * rather than refused, because the range this adapter supports is a claim about what its rewrites
 * still find and not a judgement about advisories (`securityNotice`).
 */
export function reportWhatTravels(build: WrittenBuild): void {
  const { target, nextVersion, exported, prerenders, edgeEntries } = build;
  if (edgeEntries.length > 0) {
    const ids = edgeEntries.map((entry) => entry.id).join(', ');
    console.warn(
      `@stayingupwind/adapter: on the deprecated edge runtime: ${ids}. ${EDGE_CODE[target]}`,
    );
  }
  const unclassified =
    prerenders.length > 0 && prerenders.every((one) => one.routeType === undefined);
  if (unclassified) {
    console.warn(
      `@stayingupwind/adapter: Next.js ${nextVersion} does not classify its prerenders, which Next.js 16.3 is the first to do. This deployment's ${String(prerenders.length)} prerenders are read as their outputs describe them instead; \`/_next/static/immutable/*\` is off, since 16.2 does not offer it.`,
    );
  }
  const notice = securityNotice(nextVersion, exported, target);
  if (notice !== undefined) {
    console.warn(notice);
  }
}
