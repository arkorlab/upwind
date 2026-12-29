import type * as fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { sha256Hex } from '@stayingupwind/core/artifact';
import { buildGenerationIdFor, deriveEntry, policyFromBuild } from '@stayingupwind/core/cache';
import type { SeedEntryInput } from '@stayingupwind/host/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_CACHE_VARS, OWN_ACCOUNT_CACHE_VARS } from '../../src/env.ts';
import { NativeAuthority } from '../../src/native/authority.ts';
import { nativeLimits } from '../../src/native/limits.ts';

const SCOPE = 'native-limits';
const ROUTE = '/blog/[slug]';
const SECOND_MS = 1000;
/** Longer than a full cache waits to make room, and far short of the minute its upkeep does. */
const SECONDS_MS = 3000;
const MINUTE_MS = 60_000;
/** The bytes of each page's document. */
const PAGE_BYTES = 100_000;
/** What an entry is taken to need beside its bodies. */
const ENTRY_BYTES = 4096;
/** A document hardly longer than its path, as short values are. */
const SHORT = 0;
/** What the build made each of its pages of. */
const BUILT = new TextEncoder().encode('<p>build</p>');

/** The disk under the cache, as large as a test says. */
const disk = vi.hoisted(() => ({ blocks: 1, free: Infinity }));

vi.mock(import('node:fs'), async (original) => {
  const actual = await original();
  const statfsSync = () => ({ bavail: disk.free, blocks: disk.blocks, bsize: 1 });
  return { ...actual, statfsSync: statfsSync as unknown as typeof fs.statfsSync };
});

function descriptorOf(pathname: string) {
  return { kind: 'app-page' as const, route: ROUTE, pathname };
}

