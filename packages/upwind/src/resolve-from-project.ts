import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * Resolve a module as the project would, or nothing when the project has no such package.
 *
 * Rooted at the project's `package.json` so resolution starts in the project directory even when
 * `upwind` was invoked from somewhere else.
 *
 * In a file of its own, which imports nothing but Node.js: most commands ask this, and few of them
 * run anything. Beside the development server's own code, where it was, it took that code's imports
 * with it, and `upwind build` loaded Miniflare and the whole of undici before it started `next build`:
 * about a third of a second, on every build of every project.
 */
export function resolveFromProject(projectDir: string, specifier: string): string | undefined {
  try {
    return createRequire(path.join(projectDir, 'package.json')).resolve(specifier);
  } catch {
    return undefined;
  }
}
