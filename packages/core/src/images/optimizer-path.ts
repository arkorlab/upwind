/**
 * Where a deployment answers the image optimizer: at the path `next/image` advertises
 * (`images.path`), and at Next.js's own, `/_next/image` under the base path, wherever the other is
 * — each by either spelling of one trailing slash, for any method.
 *
 * `images.path` changes only the URL `next/image` advertises. Next.js keeps serving its optimizer
 * at `/_next/image`, the base path taken off first (`getItem`, `server/lib/router-utils/
 * filesystem.ts`, 16.5.0), and leaves routing `images.path` there to whatever is in front of it,
 * which a deployment is: it answers both. Answered at the advertised path alone, `/_next/image`
 * of an application with a path of its own answered 404 (`docs-route-selection`, "advertises
 * images.path while serving the optimizer at /_next/image").
 *
 * The same `getItem` takes one trailing slash off before it looks, and the optimizer it hands the
 * request to asks nothing of its method (`handleNextImageRequest`, `server/next-server.ts`): where
 * no redirect puts the slash on or takes it off first (`skipTrailingSlashRedirect`), Next.js
 * answers `/_next/image/` and `/_next/image` alike, whatever the method.
 */

const NEXT_IMAGE_PATH = '/_next/image';

/** What names the optimizer's paths: the advertised one, and the base path Next.js's own is under. */
export interface OptimizerPaths {
  readonly path: string;
  readonly basePath: string;
}

/** A path without the one slash it may end in, the root's aside. */
function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/**
 * Whether `pathname` is `<basePath>/_next/image`, by either spelling of one trailing slash.
 * Compared in place, as every request the edge classifies is compared.
 */
function isNextImagePath(pathname: string, basePath: string): boolean {
  const length = pathname.endsWith('/') ? pathname.length - 1 : pathname.length;
  return (
    length === basePath.length + NEXT_IMAGE_PATH.length &&
    pathname.startsWith(basePath) &&
    pathname.startsWith(NEXT_IMAGE_PATH, basePath.length)
  );
}

/** Whether `pathname` is `path` or `<basePath>/_next/image`, by either spelling of one slash. */
function namesOptimizer(path: string, basePath: string, pathname: string): boolean {
  return (
    withoutTrailingSlash(pathname) === withoutTrailingSlash(path) ||
    isNextImagePath(pathname, basePath)
  );
}

/**
 * Whether a request's `pathname` is one the optimizer answers, by either spelling of one trailing
 * slash: `next/image` asks for `/_next/image/` where the application keeps its pages behind the
 * slash, and Next.js's filesystem check takes the slash off before it looks.
 */
export function isImageOptimizerPath(images: OptimizerPaths, pathname: string): boolean {
  return namesOptimizer(images.path, images.basePath, pathname);
}

/** What of a build's configuration names the paths its router resolves as the optimizer's. */
export interface OptimizerNamed {
  readonly basePath: string;
  readonly images?: { readonly path: string } | undefined;
}

/**
 * The names the router resolves as the optimizer's: `images.path` and Next.js's own path, each by
 * both spellings of one trailing slash, as Next.js finds its own (above). None where the build has
 * no optimizer.
 *
 * Every spelling the edge exempts from a gate as the optimizer's (`namesOptimizer`, in the
 * manifest's `gates.ts`) is one of these, for any method: a spelling the router was not handed
 * went on to the dynamic routes, and a gated catch-all that matches it answered with no gate asked
 * — a `POST` to `/_next/image/`, which the edge leaves to the Function, under
 * `skipTrailingSlashRedirect`.
 */
export function imageOptimizerNames(config: OptimizerNamed): string[] {
  const { images } = config;
  if (images === undefined) {
    return [];
  }
  const names = new Set<string>();
  for (const path of [images.path, `${config.basePath}${NEXT_IMAGE_PATH}`]) {
    const bare = withoutTrailingSlash(path);
    names.add(bare);
    if (bare !== '/') {
      names.add(`${bare}/`);
    }
  }
  return [...names];
}

/** Whether the router's `name` is one of `imageOptimizerNames`'s, compared in place. */
export function isImageOptimizerName(config: OptimizerNamed, name: string): boolean {
  const { images } = config;
  return images !== undefined && namesOptimizer(images.path, config.basePath, name);
}
