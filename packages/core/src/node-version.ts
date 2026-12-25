/**
 * Whether the Node.js a package runs on is older than its `engines` ask for. npm only warns of that,
 * and what runs next fails on syntax the older one cannot parse, in words that never name it.
 *
 * An entry of its own, and it imports nothing: what asks this has to parse on the older one too.
 */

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
export function minimumNode(engines: unknown): string | undefined {
  return typeof engines === 'string'
    ? /^>=(?<minimum>\d+(?:\.\d+){0,2})$/u.exec(engines)?.groups?.['minimum']
    : undefined;
}

/** The Node.js that `engines` ask for, where the one running is older; nothing where it will do. */
export function newerNodeNeeded(
  engines: unknown,
  running: NodeJS.ProcessVersions,
): string | undefined {
  // Bun names the Node.js it stands in for, which says nothing of what it runs.
  const minimum = running['bun'] === undefined ? minimumNode(engines) : undefined;
  return minimum !== undefined && isOlder(running.node, minimum) ? minimum : undefined;
}
