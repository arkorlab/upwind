import { order, releaseOf } from './releases.ts';

/** The first release whose Node.js proxy registers the instrumentation hook itself. */
const REGISTERING_RELEASE = '16.3.0';

/**
 * Whether a Next.js version's Node.js proxy has the instrumentation hook registered before it runs.
 * Before 16.3.0 it does not, and counts on the server having registered the hook as it started.
 *
 * Only a version known to do it is said to: a canary numbered 16.3.0, or a version that cannot be
 * read, is not. Asking for the registration again costs nothing, since it is made once.
 */
export function registersHookAheadOfProxy(version: string): boolean {
  const asked = releaseOf(version);
  const registering = releaseOf(REGISTERING_RELEASE);
  if (asked === undefined || registering === undefined) {
    return false;
  }
  const ordered = order(asked, registering);
  return ordered > 0 || (ordered === 0 && asked.canary === undefined);
}
