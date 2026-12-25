import { readFileSync } from 'node:fs';

import { newerNodeNeeded } from '@stayingupwind/core/node-version';

/**
 * Stops a build on a Node.js the adapter does not run on, before the rest of it is loaded. Next.js
 * loads the adapter itself in a plain `next build`, where no command of upwind's has asked: without
 * this the build ends on a `SyntaxError` that never says the Node.js is what is wrong.
 *
 * The published `index.js` asks it first (`scripts/build.ts`). What is here has to keep parsing on the
 * older ones, and to stay synchronous: the entry may not wait for it.
 */
export function refuseOldNode(running: NodeJS.ProcessVersions = process.versions): void {
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { readonly version?: string; readonly engines?: { readonly node?: string } };
  const minimum = newerNodeNeeded(manifest.engines?.node, running);
  if (minimum !== undefined) {
    throw new Error(
      `@stayingupwind/adapter ${manifest.version ?? ''} runs on Node.js ${minimum} and later, and this build runs on ${running.node}. Run it again on a newer Node.js: https://www.stayingupwind.com/docs/resources/troubleshooting#nodejs-is-too-old`,
    );
  }
}
