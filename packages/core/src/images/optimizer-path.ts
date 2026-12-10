/**
 * Where a deployment answers the image optimizer: at the path `next/image` advertises
 * (`images.path`), and at Next.js's own, `/_next/image` under the base path, wherever the other is.
 *
 * `images.path` changes only the URL `next/image` advertises. Next.js keeps serving its optimizer
 * at `/_next/image`, the base path taken off first (`getItem`, `server/lib/router-utils/
 * filesystem.ts`, 16.5.0), and leaves routing `images.path` there to whatever is in front of it,
 * which a deployment is: it answers both. Answered at the advertised path alone, `/_next/image`
 * of an application with a path of its own answered 404 (`docs-route-selection`, "advertises
 * images.path while serving the optimizer at /_next/image").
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
 * Whether `pathname` is `<basePath>/_next/image`, spelled with the trailing slash `slash` asks for
 * (`undefined`: either). Compared in place, as every request the edge classifies is compared.
 */
function isNextImagePath(pathname: string, basePath: string, slash: boolean | undefined): boolean {
  const slashed = pathname.endsWith('/');
  if (slash !== undefined && slashed !== slash) {
    return false;
  }
  const length = slashed ? pathname.length - 1 : pathname.length;
  return (
    length === basePath.length + NEXT_IMAGE_PATH.length &&
    pathname.startsWith(basePath) &&
    pathname.startsWith(NEXT_IMAGE_PATH, basePath.length)
  );
}

/**
 * Whether a request's `pathname` is one the optimizer answers, by either spelling of one trailing
 * slash: `next/image` asks for `/_next/image/` where the application keeps its pages behind the
 * slash, and Next.js's filesystem check takes the slash off before it looks.
 */
export function isImageOptimizerPath(images: OptimizerPaths, pathname: string): boolean {
  return (
    withoutTrailingSlash(pathname) === withoutTrailingSlash(images.path) ||
    isNextImagePath(pathname, images.basePath, undefined)
  );
}

/** What of a build's configuration names the paths its router resolves as the optimizer's. */
export interface OptimizerNamed {
  readonly basePath: string;
  readonly trailingSlash: boolean;
  readonly images?: { readonly path: string } | undefined;
}

/**
 * The names the router resolves as the optimizer's, by those spellings alone: `images.path`, and
 * Next.js's own path as its configuration spells it where `images.path` is left as it is — under
 * the base path, behind the slash of `trailingSlash` (`server/config.ts`) — where that is another.
 * None where the build has no optimizer.
 */
export function imageOptimizerNames(config: OptimizerNamed): string[] {
  const { images } = config;
  if (images === undefined) {
    return [];
  }
  const own = `${config.basePath}${NEXT_IMAGE_PATH}${config.trailingSlash ? '/' : ''}`;
  return images.path === own ? [own] : [images.path, own];
}

/** Whether the router's `name` is one of `imageOptimizerNames`'s, compared in place. */
export function isImageOptimizerName(config: OptimizerNamed, name: string): boolean {
  const { images } = config;
  return (
    images !== undefined &&
    (name === images.path || isNextImagePath(name, config.basePath, config.trailingSlash))
  );
}
