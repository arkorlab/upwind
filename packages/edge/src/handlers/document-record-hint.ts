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
import type { DocumentRecordTiming } from '../edge-runtime.ts';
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

const HTTP_OK = 200;
type Admission = 'public' | 'shell' | NonNullable<DocumentRecordTiming['tieredSkipReason']>;

/** Only a cookie-setting response may carry this exact pair on the outer document. */
function privateCookiePolicy(value: string): boolean {
  const fields = value
    .toLowerCase()
    .split(',')
    .map((field) => field.trim());
  return fields.length === 2 && fields.includes('private') && fields.includes('no-store');
}

/**
 * These fields belong to the visitor's response, after negotiation. They are never removed from
 * the request or response, nor is this exception applied to a manifest, a stored pack or a hint.
 */
function* selectedHeaders(headers: Headers, shell: boolean): Iterable<[string, string]> {
  for (const [name, value] of headers) {
    if (shell && name === 'set-cookie') continue;
    if (shell && name === 'cache-control' && privateCookiePolicy(value)) continue;
    if (name !== 'vary') {
      yield [name, value];
      continue;
    }
    const remaining = value.split(',').filter((field) => {
      const key = field.trim().toLowerCase();
      return key !== 'accept' && key !== 'cookie' && key !== 'accept-language';
    });
    yield [name, remaining.join(', ')];
  }
}

function middlewareAdmission(
  input: HostedDocumentInput,
  entry: RouteEntry,
  middleware: MiddlewareOutcome,
  selected: boolean,
): Admission {
  if (middleware.kind === 'skipped') return 'public';
  if (middleware.kind !== 'continue') return 'route';
  if (selected && middleware.rewriteStatus !== undefined && middleware.rewriteStatus !== HTTP_OK)
    return 'route';
  if (middleware.url.search !== '') return 'query';
  if (middleware.routeBodyPrivate === true) return 'private';
  if (
    !isAnonymousDocumentNavigation('GET', middleware.requestHeaders) ||
    input.edge.host.credentials.headers.some((name) => middleware.requestHeaders.has(name))
  )
    return 'request';

  const headers = middleware.responseHeaders;
  const cookie = headers.has('set-cookie');
  const shell =
    selected && cookie && entry.cache?.kind === 'app-page' && entry.cache.delivery === 'resume';
  if (!shell && (cookie || middleware.setCookie !== undefined)) return 'private';
  if (!staticPageHeadersAllowSharing(selected ? selectedHeaders(headers, shell) : headers))
    return 'headers';
  return shell ? 'shell' : 'public';
}

export function recordAdmission(
  input: HostedDocumentInput,
  route: { entry: RouteEntry; pathname: string; afterNegotiation?: true },
  middleware: MiddlewareOutcome,
  rules: ConfiguredHeaders | undefined,
): Admission {
  const { entry, pathname } = route;
  if (input.url.search !== '') return 'query';
  if (
    entry.pathname !== pathname ||
    entry.partialFallback !== undefined ||
    findRouteEntry(input.manifest, pathname) !== entry
  )
    return 'route';
  if (
    rules === undefined ||
    rules.conditioned ||
    !staticPageHeadersAllowSharing(Object.entries(entry.headers)) ||
    !staticPageHeadersAllowSharing(Object.entries(rules.headers))
  )
    return 'headers';
  return middlewareAdmission(input, entry, middleware, route.afterNegotiation === true);
}
