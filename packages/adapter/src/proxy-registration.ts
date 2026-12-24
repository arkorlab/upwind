import { createRequire } from 'node:module';
import path from 'node:path';

import { registersHookAheadOfProxy } from '@stayingupwind/core/next';

/**
 * The module a Node.js proxy has the instrumentation hook registered through, before it is loaded.
 *
 * Next.js registers the hook as its server starts, ahead of any request, and a route module asks for
 * it again as it prepares one, which is what a Function relies on (`instrumentation-registration`
 * patch). The proxy's module has asked for it only since 16.3: before that, the first request of an
 * application instance reached the proxy with `register` not even begun. It cannot be patched in as
 * a route's is, for the proxy's module is compiled into the project's own chunks — so the table of
 * entrypoints asks for it instead, through the same function every route module calls, which
 * registers the hook once for them all (`appEntrySource`).
 */

const REGISTRATION = 'next/dist/server/lib/router-utils/instrumentation-globals.external.js';

/** Its absolute path, or nothing where there is no hook to register or Next.js does it. */
export function proxyRegistration(
  ctx: { readonly projectDir: string; readonly nextVersion: string },
  hook: string | undefined,
): string | undefined {
  if (hook === undefined || registersHookAheadOfProxy(ctx.nextVersion)) {
    return undefined;
  }
  return createRequire(path.join(ctx.projectDir, 'package.json')).resolve(REGISTRATION);
}
