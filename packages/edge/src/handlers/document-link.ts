import { judgesEveryHeaderRule, type ProjectManifest } from '@stayingupwind/core/manifest';
import type { LinkLaying } from '@stayingupwind/core/paas';

const LINK_HEADER = 'link';

/**
 * How the middleware's `Link` meets the one a document is prepared with (`replayedDocumentHeaders`)
 * from what was recorded and the rules judged on this request (`rules`). Ahead of it where it is
 * the page's own: the preloads React named as the page rendered, which Next.js appends after what
 * its router collected (`app-page-runtime.ts`). In its place where routing may have put it there,
 * as Next.js's router keeps the middleware's in place of a rule's (`resolve-routes.ts`): a rule
 * judged on this request that names one, laid over the page's as the document was prepared, or —
 * of a build whose rules the edge does not all judge on the request (`judgesEveryHeaderRule`) — a
 * rule naming one that was folded into what it recorded (`foldedHeaderRules`), where the two cannot
 * be told apart. Which routes such a rule was folded into is not judged here: any one of them takes
 * the page's too, as every `Link` did before the page's went out beside the middleware's. Of a
 * middleware that names none, or an empty one, which Next.js's router skips, nothing is looked at.
 */
export function documentLinkLaying(
  manifest: ProjectManifest,
  rules: Readonly<Record<string, string>>,
  middleware: { readonly kind: string; readonly responseHeaders?: Headers } | undefined,
): LinkLaying {
  if (
    middleware?.kind !== 'continue' ||
    (middleware.responseHeaders?.get(LINK_HEADER) ?? '') === ''
  ) {
    return 'ahead';
  }
  // Judged, a rule's names are lower case (`headerRulesFor`); folded, as the application wrote them.
  if (Object.hasOwn(rules, LINK_HEADER)) return 'over';
  if (judgesEveryHeaderRule(manifest)) return 'ahead';
  const folded = manifest.foldedHeaderRules?.some(({ headers }) =>
    Object.keys(headers).some((name) => name.toLowerCase() === LINK_HEADER),
  );
  return folded === true ? 'over' : 'ahead';
}
