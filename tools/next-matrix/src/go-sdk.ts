import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The module path of Next.js's Go SDK from 16.5.1, the one the fixtures' Go sources import. */
export const GO_SDK_MODULE = 'nextjs.org/go';

/** An import path in the module: the module itself or one of its packages. */
const IMPORT = /"nextjs\.org\/go(?=["/])/gu;

/** The `module` line of a `go.mod`. */
const MODULE_LINE = /^module\s+(\S+)/mu;

/** The Go sources under a copied fixture, outside what an install or a build leaves there. */
async function goSources(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
        found.push(...(await goSources(file)));
      }
    } else if (entry.name.endsWith('.go')) {
      found.push(file);
    }
  }
  return found;
}

/**
 * Has a copied fixture's Go sources import the Go SDK by the module path the installed Next.js
 * gives it.
 *
 * The fixtures import `nextjs.org/go`, the path from Next.js 16.5.1 on. The releases before it ship
 * the same SDK as `next/go`, and a proof still builds with them, so a build with one of those
 * imports it by that name instead. Which one a release uses is read off the `go.mod` of the SDK it
 * installed rather than kept as a list of versions. A release without the SDK has nothing to import.
 *
 * Returns the module path the sources now import, or `undefined` when no SDK is installed.
 */
export async function importInstalledGoSdk(
  app: string,
  installDir: string,
): Promise<string | undefined> {
  let goMod: string;
  try {
    goMod = await readFile(path.join(installDir, 'node_modules', 'next', 'go', 'go.mod'), 'utf8');
  } catch {
    return undefined;
  }
  const installed = MODULE_LINE.exec(goMod)?.[1];
  if (installed === undefined) {
    throw new Error(`next-matrix: the installed Go SDK's go.mod names no module`);
  }
  if (installed !== GO_SDK_MODULE) {
    const sources = await goSources(app);
    for (const file of sources) {
      const source = await readFile(file, 'utf8');
      const imported = source.replaceAll(IMPORT, () => `"${installed}`);
      if (imported !== source) {
        await writeFile(file, imported);
      }
    }
  }
  return installed;
}
