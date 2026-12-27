/** Numbers that are the same for the same seed, on every machine. */

/** Numbers below 1 (mulberry32). */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A seed of its own for each thing that is generated, whatever else there is. */
export function seedOf(seed: number, name: string): number {
  let hash = (seed ^ 0x81_1c_9d_c5) >>> 0;
  for (const character of name) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 0x01_00_01_93) >>> 0;
  }
  return hash;
}

export function pick<T>(random: () => number, from: readonly T[]): T {
  const picked = from[Math.floor(random() * from.length)];
  if (picked === undefined) throw new Error('nothing to pick from');
  return picked;
}

/** Up to `count` different whole numbers below `below`, in order. */
export function sample(random: () => number, below: number, count: number): number[] {
  const picked = new Set<number>();
  while (picked.size < Math.min(below, count)) picked.add(Math.floor(random() * below));
  return [...picked].toSorted((a, b) => a - b);
}
