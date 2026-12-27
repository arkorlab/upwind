/** How long a common run of lines is from each pair of places on: a longest common subsequence. */
function commonLengths(
  a: readonly string[],
  b: readonly string[],
): (i: number, j: number) => number {
  const columns = b.length + 1;
  const lengths = new Int32Array((a.length + 1) * columns);
  const at = (i: number, j: number): number => lengths[i * columns + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lengths[i * columns + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  return at;
}

interface DiffLine {
  readonly mark: ' ' | '+' | '-';
  readonly text: string;
}

/** Every line of both texts, marked kept, taken out or put in; what goes said before what comes. */
function compared(a: readonly string[], b: readonly string[]): DiffLine[] {
  const length = commonLengths(a, b);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const left = a[i];
    const right = b[j];
    if (left !== undefined && left === right) {
      out.push({ mark: ' ', text: left });
      i += 1;
      j += 1;
    } else if (
      left !== undefined &&
      (right === undefined || length(i + 1, j) >= length(i, j + 1))
    ) {
      out.push({ mark: '-', text: left });
      i += 1;
    } else {
      out.push({ mark: '+', text: right ?? '' });
      j += 1;
    }
  }
  return out;
}

/**
 * The same, with only what is between the lines both begin and end with compared: that takes memory
 * by the lines of one times the lines of the other, and a file may be long and its change short.
 */
function marked(a: readonly string[], b: readonly string[]): DiffLine[] {
  const shorter = Math.min(a.length, b.length);
  let start = 0;
  while (start < shorter && a[start] === b[start]) {
    start += 1;
  }
  let end = 0;
  while (end < shorter - start && a.at(-1 - end) === b.at(-1 - end)) {
    end += 1;
  }
  const kept = (text: string): DiffLine => ({ mark: ' ', text });
  return [
    ...a.slice(0, start).map((text) => kept(text)),
    ...compared(a.slice(start, a.length - end), b.slice(start, b.length - end)),
    ...a.slice(a.length - end).map((text) => kept(text)),
  ];
}

/**
 * The lines that differ between two texts, with a line of context either side and `…` where lines
 * are left out: `-` taken out, `+` put in.
 */
export function lineDiff(before: string | undefined, after: string): string[] {
  const a = before === undefined ? [] : before.replace(/\n$/u, '').split('\n');
  const out = marked(a, after.replace(/\n$/u, '').split('\n'));
  const near = (index: number): boolean =>
    out.slice(Math.max(0, index - 1), index + 2).some((line) => line.mark !== ' ');
  const shown: string[] = [];
  let last = -1;
  for (const [index, line] of out.entries()) {
    if (!near(index)) {
      continue;
    }
    if (last !== -1 && index > last + 1) {
      shown.push('  …');
    }
    shown.push(`${line.mark} ${line.text}`);
    last = index;
  }
  return shown;
}
