import { registerNextTransform } from '../resources/source-loader.ts';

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
  registerNextTransform((url, source) => {
    return url.endsWith('/next/dist/server/lib/router-utils/resolve-routes.js')
      ? bridgeNextRewriteSource(source)
      : source;
  });
}
