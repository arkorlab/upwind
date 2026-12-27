import { createElement, type ReactElement } from 'react';

import { PALETTE, type Scheme } from '../palette.ts';
import { CARD_FIELD, reachOf } from './boundary.ts';
import { MARK_PATH, MARK_VIEW_BOX } from './mark.ts';
import { encodePng } from './png.ts';
import { type Colour, drift, paintDust, paintPrint, paintRipples } from './sand.ts';

/**
 * One template for every picture that goes out with Upwind's name on it: the Open Graph card, the
 * README's banner, a release. A caller says the words, the scheme and the size; where everything
 * goes, and how large it is set, is decided here.
 *
 * It is drawn by `next/og`, which lays out a small CSS of its own: flex boxes, no `writing-mode`. The
 * vertical label is therefore a line turned on its side.
 */

export interface CardInput {
  /** The headline, one entry a line. */
  readonly title: readonly string[];
  /** What the vertical label names, such as a version, in Latin letters. Most cards have none. */
  readonly label?: string;
  readonly scheme: Scheme;
  readonly width: number;
  readonly height: number;
  /** The slices of Noto Sans JP the caller has loaded, for the characters Geist does not have. */
  readonly japaneseSlices: readonly number[];
  /** A print to draw in place of the ripples: 0 is paper, 1 is ink, at a share of the art's box. */
  readonly print?: (x: number, y: number) => number;
  /**
   * People to show in place of the ripples, each by the address of their picture. They stand on the
   * field as they do on the community page, and the card is that field alone. Beside them a headline
   * has two lines, of some six Japanese characters or thirteen Latin ones.
   */
  readonly faces?: readonly string[];
}

/** The families the card is set in; a caller loads them under these names. */
export const CARD_FONTS = { sans: 'Geist', mono: 'Geist Mono' } as const;

/** Each slice of Noto Sans JP is a family of its own: of two under one name, only one is read. */
export function japaneseFamily(slice: number): string {
  return `Noto Sans JP ${slice}`;
}

const WIDE = 1500;

