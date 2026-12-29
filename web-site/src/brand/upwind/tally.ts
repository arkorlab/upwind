import { createElement, type ReactElement } from 'react';

import { PALETTE } from '../palette.ts';
import { CARD_FONTS, colourOf, japaneseFamily } from './card.ts';
import { encodePng } from './png.ts';
import { paintDune } from './sand.ts';

export interface TallyInput {
  readonly title: string;
  readonly run: { readonly cases: string; readonly versions: string; readonly date: string };
  /** The slices of Noto Sans JP the caller has loaded, for the characters Geist does not have. */
  readonly japaneseSlices: readonly number[];
}

export const TALLY = { width: 1760, height: 700 } as const;

const MARGIN = 60;
export const DUNE = {
  grain: 3,
  left: 840,
  right: TALLY.width - MARGIN,
  top: 135,
  foot: TALLY.height - MARGIN,
} as const;

export function tally({ title, run, japaneseSlices }: TallyInput): ReactElement {
  const { width, height } = TALLY;
  const colours = PALETTE.light;
  const pixels = { data: new Uint32Array(width * height), width, height };
  const [red, green, blue] = colourOf(colours.field);
  pixels.data.fill(((255 << 24) | (blue << 16) | (green << 8) | red) >>> 0);
  // A single dune spans the field beside the count. Every grain is one non-pending case.
  paintDune(pixels, {
    colour: colourOf(colours['on-field']),
    ...DUNE,
    count: Number(run.cases.replaceAll(',', '')),
  });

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
    text(MARGIN, 60, 54, 500, colours['on-field-muted'], run.versions),
    text(MARGIN - 8, 144, 270, 700, colours['on-field'], run.cases),
    text(MARGIN, 436, 57, 700, colours['on-field'], title),
    text(MARGIN, 566, 46, 500, colours['on-field-muted'], `workerd  ·  ${run.date}`),
  );
}
