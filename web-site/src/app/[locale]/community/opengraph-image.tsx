import { ImageResponse } from 'next/og';

import { COMMUNITY_COPY, PEOPLE, type Person } from '@/content/community.ts';
import { locales } from '@/i18n/locales.ts';
import { frameLocale } from '@/i18n/resolve-locale.ts';
import { avatarOf } from '@/lib/avatar.ts';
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

/** Whether `next/og` can read a picture. It throws at one that it cannot, and that ends the build. */
async function isReadable(picture: string): Promise<boolean> {
  const size = { width: 1, height: 1 };
  try {
    await new ImageResponse(<img src={picture} alt="" {...size} />, size).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

/** Somebody's picture as an address that holds all of it: `next/og` would fetch any other for itself. */
async function faceOf(person: Person): Promise<string> {
  const avatar = await avatarOf(person);
  if (avatar !== undefined) {
    const picture = `data:${avatar.type};base64,${Buffer.from(avatar.data).toString('base64')}`;
    if (await isReadable(picture)) {
      return picture;
    }
    console.warn(`community: the card cannot draw the picture of ${person.login}`);
  }
  return `data:image/svg+xml,${encodeURIComponent(identicon(person.id))}`;
}

export default async function Image(props: {
  readonly params: Promise<{ readonly locale: string }>;
}): Promise<ImageResponse> {
  const { title } = COMMUNITY_COPY[frameLocale((await props.params).locale)];
  return shareCard({ title, faces: await Promise.all(PEOPLE.map((person) => faceOf(person))) });
}
