import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BlobStore, contentTypeFor } from '../src/blobs.ts';

describe('playlist content types', () => {
  it.each(['channel.m3u8', 'live/stream.M3U8'])('serves %s as an HLS playlist', (filename) => {
    expect(contentTypeFor(filename)).toBe('application/vnd.apple.mpegurl');
  });
});

describe('blob store file inputs', () => {
  let dir: string;
  let store: BlobStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upwind-blob-'));
    store = new BlobStore(dir);
    await store.init();
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it.each([
    ['empty', Buffer.alloc(0)],
    ['binary', Buffer.from([0, 255, 128, 42, 0, 13, 10])],
  ])('stores %s file bytes and shares them across media types', async (_label, bytes) => {
    const first = path.join(dir, 'first');
    const second = path.join(dir, 'second');
    await writeFile(first, bytes);
    await writeFile(second, bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    const a = await store.putFile(first, 'application/octet-stream');
    const b = await store.putFile(second, 'application/example');

    expect(a).toStrictEqual({
      sha256,
      byteLength: bytes.length,
      contentType: 'application/octet-stream',
    });
    expect(b).toStrictEqual({
      sha256,
      byteLength: bytes.length,
      contentType: 'application/example',
    });
    await expect(readFile(path.join(dir, 'blobs', sha256))).resolves.toStrictEqual(bytes);
    await expect(readdir(path.join(dir, 'blobs'))).resolves.toStrictEqual([sha256]);
    expect(store.count).toBe(1);
    expect(store.reference(sha256, 'text/plain')).toStrictEqual({
      ...a,
      contentType: 'text/plain',
    });

    await store.prune(new Set());

    expect(store.reference(sha256, 'text/plain')).toBeUndefined();
    expect(store.count).toBe(0);
  });
});
