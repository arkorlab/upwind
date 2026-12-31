import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import sharp from 'sharp';

import { PEOPLE, type Person } from '../src/content/community.ts';
import { avatarFile } from '../src/lib/community.ts';
import { identicon } from '../src/lib/identicon.ts';

const SIDE = 400;
const TIMEOUT_MS = 5000;
const PARALLEL = 8;

function png(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes).rotate().resize(SIDE, SIDE).png().toBuffer();
}

/** Publish a real PNG whatever GitHub returns, including when the build is offline. */
async function picture({ id, login }: Person, download: typeof fetch | undefined): Promise<Buffer> {
  if (download !== undefined) {
    try {
      const response = await download(
        `https://avatars.githubusercontent.com/u/${String(id)}?s=${String(SIDE)}&v=4`,
        {
          headers: { 'user-agent': 'upwind-website' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (response.ok && response.headers.get('content-type')?.startsWith('image/')) {
        return await png(Buffer.from(await response.arrayBuffer()));
      }
      await response.body?.cancel();
    } catch {
      // A missing or undecodable picture should not keep the site from building.
    }
    console.warn(`community: GitHub gave no usable picture for ${login}. Showing its default.`);
  }
  return png(Buffer.from(identicon(id)));
}

/**
 * A static route can run again on a request with cookies. Public files, including the fallback
 * pictures, have no handler and need no network access at request time. Keep them out of Git so a
 * contributor who leaves the wall leaves no photograph in the repository's history.
 */
export async function writeAvatars(
  root: string,
  download?: typeof fetch,
  people: readonly Person[] = PEOPLE,
): Promise<void> {
  const directory = path.join(root, 'public/community');
  await mkdir(directory, { recursive: true });
  const wanted = new Set(people.map(({ login }) => avatarFile(login)));
  for (const file of await readdir(directory)) {
    if (file.endsWith('.png') && !wanted.has(file)) await rm(path.join(directory, file));
  }
  for (let index = 0; index < people.length; index += PARALLEL) {
    await Promise.all(
      people.slice(index, index + PARALLEL).map(async (person) => {
        const bytes = await picture(person, download);
        await writeFile(path.join(directory, avatarFile(person.login)), bytes);
      }),
    );
  }
}
