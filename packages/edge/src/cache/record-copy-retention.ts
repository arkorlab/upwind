import {
  type DecodedGenerationPack,
  EXTENDED_RECORD_COPY_MS,
  staticPageHeadersAllowSharing,
} from '@stayingupwind/core/cache';
import { withDeadline } from '@stayingupwind/core/util';

import { logWarn } from '../observability/logger.ts';
import type { EdgeContext } from '../strategies/context.ts';

const CONFIRMATION_BUDGET_MS = 1000;

export interface CopyRegistration {
  readonly until: number;
  readonly tag: string;
  /** An unavailable check may use the ordinary short copy. A superseded revision cannot. */
  confirm(): Promise<boolean | undefined>;
}

/** Only eligible public documents can acquire the authority's background permission to stay. */
export function copyRegistration(
  edge: EdgeContext,
  pack: DecodedGenerationPack | undefined,
  baselineMs: number,
): CopyRegistration | undefined {
  const host = edge.host.recordCopies;
  if (
    edge.extendedRecordCopies !== true ||
    edge.privateDelivery ||
    host === undefined ||
    pack === undefined ||
    baselineMs >= EXTENDED_RECORD_COPY_MS
  )
    return undefined;
  const { header } = pack;
  if (
    header.status !== 200 ||
    header.invalidation !== undefined ||
    (header.kind !== 'app-page' && header.kind !== 'pages') ||
    header.policy.revalidateAfter.kind !== 'unbounded' ||
    header.policy.expireAfter.kind !== 'unbounded' ||
    !staticPageHeadersAllowSharing(Object.entries(header.headers))
  )
    return undefined;
  const { scopeId, entryId, revision } = header;
  return {
    until: edge.runtime.now() + EXTENDED_RECORD_COPY_MS,
    tag: host.cacheTagOf(scopeId, entryId, revision),
    async confirm() {
      try {
        return await withDeadline(
          host.confirmRevision(scopeId, entryId, revision),
          CONFIRMATION_BUDGET_MS,
          'record copy confirmation',
        );
      } catch (error) {
        logWarn('record copy confirmation unavailable', {
          entryId,
          detail: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    },
  };
}