/** A page of the build's, as each start of its server seeds the cache with it. */
async function builtPage(pathname: string): Promise<SeedEntryInput> {
  const descriptor = descriptorOf(pathname);
  const { entryId } = await deriveEntry(SCOPE, descriptor);
  const sha256 = await sha256Hex(BUILT);
  return {
    descriptor,
    groupInstanceId: null,
    generation: {
      generationId: await buildGenerationIdFor(SCOPE, entryId),
      cacheTimestamp: Date.now(),
      producedAt: Date.now(),
      policy: policyFromBuild({ initialRevalidate: 3600, initialExpiration: undefined }),
      status: 200,
      headers: { 'content-type': 'text/html' },
      tags: [],
      dependencyCoverage: 'complete',
      outputs: [
        {
          representationKey: 'html',
          pathname,
          status: 200,
          headers: {},
          compute: 'static',
          response: 'complete',
          htmlSize: BUILT.byteLength,
          artifacts: [
            {
              role: 'html',
              sha256,
              byteLength: BUILT.byteLength,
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

/** Render and publish a page of so many bytes, as the first request for it does. */
async function publish(host: NativeAuthority, pathname: string, length = PAGE_BYTES) {
  const lease = await host.startAttempt({ entry: descriptorOf(pathname), reason: 'miss' });
  if (lease.kind !== 'leased') throw new Error(`${pathname} is rendered by another`);
  const { attemptId, fencingToken } = lease;
  const document = new TextEncoder().encode(pathname.padEnd(length));
  const html = await host.uploadArtifact({
    attemptId,
    fencingToken,
    role: 'html',
    bytes: document,
    contentType: 'text/html',
  });
  const commit = await host.commit(attemptId, {
    fencingToken,
    observedTagRevision: 0,
    heldTagRevisions: {},
    generation: {
      cacheTimestamp: Date.now(),
      producedAt: Date.now(),
      reason: 'miss',
      policy: policyFromBuild({ initialRevalidate: 3600, initialExpiration: undefined }),
      status: 200,
      headers: { 'content-type': 'text/html' },
      tags: [],
      outputs: [
        {
          representationKey: 'html',
          pathname,
          status: 200,
          headers: {},
          compute: 'static',
          response: 'complete',
          htmlSize: document.byteLength,
          artifacts: [{ ...html, role: 'html', contentType: 'text/html' }],
        },
      ],
    },
  });

  expect(commit.kind).toBe('published');
}

describe('the limits of a cache that is one server’s own', () => {
  let authority: NativeAuthority | undefined;
  const directories: string[] = [];

  afterEach(async () => {
    await authority?.close();
    authority = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.assign(disk, { blocks: 1, free: Infinity });
    await Promise.all(
      directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
    );
  });

  async function directoryOf(): Promise<string> {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-native-limits-'));
    directories.push(directory);
    return directory;
  }

  /** The server of a build that made `built`, started on `directory`. */
  async function open(directory: string, built: readonly string[] = []): Promise<NativeAuthority> {
    await authority?.close();
    // This is a private temporary directory, never a request-controlled path.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    await writeFile(path.join(directory, await sha256Hex(BUILT)), BUILT);
    const entries = await Promise.all(built.map((pathname) => builtPage(pathname)));
    authority = await NativeAuthority.open({
      directory,
      scopeId: SCOPE,
      buildId: 'build-test',
      seed: { entries, blobsDirectory: directory },
    });
    return authority;
  }

  /** The server started again once its retention is due. */
  async function reopenLater(
    directory: string,
    built: readonly string[] = [],
  ): Promise<NativeAuthority> {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + MINUTE_MS });
    return open(directory, built);
  }

  /** Which of the pages the cache holds. */
  async function heldOf(host: NativeAuthority, pathnames: readonly string[]): Promise<string[]> {
    const held: string[] = [];
    for (const pathname of pathnames) {
      const { entryId } = await deriveEntry(SCOPE, descriptorOf(pathname));
      if ((await host.readRecord(entryId)) !== undefined) held.push(pathname);
    }
    return held;
  }

  it('are not those a host holds each of its projects to', async () => {
    const directory = await directoryOf();
    const first = await open(directory);
    await first.close();
    const database = new DatabaseSync(path.join(directory, 'cache.sqlite'));
    const minute = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
    const full = database.prepare(
      'INSERT INTO quota_windows (window_start, attempts) VALUES (?, ?)',
    );
    full.run(minute, DEFAULT_CACHE_VARS.QUOTA_ATTEMPTS_PER_MINUTE);
    full.run(minute + MINUTE_MS, DEFAULT_CACHE_VARS.QUOTA_ATTEMPTS_PER_MINUTE);
    database
      .prepare('UPDATE scope SET entry_count = ?, body_bytes = ?')
      .run(
        DEFAULT_CACHE_VARS.QUOTA_ENTRIES_PER_SCOPE,
        DEFAULT_CACHE_VARS.QUOTA_BODY_BYTES_PER_SCOPE,
      );
    database.close();
    const host = await open(directory);

    await publish(host, '/blog/one-more');

    await vi.waitFor(async () => {
      await expect(heldOf(host, ['/blog/one-more'])).resolves.toStrictEqual(['/blog/one-more']);
    });
  });

  it('keep it to a share of the disk, past which the pages longest without a render go', async () => {
    const directory = await directoryOf();
    const built = ['/blog/built'];
    const first = await open(directory, built);
    const pages = [...built, '/blog/first', '/blog/second', '/blog/third'];
    for (const pathname of pages) await publish(first, pathname);
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {
      // What is said is asserted below.
    });
    // A quarter of what is free or taken by the pages made at runtime: room for two and more.
    disk.free = PAGE_BYTES * 8;
    const host = await reopenLater(directory, built);

    await vi.waitFor(async () => {
      await expect(heldOf(host, pages)).resolves.toStrictEqual([
        '/blog/built',
        '/blog/second',
        '/blog/third',
      ]);
    });

    expect(warned.mock.calls.flat()).toStrictEqual([
      expect.stringContaining('"msg":"the scope is full"'),
    ]);

    // It is rendered again for its next visitor, and kept where there is room.
    disk.free = Infinity;
    const roomy = await reopenLater(directory, built);
    await vi.waitFor(async () => {
      await publish(roomy, '/blog/first');
    });

    await expect(heldOf(roomy, pages)).resolves.toStrictEqual(pages);
  });

  it('count no later render of a page the build made, which stays, into that share', async () => {
    const directory = await directoryOf();
    const built = ['/blog/built-1', '/blog/built-2', '/blog/built-3', '/blog/built-4'];
    const pages = [...built, '/blog/first', '/blog/second', '/blog/third'];
    const first = await open(directory, built);
    for (const pathname of pages) await publish(first, pathname);
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // That the cache is full is said in the test above.
    });
    // A quarter of what is free or taken by the other pages: room for one and a half.
    disk.free = PAGE_BYTES * 3;
    const host = await reopenLater(directory, built);

    await vi.waitFor(async () => {
      await expect(heldOf(host, pages)).resolves.toStrictEqual([...built, '/blog/third']);
    });
  });

  it('keep it to that share by its entries too, of which short ones are hardly more', async () => {
    const directory = await directoryOf();
    const built = ['/blog/built'];
    const first = await open(directory, built);
    const pages = [...built, '/blog/first', '/blog/second', '/blog/third'];
    for (const pathname of pages) await publish(first, pathname, SHORT);
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // That the cache is full is said in the test above.
    });
    // A quarter of what is free or taken by the entries made at runtime: places for two and more.
    disk.free = ENTRY_BYTES * 8;
    const host = await reopenLater(directory, built);

    await vi.waitFor(async () => {
      await expect(heldOf(host, pages)).resolves.toStrictEqual([
        '/blog/built',
        '/blog/second',
        '/blog/third',
      ]);
    });
  });

  it('refuse no page the build made, whatever the disk has left', async () => {
    const directory = await directoryOf();
    const built = ['/blog/built-1', '/blog/built-2', '/blog/built-3'];
    disk.free = 0;
    const first = await open(directory, built);

    await expect(heldOf(first, built)).resolves.toStrictEqual(built);

    // Started again, it holds more than its share has places for: that keeps it from starting no more.
    disk.free = Infinity;
    const roomy = await reopenLater(directory, built);
    await publish(roomy, '/blog/first', SHORT);
    disk.free = 0;
    const full = await reopenLater(directory, built);

    await expect(heldOf(full, built)).resolves.toStrictEqual(built);
  });

  it.each([
    { full: 'bytes', length: PAGE_BYTES, free: PAGE_BYTES * 8, limit: 200_000 },
    { full: 'entries', length: SHORT, free: ENTRY_BYTES * 8, limit: 2 },
  ])(
    'make room for a page past its $full within seconds, not at the next upkeep',
    async ({ full, length, free, limit }) => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      vi.spyOn(console, 'warn').mockImplementation(() => {
        // That the cache is full is said in the tests above.
      });
      disk.free = free;
      const host = await open(await directoryOf());
      // The upkeep a server starts with finds nothing to do, and sets the timer of the next.
      await vi.advanceTimersByTimeAsync(SECOND_MS);
      await vi.waitFor(() => {
        expect(vi.getTimerCount()).toBe(1);
      });
      await publish(host, '/blog/first', length);
      await publish(host, '/blog/second', length);

      await expect(publish(host, '/blog/third', length)).rejects.toThrow(
        `as many ${full} as it may: ${limit}`,
      );

      await vi.advanceTimersByTimeAsync(SECONDS_MS);

      await vi.waitFor(async () => {
        await expect(heldOf(host, ['/blog/first', '/blog/second'])).resolves.toStrictEqual([
          '/blog/second',
        ]);
      });
    },
  );

  it('are those of an account on a disk that does not say how large it is', () => {
    Object.assign(disk, { blocks: 0, free: 0 });

    expect(nativeLimits('/cache', undefined, 1000)).toMatchObject({
      entriesPerScope: 1000 + OWN_ACCOUNT_CACHE_VARS.QUOTA_ENTRIES_PER_SCOPE,
      bodyBytesPerScope: OWN_ACCOUNT_CACHE_VARS.QUOTA_BODY_BYTES_PER_SCOPE,
    });
  });
});
