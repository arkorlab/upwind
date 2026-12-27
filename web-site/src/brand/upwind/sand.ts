/**
 * Sand: the wind ripples Upwind is drawn with, and the edge a black field breaks into.
 *
 * Both are the same material, single grains of one flat colour, more or fewer of them. Nothing here
 * is a line or a stripe: evenly spaced lines over a large area are uncomfortable to look at, and
 * grains with no period of their own are not.
 *
 * Everything is a function of its arguments and draws into plain pixels, with no DOM, so the page
 * (`components/brand/sand.tsx`) and the cards (`card.ts`) draw the same picture. It never moves.
 */

/** Pixels as a canvas's `ImageData` holds them, one 32-bit word each. */
export interface Pixels {
  readonly data: Uint32Array;
  readonly width: number;
  readonly height: number;
}

export type Colour = readonly [red: number, green: number, blue: number];

const OPAQUE = 255;

function pack([red, green, blue]: Colour): number {
  return ((OPAQUE << 24) | (blue << 16) | (green << 8) | red) >>> 0;
}

/** A repeatable random source: the same card twice is the same bytes twice. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) | 0;
    return (state >>> 0) / 4_294_967_296;
  };
}

function ease(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

/** Slow variation, 0 to 1, for how far the sand carries from one place to the next. */
export function drift(position: number): number {
  const hash = (index: number): number => {
    const value = Math.sin(index * 127.1 + 3.7) * 43_758.5453;
    return value - Math.floor(value);
  };
  const index = Math.floor(position);
  return hash(index) + (hash(index + 1) - hash(index)) * ease(position - index);
}

/** The grain's side in device pixels. Finer than a CSS pixel wherever the screen allows it. */
export function grainSize(scale: number): number {
  return Math.max(1, Math.round(scale * 0.34));
}

function bell(value: number, width: number): number {
  return Math.exp(-((value / width) ** 2));
}

/** One dune's crest: a long windward side and a short, steep lee. */
function crest(u: number, v: number, centre: number, width: number, lean: number): number {
  const x = u - centre - lean * (1 - v);
  return bell(x, x < 0 ? width : width * 0.36);
}

function height(u: number, v: number): number {
  return (
    0.3 * crest(u, v, 0.44, 0.3, 0.1) * bell(v - 0.62, 0.36) +
    0.13 * crest(u, v, 0.86, 0.24, 0.05) * bell(v - 0.86, 0.24) +
    0.05 * crest(u, v, 0.12, 0.2, 0) * bell(v - 0.9, 0.2) +
    0.006 * Math.sin(u * 17 + v * 9)
  );
}

const RIDGES = 7;
const SKEW = 0.55;

/**
 * The ripples. Each ridge is a hard edge that thins out below itself, the way a printer wipes the ink
 * off a block, and the ridge in front covers the one behind.
 */
export function paintRipples(
  { data, width, height: rows }: Pixels,
  {
    colour,
    grain,
    fadeBelow = 1,
    margin = 0,
    seed = 7,
  }: {
    readonly colour: Colour;
    /** The grain's side, in pixels. */
    readonly grain: number;
    /** The share of the height, from the top, below which the sand thins to nothing. */
    readonly fadeBelow?: number;
    /** The share of the width at either side, and of the height at the top, over which it thins out. */
    readonly margin?: number;
    readonly seed?: number;
  },
): void {
  const ink = pack(colour);
  const random = randomFrom(seed);
  const columns = Math.ceil(width / grain);
  const lines = Math.ceil(rows / grain);
  const tops: Int32Array[] = [];
  const tones: Float32Array[] = [];
  for (let ridge = 0; ridge < RIDGES; ridge += 1) {
    const v = 0.02 + 1.12 * (ridge / (RIDGES - 1)) ** 1.18;
    const top = new Int32Array(columns);
    const tone = new Float32Array(columns);
    for (let column = 0; column < columns; column += 1) {
      const u = column / columns;
      const wave = 0.035 * Math.sin(u * (3.1 + ridge * 0.37) + ridge * 2.3);
      const slope = (height(u - 0.008, v) - height(u - 0.02, v)) / 0.012;
      top[column] = Math.round((v - height(u, v) - wave) * lines);
      tone[column] = Math.min(
        0.97,
        0.3 + 0.16 * Math.sin(u * 4.2 + ridge * 2.1) ** 2 + Math.max(0, -slope) * 0.85,
      );
    }
    tops.push(top);
    tones.push(tone);
  }
  const inside = (from: number): number => (margin === 0 ? 1 : ease(from / margin));
  for (let column = 0; column < columns; column += 1) {
    const side = inside(Math.min(column, columns - 1 - column) / columns);
    let floor = lines;
    for (let ridge = RIDGES - 1; ridge >= 0 && floor > 0; ridge -= 1) {
      const top = tops[ridge]?.[column] ?? 0;
      const depth = lines * (0.1 + 0.036 * ridge);
      for (let line = Math.max(0, top); line < floor; line += 1) {
        const below = line - top;
        const tone = tones[ridge]?.[Math.max(0, column - Math.floor(below * SKEW))] ?? 0;
        const fade =
          (fadeBelow >= 1 ? 1 : ease((1 - line / lines) / (1 - fadeBelow))) *
          side *
          inside(line / lines);
        if (random() < tone * Math.exp(-below / depth) * fade) {
          fillGrain(data, width, rows, column * grain, line * grain, grain, ink);
        }
      }
      floor = Math.min(floor, Math.max(0, top));
    }
  }
}

