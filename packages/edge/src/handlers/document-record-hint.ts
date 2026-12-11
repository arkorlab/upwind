import { kvGenerationKey, staticPageHeadersAllowSharing } from '@stayingupwind/core/cache';
import {
  type ConfiguredHeaders,
  findRouteEntry,
  type RouteEntry,
} from '@stayingupwind/core/manifest';
import { isAnonymousDocumentNavigation } from '@stayingupwind/core/request';
import type { RuntimeCacheSettings } from '@stayingupwind/host/delivery';

import {
  MAX_PREFETCHED_RECORD_BYTES,
  type PrefetchedDocumentRecord,
} from '../cache/document-record-prefetch.ts';
import { readCopy, type PredictedCopy } from '../cache/generation-copy.ts';
import { copyMaxAgeMs, type GenerationKey } from '../cache/generation-loader.ts';
import { beginTieredBudget } from '../cache/tiered-budget.ts';
import type { HostedDocumentInput } from './hosted-document.ts';
import type { MiddlewareOutcome } from './middleware.ts';

export interface PredictedRecord {
  readonly kind: 'predicted';
  readonly entry: RouteEntry;
  readonly prefetch: PrefetchedDocumentRecord;
  readonly localCopy: Promise<PredictedCopy> | undefined;
}

export function matchingRecord(
  input: HostedDocumentInput,
  entry: RouteEntry,
  key: GenerationKey,
  pathname: string,
): PrefetchedDocumentRecord | undefined {
  const candidate = input.edge.documentRecordHint?.candidate;
  if (candidate?.available !== true || input.url.search !== '') return;
  const target = candidate.target;
  return target.scopeId === key.scopeId &&
    target.entryId === key.entryId &&
    target.pathname === pathname &&
    entry.pathname === pathname &&
    entry.partialFallback === undefined &&
    findRouteEntry(input.manifest, pathname) === entry
    ? candidate
    : undefined;
}

/** Only inert bytes start beside middleware. Memory adoption and copy reconciliation need its verdict. */
export function predictedRecord(
  input: HostedDocumentInput,
  entry: RouteEntry,
  settings: RuntimeCacheSettings,
  prefetch: PrefetchedDocumentRecord,
): PredictedRecord {
  const { edge } = input;
  const id = kvGenerationKey(prefetch.target.scopeId, prefetch.target.entryId);
  const maxAgeMs = copyMaxAgeMs(edge, settings);
  const memory = edge.runtime.memory;
  if (
    maxAgeMs > 0 &&
    edge.extendedRecordCopies === true &&
    edge.host.tieredRecordCopies !== undefined
  )
    beginTieredBudget(edge.ctx);
  const localCopy =
    maxAgeMs > 0 && !memory.generations.has(id) && !memory.kvAnswered.has(id)
      ? readCopy(edge, id, maxAgeMs, {
          maximum: MAX_PREFETCHED_RECORD_BYTES,
          signal: prefetch.signal,
        })
      : undefined;
  return { kind: 'predicted', entry, prefetch, localCopy };
}

/** An exact selected route may share its underlying pack after Accept negotiation completes.
 * The middleware's headers are still applied to the response for this request.
 */
const HTTP_OK = 200;

function selectedHeaders(headers: Iterable<[string, string]>): Iterable<[string, string]> {
  return Array.from(headers, ([name, value]): [string, string] => {
    return [
      name,
      name.toLowerCase() === 'vary'
        ? value
            .split(',')
            .filter((field) => field.trim().toLowerCase() !== 'accept')
            .join(', ')
        : value,
    ];
  });
}

export function publicRecordRoute(
  input: HostedDocumentInput,
  route: { entry: RouteEntry; pathname: string; afterNegotiation?: true },
  middleware: MiddlewareOutcome,
  rules: ConfiguredHeaders | undefined,
): boolean {
  const { entry, pathname } = route;
  if (
    input.url.search !== '' ||
    entry.pathname !== pathname ||
    entry.partialFallback !== undefined ||
    findRouteEntry(input.manifest, pathname) !== entry ||
    !staticPageHeadersAllowSharing(Object.entries(entry.headers))
  )
    return false;
  if (
    middleware.kind === 'continue' &&
    ((route.afterNegotiation === true &&
      middleware.rewriteStatus !== undefined &&
      middleware.rewriteStatus !== HTTP_OK) ||
      middleware.url.search !== '' ||
      middleware.routeBodyPrivate === true ||
      middleware.setCookie !== undefined ||
      !staticPageHeadersAllowSharing(
        route.afterNegotiation
          ? selectedHeaders(middleware.responseHeaders)
          : middleware.responseHeaders,
      ) ||
      !isAnonymousDocumentNavigation('GET', middleware.requestHeaders) ||
      input.edge.host.credentials.headers.some((name) => middleware.requestHeaders.has(name)))
  )
    return false;
  return (
    rules !== undefined &&
    !rules.conditioned &&
    staticPageHeadersAllowSharing(Object.entries(rules.headers))
  );
}