export function colourOf(hex: string): Colour {
  const channel = (start: number): number => Number.parseInt(hex.slice(start, start + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

/** A colour as `Pixels` hold it, with nothing showing through. */
function solid([red, green, blue]: Colour): number {
  return ((255 << 24) | (blue << 16) | (green << 8) | red) >>> 0;
}

function pngAddress(png: Buffer): string {
  return `data:image/png;base64,${png.toString('base64')}`;
}

const reach = reachOf(CARD_FIELD.path, 'x', 0, CARD_FIELD.height - 1);

function background(input: CardInput, place: (x: number) => number, scale: number): Buffer {
  const { width, height, scheme, print } = input;
  const paper = colourOf(PALETTE[scheme].bg);
  const ink = colourOf(PALETTE[scheme].fg);
  const field = colourOf(PALETTE[scheme].field);
  const pixels = { data: new Uint32Array(width * height), width, height };
  pixels.data.fill(solid(paper));

  const from = Math.round(place(560));
  const art = { data: new Uint32Array((width - from) * height), width: width - from, height };
  if (print === undefined) {
    paintRipples(art, { colour: ink, grain: 1 });
  } else {
    paintPrint(art, { colour: ink, grain: 1, tone: (x, y) => print(x / art.width, y / height) });
  }
  for (const [index, pixel] of art.data.entries()) {
    if (pixel !== 0) {
      pixels.data[Math.floor(index / art.width) * width + from + (index % art.width)] = pixel;
    }
  }
  const unit = place(1) - place(0);
  paintDust(pixels, {
    colour: field,
    grain: 1,
    edge: (line) => place(0) + reach(line / scale) * unit,
    length: (line) => unit * (24 + 90 * drift((line / scale) * 0.012 + 2)),
  });
  // The dust is solid only just inside the edge; the field behind it is one flat colour.
  for (let y = 0; y < height; y += 1) {
    const edge = Math.min(width, Math.floor(place(0) + reach(y / scale) * unit));
    pixels.data.fill(solid(field), y * width, y * width + edge);
  }
  return encodePng(pixels);
}

/**
 * How many squares each row of a wall holds, from the right edge, for more and more people. Every
 * other square is taken, so two pictures meet only at a corner; the lower right corner is taken too,
 * and is the empty place. What the rows leave free is what the headline and the name stand on.
 */
const WALLS = [
  [3, 2, 3, 3, 4],
  [3, 3, 2, 4, 4, 4],
  [4, 3, 3, 4, 5, 5, 5],
] as const;

export interface Place {
  readonly x: number;
  readonly y: number;
  readonly side: number;
}

/** Where so many pictures go, in the order they are read, or as many of them as the largest wall holds. */
export function wallOf(count: number, width: number, height: number): readonly Place[] {
  const wall =
    WALLS.find((rows) => rows.reduce<number>((sum, held) => sum + held, 0) >= count) ?? WALLS[2];
  const side = height / wall.length;
  const places = wall.flatMap((held, row) => {
    const last = width - side * ((wall.length - row) % 2 === 0 ? 2 : 1);
    return Array.from({ length: held }, (_, index) => ({
      x: last - 2 * side * (held - 1 - index),
      y: row * side,
      side,
    }));
  });
  // One that is not full is thinned out from the words' side, so that its edge runs at 45°.
  const kept = places.toSorted((a, b) => b.x + b.y - (a.x + a.y) || b.x - a.x).slice(0, count);
  return places.filter((place) => kept.includes(place));
}

/** Where in the ripples the empty place is cut from: one ridge, from corner to corner. */
const RIDGE = { of: 520, x: 200, y: 260 } as const;

/**
 * The place on the wall that nobody has taken. Its ripples are as large as on every other card, so it
 * shows a part of them: all of them in one square would be noise.
 */
function emptyPlace(side: number, scheme: Scheme): string {
  const field = colourOf(PALETTE[scheme].field);
  const ripples = { data: new Uint32Array(RIDGE.of ** 2), width: RIDGE.of, height: RIDGE.of };
  ripples.data.fill(solid(field));
  paintRipples(ripples, { colour: colourOf(PALETTE[scheme]['on-field']), grain: 1 });
  const cut = { data: new Uint32Array(side ** 2), width: side, height: side };
  for (let y = 0; y < side; y += 1) {
    const from = (RIDGE.y + y) * RIDGE.of + RIDGE.x;
    cut.data.set(ripples.data.subarray(from, from + side), y * side);
  }
  return pngAddress(encodePng(cut));
}

function wall(faces: readonly string[], { scheme, width, height }: CardInput): ReactElement[] {
  const places = wallOf(faces.length + 1, width, height);
  return places.map(({ x, y, side }, index) =>
    createElement('img', {
      key: `${String(x)} ${String(y)}`,
      src: index === places.length - 1 ? emptyPlace(Math.ceil(side), scheme) : faces[index],
      width: side,
      height: side,
      style: { position: 'absolute', top: y, left: x },
    }),
  );
}

const FULL_WIDTH = /[\u3000-\u9fff\uff00-\uffef]/u;

/** A line's width in ems, near enough to choose a size by. */
function measure(line: string): number {
  return [...line].reduce((sum, character) => sum + (FULL_WIDTH.test(character) ? 0.98 : 0.47), 0);
}

export function card(input: CardInput): ReactElement {
  const { title, label, scheme, width, height, faces } = input;
  const colours = PALETTE[scheme];
  const scale = height / CARD_FIELD.height;
  const stretch = Math.max(scale, width / WIDE);
  /** From the shape's own units to the card's: held to the right edge, so the art keeps its room. */
  const place = (x: number): number => width - (CARD_FIELD.width - x) * stretch;

  const japanese = title.some((line) => FULL_WIDTH.test(line));
  const leading = japanese ? 1.16 : 0.96;
  const size =
    faces === undefined
      ? Math.min(
          height * 0.2,
          (place(640) - 96 * scale) / Math.max(...title.map((line) => measure(line))),
          (height * 0.56) / (title.length * leading),
        )
      : height / 7;
  const family = [
    CARD_FONTS.sans,
    ...input.japaneseSlices.map((slice) => japaneseFamily(slice)),
  ].join(', ');
  const art =
    faces === undefined
      ? [
          createElement('img', {
            key: 'art',
            src: pngAddress(background(input, place, scale)),
            width,
            height,
            style: { position: 'absolute', top: 0, left: 0 },
          }),
        ]
      : wall(faces, input);

  return createElement(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        width: '100%',
        height: '100%',
        fontFamily: family,
        color: colours['on-field'],
        background: colours.field,
      },
    },
    art,
    createElement(
      'div',
      {
        style: {
          position: 'absolute',
          top: 48 * scale,
          left: 46 * scale,
          display: 'flex',
          flexDirection: 'column',
          fontSize: size,
          fontWeight: 700,
          lineHeight: leading,
          letterSpacing: japanese ? '-0.035em' : '-0.055em',
        },
      },
      title.map((line) => createElement('div', { key: line, style: { whiteSpace: 'pre' } }, line)),
    ),
    createElement(
      'div',
      {
        style: {
          position: 'absolute',
          bottom: 44 * scale,
          left: 46 * scale,
          display: 'flex',
          alignItems: 'center',
          fontSize: 46 * scale,
          fontWeight: 500,
          letterSpacing: '-0.045em',
        },
      },
      createElement(
        'svg',
        { viewBox: MARK_VIEW_BOX, width: 54 * scale, height: 54 * scale },
        createElement('path', { d: MARK_PATH, fill: colours['on-field'], fillRule: 'evenodd' }),
      ),
      createElement('div', { style: { marginLeft: 13 * scale } }, 'Upwind'),
    ),
    label === undefined ? null : labelOf(label, colours, scale),
  );
}

function labelOf(en: string, colours: (typeof PALETTE)[Scheme], scale: number): ReactElement {
  const small = 20 * scale;
  // A turned line keeps the box it had before it was turned, so its length is given to the column.
  const length = en.length * small * 0.6;
  const line = Math.max(1, scale);
  return createElement(
    'div',
    {
      style: {
        position: 'absolute',
        top: 46 * scale,
        right: 46 * scale,
        display: 'flex',
        padding: 3 * line,
        border: `${line}px solid ${colours.fg}`,
        background: colours.bg,
        color: colours.fg,
      },
    },
    createElement(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          width: 54 * scale,
          padding: `${22 * scale}px 0`,
          border: `${line}px solid ${colours.fg}`,
        },
      },
      createElement(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            width: small,
            height: length,
          },
        },
        createElement(
          'div',
          {
            style: {
              display: 'flex',
              flexShrink: 0,
              justifyContent: 'center',
              width: length,
              marginLeft: (small - length) / 2,
              fontFamily: CARD_FONTS.mono,
              fontSize: small,
              fontWeight: 500,
              lineHeight: 1,
              whiteSpace: 'nowrap',
              transform: 'rotate(90deg)',
            },
          },
          en,
        ),
      ),
    ),
  );
}
