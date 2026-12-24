import { readFile } from 'node:fs/promises';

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

function numbersOf(version: string): number[] {
  return version.split('.').map(Number);
}

function isOlder(version: string, minimum: string): boolean {
  const running = numbersOf(version);
  for (const [index, part] of numbersOf(minimum).entries()) {
    const at = running[index] ?? 0;
    if (at !== part) {
      return at < part;
    }
  }
  return false;
}

/** The lowest Node.js an `engines.node` of `>=24.10` lets through; nothing where it says another way. */
export function minimumOf(engines: unknown): string | undefined {
  return typeof engines === 'string'
    ? /^>=(?<minimum>\d+(?:\.\d+){0,2})$/u.exec(engines)?.groups?.['minimum']
    : undefined;
}

/** This package's own `engines.node` minimum, read as `ownVersion` reads its version. */
async function ownMinimum(): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { readonly engines?: { readonly node?: unknown } };
    return minimumOf(manifest.engines?.node);
  } catch {
    return undefined;
  }
}

/** What a run on this Node.js is told where upwind does not run on it; nothing where it does. */
export async function unsupportedNode(
  upwindVersion: string,
  running: NodeJS.ProcessVersions = process.versions,
): Promise<Unsupported | undefined> {
  // Bun names the Node.js it stands in for, which says nothing of what it runs.
  if (running['bun'] !== undefined) {
    return undefined;
  }
  const minimum = await ownMinimum();
  if (minimum === undefined || !isOlder(running.node, minimum)) {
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
