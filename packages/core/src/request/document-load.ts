import { acceptsHtml } from './accept.ts';
import {
  NEXT_ACTION_HEADER,
  NEXT_DATA_HEADER,
  PREFETCH_HINT_HEADERS,
  RSC_HEADER,
} from './constants.ts';

const FETCH_DEST_HEADER = 'sec-fetch-dest';
const FETCH_MODE_HEADER = 'sec-fetch-mode';
/** What a resource fetched with no CORS says of itself: what a page's prefetch says, in Firefox. */
const RESOURCE_FETCH_DESTINATION = 'empty';
const NO_CORS_FETCH_MODE = 'no-cors';
const PREFETCH_PURPOSE = 'prefetch';

/**
 * A page prefetched with the metadata of a resource rather than a navigation's: it says it is a
 * prefetch (`PREFETCH_HINT_HEADERS`), with `sec-fetch-dest: empty` and `sec-fetch-mode: no-cors`.
 * Firefox sends a speculation rule's prefetch so (Mozilla bug 2074629: the specification has it
 * say `document` and `navigate`), as browsers send a `<link rel=prefetch>`. A browser adopts either
 * as the navigation the visitor then makes, so it is taken for that navigation; whether it is for
 * a document at all is still for the accept header to say.
 */
export function prefetchAsResource(headers: Headers): boolean {
  return (
    headers.get(FETCH_DEST_HEADER) === RESOURCE_FETCH_DESTINATION &&
    headers.get(FETCH_MODE_HEADER) === NO_CORS_FETCH_MODE &&
    PREFETCH_HINT_HEADERS.some(
      (name) => headers.get(name)?.toLowerCase().includes(PREFETCH_PURPOSE) === true,
    )
  );
}

/**
 * The destinations a browser parses HTML for, running the scripts the answer's policy lets run:
 * a tab, and a document inside another.
 */
const DOCUMENT_DESTINATIONS: ReadonlySet<string> = new Set([
  'document',
  'embed',
  'fencedframe',
  'frame',
  'iframe',
  'object',
]);
const HTML_TYPE = 'text/html';

/**
 * Whether a request's answer is loaded as a document, by what the request says of itself.
 *
 * - `document`: a browser loads it as one — a page, a frame, a page's prefetch — or, from a browser
 *   old enough to say nothing of its fetches, asks for HTML by name.
 * - `either`: nothing says so and nothing speaks against it. A command line or an API's client, that
 *   takes any type.
 * - `none`: a script, an image, a script's own `fetch`; or a payload the client's router or a Server
 *   Action reads itself.
 */
export type DocumentLoad = 'document' | 'either' | 'none';

export function documentLoadOf(headers: Headers): DocumentLoad {
  if (
    headers.get(RSC_HEADER) === '1' ||
    headers.has(NEXT_ACTION_HEADER) ||
    headers.has(NEXT_DATA_HEADER)
  ) {
    return 'none';
  }
  const destination = headers.get(FETCH_DEST_HEADER);
  const accept = headers.get('accept');
  if (destination !== null) {
    return DOCUMENT_DESTINATIONS.has(destination) || prefetchAsResource(headers)
      ? 'document'
      : 'none';
  }
  if (!acceptsHtml(accept)) {
    return 'none';
  }
  return accept?.toLowerCase().includes(HTML_TYPE) === true ? 'document' : 'either';
}
