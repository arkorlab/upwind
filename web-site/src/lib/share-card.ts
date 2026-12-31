import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { ImageResponse } from 'next/og';

import { card, CARD_FONTS, type CardInput, japaneseFamily } from '@/brand/upwind/card.ts';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from '@/lib/metadata.ts';

/**
 * The card a link to a page unfurls into, drawn with `next/og`, which is one of the things the site
 * claims Upwind can do. What it looks like is `brand/upwind/card.ts`; this has its size and its fonts.
 * A page with a card of its own has an `opengraph-image.tsx` beside it that calls this, and names it
 * to `buildPageMetadata` as its `imagePath`.
 */

export const SHARE_CARD_SIZE = { width: OG_IMAGE_WIDTH, height: OG_IMAGE_HEIGHT };

/**
 * The slices of Noto Sans JP that hold the headlines' characters. `next/og` draws a character it has
 * no font for as an empty box, so `scripts/brand/check.mjs` fails when a word on a card needs a slice
 * that is not here.
 */
const JAPANESE_SLICES = [80, 103, 106, 111, 116, 117, 119] as const;

function font(file: string): Promise<Buffer> {
  return readFile(path.join(process.cwd(), 'node_modules', file));
}

export async function shareCard(words: Pick<CardInput, 'title' | 'faces'>): Promise<ImageResponse> {
  const [medium, bold, mono, ...japanese] = await Promise.all([
    font('geist/dist/fonts/geist-sans/Geist-Medium.ttf'),
    font('geist/dist/fonts/geist-sans/Geist-Bold.ttf'),
    font('geist/dist/fonts/geist-mono/GeistMono-Medium.ttf'),
    ...JAPANESE_SLICES.map((slice) =>
      font(`@fontsource/noto-sans-jp/files/noto-sans-jp-${slice}-700-normal.woff`),
    ),
  ]);
  return new ImageResponse(
    card({
      ...words,
      scheme: 'light',
      japaneseSlices: JAPANESE_SLICES,
      ...SHARE_CARD_SIZE,
    }),
    {
      ...SHARE_CARD_SIZE,
      fonts: [
        { name: CARD_FONTS.sans, data: medium, weight: 500 },
        { name: CARD_FONTS.sans, data: bold, weight: 700 },
        { name: CARD_FONTS.mono, data: mono, weight: 500 },
        ...japanese.map((data, index) => ({
          name: japaneseFamily(JAPANESE_SLICES[index] ?? 0),
          data,
          weight: 700 as const,
        })),
      ],
    },
  );
}