/** How far past the edge the last grains fall, as a multiple of `length`. */
export const DUST_REACH = 4.2;

/**
 * The edge of a field, broken into sand. Solid up to `edge`, then fewer and fewer grains.
 *
 * `edge`, `length` and `amount` are asked per line, in pixels: down the picture for an edge on the
 * right (`axis: 'x'`), across it for an edge below (`axis: 'y'`).
 */
export function paintDust(
  { data, width, height: rows }: Pixels,
  {
    colour,
    grain,
    axis = 'x',
    edge,
    length,
    amount = () => 1,
    seed = 11,
  }: {
    readonly colour: Colour;
    readonly grain: number;
    readonly axis?: 'x' | 'y';
    readonly edge: (line: number) => number;
    readonly length: (line: number) => number;
    /** 1 for grains of the field's own colour; less for lighter grains on a dark page. */
    readonly amount?: (line: number) => number;
    readonly seed?: number;
  },
): void {
  const ink = pack(colour);
  const random = randomFrom(seed);
  const down = axis === 'x';
  const lines = down ? rows : width;
  const span = down ? width : rows;
  // Grains of the field's own colour start inside it, so no seam shows where the two meet.
  const overlap = 9 * grain;
  for (let line = 0; line < lines; line += grain) {
    const share = amount(line);
    const start = edge(line);
    const reach = Math.max(1, length(line));
    const end = Math.min(span, start + reach * DUST_REACH);
    for (
      let at = Math.max(0, Math.floor(share === 1 ? start - overlap : start));
      at < end;
      at += grain
    ) {
      const far = (at - start) / reach;
      const chance = far <= 0 ? 1 : Math.exp(-(far ** 1.25)) * (1 - ease(far / DUST_REACH));
      if (random() < share * chance) {
        fillGrain(data, width, rows, down ? at : line, down ? line : at, grain, ink);
      }
    }
  }
}

/**
 * A dune of exactly `count` grains, one for each thing that was counted.
 *
 * It is one ridge of the ripples: a hard crest, and sand that thins out below it. No two grains touch,
 * so each can be told from the next.
 */
export function paintDune(
  { data, width }: Pixels,
  {
    colour,
    grain,
    count,
    left,
    right,
    top,
    foot,
    seed = 7,
  }: {
    readonly colour: Colour;
    readonly grain: number;
    readonly count: number;
    /** The box the dune stands in, in pixels: its crest reaches `top`, and no grain lies below `foot`. */
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly foot: number;
    readonly seed?: number;
  },
): void {
  const ink = pack(colour);
  const random = randomFrom(seed);
  const rise = foot - top;
  // The windward side is the long one.
  const crestAt = left + (right - left) * 0.76;
  const tone = (x: number, y: number): number => {
    const windward = x < crestAt;
    const share = windward ? (x - left) / (crestAt - left) : (right - x) / (right - crestAt);
    const below = y - (foot - rise * share ** (windward ? 1.5 : 1.2));
    return below < 0
      ? 0
      : Math.exp(-below / (rise * 0.4)) * ease((foot - y) / (rise * 0.4)) * ease(share * 5);
  };
  const isFree = (x: number, y: number): boolean => {
    for (let row = y - 1; row <= y + grain; row += 1) {
      for (let column = x - 1; column <= x + grain; column += 1) {
        if (data[row * width + column] === ink) {
          return false;
        }
      }
    }
    return true;
  };
  let lying = 0;
  for (let thrown = 0; lying < count; thrown += 1) {
    if (thrown > count * 1000) {
      throw new Error(`a dune of ${right - left} × ${rise} has no room for ${count} grains`);
    }
    const x = Math.floor(left + random() * (right - left - grain));
    const y = Math.floor(top + random() * (rise - grain));
    if (random() < tone(x, y) && isFree(x, y)) {
      fillGrain(data, width, foot, x, y, grain, ink);
      lying += 1;
    }
  }
}

/** A photograph of a print, as sand: `tone` is 0 for paper and 1 for ink. */
export function paintPrint(
  { data, width, height: rows }: Pixels,
  {
    colour,
    grain,
    tone,
    seed = 7,
  }: {
    readonly colour: Colour;
    readonly grain: number;
    readonly tone: (x: number, y: number) => number;
    readonly seed?: number;
  },
): void {
  const ink = pack(colour);
  const random = randomFrom(seed);
  for (let y = 0; y < rows; y += grain) {
    for (let x = 0; x < width; x += grain) {
      if (random() < tone(x, y)) {
        fillGrain(data, width, rows, x, y, grain, ink);
      }
    }
  }
}

function fillGrain(
  data: Uint32Array,
  width: number,
  rows: number,
  x: number,
  y: number,
  grain: number,
  ink: number,
): void {
  const right = Math.min(width, x + grain);
  const bottom = Math.min(rows, y + grain);
  for (let row = y; row < bottom; row += 1) {
    for (let column = x; column < right; column += 1) {
      data[row * width + column] = ink;
    }
  }
}
