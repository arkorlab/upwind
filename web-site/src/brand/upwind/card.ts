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
 * vertical label is therefore a column of characters, and its English a line turned on its side.
 */

export interface CardInput {
  /** The headline, one entry a line. */
  readonly title: readonly string[];
  readonly label: { readonly ja: string; readonly en: string };
  readonly scheme: Scheme;
  readonly width: number;
  readonly height: number;
  /** The slices of Noto Sans JP the caller has loaded, for the characters Geist does not have. */
  readonly japaneseSlices: readonly number[];
  /** A print to draw in place of the ripples: 0 is paper, 1 is ink, at a share of the art's box. */
  readonly print?: (x: number, y: number) => number;
}

/** The families the card is set in; a caller loads them under these names. */
export const CARD_FONTS = { sans: 'Geist', mono: 'Geist Mono' } as const;

/** Each slice of Noto Sans JP is a family of its own: of two under one name, only one is read. */
export function japaneseFamily(slice: number): string {
  return `Noto Sans JP ${slice}`;
}

const WIDE = 1500;

function colourOf(hex: string): Colour {
  const channel = (start: number): number => Number.parseInt(hex.slice(start, start + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

const reach = reachOf(CARD_FIELD.path, 'x', 0, CARD_FIELD.height - 1);

function background(input: CardInput, place: (x: number) => number, scale: number): Buffer {
  const { width, height, scheme, print } = input;
  const paper = colourOf(PALETTE[scheme].bg);
  const ink = colourOf(PALETTE[scheme].fg);
  const field = colourOf(PALETTE[scheme].field);
  const pixels = { data: new Uint32Array(width * height), width, height };
  pixels.data.fill(((255 << 24) | (paper[2] << 16) | (paper[1] << 8) | paper[0]) >>> 0);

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
  const solid = ((255 << 24) | (field[2] << 16) | (field[1] << 8) | field[0]) >>> 0;
  for (let y = 0; y < height; y += 1) {
    const edge = Math.min(width, Math.floor(place(0) + reach(y / scale) * unit));
    pixels.data.fill(solid, y * width, y * width + edge);
  }
  return encodePng(pixels);
}

const FULL_WIDTH = /[\u3000-\u9fff\uff00-\uffef]/u;

/** A line's width in ems, near enough to choose a size by. */
function measure(line: string): number {
  return [...line].reduce((sum, character) => sum + (FULL_WIDTH.test(character) ? 0.98 : 0.47), 0);
}

export function card(input: CardInput): ReactElement {
  const { title, label, scheme, width, height } = input;
  const colours = PALETTE[scheme];
  const scale = height / CARD_FIELD.height;
  const stretch = Math.max(scale, width / WIDE);
  /** From the shape's own units to the card's: held to the right edge, so the art keeps its room. */
  const place = (x: number): number => width - (CARD_FIELD.width - x) * stretch;

  const japanese = title.some((line) => FULL_WIDTH.test(line));
  const leading = japanese ? 1.16 : 0.96;
  const size = Math.min(
    height * 0.2,
    (place(640) - 96 * scale) / Math.max(...title.map((line) => measure(line))),
    (height * 0.56) / (title.length * leading),
  );
  const family = [
    CARD_FONTS.sans,
    ...input.japaneseSlices.map((slice) => japaneseFamily(slice)),
  ].join(', ');
  const picture = background(input, place, scale).toString('base64');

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
      },
    },
    createElement('img', {
      src: `data:image/png;base64,${picture}`,
      width,
      height,
      style: { position: 'absolute', top: 0, left: 0 },
    }),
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
    labelOf(label, colours, scale),
  );
}

function labelOf(
  { ja, en }: CardInput['label'],
  colours: (typeof PALETTE)[Scheme],
  scale: number,
): ReactElement {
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
      [...ja].map((character, index) =>
        createElement(
          'div',
          {
            key: `${character}${index}`,
            style: { fontSize: 28 * scale, fontWeight: 700, lineHeight: 1.18 },
          },
          character,
        ),
      ),
      createElement(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            width: small,
            height: length,
            marginTop: 18 * scale,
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
