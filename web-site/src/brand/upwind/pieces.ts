import { CARD_FIELD, CREST_FIELD, pageField, reachOf } from './boundary.ts';
import {
  type Colour,
  drift,
  DUST_REACH,
  grainSize,
  paintDust,
  paintRipples,
  type Pixels,
} from './sand.ts';

/**
 * The pieces of sand a page is made of, each said as data, so that a worker can be asked for one:
 * `components/brand/sand.tsx` puts the canvases on the page, `sand.worker.ts` paints them.
 */
export type Piece =
  /** Wind ripples, thinning to nothing over the lower half. */
  | { readonly kind: 'ripples' }
  /** One strip of the sand off the landing page's field. */
  | { readonly kind: 'page'; readonly turns: number; readonly strip: number }
  /** The sand under a stacked field. */
  | { readonly kind: 'crest'; readonly seed: number }
  /** The sand off a card's field. */
  | { readonly kind: 'card' };

export interface Surface {
  readonly pixels: Pixels;
  readonly colour: Colour;
  /** Device pixels per CSS pixel. */
  readonly scale: number;
  /** How much of the sand to draw: 1, or less for light grains on a dark page. */
  readonly amount: number;
}

export function paintPiece(piece: Piece, surface: Surface): void {
  const { pixels, colour, scale } = surface;
  if (piece.kind === 'ripples') {
    paintRipples(pixels, { colour, grain: grainSize(scale), fadeBelow: 0.5 });
  } else if (piece.kind === 'page') {
    paintPageStrip(piece.turns, piece.strip, surface);
  } else if (piece.kind === 'crest') {
    paintCrest(piece.seed, surface);
  } else {
    paintCard(surface);
  }
}

const STRIP = 47.5;
/** Lines a strip's edge is looked at on, to find how wide the strip has to be. */
const LOOKS = 96;

/** A strip's place on the page, in hundredths of its width. */
export interface Strip {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

interface PageEdge {
  readonly strips: readonly Strip[];
  readonly reach: (y: number) => number;
  readonly carry: (y: number) => number;
}

const pageEdges = new Map<number, PageEdge>();

/**
 * The page's edge is several screens long, so it is cut into strips, each only as wide as its sand.
 */
function pageEdge(turns: number): PageEdge {
  const known = pageEdges.get(turns);
  if (known !== undefined) {
    return known;
  }
  const field = pageField(turns);
  const reach = reachOf(field.path, 'x', 0, field.height);
  // The sand carries furthest off the points of the arcs, and hardly at all beside the text.
  const carry = (y: number): number => {
    const out = Math.max(0, (reach(y) - 37) / 28);
    return 0.9 + out * (3.2 + 5 * drift(y * 0.09));
  };
  const strips = Array.from({ length: Math.ceil(field.height / STRIP) }, (_, index) => {
    const top = index * STRIP;
    const height = Math.min(STRIP, field.height - top);
    const rows = Array.from({ length: LOOKS }, (__, row) => top + (row / (LOOKS - 1)) * height);
    const left = Math.max(0, Math.floor(Math.min(...rows.map((y) => reach(y))) - 1));
    const right = Math.min(
      field.width,
      Math.ceil(Math.max(...rows.map((y) => reach(y) + carry(y) * DUST_REACH))),
    );
    return { left, top, width: right - left, height };
  });
  const edge = { strips, reach, carry };
  pageEdges.set(turns, edge);
  return edge;
}

export function pageStrips(turns: number): readonly Strip[] {
  return pageEdge(turns).strips;
}

function paintPageStrip(
  turns: number,
  index: number,
  { pixels, colour, scale, amount }: Surface,
): void {
  const { strips, reach, carry } = pageEdge(turns);
  const strip = strips[index];
  if (strip === undefined) {
    return;
  }
  const unit = pixels.width / strip.width;
  const at = (line: number): number => strip.top + line / unit;
  paintDust(pixels, {
    colour,
    grain: grainSize(scale),
    seed: 11 + index,
    edge: (line) => (reach(at(line)) - strip.left) * unit,
    length: (line) => carry(at(line)) * unit,
    // Under the black strip the light sand comes up slowly, so the change is not a line.
    amount: (line) => (amount < 1 && index === 1 ? amount * Math.min(1, line / unit / 30) : amount),
  });
}

const crestReach = reachOf(CREST_FIELD.path, 'y', 0, CREST_FIELD.width);

function paintCrest(seed: number, { pixels, colour, scale, amount }: Surface): void {
  const unit = pixels.width / CREST_FIELD.width;
  paintDust(pixels, {
    colour,
    grain: grainSize(scale),
    axis: 'y',
    seed: 11 + seed,
    edge: (line) => crestReach(line / unit) * unit,
    length: (line) => {
      const x = line / unit;
      const depth = crestReach(x) / CREST_FIELD.height;
      return unit * (2.2 + 5.5 * drift(x * 0.05 + seed * 3)) * (1.25 - depth * 0.75);
    },
    amount: () => amount,
  });
}

const cardReach = reachOf(CARD_FIELD.path, 'x', 0, CARD_FIELD.height);

function paintCard({ pixels, colour, scale }: Surface): void {
  // The shape is drawn to cover, from the right edge and the middle, as the SVG beside it is.
  const unit = Math.max(pixels.width / CARD_FIELD.width, pixels.height / CARD_FIELD.height);
  const left = pixels.width - CARD_FIELD.width * unit;
  const top = (pixels.height - CARD_FIELD.height * unit) / 2;
  const at = (line: number): number => (line - top) / unit;
  paintDust(pixels, {
    colour,
    grain: grainSize(scale),
    edge: (line) => cardReach(at(line)) * unit + left,
    length: (line) => unit * (24 + 90 * drift(at(line) * 0.012 + 2)),
  });
}
