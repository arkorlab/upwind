import type { Piece } from './compiled-files.ts';

/**
 * The map of a module written in pieces, each with a map of its own or none (`assembled`).
 *
 * An index map says just that, and `@jridgewell/trace-mapping` flattens one into the plain map that
 * whoever reads a Function's needs. But it takes every mapping apart to do so, into a list of numbers
 * each: 64 MiB of code has some twenty million of them, which Node.js's heap does not hold.
 *
 * Nothing has to be taken apart. A mapping's numbers are written as their distance from the ones
 * before, so the mappings of a piece go behind another's as the text they are, but for the few that
 * begin something: the first on the piece's first line, the first to name a source, and the first to
 * name a name. Those are written again, from where the piece before left off. The rest are only added
 * up, to know where that is.
 */

/** A map as Rolldown writes one. */
interface WrittenMap {
  readonly names: readonly string[];
  readonly sources: readonly string[];
  readonly sourcesContent?: readonly (string | null)[];
  readonly ignoreList?: readonly number[];
  readonly mappings: string;
}

/** Where a piece is in the module, and where its names and its sources are in the whole map's lists. */
interface Place {
  readonly line: number;
  readonly column: number;
  /** How many lines of the module it is on. */
  readonly lines: number;
  readonly sources: number;
  readonly names: number;
}

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** What a digit has besides its five bits of a number, where another digit follows it. */
const CONTINUES = 32;
const ASCII = 128;
const VALUE_OF = Uint8Array.from({ length: ASCII }, (_, code) =>
  Math.max(0, DIGITS.indexOf(String.fromCodePoint(code))),
);
const COMMA = ','.codePointAt(0);

/** The first of a mapping's numbers. After it are a source, a line and a column in it, and a name. */
const COLUMN = 0;

/** The distances a line of mappings is written in, one after another. */
class Distances {
  readonly #line: string;
  at = 0;

  constructor(line: string) {
    this.#line = line;
  }

  /** The next of a mapping's, or nothing where the mapping ends. */
  next(): number | undefined {
    let code = this.#line.codePointAt(this.at);
    if (code === undefined || code === COMMA) return undefined;
    let value = 0;
    let unit = 1;
    let digit: number;
    do {
      digit = VALUE_OF[code ?? 0] ?? 0;
      value += (digit % CONTINUES) * unit;
      unit *= CONTINUES;
      this.at += 1;
      code = this.#line.codePointAt(this.at);
    } while (digit >= CONTINUES);
    // The lowest bit is the sign.
    return (value % 2 === 0 ? value : 1 - value) / 2;
  }
}

/** A distance as `Distances` reads it: the lowest digits first. */
function spelled(distance: number): string {
  let rest = distance < 0 ? 1 - distance * 2 : distance * 2;
  let digits = '';
  do {
    const digit = rest % CONTINUES;
    rest = Math.floor(rest / CONTINUES);
    digits += DIGITS.charAt(rest > 0 ? digit + CONTINUES : digit);
  } while (rest > 0);
  return digits;
}

/** The `mappings` of the whole map, written a piece after another. */
class Mappings {
  /** What the numbers of the last mapping are, in full, and how it is written. */
  readonly #last = [0, 0, 0, 0, 0];
  readonly #distances = [0, 0, 0, 0, 0];
  #line = 0;
  #isLineEmpty = true;

  #endLine(): string {
    this.#line += 1;
    this.#last[COLUMN] = 0;
    this.#isLineEmpty = true;
    return ';';
  }

  #behind(line: string, further: number[]): string[] {
    const texts = [this.#isLineEmpty ? '' : ','];
    this.#isLineEmpty = false;
    const distances = new Distances(line);
    let copied = 0;
    while (distances.at < line.length) {
      const start = distances.at;
      const rewritten = this.#mapping(distances, further);
      if (rewritten !== undefined) {
        texts.push(line.slice(copied, start), rewritten);
        copied = distances.at;
      }
      // Past the comma it ends in.
      distances.at += 1;
    }
    texts.push(line.slice(copied));
    return texts;
  }

  /** Counts in the next mapping, and says how it is written where that is not how it was. */
  #mapping(distances: Distances, further: number[]): string | undefined {
    let isFurther = false;
    let which = 0;
    for (let own = distances.next(); own !== undefined; own = distances.next()) {
      const more = further[which] ?? 0;
      if (more !== 0) isFurther = true;
      further[which] = 0;
      this.#distances[which] = own + more;
      this.#last[which] = (this.#last[which] ?? 0) + own + more;
      which += 1;
    }
    if (!isFurther) return undefined;
    return this.#distances
      .slice(0, which)
      .map((distance) => spelled(distance))
      .join('');
  }

  /** What `mappings`, those of the piece at `place`, are written as behind the ones before. */
  next(mappings: string, place: Place): string {
    const texts: string[] = [];
    while (this.#line < place.line) texts.push(this.#endLine());
    // How much further each number is from the last one than the piece says, which begins them all
    // at 0. Only the first of each is: another is as far as it says from the first.
    const begins = [place.column, place.sources, 0, 0, place.names];
    const further = begins.map((begin, which) => begin - (this.#last[which] ?? 0));
    // A line past the piece's last is of a line break its text was trimmed of.
    for (const [at, line] of mappings.split(';').slice(0, place.lines).entries()) {
      if (at > 0) {
        texts.push(this.#endLine());
        further[COLUMN] = 0;
      }
      if (line !== '') texts.push(...this.#behind(line, further));
    }
    return texts.join('');
  }
}

/** A list of the whole map, one piece's behind another's: as JSON has it between its brackets. */
class List {
  readonly texts: string[] = [];
  length = 0;

  add(elements: readonly unknown[]): void {
    if (elements.length === 0) return;
    if (this.length > 0) this.texts.push(',');
    this.texts.push(JSON.stringify(elements).slice(1, -1));
    this.length += elements.length;
  }
}

/**
 * The map of the module called `file`, as texts to be written one after another: none where no piece
 * has a map, and where there is one piece, its own.
 */
export function composedMap(pieces: readonly Piece[], file: string): string[] | undefined {
  const [only, ...others] = pieces;
  if (others.length === 0) return only?.map === undefined ? undefined : [only.map];
  if (pieces.every(({ map }) => map === undefined)) return undefined;
  const names = new List();
  const sources = new List();
  const contents = new List();
  const ignored = new List();
  const mappings = new Mappings();
  const written: string[] = [];
  let line = 0;
  let column = 0;
  for (const { text, map } of pieces) {
    const lines = text.split('\n');
    if (map !== undefined) {
      const own = JSON.parse(map) as WrittenMap;
      const before = sources.length;
      const place = { line, column, lines: lines.length, sources: before, names: names.length };
      written.push(mappings.next(own.mappings, place));
      names.add(own.names);
      sources.add(own.sources);
      contents.add(own.sourcesContent ?? own.sources.map(() => null));
      ignored.add((own.ignoreList ?? []).map((source) => source + before));
    }
    column = (lines.at(-1)?.length ?? 0) + (lines.length === 1 ? column : 0);
    line += lines.length - 1;
  }
  return [
    `{"version":3,"file":${JSON.stringify(file)},"names":[`,
    ...names.texts,
    '],"sources":[',
    ...sources.texts,
    '],"sourcesContent":[',
    ...contents.texts,
    '],"ignoreList":[',
    ...ignored.texts,
    '],"mappings":"',
    ...written,
    '"}',
  ];
}
