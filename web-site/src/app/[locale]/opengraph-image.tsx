import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { ImageResponse } from 'next/og';

import { card, CARD_FONTS, japaneseFamily } from '@/brand/upwind/card.ts';
import { dictionary } from '@/content/dictionary.ts';
import { en } from '@/content/en.ts';
import { locales } from '@/i18n/locales.ts';
import { frameLocale } from '@/i18n/resolve-locale.ts';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from '@/lib/metadata.ts';

/**
 * The card a link to this site unfurls into, in the page's own language — drawn with `next/og`, which
 * is one of the things the page claims upwind can do. What it looks like is `brand/upwind/card.ts`.
 */

/**
 * What this route says about itself, for a reader of the route rather than of the page.
 *
 * It is not what goes out in the `og:image:alt` of either page: a page that sets `openGraph.images`
 * itself — which `buildPageMetadata` does, with the alt from that page's own dictionary — is the one
 * that wins, so `/ja` carries the Japanese sentence and `/` the English one. Worth knowing because
 * the precedence runs the other way when a page leaves its images unset, and this export is the
 * English one.
 */
export const alt = en.meta.ogImageAlt;
export const size = { width: OG_IMAGE_WIDTH, height: OG_IMAGE_HEIGHT };
export const contentType = 'image/png';

/**
 * The layout's own params do not reach a metadata route, and without these the card is rendered on
 * demand — a PNG drawn again for every crawler that asks. Both are prerendered and served from
 * storage.
 */
export function generateStaticParams(): { locale: string }[] {
  return locales.map((locale) => ({ locale }));
}

/**
 * The slices of Noto Sans JP that hold the headline's characters and the label's. `next/og` draws a
 * character it has no font for as an empty box, so `scripts/brand/check.mjs` fails when a word on the
 * card needs a slice that is not here.
 */
const JAPANESE_SLICES = [80, 103, 106, 111, 116, 117, 119] as const;

function font(file: string): Promise<Buffer> {
  return readFile(path.join(process.cwd(), 'node_modules', file));
}

export default async function Image(props: {
  readonly params: Promise<{ readonly locale: string }>;
}): Promise<ImageResponse> {
  const copy = dictionary(frameLocale((await props.params).locale));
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
      title: copy.hero.title,
      label: { ja: '風紋', en: 'Wind ripples' },
      scheme: 'light',
      japaneseSlices: JAPANESE_SLICES,
      ...size,
    }),
    {
      ...size,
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
