import { isInternalPage } from './base-path.ts';
import { isPagesDataPathname } from './pages-data.ts';
import type { DeploymentBundle, Entrypoint } from './schema.ts';

/** A segment of a page the client router shows in place of another (`(.)photo`, `(..)`, `(...)`). */
const INTERCEPTING = /\/\(\.{1,3}\)/u;

/**
 * The routes of the build a request runs the application's code for each time, in its order: the
 * ones `next build` marks `ƒ` in the list it prints. A page with a shell is not one, nor a dynamic
 * route with a member the build rendered, nor a page the Pages Router left as a file. Left out,
 * too, is what nobody asks for by its name: Next.js's own documents for an error, the props of a
 * page (`/_next/data/…`), and a page that intercepts another.
 */
export function onDemandEntrypoints(
  bundle: Pick<DeploymentBundle, 'config' | 'entrypoints' | 'prerenders' | 'staticFiles'>,
): Entrypoint[] {
  const rendered = new Set(bundle.prerenders.map((prerender) => prerender.route));
  const files = new Set(bundle.staticFiles.map((file) => file.pathname));
  return bundle.entrypoints.filter(({ pathname }) => {
    return (
      !rendered.has(pathname) &&
      !files.has(pathname) &&
      !isInternalPage(bundle, pathname) &&
      !isPagesDataPathname(bundle.config.basePath, pathname) &&
      !INTERCEPTING.test(pathname)
    );
  });
}
