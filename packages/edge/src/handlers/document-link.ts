import type { ConfiguredHeaders, ProjectManifest } from '@stayingupwind/core/manifest';
import type { LinkLaying } from '@stayingupwind/core/paas';
import type { PassthroughResponseContext } from '@stayingupwind/core/request';

import {
  appendConfigured,
  configuredFields,
  DOCUMENT_ENTITY_HEADERS,
  setConfigured,
} from './configured-headers.ts';

/**
 * The `Link` of a document the edge composes, which up to three name: a rule of `next.config` judged
 * on the request, the middleware, and the page itself — the preloads React named as it rendered.
 * Next.js's router keeps the middleware's in place of a rule's (`resolve-routes.ts`), and the page
 * appends its own behind whichever routing set (`app-page-runtime.ts`).
 */

const LINK_HEADER = 'link';
const SET_COOKIE_HEADER = 'set-cookie';

/** How each of routing's goes out with the `Link` recorded with the page. */
export interface DocumentLinks {
  /** A rule's: ahead of the page's, in its place, or nowhere, as the middleware names one. */
  readonly rule: LinkLaying | 'left';
  /** The middleware's, laid on the document once the rules are. */
  readonly middleware: LinkLaying;
}

const PAGES_OWN: DocumentLinks = { rule: 'ahead', middleware: 'ahead' };
const IN_PLACE_OF_A_RULES: DocumentLinks = { rule: 'left', middleware: 'ahead' };
const OVER_WHOSEVER: DocumentLinks = { rule: 'over', middleware: 'over' };
const RULE_OVER_WHOSEVER: DocumentLinks = { rule: 'over', middleware: 'ahead' };

/** Whether the middleware names a `Link`: an empty one is none, which Next.js's router skips. */
function namesLink(
  middleware: { readonly kind: string; readonly responseHeaders?: Headers } | undefined,
): boolean {
  return (
    middleware?.kind === 'continue' && (middleware.responseHeaders?.get(LINK_HEADER) ?? '') !== ''
  );
}

/**
 * How the rules' `Link` and the middleware's go out on a document, by what the manifest says of the
 * one recorded with the page. Where that is the page's own (`headersAsRendered`), as Next.js sends
 * the three. On a manifest from before, a rule's was folded into what was recorded, and may be what
 * the page's own gave way to: a rule's goes over it, and the middleware's over both where any rule
 * names one, on this request or as the build was deployed (`foldedHeaderRules`). Which routes such a
 * rule was folded into is not judged here: any one of them takes the page's too.
 */
export function documentLinksOf(
  manifest: ProjectManifest,
  rules: Readonly<Record<string, string>>,
  middleware: { readonly kind: string; readonly responseHeaders?: Headers } | undefined,
): DocumentLinks {
  const named = namesLink(middleware);
  if (manifest.headersAsRendered === true) {
    return named ? IN_PLACE_OF_A_RULES : PAGES_OWN;
  }
  if (!named) return RULE_OVER_WHOSEVER;
  // Judged, a rule's names are lower case (`headerRulesFor`); folded, as the application wrote them.
  const ruled =
    Object.hasOwn(rules, LINK_HEADER) ||
    manifest.foldedHeaderRules?.some(({ headers }) =>
      Object.keys(headers).some((name) => name.toLowerCase() === LINK_HEADER),
    ) === true;
  return ruled ? OVER_WHOSEVER : RULE_OVER_WHOSEVER;
}

/** Whether a header can have this name: one a rule makes of the request's path may be none. */
function isHeaderName(name: string): boolean {
  try {
    new Headers().has(name);
    return true;
  } catch {
    return false;
  }
}

/** Lay the rules' fields on a document; the names of those whose value no header can have. */
function layFields(
  headers: Headers,
  rules: ConfiguredHeaders,
  scope: PassthroughResponseContext,
): readonly string[] {
  return configuredFields(rules, DOCUMENT_ENTITY_HEADERS).flatMap(([name, value]) => {
    const lay = name === SET_COOKIE_HEADER ? appendConfigured : setConfigured;
    return lay(headers, name, value, scope) || !isHeaderName(name) ? [] : [name];
  });
}

/**
 * Lay the rules judged on the request over what was recorded with a document, their `Link` as said.
 *
 * A name no header can have is left off, as on any answer (`setConfigured`). So is a value none can
 * have, and its name handed back: the request made it of a rule (`frame-ancestors :from`), and could
 * take a policy off a document by it.
 */
export function layDocumentRules(
  headers: Headers,
  rules: ConfiguredHeaders,
  scope: PassthroughResponseContext,
  link: DocumentLinks['rule'],
): readonly string[] {
  if (link === 'over' || !Object.hasOwn(rules.headers, LINK_HEADER)) {
    return layFields(headers, rules, scope);
  }
  // The page's own is put back behind the rule's, as the page appends it once routing's is set.
  const own = headers.get(LINK_HEADER);
  headers.delete(LINK_HEADER);
  const refused = layFields(headers, rules, scope);
  if (link === 'left') headers.delete(LINK_HEADER);
  if (own !== null) {
    const ruled = headers.get(LINK_HEADER) ?? '';
    headers.set(LINK_HEADER, ruled === '' ? own : `${ruled}, ${own}`);
  }
  return refused;
}
