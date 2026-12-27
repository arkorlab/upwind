/**
 * How much of a difference between two adapters hangs on which test files upstream happens to have: the
 * files are drawn again, with replacement, and the difference counted each time. The cases of one file
 * stand or fall together, so drawing the cases one by one would claim far more certainty than there is.
 */

export interface File {
  readonly failedByFirst: number;
  readonly failedBySecond: number;
}

export interface Difference {
  /** Failed by the second, less those failed by the first. */
  readonly cases: number;
  /** The same of the files with a failed case. */
  readonly files: number;
  /** What 95 of 100 draws lie between. */
  readonly casesDrawnAgain: readonly [number, number];
  readonly filesDrawnAgain: readonly [number, number];
}

const DRAWS = 10_000;

/** Mulberry32: the same numbers each time, so that the report can be made again to the digit. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function middle(values: readonly number[]): [number, number] {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (share: number): number =>
    sorted[Math.floor(share * (sorted.length - 1))] ?? Number.NaN;
  return [at(0.025), at(0.975)];
}

export function difference(files: readonly File[]): Difference {
  const each = files.map(({ failedByFirst, failedBySecond }) => ({
    cases: failedBySecond - failedByFirst,
    files: Number(failedBySecond > 0) - Number(failedByFirst > 0),
  }));
  const next = generator(1);
  const cases: number[] = [];
  const whole: number[] = [];
  for (let draw = 0; draw < DRAWS; draw += 1) {
    let [ofCases, ofFiles] = [0, 0];
    for (let taken = 0; taken < each.length; taken += 1) {
      const file = each[Math.floor(next() * each.length)];
      ofCases += file?.cases ?? 0;
      ofFiles += file?.files ?? 0;
    }
    cases.push(ofCases);
    whole.push(ofFiles);
  }
  return {
    cases: each.reduce((sum, file) => sum + file.cases, 0),
    files: each.reduce((sum, file) => sum + file.files, 0),
    casesDrawnAgain: middle(cases),
    filesDrawnAgain: middle(whole),
  };
}
