import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  buildGenerationIdFor,
  decodeGenerationPack,
  deriveEntry,
  hostTagOf,
  IMPLICIT_TAG_PREFIX,
  MAX_TAGS_PER_ENTRY,
  policyFromBuild,
  tagKindOf,
} from '@stayingupwind/core/cache';
import type { SeedEntryInput } from '@stayingupwind/host/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_CACHE_VARS } from '../../src/env.ts';
import { NativeAuthority } from '../../src/native/authority.ts';
import { createNativeCache, type NativeCache } from '../../src/native/index.ts';
import type { NativeCacheSeed } from '../../src/native/protocol.ts';

const SCOPE = 'native-seed';
const BODY = new TextEncoder().encode('<p>build</p>');
/** The path of a page of the build's as Next.js names it in its tags, past 256 characters. */
const LONG_PATHNAME = `/blog/${'記'.repeat(40)}`;
const LONG_TAG = `${IMPLICIT_TAG_PREFIX}${encodeURI(LONG_PATHNAME)}`;

/** One page of the build's, under the given tags, whose document is said to be so long. */
async function page(
  pathname: string,
  tags: readonly string[],
  byteLength = BODY.byteLength,
): Promise<SeedEntryInput> {
  const descriptor = { kind: 'app-page' as const, route: '/blog/[slug]', pathname };
  const { entryId } = await deriveEntry(SCOPE, descriptor);
  const sha256 = await sha256Hex(BODY);
  return {
    descriptor,
    groupInstanceId: null,
    generation: {
      generationId: await buildGenerationIdFor(SCOPE, entryId),
      cacheTimestamp: Date.now(),
      producedAt: Date.now(),
      policy: policyFromBuild({ initialRevalidate: 60, initialExpiration: 600 }),
      status: 200,
      headers: {},
      tags: tags.map((value) => ({ kind: tagKindOf(value), value })),
      dependencyCoverage: 'complete',
      outputs: [
        {
          representationKey: 'html',
          pathname,
          status: 200,
          headers: {},
          compute: 'static',
          response: 'complete',
          htmlSize: byteLength,
          artifacts: [
            {
              role: 'html',
              sha256,
              byteLength,
              contentType: 'text/html',
              encoding: 'identity',
              storageRef: `build/${sha256}`,
            },
          ],
        },
      ],
    },
  };
}

/** What the cache holds of `entry`, as the edge and a Function read it. */
async function recordOf(host: NativeAuthority, entry: SeedEntryInput) {
  const { entryId } = await deriveEntry(SCOPE, entry.descriptor);
  const bytes = await host.readRecord(entryId);
  const decoded = bytes === undefined ? undefined : decodeGenerationPack(bytes);
  return decoded?.kind === 'ok' ? decoded.pack.header : undefined;
}

/** What the cache's log warns of, line by line. */
function warnings() {
  const lines: string[] = [];
  vi.spyOn(console, 'warn').mockImplementation((line: string) => {
    lines.push(line);
  });
  return lines;
}

/** A line of the log about an entry of the build's it left out. */
function leftOut(pathname: string, detail: string): string {
  return JSON.stringify({
    level: 'warn',
    msg: 'build entry not seeded',
    component: 'native-cache',
    pathname,
    detail,
  });
}

/** The id the host names an entry of the build's by. */
async function idOf({ descriptor }: SeedEntryInput): Promise<string> {
  return (await deriveEntry(SCOPE, descriptor)).entryId;
}

