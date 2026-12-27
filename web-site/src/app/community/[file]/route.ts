import { PEOPLE } from '@/content/community.ts';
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

/** The widest a face is drawn, at two device pixels to a CSS pixel. */
const SIDE = 400;
const PATIENCE = 10_000;
const TRIES = 3;

/** A browser keeps a picture for a day. Without this it asks for all of them again at every visit. */
const KEEP = 'public, max-age=86400';

export function generateStaticParams(): { file: string }[] {
  return PEOPLE.map(({ login }) => ({ file: avatarFile(login) }));
}

async function askForAvatar(id: number): Promise<Response | undefined> {
  try {
    const response = await fetch(
      `https://avatars.githubusercontent.com/u/${String(id)}?s=${String(SIDE)}&v=4`,
      {
        // Next.js keeps what one build fetched for the next, for a year: somebody's old picture too.
        cache: 'no-store',
        headers: { 'user-agent': 'upwind-website' },
        signal: AbortSignal.timeout(PATIENCE),
      },
    );
    const type = response.headers.get('content-type') ?? '';
    return response.ok && type.startsWith('image/')
      ? new Response(await response.arrayBuffer(), {
          headers: { 'content-type': type, 'cache-control': KEEP },
        })
      : undefined;
  } catch {
    return undefined;
  }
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
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const picture = await askForAvatar(person.id);
    if (picture !== undefined) {
      return picture;
    }
  }
  // Nobody keeps this one: the next deploy has the real picture again.
  console.warn(`community: GitHub gave no picture for ${person.login}; the page shows its default`);
  return new Response(identicon(person.id), { headers: { 'content-type': 'image/svg+xml' } });
}
