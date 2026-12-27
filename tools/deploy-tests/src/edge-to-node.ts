import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Has an application's Edge routes run on Node.js, for a diagnosis (`ADAPTER_TEST_EDGE_ROUTES=nodejs`):
 * every `runtime` a file names as `edge` or `experimental-edge` is written as `nodejs`.
 *
 * OpenNext supports no Edge route and stops the build of an application that has one; its guide says to
 * remove the declaration. A suite about something else then fails whole for one route among many, and
 * says nothing of what it is about. This says what such a suite comes to without that route's
 * declaration. It changes what the application asks for, so a run with it is never the comparison, and
 * is read beside a run of `next start` over the same change.
 *
 *   node src/edge-to-node.ts <application>
 */
const SOURCE = /\.[cm]?[jt]sx?$/u;
const NOT_THE_APPLICATIONS: ReadonlySet<string> = new Set(['.git', '.next', 'node_modules']);
/** `export const runtime = 'edge'`, and `runtime: 'experimental-edge'` in a `config`. */
const EDGE = /(\bruntime\s*(?::\s*string\s*)?[:=]\s*)(['"`])(?:experimental-)?edge\2/gu;

export function onNode(source: string): string {
  return source.replaceAll(EDGE, '$1$2nodejs$2');
}

/** Rewrite the files below a directory; the ones changed. */
export function edgeToNode(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return NOT_THE_APPLICATIONS.has(entry.name) ? [] : edgeToNode(file);
    }
    if (!entry.isFile() || !SOURCE.test(entry.name)) {
      return [];
    }
    const source = readFileSync(file, 'utf8');
    const changed = onNode(source);
    if (changed === source) {
      return [];
    }
    writeFileSync(file, changed);
    return [file];
  });
}

if (process.argv[1] === import.meta.filename) {
  const [directory] = process.argv.slice(2);
  if (directory === undefined) {
    throw new Error('edge-to-node: the application is required');
  }
  for (const file of edgeToNode(directory)) {
    console.error(`its Edge runtime is Node.js here: ${path.relative(directory, file)}`);
  }
}
