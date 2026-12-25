import {
  INVALIDATED_REVISION_HEADER,
  INVALIDATED_TAGS_HEADER,
  WINDOWED_REVISION_HEADER,
  WINDOWED_TAGS_HEADER,
} from '@stayingupwind/core/paas';

import { takeInvalidation, takeWindowedInvalidation } from '../cache/condemned.ts';
import type { PassthroughInput } from './passthrough.ts';

/** What of a passthrough says whose generations its answer may have invalidated. */
type Invalidated = Pick<
  PassthroughInput,
  'app' | 'manifest' | 'observeInvalidation' | 'runtime' | 'scopeId'
>;

/** What a response says its request invalidated one way: the tags, and the revision beside them. */
function invalidatedUnder(
  response: Response,
  tagsHeader: string,
  revisionHeader: string,
): { readonly value: string; readonly bound: string | null } | undefined {
  const value = response.headers.get(tagsHeader);
  return value === null ? undefined : { value, bound: response.headers.get(revisionHeader) };
}

/**
 * Keep a mutation's next navigation from seeing a generation older than its invalidation: expired,
 * where it invalidated at once (`takeInvalidation`), and stale, to be regenerated behind that
 * navigation rather than served as the fresh record this isolate read, where it gave a window
 * (`takeWindowedInvalidation`). A Function from before the second header says only the first.
 */
export function takeResponseInvalidation(input: Invalidated, response: Response): void {
  const atOnce = invalidatedUnder(response, INVALIDATED_TAGS_HEADER, INVALIDATED_REVISION_HEADER);
  const windowed = invalidatedUnder(response, WINDOWED_TAGS_HEADER, WINDOWED_REVISION_HEADER);
  if (atOnce === undefined && windowed === undefined) {
    return;
  }
  // Without a target or manifest, the deployment id is the provisional scope, as `fetchUpstream`
  // tells the Function (`withScopeRevision`). A cold manifest must not let an Action's next navigation
  // serve an older generation while its lookup is still out. A validated target supplies its
  // scope; otherwise prefer the manifest's, and let the deferred observer take a provisional
  // deployment receipt there once that lookup lands.
  const scopeId = input.scopeId ?? input.manifest?.cache?.scopeId ?? input.app?.deploymentId;
  if (scopeId !== undefined) {
    const { memory } = input.runtime;
    if (atOnce !== undefined) takeInvalidation(memory, scopeId, atOnce);
    if (windowed !== undefined) takeWindowedInvalidation(memory, scopeId, windowed);
  }
  if (input.manifest === undefined) {
    input.observeInvalidation?.();
  }
}