describe('seeding the native cache with a build', () => {
  const opened: (NativeAuthority | NativeCache)[] = [];
  const directories: string[] = [];

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((cache) => cache.close()));
    vi.restoreAllMocks();
    await Promise.all(
      directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
    );
  });

  /** A cache directory of its own, and a build of `entries` beside it. */
  async function built(entries: readonly SeedEntryInput[]) {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-native-seed-'));
    directories.push(directory);
    const blobsDirectory = path.join(directory, 'build-blobs');
    // This is a private temporary fixture directory, never a request-controlled path.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    await mkdir(blobsDirectory);
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    await writeFile(path.join(blobsDirectory, await sha256Hex(BODY)), BODY);
    const seed: NativeCacheSeed = { entries, blobsDirectory };
    return { directory, scopeId: SCOPE, buildId: 'build-test', seed };
  }

  async function open(entries: readonly SeedEntryInput[]): Promise<NativeAuthority> {
    const authority = await NativeAuthority.open(await built(entries));
    opened.push(authority);
    return authority;
  }

  it('takes in a page whose path is past 256 characters as Next.js encodes it, and invalidates it', async () => {
    const warned = warnings();
    // As a build's seed and an invalidation of the runtime's name it (`hostTagOf`).
    const named = await hostTagOf(LONG_TAG);
    const long = await page(LONG_PATHNAME, ['posts', named]);
    const host = await open([long]);
    const { revision } = await host.invalidate({ tags: [named], api: 'updateTag' });

    expect(LONG_TAG.length).toBeGreaterThan(256);

    await vi.waitFor(async () => {
      await expect(recordOf(host, long)).resolves.toMatchObject({
        source: 'build',
        invalidation: { revision },
      });
    });

    expect(warned).toStrictEqual([]);
  });

  /** One page the cache may not hold is no reason for the server not to start with the others. */
  it('leaves out an entry it may not hold, says so once, and keeps the others', async () => {
    const warned = warnings();
    const many = Array.from({ length: MAX_TAGS_PER_ENTRY + 1 }, (_, index) => `tag-${index}`);
    const tagged = await page('/blog/tagged', many);
    const large = await page('/blog/large', [], DEFAULT_CACHE_VARS.MAX_ARTIFACT_BYTES + 1);
    const plain = await page('/blog/plain', ['posts']);
    const host = await open([tagged, large, plain]);

    await expect(recordOf(host, plain)).resolves.toMatchObject({ source: 'build' });
    await expect(recordOf(host, tagged)).resolves.toBeUndefined();
    await expect(recordOf(host, large)).resolves.toBeUndefined();
    expect(warned).toStrictEqual([
      leftOut(
        '/blog/large',
        'the build left an output of 26214401 bytes; the cache holds one of 26214400 at the most',
      ),
      leftOut(
        '/blog/tagged',
        'the build left 1025 cache tags on the entry; a generation may carry 1024',
      ),
    ]);

    // Rendered when it is asked for, as a page the build made nothing of is.
    expect(host.leftOutIds).toStrictEqual([await idOf(large), await idOf(tagged)]);
    await expect(
      host.startAttempt({ entry: tagged.descriptor, reason: 'miss' }),
    ).resolves.toMatchObject({ kind: 'leased' });
  });

  it('says an entry is left out after a restart too, asked for since or not', async () => {
    const tags = Array.from({ length: MAX_TAGS_PER_ENTRY + 1 }, (_, index) => `tag-${index}`);
    const [asked, unasked] = [await page('/asked', tags), await page('/unasked', tags)];
    const options = await built([asked, unasked, await page('/blog/plain', [])]);
    const first = await NativeAuthority.open(options);
    await first.startAttempt({ entry: asked.descriptor, reason: 'miss' });
    await first.close();

    const second = await NativeAuthority.open(options);
    opened.push(second);

    expect(new Set(second.leftOutIds)).toStrictEqual(
      new Set([await idOf(asked), await idOf(unasked)]),
    );
  });

  it('names what it left out to the server its worker thread runs for', async () => {
    const large = await page('/blog/large', [], DEFAULT_CACHE_VARS.MAX_ARTIFACT_BYTES + 1);
    const cache = await createNativeCache(await built([large, await page('/blog/plain', [])]));
    opened.push(cache);

    expect(cache.binding.host.leftOut).toStrictEqual(new Set([await idOf(large)]));
  });

  it('starts no server over a build whose files are not the ones it recorded', async () => {
    const changed = await page('/blog/changed', [], BODY.byteLength - 1);

    await expect(open([changed])).rejects.toThrow('of the declared length');
  });
});
