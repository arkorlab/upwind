import { nativeNextReleaseSourceAt } from './node-next-release.ts';

/** Protected route template imports whose reviewed bytes each release pins (`node-next-release.ts`). */
const RELEASE_IMPORTS: ReadonlySet<string> = new Set([
  'dist/server/route-kind.js',
  'dist/server/route-modules/pages/pages-handler.js',
]);

/**
 * The reviewed sha256 of a protected route template import: the release's own bytes for one that
 * differs between releases, the bytes every release shares otherwise, or undefined where `relative`
 * is not protected. Under a package that is no supported release, such an import has no bytes.
 */
export function protectedTemplateImport(
  relative: string,
  root: string,
  shared: ReadonlyMap<string, string>,
): string | undefined {
  if (!RELEASE_IMPORTS.has(relative)) return shared.get(relative);
  return nativeNextReleaseSourceAt(root, relative) ?? '';
}

/**
 * The reviewed sha256 of a template or template import at `relative`: `shared` where every release
 * publishes it alike, and otherwise the release's own bytes, if the package is a supported release.
 */
export function reviewedNextSource(
  relative: string,
  root: string,
  shared: string | undefined,
): string | undefined {
  return shared ?? nativeNextReleaseSourceAt(root, relative);
}
