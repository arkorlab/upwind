import type { CheckFailure } from '@stayingupwind/local';

import { listed } from '../listed.ts';

/**
 * What a Route Handler that does not load is short of, where what it logged tells: a thing Node.js
 * has, where `next build` loaded it, and no Worker does. The error alone sends whoever reads it the
 * wrong way — `sharp` says to install it again for another platform, which changes nothing here.
 */
const SHORT_OF: readonly { readonly logged: RegExp; readonly why: string }[] = [
  {
    // The last is what a build puts in the place of an addon it knows of.
    logged: /Could not load the "[^"]+" module using|\.node(?![\w./-])|Workers cannot load /u,
    why: 'it loads a native Node.js addon, which no Worker does',
  },
  {
    logged: /Code generation from strings disallowed/u,
    why: 'it makes code out of strings, which no Worker does',
  },
];

/** What Route Handlers that do not load come to: a failure of the build, or nothing this can tell. */
export interface Unloaded {
  readonly failures: readonly CheckFailure[];
  readonly notJudged: readonly CheckFailure[];
}

/**
 * The Route Handlers of `failures`, each with what there is to do about it where that is known. One
 * that fails for another reason is not held against the build where `unbound` names resources of
 * `deploy.bindings`: a deployment binds those, and code that reads one as it loads finds nothing here.
 */
export function unloadedOf(
  failures: readonly CheckFailure[],
  unbound: readonly string[],
): Unloaded {
  const failed: CheckFailure[] = [];
  const notJudged: CheckFailure[] = [];
  for (const { path, reason } of failures) {
    const known = SHORT_OF.find(({ logged }) => logged.test(reason));
    if (known !== undefined) {
      const instead = 'use another package, or build for Node.js with `upwind build --target=node`';
      failed.push({ path, reason: `${reason} — ${known.why}: ${instead}` });
    } else if (unbound.length > 0) {
      const want = `it may be for want of ${listed(unbound)}, which deploy.bindings names and a preview does not bind`;
      notJudged.push({ path, reason: `${reason} — ${want}` });
    } else {
      failed.push({ path, reason });
    }
  }
  return { failures: failed, notJudged };
}
