import { RSC_CONTENT_TYPE } from '../request/constants.ts';
import type { Prerender } from './schema.ts';

/**
 * Which of a build's outputs are its documents, and which document each of the others travels
 * with. Asked of the whole build at once, by publication and by the runtime alike, and kept apart
 * from what either does with the answer so the router's names (`routerPathnames`) can ask it too.
 */

/** The entrypoint kinds whose code renders a document, rather than answering with a response. */
export const DOCUMENT_KINDS: ReadonlySet<string> = new Set(['app-page', 'pages']);

/** What of an output places it in its group (`primaryPrerenders`). */
type GroupedPrerender = Pick<Prerender, 'id' | 'pathname' | 'route' | 'groupId'>;

/** What of an output tells whether it is a document (`documentPrerenders`). */
export type DocumentCandidate = GroupedPrerender & Pick<Prerender, 'routeType' | 'body'>;

/**
 * The primary output of each prerender group, by the id of every output in that group — so an
 * output beside a document can be asked which document it travels with (`prefetchSegments`), and
 * the document itself answers with itself.
 *
 * Next.js writes a group as one document and the RSC, segment and `_next/data` outputs beside it,
 * and every one of those is the document's own pathname with something added — `.rsc`,
 * `.segments/…`, or the `_next/data/<buildId>` form a Pages Router page's props take. So the
 * document is the shortest pathname in its group, and this is a fact about the group rather than
 * about any spelling: a route whose own last segment happens to read like a suffix is still the
 * shortest thing in its own group.
 *
 * Next.js versions before 16.3 leave the outputs unclassified. Their group still identifies the
 * document and the data that travels with it.
 */
export function primaryPrerenders<P extends GroupedPrerender>(
  prerenders: readonly P[],
): ReadonlyMap<string, P> {
  const groupOf = (prerender: P): string => `${prerender.route}\u{0}${String(prerender.groupId)}`;
  const primary = new Map<string, P>();
  for (const prerender of prerenders) {
    const group = groupOf(prerender);
    const held = primary.get(group);
    const shorter =
      held === undefined ||
      prerender.pathname.length < held.pathname.length ||
      (prerender.pathname.length === held.pathname.length && prerender.pathname < held.pathname);
    if (shorter) {
      primary.set(group, prerender);
    }
  }
  const byId = new Map<string, P>();
  for (const prerender of prerenders) {
    const held = primary.get(groupOf(prerender));
    if (held !== undefined) {
      byId.set(prerender.id, held);
    }
  }
  return byId;
}

function primaryPrerenderIds(prerenders: readonly GroupedPrerender[]): ReadonlySet<string> {
  return new Set([...primaryPrerenders(prerenders).values()].map((prerender) => prerender.id));
}

/**
 * Is this output a document the build rendered, rather than a route handler's response or one of
 * the outputs that travel beside a document?
 *
 * For unclassified outputs, the entrypoint kind identifies routes that render documents, and the
 * primary output of each such group is its document.
 *
 * Next.js 16.5 also classifies a page's whole Flight payload, which can be complete and static.
 * Its blob records the Flight media type, even when the HTML page itself has a .rsc suffix.
 * A blocking output can lack a blob, in which case its group identifies the primary.
 */
export function documentPrerenders<P extends DocumentCandidate>(
  prerenders: readonly P[],
  entrypoints: readonly { readonly pathname: string; readonly kind: string }[],
): (prerender: P) => boolean {
  const kinds = new Map(entrypoints.map((entry) => [entry.pathname, entry.kind]));
  const primaries = primaryPrerenderIds(prerenders);
  return (prerender) => {
    if (prerender.routeType !== undefined) {
      if (prerender.routeType === 'route') return false;
      if (prerender.body === undefined) return primaries.has(prerender.id);
      const [mediaType] = prerender.body.contentType.split(';', 1);
      return mediaType?.trim().toLowerCase() !== RSC_CONTENT_TYPE;
    }
    return DOCUMENT_KINDS.has(kinds.get(prerender.route) ?? '') && primaries.has(prerender.id);
  };
}
