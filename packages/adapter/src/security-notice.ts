import { SECURITY_RELEASE_URL, securityFloorOf } from '@stayingupwind/core/next';

import type { RuntimeTarget } from './native/target.ts';

/** Where the build put the server code of Next.js's that answers a request. */
const SERVER_CODE: Readonly<Record<RuntimeTarget, string>> = {
  cloudflare: 'the Function',
  node: '.arkor/node',
};

/**
 * What a build is told of a Next.js older than the newest release that carried security fixes, or
 * `undefined` for one that is not (`SECURITY_FLOOR`, or `SECURITY_CANARY_FLOOR` for a canary
 * numbered past it).
 *
 * A static export is told as well, in words of its own. It carries no Next.js server code, but the
 * client it carries is the installed Next.js's too, and one of 16.5.2's fixes is there: a prefetch of
 * a path that begins `//` left the site's origin for the host the path names (GHSA-v7pf-f7p7-pj9g),
 * under `output: 'export'` as anywhere else.
 */
export function securityNotice(
  nextVersion: string,
  exported: boolean,
  target: RuntimeTarget,
): string | undefined {
  const floor = securityFloorOf(nextVersion);
  if (floor === undefined) {
    return undefined;
  }
  const travels = exported
    ? 'What a browser runs is the Next.js this project installed: which origin a link is prefetched from is decided by the client code in this export, and nothing here stands in for it.'
    : `What answers a request is the Next.js this project installed: where a Server Action's redirect takes the request's headers, and whether a HEAD request ends the stream a Route Handler began, travel into ${SERVER_CODE[target]}, and which origin a link is prefetched from travels to the browser. Nothing here stands in for them.`;
  return `@stayingupwind/adapter: Next.js ${nextVersion} is older than ${floor.version}, the first ${floor.canary ? 'canary' : 'release'} with the newest Next.js security fixes that this adapter knows of. ${travels} Upgrade and build again — ${SECURITY_RELEASE_URL}`;
}
