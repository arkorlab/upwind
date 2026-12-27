import {
  BESIDE_FIELD,
  CARD_FIELD,
  CREST_FIELD,
  HERO_FIELD,
  PAGE_INSET,
  pageField,
  reachOf,
} from './boundary.ts';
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
  /** Wind ripples, thinning to nothing over the lower half, and over `margin` at the other sides. */
  | { readonly kind: 'ripples'; readonly margin?: number | undefined }
  /** One strip of the sand off the landing page's field. */
  | { readonly kind: 'page'; readonly turns: number; readonly strip: number }
  /** The sand under a stacked field. */
  | { readonly kind: 'crest'; readonly seed: number }
  /** The sand off the first screen's field on a phone. */
  | { readonly kind: 'hero' }
  /** The sand off a field that goes on beside the paper. */
  | { readonly kind: 'beside' }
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
    paintRipples(pixels, {
      colour,
      grain: grainSize(scale),
      fadeBelow: 0.5,
      margin: piece.margin ?? 0,
    });
  } else if (piece.kind === 'page') {
    paintPageStrip(piece.turns, piece.strip, surface);
  } else if (piece.kind === 'crest') {
    paintCrest(piece.seed, surface);
  } else if (piece.kind === 'hero') {
    paintHero(surface);
  } else if (piece.kind === 'beside') {
    paintBeside(surface);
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

/** The sand that has blown past a point of the field and lies under it, on one line. */
interface Lee {
  /** How far it lies from the edge, as `carry` is. */
  readonly length: number;
  /** How much of it is left this far below the point: 1 at the point, 0 where it has all fallen. */
  readonly left: number;
}

interface PageEdge {
  readonly strips: readonly Strip[];
  readonly reach: (y: number) => number;
  readonly carry: (y: number) => number;
  readonly lee: (y: number) => Lee | undefined;
  readonly height: number;
}

/** How far under a point of the field its sand goes on falling, in hundredths of the page's width. */
const LEE = 7;
/** Lines looked back over to find the point a line lies under. */
const LEE_LOOKS = 28;

/** How far above the field's foot its sand begins to thin out. */
const FOOT = 6;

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
    const out = Math.max(0, (reach(y) - PAGE_INSET - 4) / 28);
    return 0.9 + out * (3.2 + 5 * drift(y * 0.09));
  };
  /*
   * Under a point of an arc the edge turns back on itself, and sand carried along each line alone
   * would stop there in a straight line, as if cut. What was blown past the point goes on falling
   * under it, thinning out, so the picture of one section runs into the next.
   */
  const lee = (y: number): Lee | undefined => {
    const here = reach(y);
    let best: Lee | undefined;
    for (let look = 1; look <= LEE_LOOKS; look += 1) {
      const above = (look / LEE_LOOKS) * LEE;
      const from = y - above;
      if (from < 0) {
        break;
      }
      const over = reach(from) - here;
      if (over > 1) {
        const left = (1 - above / LEE) ** 2;
        const length = over + carry(from);
        if (best === undefined || left * length > best.left * best.length) {
          best = { length, left };
        }
      }
    }
    return best;
  };
  const strips = Array.from({ length: Math.ceil(field.height / STRIP) }, (_, index) => {
    const top = index * STRIP;
    const height = Math.min(STRIP, field.height - top);
    const rows = Array.from({ length: LOOKS }, (__, row) => top + (row / (LOOKS - 1)) * height);
    const left = Math.max(0, Math.floor(Math.min(...rows.map((y) => reach(y))) - 1));
    const right = Math.min(
      field.width,
      Math.ceil(
        Math.max(
          ...rows.map((y) => reach(y) + Math.max(carry(y), lee(y)?.length ?? 0) * DUST_REACH),
        ),
      ),
    );
    return { left, top, width: right - left, height };
  });
  const edge = { strips, reach, carry, lee, height: field.height };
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
  const { strips, reach, carry, lee, height } = pageEdge(turns);
  const strip = strips[index];
  if (strip === undefined) {
    return;
  }
  const unit = pixels.width / strip.width;
  const at = (line: number): number => strip.top + line / unit;
  // The field ends in a point, and the last strip with it: sand still falling there would stop on
  // the strip's last line, as if cut, so it thins out over the last of the field.
  const foot = (line: number): number => Math.min(1, (height - at(line)) / FOOT) ** 2;
  paintDust(pixels, {
    colour,
    grain: grainSize(scale),
    seed: 11 + index,
    edge: (line) => (reach(at(line)) - strip.left) * unit,
    length: (line) => carry(at(line)) * unit,
    // Under the black strip the light sand comes up slowly, so the change is not a line.
    amount: (line) =>
      foot(line) * (amount < 1 && index === 1 ? amount * Math.min(1, line / unit / 30) : amount),
  });
  // A second pass over the same pixels: the sand lying under the points, on top of each line's own.
  paintDust(pixels, {
    colour,
    grain: grainSize(scale),
    seed: 211 + index,
    edge: (line) => (reach(at(line)) - strip.left) * unit,
    length: (line) => (lee(at(line))?.length ?? 0) * unit,
    amount: (line) => foot(line) * (lee(at(line))?.left ?? 0) * amount * 0.9,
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
    /*
     * Light sand on a dark page is an outline, not the field's own colour falling. Where the field
     * has no depth, at the corners, its edge is the line between the two sections, and an outline
     * there is a straight bright stroke, as if the sand were cut. It comes up with the depth instead.
     */
    amount: (line) =>
      amount < 1
        ? amount * Math.min(1, crestReach(line / unit) / CREST_FIELD.height / 0.3) ** 1.5
        : amount,
  });
}

const heroReach = reachOf(HERO_FIELD.path, 'x', 0, HERO_FIELD.height);

function paintHero({ pixels, colour, scale }: Surface): void {
  // The box is not always square: the shape is stretched to it, as the SVG beside it is.
  const across = pixels.width / HERO_FIELD.width;
  const at = (line: number): number => (line / pixels.height) * HERO_FIELD.height;
  paintDust(pixels, {
    colour,
    grain: grainSize(scale),
    seed: 31,
    edge: (line) => heroReach(at(line)) * across,
    // Hardly any beside the text, and most where the edge turns to run out to the left.
    length: (line) => {
      const down = at(line);
      const spread = 1.1 + 6.5 * drift(down * 0.07 + 1) * Math.min(1, Math.max(0, down - 26) / 34);
      // The edge ends in the corner, and its grains end with it: a last line of them is a cut.
      return across * spread * Math.min(1, (HERO_FIELD.height - down) / 14);
    },
  });
}

const besideReach = reachOf(BESIDE_FIELD.path, 'x', 0, BESIDE_FIELD.height);

function paintBeside({ pixels, colour, scale, amount }: Surface): void {
  // The box is taller than the shape where the words in it are: the shape is stretched to it.
  const across = pixels.width / BESIDE_FIELD.width;
  const at = (line: number): number => (line / pixels.height) * BESIDE_FIELD.height;
  paintDust(pixels, {
    colour,
    grain: grainSize(scale),
    seed: 41,
    edge: (line) => besideReach(at(line)) * across,
    // Most of it blows off the arc. Down the flat stretch, beside the text, there is hardly any, and
    // the edge ends in a corner on the footer, where its grains have to end before the line does.
    length: (line) => {
      const down = at(line);
      const out = down < 34 ? Math.max(0, (besideReach(down) - 52) / 48) : 0;
      const foot = Math.min(1, (BESIDE_FIELD.height - down) / 7);
      return across * (0.9 + out * (3 + 5 * drift(down * 0.09 + 5))) * foot;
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
