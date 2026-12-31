/** How long a common run of lines is from each pair of places on: a longest common subsequence. */
function commonLengths(
  a: readonly string[],
  b: readonly string[],
): (i: number, j: number) => number {
  const columns = b.length + 1;
  const lengths = new Uint16Array((a.length + 1) * columns);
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

/**
 * Only compare nearby lines, so two changes thousands of dependencies apart cost no more than
 * two nearby changes and a walk through the untouched lines. Distant moves may be printed as a
 * removal and insertion instead of being aligned. No change is omitted.
 */
const WINDOW = 128;

function compared(a: readonly string[], b: readonly string[]): DiffLine[] {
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
      continue;
    }
    const from = i;
    const to = j;
    const length = commonLengths(a.slice(i, i + WINDOW), b.slice(j, j + WINDOW));
    // A long insertion, deletion or rewrite is handled a window at a time. Resume the linear
    // scan once we reach unchanged lines.
    while (i - from < WINDOW && j - to < WINDOW && a[i] !== b[j]) {
      const old = a[i];
      const next = b[j];
      if (
        old !== undefined &&
        (next === undefined || length(i - from + 1, j - to) >= length(i - from, j - to + 1))
      ) {
        out.push({ mark: '-', text: old });
        i += 1;
      } else {
        out.push({ mark: '+', text: next ?? '' });
        j += 1;
      }
    }
  }
  return out;
}

/**
 * Keep the common prefix and suffix in place before comparing. Even a large block inserted in
 * the middle of a file then needs no search to locate the line after it.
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
