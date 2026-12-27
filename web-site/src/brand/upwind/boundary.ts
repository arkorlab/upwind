/**
 * The boundary between the black field and the paper: a straight 45° run, then the arc of the mark.
 *
 * One shape in three proportions. Each is an SVG path in units of its own, and each is a path only of
 * absolute `M`, `L`, `H`, `V`, `C` and `Z`, which is what `reachOf` below reads: the sand has to know
 * where the edge is, and it asks the same string the browser fills.
 */

/** From one turn of the page's field to the next, in hundredths of the page's width. */
const TURN = 112;

/** Keep the full intro and proof columns on ink even at the narrowest part of the arc. */
export const PAGE_INSET = 44;

/**
 * The landing page's field, 100 units wide. Each turn swings out to a point, comes back in along the
 * arc, and leaves a flat stretch of paper on the right and of black on the left: room for one step on
 * each. After the last it runs out to the left edge, and the page goes on as plain paper.
 */
export function pageField(turns: number): {
  readonly path: string;
  readonly width: number;
  readonly height: number;
} {
  // From the flat edge to (80, TURN + 21) the next run rises by exactly its width.
  const shoulder = TURN + 21 - (80 - PAGE_INSET);
  const swings = Array.from({ length: turns }, (_, turn) => {
    const y = turn * TURN;
    return `L80 ${21 + y}C58 ${24 + y} ${PAGE_INSET} ${38 + y} ${PAGE_INSET} ${64 + y}V${shoulder + y}`;
  });
  const height = shoulder + (turns - 1) * TURN + PAGE_INSET;
  return { path: `M0 0H59${swings.join('')}L0 ${height}Z`, width: 100, height };
}

/** The middle of the flat stretch the step at `index` stands on: paper, black, paper, black, … */
export function stepCentre(index: number): number {
  return Math.floor(index / 2) * TURN + (index % 2 === 0 ? 76 : 126);
}

/** Stacked fields: the one above comes down into the one below. 100 units wide. */
export const CREST_FIELD = {
  path: 'M0 0H100C76 3 58 14 55 35L20 0Z',
  width: 100,
  height: 36,
} as const;

/**
 * Under the first screen of a phone, 100 units wide and as tall as its box: the arc comes in from the
 * right, so the picture stands beside the last lines of text, and the 45° run leaves by the left.
 */
export const HERO_FIELD = {
  path: 'M0 0H100C78 2 61 12 58 34V42L0 100Z',
  width: 100,
  height: 100,
} as const;

/**
 * Under a field as wide as the page, where it goes on down the left side only: the arc comes in from
 * the right, a flat stretch follows, and the 45° run takes the edge out again to the foot. So two
 * things stand side by side, one on the black and one on the paper. 100 units wide.
 */
export const BESIDE_FIELD = {
  path: 'M0 0H100C76 2.5 55 12 52 34V39L60 47H0Z',
  width: 100,
  height: 47,
} as const;

/** A card, a banner, a panel: the field on the left, 1200 × 630. */
export const CARD_FIELD = {
  path: 'M0 0H640L865 225C700 245 590 390 590 630H0Z',
  width: 1200,
  height: 630,
} as const;

type Point = readonly [x: number, y: number];

const CURVE_STEPS = 96;

function curve(from: Point, a: Point, b: Point, to: Point): Point[] {
  return Array.from({ length: CURVE_STEPS }, (_, index) => {
    const t = (index + 1) / CURVE_STEPS;
    const u = 1 - t;
    const at = (axis: 0 | 1): number =>
      u ** 3 * from[axis] + 3 * u * u * t * a[axis] + 3 * u * t * t * b[axis] + t ** 3 * to[axis];
    return [at(0), at(1)];
  });
}

/** The path as a line of points. */
function trace(path: string): Point[] {
  const points: Point[] = [];
  for (const [, command = '', rest = ''] of path.matchAll(/([MLHVCZ])([^MLHVCZ]*)/gu)) {
    const values = (rest.match(/-?[\d.]+/gu) ?? []).map(Number);
    const [x, y] = points.at(-1) ?? [0, 0];
    const [first = 0, second = 0, third = 0, fourth = 0, fifth = 0, sixth = 0] = values;
    if (command === 'M' || command === 'L') {
      points.push([first, second]);
    } else if (command === 'H') {
      points.push([first, y]);
    } else if (command === 'V') {
      points.push([x, first]);
    } else if (command === 'C') {
      points.push(...curve([x, y], [first, second], [third, fourth], [fifth, sixth]));
    } else {
      points.push(points[0] ?? [0, 0]);
    }
  }
  return points;
}

const SAMPLES = 700;

/**
 * How far the field reaches along one axis, for a position on the other: the edge's `x` at a given
 * `y`, or with `axis: 'y'` its `y` at a given `x`.
 */
export function reachOf(
  path: string,
  axis: 'x' | 'y',
  from: number,
  to: number,
): (position: number) => number {
  const table = new Float32Array(SAMPLES + 1).fill(Number.NaN);
  const scale = SAMPLES / (to - from);
  const [across, along] = axis === 'x' ? [0, 1] : [1, 0];
  const points = trace(path);
  for (const [index, end] of points.entries()) {
    const start = points[index - 1];
    if (start === undefined) {
      continue;
    }
    const first = (start[along] - from) * scale;
    const last = (end[along] - from) * scale;
    const low = Math.max(0, Math.ceil(Math.min(first, last)));
    const high = Math.min(SAMPLES, Math.floor(Math.max(first, last)));
    for (let slot = low; slot <= high; slot += 1) {
      const share = last === first ? 1 : (slot - first) / (last - first);
      const reach =
        last === first
          ? Math.max(start[across], end[across])
          : start[across] + (end[across] - start[across]) * share;
      const known = table[slot] ?? Number.NaN;
      table[slot] = Number.isNaN(known) ? reach : Math.max(known, reach);
    }
  }
  return (position) => {
    const exact = Math.min(SAMPLES, Math.max(0, (position - from) * scale));
    const slot = Math.floor(exact);
    const near = table[slot] ?? 0;
    const next = table[Math.min(SAMPLES, slot + 1)] ?? near;
    return (
      (Number.isNaN(near) ? 0 : near) + ((Number.isNaN(next) ? near : next) - near) * (exact - slot)
    );
  };
}
