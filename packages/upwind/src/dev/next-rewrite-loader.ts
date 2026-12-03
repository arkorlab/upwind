// eslint-disable-next-line n/no-unsupported-features/node-builtins -- synchronous same-realm hooks are available since Node 22.15; this CLI requires Node 24
import { registerHooks } from 'node:module';

const state = { installed: false };
const REWRITE_DESTINATION =
  /const destination = (\(0, [\w$]+\.getRelativeURL\))\(value, initUrl\);/gu;

/** NextURL canonicalizes loopback literals to localhost, but the router's initial URL does not. */
export function bridgeNextRewriteSource(source: string): string {
  if ([...source.matchAll(REWRITE_DESTINATION)].length !== 1) {
    throw new Error('upwind: this Next.js router has an unsupported middleware rewrite contract');
  }
  return source.replaceAll(REWRITE_DESTINATION, (_match, getRelativeURL: string) => {
    return `let destination = ${getRelativeURL}(value, initUrl);
      if (opts.dev && !destination.startsWith('/')) {
        const origin = new (require("../../web/next-url").NextURL)(initUrl).origin;
        destination = ${getRelativeURL}(destination, origin);
      }`;
  });
}

export function installNextRewriteLoader(): void {
  if (state.installed) return;
  state.installed = true;
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (
        !url.endsWith('/next/dist/server/lib/router-utils/resolve-routes.js') ||
        result.source === undefined
      )
        return result;
      const source =
        typeof result.source === 'string' ? result.source : new TextDecoder().decode(result.source);
      return { ...result, source: bridgeNextRewriteSource(source) };
    },
  });
}
