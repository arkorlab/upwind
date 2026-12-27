import type { ImageResponse } from 'next/og';

import { dictionary } from '@/content/dictionary.ts';
import { en } from '@/content/en.ts';
import { locales } from '@/i18n/locales.ts';
import { resolveLocale } from '@/i18n/resolve-locale.ts';
import { shareCard, SHARE_CARD_SIZE } from '@/lib/share-card.ts';

/**
 * The card a link to this site unfurls into, in the page's own language: `lib/share-card.ts` draws it.
 * A page that names no card of its own has this one.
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
export const size = SHARE_CARD_SIZE;
export const contentType = 'image/png';

/**
 * The layout's own params do not reach a metadata route, and without these the card is rendered on
 * demand — a PNG drawn again for every crawler that asks. Both are prerendered and served from
 * storage.
 */
export function generateStaticParams(): { locale: string }[] {
  return locales.map((locale) => ({ locale }));
}

export default async function Image(props: {
  readonly params: Promise<{ readonly locale: string }>;
}): Promise<ImageResponse> {
  const { hero } = dictionary(resolveLocale((await props.params).locale));
  return shareCard({ title: hero.title });
}
