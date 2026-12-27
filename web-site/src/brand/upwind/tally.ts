import { createElement, type ReactElement } from 'react';

import { PALETTE } from '../palette.ts';
import { CARD_FONTS, colourOf, japaneseFamily } from './card.ts';
import { encodePng } from './png.ts';
import { paintDune } from './sand.ts';

/**
 * What was counted, in sand: each number stands over a dune of that many grains, and where it is 0
 * nothing lies under it. The first is Upwind's, and the one set large.
 *
 * The picture is field from edge to edge, so one serves both colour schemes. It has no other sand,
 * because a grain that stood for nothing would make decoration of the rest.
 */
export interface TallyInput {
  /** What was counted. */
  readonly title: string;
  readonly counts: readonly { readonly name: string; readonly figure: string }[];
  /** The slices of Noto Sans JP the caller has loaded, for the characters Geist does not have. */
  readonly japaneseSlices: readonly number[];
}

export const TALLY = { width: 1760, height: 700 } as const;

const GRAIN = 4;
const MARGIN = 55;
/** Where the first dune's column starts. */
const FROM = 580;
/** What the crests reach, and what the dunes stand on. */
const CREST = 368;
const FOOT = 642;

export function tally({ title, counts, japaneseSlices }: TallyInput): ReactElement {
  const { width, height } = TALLY;
  const [first, ...others] = counts;
  if (first === undefined) {
    throw new Error('a tally needs something counted');
  }
  const colours = PALETTE.light;
  const column = (width - MARGIN - FROM) / others.length;

  const pixels = { data: new Uint32Array(width * height), width, height };
  const [red, green, blue] = colourOf(colours.field);
  pixels.data.fill(((255 << 24) | (blue << 16) | (green << 8) | red) >>> 0);
  for (const [index, { figure }] of others.entries()) {
    paintDune(pixels, {
      colour: colourOf(colours['on-field']),
      grain: GRAIN,
      count: Number(figure.replaceAll(',', '')),
      left: FROM + index * column,
      right: FROM + (index + 1) * column,
      top: CREST,
      foot: FOOT,
      seed: 7 + index,
    });
  }

  const text = (
    left: number,
    top: number,
    fontSize: number,
    fontWeight: 500 | 700,
    color: string,
    words: string,
  ): ReactElement =>
    createElement(
      'div',
      {
        key: `${left} ${top}`,
        style: {
          position: 'absolute',
          left,
          top,
          fontSize,
          fontWeight,
          color,
          lineHeight: 1,
          letterSpacing: '-0.045em',
          whiteSpace: 'pre',
        },
      },
      words,
    );

  return createElement(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        width: '100%',
        height: '100%',
        fontFamily: [CARD_FONTS.sans, ...japaneseSlices.map((slice) => japaneseFamily(slice))].join(
          ', ',
        ),
      },
    },
    createElement('img', {
      src: `data:image/png;base64,${encodePng(pixels).toString('base64')}`,
      width,
      height,
      style: { position: 'absolute', top: 0, left: 0 },
    }),
    text(MARGIN, 52, 54, 700, colours['on-field'], title),
    text(MARGIN, 164, 48, 500, colours['on-field'], first.name),
    // A figure this large has room at its own left edge. Moved by that much, it stands under its name.
    text(MARGIN - 16, 190, 520, 700, colours['on-field'], first.figure),
    others.flatMap(({ name, figure }, index) => [
      text(FROM + index * column, 164, 48, 500, colours['on-field-muted'], name),
      text(FROM + index * column - 4, 218, 124, 700, colours['on-field-muted'], figure),
    ]),
  );
}
