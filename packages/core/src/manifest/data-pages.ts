import { pageOfPagesData } from '../bundle/pages-data.ts';
import { pageKeyOf, type PagesOfTheirOwn } from './page-keys.ts';
import type { ProjectManifest } from './schema.ts';

/** What of a manifest names the page a data URL asks the props of. */
type PropsNaming = PagesOfTheirOwn &
  Pick<ProjectManifest, 'pagesDataBasePath' | 'pagesDataPrefix' | 'trailingSlash'>;

const DATA_SUFFIX = '.json';

/**
 * The page a request's path asks the props of, named as the manifest names its routes
 * (`pageOfPagesData`). `undefined` for a path that names none of this build's, and for one that
 * spells the page as no request of the page itself does (`pageKeyOf`), by which Next.js's router
 * finds no page's props: either is the deployment's Function's to answer. A middleware asked for at
 * `/@team` is asked for at no `/_next/data/<id>/%40team.json`, and the props of the page it guards
 * were served there with nothing having judged the request.
 */
export function propsPageAt(manifest: PropsNaming, pathname: string): string | undefined {
  const { pagesDataBasePath: under = '', pagesDataPrefix: prefix, trailingSlash } = manifest;
  if (prefix === undefined) {
    return undefined;
  }
  const page = pageOfPagesData(prefix, under, pathname, trailingSlash === true);
  if (page === undefined || manifest.routesAsWritten !== true || !pathname.includes('%')) {
    return page;
  }
  const spelled = `${under}${pathname.slice(prefix.length, -DATA_SUFFIX.length)}`;
  const asked = page.endsWith('/') ? `${spelled}/` : spelled;
  return pageKeyOf({ [page]: true }, asked, manifest) === undefined ? undefined : page;
}
