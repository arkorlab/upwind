import type { Metadata } from 'next';

import { type Locale, ogLocale, otherLocale } from '@/i18n/locales.ts';

import { localeAlternates, localePath } from './routes.ts';

/**
 * A page's metadata, built in one place.
 *
 * Next.js merges metadata shallowly, so a page that sets `openGraph.title` and nothing else loses
 * every other Open Graph field the layout had set. Every page here calls this instead, and gets the
 * whole card: canonical, the hreflang set, Open Graph, Twitter.
 *
 * `x-default` is the English page, not a third URL. It is the answer for a crawler whose reader
 * matches neither language, which is the same answer the proxy gives a browser that asks for
 * neither.
 */

export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

export interface PageMetadataInput {
  readonly locale: Locale;
  readonly title: string;
  readonly description: string;
  readonly siteName: string;
  /** The page's own card, by its path without a locale prefix. A page without one has the site's. */
  readonly imagePath?: string;
  readonly imageAlt: string;
  /** The page's path without a locale prefix: `/` for the landing page, `/docs/…` for a doc. */
  readonly path?: string;
  /** `article` for a documentation page; the landing page is the `website`. */
  readonly type?: 'website' | 'article';
}

/** The site's card, `app/[locale]/opengraph-image.tsx`. */
const SITE_IMAGE = '/opengraph-image';

export function buildPageMetadata(input: PageMetadataInput): Metadata {
  // The landing page passes no path and is `/`; a documentation page passes its own.
  const path = input.path ?? '/';
  const canonical = localePath(input.locale, path);
  const alternates = localeAlternates(path);
  const images = [
    {
      // English is served on the bare path.
      url: localePath(input.locale, input.imagePath ?? SITE_IMAGE),
      width: OG_IMAGE_WIDTH,
      height: OG_IMAGE_HEIGHT,
      alt: input.imageAlt,
    },
  ];
  return {
    title: input.title,
    description: input.description,
    alternates: {
      canonical,
      languages: { en: alternates.en, ja: alternates.ja, 'x-default': alternates.en },
    },
    openGraph: {
      type: input.type ?? 'website',
      siteName: input.siteName,
      title: input.title,
      description: input.description,
      url: canonical,
      locale: ogLocale[input.locale],
      alternateLocale: [ogLocale[otherLocale(input.locale)]],
      images,
    },
    twitter: {
      card: 'summary_large_image',
      title: input.title,
      description: input.description,
      images,
    },
    robots: { index: true, follow: true },
  };
}
