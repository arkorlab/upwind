import type { CheckFailure } from '@stayingupwind/local';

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

/**
 * A missing binding is a warning about the preview, never evidence of what caused an OPTIONS
 * failure. Preserve every failure, adding guidance only for causes the log identifies.
 */
export function unloadedOf(failures: readonly CheckFailure[]): CheckFailure[] {
  return failures.map(({ path, reason }) => {
    const known = SHORT_OF.find(({ logged }) => logged.test(reason));
    if (known === undefined) {
      return { path, reason };
    }
    const instead = 'use another package, or build for Node.js with `upwind build --target=node`';
    return { path, reason: `${reason} — ${known.why}: ${instead}` };
  });
}
