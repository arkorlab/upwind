import { evaluateFreshness } from './freshness.ts';
import type { DecodedGenerationPack } from './pack.ts';
import { staticPageHeadersAllowSharing } from './static-pages.ts';

/** Thirty minutes for an authority-confirmed, individually purgeable document copy. */
export const EXTENDED_RECORD_COPY_MS = 1_800_000;
export const MAX_TIERED_RECORD_BYTES = 262_144;
const HTTP_OK = 200;

/** Absolute deadlines survive copy fills and reads in other data centers. */
export function publicDocumentRecordDeadline(
  { header }: DecodedGenerationPack,
  now: number,
): number | undefined {
  if (
    header.status !== HTTP_OK ||
    header.invalidation !== undefined ||
    (header.kind !== 'app-page' && header.kind !== 'pages') ||
    !staticPageHeadersAllowSharing(Object.entries(header.headers))
  )
    return;
  const maximum = now + EXTENDED_RECORD_COPY_MS;
  const { policy, cacheTimestamp } = header;
  if (policy.revalidateAfter.kind === 'unbounded' && policy.expireAfter.kind === 'unbounded')
    return maximum;
  const { validity, revalidateAt, expireAt } = evaluateFreshness({ policy, cacheTimestamp, now });
  if (validity !== 'fresh' || revalidateAt.kind === 'unknown' || expireAt.kind === 'unknown')
    return;
  const until = Math.min(
    maximum,
    revalidateAt.kind === 'at' ? revalidateAt.unixMs : maximum,
    expireAt.kind === 'at' ? expireAt.unixMs : maximum,
  );
  return until > now ? until : undefined;
}
