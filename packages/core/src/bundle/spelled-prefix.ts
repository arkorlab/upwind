import type { SpelledPrefix } from '../manifest/schema.ts';
import { compareCodeUnits } from '../util/bytes.ts';
import type { DeploymentBundle } from './schema.ts';
import { isRouteParameter } from './spelling.ts'; // oxlint-disable-line import/no-cycle -- existing cycle, see CONTRIBUTING.md

/**
 * What the build's router reads of a request's path as it is written, before it decodes anything
 * (`spellsPrefixOf`): its base path, and in an application with `i18n`, the locale behind it —
 * every locale it routes, its domains' as well, which is what `normalizeLocalePath` is handed.
 * `undefined` for an application with neither, whose router reads nothing so. Of a bundle, for a
 * deploy to write into the manifest, and of the runtime's own copy of its configuration, for a
 * Function to read a path by.
 */
export function spelledPrefixOf(
  bundle: Pick<DeploymentBundle, 'config'>,
): SpelledPrefix | undefined {
  const { basePath, i18n } = bundle.config;
  if (i18n === null || i18n === undefined) {
    return basePath === '' ? undefined : { basePath };
  }
  const { domains = [] } = i18n;
  const named = domains.flatMap((domain) => [domain.defaultLocale, ...(domain.locales ?? [])]);
  const routed = new Set(i18n.locales);
  for (const locale of named) {
    routed.add(locale);
  }
  const locales = [...routed].filter((locale) => locale !== '');
  if (locales.length === 0) {
    return basePath === '' ? undefined : { basePath };
  }
  return { basePath, locales };
}

/**
 * What a segment holds that an encoder of a value would write otherwise: a character a URL keeps in a
 * path as it is and an encoder escapes, or some do, and a delimiter's escape, which a value that holds
 * the delimiter is named with too.
 */
const WRITTEN_OTHERWISE = /[!$&'()*+,:;=@[\]|]|%(?:2f|23|3f|5c)/iu;

/**
 * Whether the build's router tells a page's path from another spelling of it: matching what a route
 * writes out against the path as it is written, and decoding a parameter's value alone. Not that of
 * a static export, which has no router: its files are found by the path decoded, as a file server
 * finds them, and every page of it is a file. A build with no entrypoint is one, whatever wrote its
 * bundle: any other has the page Next.js answers a path nothing has (`/_error`, `/_not-found`).
 */
export function readsAsWritten(bundle: Pick<DeploymentBundle, 'entrypoints'>): boolean {
  return bundle.entrypoints.length > 0;
}

/**
 * The segments the routes of a build write out themselves that an encoder of a value would write
 * otherwise (`WRITTEN_OTHERWISE`), which tell a page's own path from another spelling of it
 * (`asksForName`), in the order of their code units. `undefined` for a build whose paths are not
 * told apart (`readsAsWritten`).
 */
export function spelledSegmentsOf(
  bundle: Pick<DeploymentBundle, 'entrypoints'>,
): string[] | undefined {
  if (!readsAsWritten(bundle)) {
    return undefined;
  }
  const segments = bundle.entrypoints
    .flatMap(({ pathname }) => pathname.split('/'))
    .filter((segment) => WRITTEN_OTHERWISE.test(segment) && !isRouteParameter(segment));
  return [...new Set(segments)].toSorted(compareCodeUnits);
}
