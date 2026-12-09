import {
  type DecodedGenerationPack,
  evaluateFreshness,
  EXTENDED_RECORD_COPY_MS,
  type GenerationPackHeader,
  staticPageHeadersAllowSharing,
} from '@stayingupwind/core/cache';
import { isAnonymousDocumentNavigation } from '@stayingupwind/core/request';
import { withDeadline } from '@stayingupwind/core/util';

import { logWarn } from '../observability/logger.ts';
import type { ManifestRoutingInput } from '../preview/pointer-request.ts';
import type { EdgeContext } from '../strategies/context.ts';

const CONFIRMATION_BUDGET_MS = 1000;
const HTTP_OK = 200;

/** Only an opted-in anonymous HTML navigation can serve or confirm a longer-lived copy. */
export function wantsExtendedRecordCopies({ state, host, request }: ManifestRoutingInput): boolean {
  return (
    state.cacheApiRetention === 'extended' &&
    state.cacheApi &&
    !state.validated &&
    !state.privateDelivery &&
    host.recordCopies !== undefined &&
    isAnonymousDocumentNavigation(request.method, request.headers) &&
    host.credentials.headers.every((name) => !request.headers.has(name))
  );
}

export interface CopyRegistration {
  readonly until: number;
  readonly tag: string;
  /** An unavailable check may use the ordinary short copy. A superseded revision cannot. */
  confirm(): Promise<boolean | undefined>;
}

/** A timed generation's absolute deadlines stay fixed when another request renews its copy. */
function copyDeadline(header: GenerationPackHeader, now: number): number | undefined {
  const maximum = now + EXTENDED_RECORD_COPY_MS;
  const { policy, cacheTimestamp } = header;
  if (policy.revalidateAfter.kind === 'unbounded' && policy.expireAfter.kind === 'unbounded')
    return maximum;
  const { validity, revalidateAt, expireAt } = evaluateFreshness({ policy, cacheTimestamp, now });
  if (validity !== 'fresh' || revalidateAt.kind === 'unknown' || expireAt.kind === 'unknown')
    return undefined;
  return Math.min(
    maximum,
    revalidateAt.kind === 'at' ? revalidateAt.unixMs : maximum,
    expireAt.kind === 'at' ? expireAt.unixMs : maximum,
  );
}

/** Only eligible public documents can acquire the authority's background permission to stay. */
export function copyRegistration(
  edge: EdgeContext,
  pack: DecodedGenerationPack | undefined,
  baselineMs: number,
): CopyRegistration | undefined {
  const host = edge.host.recordCopies;
  if (
    host === undefined ||
    pack === undefined ||
    edge.extendedRecordCopies !== true ||
    edge.privateDelivery ||
    baselineMs >= EXTENDED_RECORD_COPY_MS
  )
    return undefined;
  const { header } = pack;
  if (
    header.status !== HTTP_OK ||
    header.invalidation !== undefined ||
    (header.kind !== 'app-page' && header.kind !== 'pages') ||
    !staticPageHeadersAllowSharing(Object.entries(header.headers))
  )
    return undefined;
  const now = edge.runtime.now();
  const until = copyDeadline(header, now);
  if (until === undefined || until <= now + baselineMs) return undefined;
  const { scopeId, entryId, revision } = header;
  return {
    until,
    tag: host.cacheTagOf(scopeId, entryId, revision),
    async confirm() {
      let allowed: boolean | undefined;
      try {
        allowed = await withDeadline(
          host.confirmRevision(scopeId, entryId, revision),
          CONFIRMATION_BUDGET_MS,
          'record copy confirmation',
        );
      } catch (error) {
        logWarn('record copy confirmation unavailable', {
          entryId,
          detail: error instanceof Error ? error.message : String(error),
        });
      }
      return allowed;
    },
  };
}
