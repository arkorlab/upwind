import type { Person } from '../content/community.ts';

/**
 * The picture a person on the community page has on GitHub, asked for while the site is built. The page
 * shows it (`app/community/[file]/route.ts`), and so does the card a link to the page unfurls into
 * (`app/[locale]/community/opengraph-image.tsx`).
 *
 * A route that asks has to be `force-static`. In any other, a `no-store` request makes Next.js leave
 * the route out of the build and run it for every visitor.
 */

export interface Avatar {
  readonly type: string;
  readonly data: ArrayBuffer;
}

/** The widest a face is drawn, at two device pixels to a CSS pixel. */
const SIDE = 400;
const PATIENCE = 10_000;
const TRIES = 3;

async function askForAvatar(id: number): Promise<Avatar | undefined> {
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
      ? { type, data: await response.arrayBuffer() }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Somebody's picture, or nothing when GitHub did not give it: `identicon` stands in for it then. */
export async function avatarOf({ login, id }: Person): Promise<Avatar | undefined> {
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const avatar = await askForAvatar(id);
    if (avatar !== undefined) {
      return avatar;
    }
  }
  console.warn(`community: GitHub gave no picture for ${login}; its default is shown`);
  return undefined;
}
