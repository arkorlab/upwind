// eslint-disable-next-line no-restricted-imports, import-x/no-nodejs-modules -- Function-only: its runtime already requires native Node hashes for bounded key state.
import { createHash } from 'node:crypto';

import {
  canonicalEntryMaterial,
  type EntryDescriptor,
  ENTRY_ID_PREFIX,
  KEY_SCHEMA_VERSION,
} from '@stayingupwind/core/cache';
import { formatId, ID_PAYLOAD_BITS } from '@stayingupwind/core/util';
import { MAX_DATA_KEY_LENGTH } from '@stayingupwind/host/cache';

const BINARY_RADIX = 2n;
const ID_MODULUS = BINARY_RADIX ** BigInt(ID_PAYLOAD_BITS);
/** What the digest of a data key is sent behind, in place of the key (`sentKeyOf`). */
const KEY_DIGEST_PREFIX = 'sha256-utf16:';

function digestOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * The key a data value is asked for and written under: Next.js's own, or the digest of one longer
 * than a gateway takes. The key of a `use cache` function is its arguments, serialized, and a
 * value whose key no gateway takes would be computed at every request. The digest is of the UTF-16,
 * which keeps two keys apart that differ in an unpaired surrogate alone, and a key that begins as a
 * digest does is sent as its own: no two keys are sent as one.
 */
export function sentKeyOf(key: string): string {
  return key.length <= MAX_DATA_KEY_LENGTH && !key.startsWith(KEY_DIGEST_PREFIX)
    ? key
    : `${KEY_DIGEST_PREFIX}${createHash('sha256').update(key, 'utf16le').digest('hex')}`;
}

/**
 * The entry a gateway's answer must belong to, as core's `deriveEntry` names it. The Function's
 * runtime already uses native Node hashes; these synchronous ones add no asynchronous stage to a
 * data read or lease. Core supplies the canonical material and id encoding: only the two hashes
 * and the derived-id seed are repeated here, held to core by the parity tests.
 */
export function requestedEntryId(scopeId: string, descriptor: EntryDescriptor): string {
  return requestedEntryIdFromDigest(
    scopeId,
    descriptor.kind,
    digestOf(canonicalEntryMaterial(descriptor)),
  );
}

/** Reuse the digest already computed for a data copy's authenticated Cache API key. */
export function requestedEntryIdFromDigest(
  scopeId: string,
  kind: EntryDescriptor['kind'],
  digest: string,
): string {
  const seed = `${scopeId}|k${KEY_SCHEMA_VERSION}|${kind}|${digest}`;
  return formatId(ENTRY_ID_PREFIX, BigInt(`0x${digestOf(seed)}`) % ID_MODULUS);
}
