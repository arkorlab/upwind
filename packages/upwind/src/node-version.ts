import { readFile } from 'node:fs/promises';

import { newerNodeNeeded } from '@stayingupwind/core/node-version';

/**
 * Whether the Node.js this runs on is one upwind runs on, asked before any command is loaded.
 *
 * npm and npx only warn of an `engines` a package does not get, and run it all the same. The
 * commands are written in syntax an older Node.js does not parse, so without this one that loads
 * them fails on a `SyntaxError` that never says the Node.js is what is wrong. What is here, and what
 * `cli.ts` imports before it asks, has to keep parsing on the older ones.
 *
 * The minimum is read from this package's own `engines`, so that there is one place that says it.
 */

/** What a run on a Node.js too old for upwind is told. */
interface Unsupported {
  readonly message: string;
  /**
   * How to run the same on a Node.js of its own, which changes nothing installed on the machine. The
   * arguments are asked for and not repeated: a value among them is not one to print. Nor is the
   * command shown without them — a `deploy --dry-run` run again as `deploy` would deploy.
   */
  readonly next: string;
}

/** This package's own `engines.node`, read as `ownVersion` reads its version. */
async function ownEngines(): Promise<unknown> {
  try {
    const manifest = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { readonly engines?: { readonly node?: unknown } };
    return manifest.engines?.node;
  } catch {
    return undefined;
  }
}

/** What a run on this Node.js is told where upwind does not run on it; nothing where it does. */
export async function unsupportedNode(
  upwindVersion: string,
  running: NodeJS.ProcessVersions = process.versions,
): Promise<Unsupported | undefined> {
  const minimum = newerNodeNeeded(await ownEngines(), running);
  if (minimum === undefined) {
    return undefined;
  }
  // Quoted for every shell: `^` is an escape in cmd. And a range, not `node@24`, which a project's own
  // `node@24.9` would answer.
  const next = `npx --yes -p "node@^${minimum}" -p upwind@${upwindVersion} upwind <the command and arguments you gave>`;
  return {
    message: `upwind ${upwindVersion} runs on Node.js ${minimum} and later, and this is ${running.node}. Nothing was read or changed. Run the same again on a newer Node.js: switch to one, or let npx bring one for this run alone, with \`${next}\``,
    next,
  };
}
