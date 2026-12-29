import type { ConfiguredHeaders } from '@stayingupwind/core/manifest';
import {
  filterShellResponseHeaders,
  type PassthroughResponseContext,
} from '@stayingupwind/core/request';

import { appendConfigured, configuredFields, setConfigured } from './configured-headers.ts';

const CONTENT_TYPE_HEADER = 'content-type';
/**
 * What a rule may name that is not a document's to go out with: what describes its bytes, as on
 * any answer the edge holds, and a `Location`, which among a manifest's rules may be a redirect's
 * (`layConfiguredOver`).
 */
const NOT_A_DOCUMENTS: ReadonlySet<string> = new Set([
  'accept-ranges',
  'content-encoding',
  'content-length',
  'content-range',
  'etag',
  'location',
]);

/**
 * What the rules set on a document the edge composes: everything, but what no answer of the edge's
 * takes from them (`configuredFields`) and what is not a document's.
 */
export function documentFields(rules: ConfiguredHeaders): [name: string, value: string][] {
  return configuredFields(rules, NOT_A_DOCUMENTS);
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

/**
 * The application's headers before middleware, from those recorded with what is served — the
 * route's, or the generation's the runtime cache answered with; reused after checking its final
 * recovery policy. The type recorded is left to the shell (`documentHeaders`), whose bytes it is of.
 *
 * Over them, what the rules set on this request (`documentFields`), in their own order: the later
 * of two rules naming one header wins, as in the application's own router. Only what was recorded
 * is held to the names a shell is replayed with. A render said those, and a resume may answer
 * otherwise once they are sent; the rules are judged ahead of the first byte, and no render has a
 * say in them.
 *
 * A name no header can have is left off, as on any answer (`setConfigured`). A value none can have
 * throws, as a recorded one does: the request made it of a rule, and could take a policy off a
 * document by it. The Function answers instead.
 */
export function replayedDocumentHeaders(
  recorded: Readonly<Record<string, string>>,
  rules: ConfiguredHeaders,
  scope: PassthroughResponseContext,
): Headers {
  const headers = new Headers(filterShellResponseHeaders(Object.entries(recorded)));
  headers.delete(CONTENT_TYPE_HEADER);
  for (const [name, value] of documentFields(rules)) {
    const write = name === 'set-cookie' ? appendConfigured : setConfigured;
    if (!write(headers, name, value, scope) && isHeaderName(name)) {
      throw new TypeError(`a rule sets ${name} to a value no header can have`);
    }
  }
  return headers;
}
