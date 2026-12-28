import { PEOPLE } from '@/content/community.ts';
import { avatarOf } from '@/lib/avatar.ts';
import { avatarFile, personOf } from '@/lib/community.ts';
import { identicon } from '@/lib/identicon.ts';

/**
 * `/community/<login>.png`: the picture a person on the community page has on GitHub, served from here.
 *
 * Fetched while the site is built and a file from then on, as the star count is
 * (`lib/github-stars.ts`): a visitor's browser asks GitHub nothing, and each deploy brings the picture
 * somebody has now. It is not committed. The repository's licence cannot cover somebody's photograph,
 * and its history would keep one that its owner had changed or asked to be taken off.
 */

export const dynamic = 'force-static';
export const dynamicParams = false;

/** A browser keeps a picture for a day. Without this it asks for all of them again at every visit. */
const KEEP = 'public, max-age=86400';

export function generateStaticParams(): { file: string }[] {
  return PEOPLE.map(({ login }) => ({ file: avatarFile(login) }));
}

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly file: string }> },
): Promise<Response> {
  const person = personOf((await context.params).file);
  if (person === undefined) {
    return new Response('Not found\n', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const avatar = await avatarOf(person);
  if (avatar !== undefined) {
    return new Response(avatar.data, {
      headers: { 'content-type': avatar.type, 'cache-control': KEEP },
    });
  }
  // Nobody keeps this one: the next deploy has the real picture again.
  return new Response(identicon(person.id), { headers: { 'content-type': 'image/svg+xml' } });
}
