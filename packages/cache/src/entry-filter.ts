import { fromBase64, toBase64 } from '@stayingupwind/core/util';
import { ENTRY_SUFFIX_LENGTH } from '@stayingupwind/host/cache';

// At this point collisions cost enough reads that we stop scanning the index.
// The scope reads at most this many rows on a survey, including its sentinel.
export const MAX_INDEXED_ENTRIES = 2048;

// A partitioned Bloom filter uses the same 1.5 KiB on the wire as 512
// three-character suffixes. Entry ids are already uniformly distributed.
// Rotate the last three Base58 characters into three separate bit sets.
// Any extra bits only send a reader through the ordinary KV lookup.
const PART_BYTES = 384;
const BITS_PER_BYTE = 8;
const PART_BITS = PART_BYTES * BITS_PER_BYTE;
const ASCII_RADIX = 127;

function bit(a: number, b: number, c: number): number {
  return ((a * ASCII_RADIX + b) * ASCII_RADIX + c) % PART_BITS;
}

function positions(text: string, offset: number): readonly number[] {
  const a = text.codePointAt(offset) ?? 0;
  const b = text.codePointAt(offset + 1) ?? 0;
  const c = text.codePointAt(offset + 2) ?? 0;
  return [bit(a, b, c), PART_BITS + bit(b, c, a), 2 * PART_BITS + bit(c, a, b)];
}

export function entryFilter(suffixes: string): string {
  const bits = new Uint8Array(ENTRY_SUFFIX_LENGTH * PART_BYTES);
  for (let i = 0; i < suffixes.length; i += ENTRY_SUFFIX_LENGTH) {
    for (const pos of positions(suffixes, i)) {
      const index = Math.floor(pos / BITS_PER_BYTE);
      // eslint-disable-next-line no-bitwise -- Set one bit in this partition of the Bloom filter.
      bits[index] = (bits[index] ?? 0) | (1 << (pos % BITS_PER_BYTE));
    }
  }
  return toBase64(bits);
}

export function readFilter(encoded: string): Uint8Array | undefined {
  try {
    const bits = fromBase64(encoded);
    return bits.length === PART_BYTES * ENTRY_SUFFIX_LENGTH ? bits : undefined;
  } catch {
    return undefined;
  }
}

export function mayContain(filter: Uint8Array, suffix: string): boolean {
  return positions(suffix, 0).every(
    // eslint-disable-next-line no-bitwise -- Test the same bit that the writer would set.
    (pos) => ((filter[Math.floor(pos / BITS_PER_BYTE)] ?? 0) & (1 << (pos % BITS_PER_BYTE))) !== 0,
  );
}
