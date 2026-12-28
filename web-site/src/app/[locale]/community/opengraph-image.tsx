import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { ImageResponse } from 'next/og';

import { COMMUNITY_COPY, PEOPLE, type Person } from '@/content/community.ts';
import { locales } from '@/i18n/locales.ts';
import { resolveLocale } from '@/i18n/resolve-locale.ts';
import { avatarFile } from '@/lib/community.ts';
import { identicon } from '@/lib/identicon.ts';
import { shareCard } from '@/lib/share-card.ts';

/**
 * The card a link to the community page unfurls into: the page's headline, and the people it is about.
 *
 * Their pictures are asked for by the build that asks for the page's, so whoever is taken off the page
 * is off the card with the same deploy. An app the link was posted in may go on showing the copy it
 * made before.
 */

/** Drawn by the build and a file from then on: a crawler waits for nobody's picture. */
export const dynamic = 'force-static';

export function generateStaticParams(): { locale: string }[] {
  return locales.map((locale) => ({ locale }));
}

/** Embed the same build output as the page. A card rendered without public files stays local too. */
async function faceOf({ id, login }: Person): Promise<string> {
  try {
    const data = await readFile(path.join(process.cwd(), 'public/community', avatarFile(login)));
    return `data:image/png;base64,${data.toString('base64')}`;
  } catch {
    return `data:image/svg+xml,${encodeURIComponent(identicon(id))}`;
  }
}

export default async function Image(props: {
  readonly params: Promise<{ readonly locale: string }>;
}): Promise<ImageResponse> {
  const { title } = COMMUNITY_COPY[resolveLocale((await props.params).locale)];
  return shareCard({ title, faces: await Promise.all(PEOPLE.map((person) => faceOf(person))) });
}
