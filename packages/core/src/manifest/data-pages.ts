import { pageOfPagesData } from '../bundle/pages-data.ts';
import { escapesSpelledSegment } from './asked-names.ts';
import type { ProjectManifest } from './schema.ts';

/** What of a manifest names the page a data URL asks the props of. */
type PropsNaming = Pick<
  ProjectManifest,
  'pagesDataBasePath' | 'pagesDataPrefix' | 'spelledSegments' | 'trailingSlash'
>;

const DATA_SUFFIX = '.json';

/**
 * The page a request's path asks the props of, named as the manifest names its routes
 * (`pageOfPagesData`). `undefined` for a path that names none of this build's, and for one that
 * escapes a segment the page's route writes out itself (`escapesSpelledSegment`), by which Next.js's
 * router finds no page's props: either is the deployment's Function's to answer.
 */
export function propsPageAt(manifest: PropsNaming, pathname: string): string | undefined {
  const { pagesDataBasePath: under = '', pagesDataPrefix: prefix, spelledSegments } = manifest;
  if (prefix === undefined) {
    return undefined;
  }
  const page = pageOfPagesData(prefix, under, pathname, manifest.trailingSlash === true);
  return page === undefined ||
    escapesSpelledSegment(spelledSegments, pathname.slice(0, -DATA_SUFFIX.length))
    ? undefined
    : page;
}
