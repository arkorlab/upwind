/* eslint-disable security/detect-non-literal-fs-filename -- Every path belongs to a test-created directory. */
import { createHash } from 'node:crypto';
import type * as Fs from 'node:fs/promises';
import { mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import {
  imageResponseHeaders,
  type ImageRequestParams,
  type ImagesConfig,
} from '@stayingupwind/core/images';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImageCacheInput, ImageCacheSlot, KeptImage } from '../../src/image-cache.ts';
import { sourceResponse } from '../../src/image-fallback.ts';
import { configureImageCache, imageKeyOf, openImageCache } from '../../src/native/image-cache.ts';
import { configureImageEncoder, loadSharp } from '../../src/native/image-encoder.ts';
import { projectWithSharp } from './sharp-installed.ts';

/**
 * The images the native target makes, kept on its disk by the edge's rules: under what they are made
 * of and for, for as long as a client may keep them, and as much of them as the configuration
 * allows, the ones used longest ago let go first; a hit answered as the image was when it was made.
 */

// As the native build swaps the modules in (`nativeModules`, `adapter/src/native/emit.ts`).
vi.mock(import('../../src/image-encoder.ts'), () => import('../../src/native/image-encoder.ts'));

// The file system as it is, but for what a test makes it do instead: refuse, or take its time.
vi.mock(import('node:fs/promises'), async (original) => {
  const fs = await original();
  return {
    ...fs,
    readdir: vi.fn(fs.readdir) as unknown as typeof fs.readdir,
    readFile: vi.fn(fs.readFile) as unknown as typeof fs.readFile,
    rename: vi.fn(fs.rename),
    rm: vi.fn(fs.rm),
    stat: vi.fn(fs.stat) as unknown as typeof fs.stat,
  };
});

const PACKAGE_DIR = fileURLToPath(new URL('../..', import.meta.url));
const HTTP_OK = 200;
const HTTP_NOT_MODIFIED = 304;
const MS_PER_SECOND = 1000;
const MIB = 1024 * 1024;
/** An entry's first bytes: the length of the header that follows them (`image-cache.ts`). */
const HEADER_LENGTH_BYTES = 4;
const IMAGES: ImagesConfig = {
  path: '/_next/image',
  basePath: '',
  sizes: [64, 128],
  qualities: [75, 90],
  formats: ['image/avif', 'image/webp'],
  minimumCacheTTL: 60,
  maximumRedirects: 2,
  maximumResponseBody: 50_000_000,
  remotePatterns: [],
  domains: [],
  localPatterns: [{ pathname: '^.*$' }],
  dangerouslyAllowLocalIP: false,
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'inline',
};
const PARAMS: ImageRequestParams = {
  href: '/_next/static/media/a.1234.png',
  isAbsolute: false,
  isStatic: true,
  width: 128,
  quality: 75,
  mimeType: 'image/webp',
};
const IMAGE: KeptImage = {
  bytes: new Uint8Array([1, 2, 3, 4]),
  contentType: 'image/webp',
  etag: '"made"',
  maxAge: 60,
  fallback: false,
};

/** The request as the native server makes it on `port`: the site the client asked for, forwarded. */
function atPort(port: number): Request {
  return new Request(`http://127.0.0.1:${String(port)}/_next/image?url=a&w=128&q=75`, {
    headers: { 'x-forwarded-host': `app.example:${String(port)}` },
  });
}

function asked(headers: HeadersInit = {}, method = 'GET'): Request {
  return new Request('https://app.example/_next/image?url=a&w=128&q=75', { method, headers });
}

describe('images the native target keeps', () => {
  let directory: string;
  let pending: Promise<unknown>[];

  function inputOf(overrides: Partial<ImageCacheInput> = {}): ImageCacheInput {
    return {
      request: asked(),
      params: PARAMS,
      images: IMAGES,
      deploymentId: 'dpl_a',
      middlewareRan: false,
      waitUntil: (promise) => {
        pending.push(promise);
      },
      ...overrides,
    };
  }

  /** What every write the requests left behind came to. */
  async function settled(): Promise<void> {
    await Promise.all(pending.splice(0));
  }

  async function slotOf(input: ImageCacheInput): Promise<ImageCacheSlot> {
    const opening = openImageCache(input);
    if (opening === undefined) throw new Error('nothing is kept');
    return await opening;
  }

  async function kept(input: ImageCacheInput, image: KeptImage = IMAGE): Promise<void> {
    const slot = await slotOf(input);
    if (slot.keep === undefined) throw new Error('not to be kept');
    slot.keep(image);
    await settled();
  }

  async function hitOf(input: ImageCacheInput): Promise<Response | undefined> {
    return (await slotOf(input)).hit;
  }

  function fileOf(input: ImageCacheInput): string {
    return path.join(
      directory,
      `${createHash('sha256').update(imageKeyOf(input)).digest('hex')}.img`,
    );
  }

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-native-images-'));
    pending = [];
    // The server's directory, which the encoder is loaded from: here, this package's.
    vi.spyOn(process, 'cwd').mockReturnValue(PACKAGE_DIR);
    configureImageCache({ directory, maxBytes: 10 * MIB });
  });

  afterEach(async () => {
    configureImageCache(undefined);
    vi.restoreAllMocks();
    vi.useRealTimers();
    await rm(directory, { recursive: true, force: true });
  });

  it('keeps nothing until the server says where, nor where the application allows none', () => {
    configureImageCache(undefined);

    expect(openImageCache(inputOf())).toBeUndefined();

    configureImageCache({ directory, maxBytes: 0 });

    expect(openImageCache(inputOf())).toBeUndefined();
  });

  it('answers an image kept as a fresh one went out, but for being a hit', async () => {
    await expect(hitOf(inputOf())).resolves.toBeUndefined();

    await kept(inputOf());
    const hit = await hitOf(inputOf());
    const fresh = imageResponseHeaders({
      href: PARAMS.href,
      contentType: IMAGE.contentType,
      isStatic: true,
      maxAge: IMAGE.maxAge,
      etag: IMAGE.etag,
      config: IMAGES,
      cache: 'MISS',
    });

    expect(hit?.status).toBe(HTTP_OK);

    for (const [name, value] of fresh) {
      expect(hit?.headers.get(name)).toBe(name === 'x-nextjs-cache' ? 'HIT' : value);
    }

    expect(hit?.headers.get('content-length')).toBe('4');
    expect(new Uint8Array((await hit?.arrayBuffer()) ?? new ArrayBuffer(0))).toStrictEqual(
      IMAGE.bytes,
    );
  });

  it('answers a client that holds it with a 304, and a HEAD with no body', async () => {
    await kept(inputOf());

    const held = await hitOf(inputOf({ request: asked({ 'if-none-match': '"made"' }) }));
    const head = await hitOf(inputOf({ request: asked({}, 'HEAD') }));

    expect(held?.status).toBe(HTTP_NOT_MODIFIED);
    expect(held?.body).toBeNull();
    expect(held?.headers.get('etag')).toBe('"made"');
    expect(head?.status).toBe(HTTP_OK);
    expect(head?.body).toBeNull();
    expect(head?.headers.get('content-length')).toBe('4');
  });

  it('keeps an image under what it is made of and for, and no other', async () => {
    await kept(inputOf());

    const others = [
      inputOf({ params: { ...PARAMS, width: 64 } }),
      inputOf({ params: { ...PARAMS, quality: 90 } }),
      inputOf({ params: { ...PARAMS, mimeType: 'image/avif' } }),
      inputOf({ params: { ...PARAMS, mimeType: '' } }),
      inputOf({ params: { ...PARAMS, href: '/_next/static/media/b.5678.png' } }),
      inputOf({ deploymentId: 'dpl_b' }),
      inputOf({ request: new Request('https://other.example/_next/image?url=a&w=128&q=75') }),
      inputOf({ request: asked({ 'x-forwarded-host': 'forwarded.example' }) }),
      inputOf({ images: { ...IMAGES, minimumCacheTTL: 120 } }),
    ];
    for (const other of others) {
      await expect(hitOf(other)).resolves.toBeUndefined();
    }

    await expect(hitOf(inputOf())).resolves.toBeDefined();
  });

  it('keeps nothing a `sharp` too old for an AVIF passed on for a newer one to answer', async () => {
    const keyBeside = async (version: string): Promise<string> => {
      vi.spyOn(process, 'cwd').mockReturnValue(await projectWithSharp(version));
      vi.resetModules();
      const server = await import('../../src/native/image-cache.ts');
      return server.imageKeyOf(inputOf());
    };

    const older = await keyBeside('0.35.3');
    const newer = await keyBeside('0.35.4');

    expect(newer).toBe(imageKeyOf(inputOf()));
    expect(older).not.toBe(newer);
  });

  it('keeps apart what an encoder set another way makes, and as they were those of one not set', () => {
    const asBefore = imageKeyOf(inputOf());
    configureImageEncoder({ imgOptMozjpeg: false });
    const plain = imageKeyOf(inputOf());
    configureImageEncoder({ imgOptMaxInputPixels: 1000 });
    const bounded = imageKeyOf(inputOf());
    configureImageEncoder({});

    expect(new Set([asBefore, bounded, plain]).size).toBe(3);
    expect(imageKeyOf(inputOf())).toBe(asBefore);
    expect(asBefore).toContain('/transform:');
  });

  it('answers the same site on another port, as a server started again on one does', async () => {
    await kept(inputOf({ request: atPort(3000) }));
    const restarted = inputOf({ request: atPort(3001) });

    await expect(hitOf(restarted)).resolves.toBeDefined();
    await expect(hitOf(inputOf())).resolves.toBeDefined();
  });

  it('shares an image of the internet across deployments, but not one of the application', async () => {
    const remote = { ...PARAMS, href: 'https://images.example/a.png', isAbsolute: true };
    await kept(inputOf({ params: remote }));
    await kept(inputOf());

    await expect(hitOf(inputOf({ params: remote, deploymentId: 'dpl_b' }))).resolves.toBeDefined();
    await expect(hitOf(inputOf({ deploymentId: 'dpl_b' }))).resolves.toBeUndefined();
  });

  it('lets an image go once its lifetime has run out', async () => {
    const now = Date.now();
    await kept(inputOf());
    vi.spyOn(Date, 'now').mockReturnValue(now + (IMAGE.maxAge + 1) * MS_PER_SECOND);

    const file = fileOf(inputOf());

    await expect(hitOf(inputOf())).resolves.toBeUndefined();
    await expect(stat(file)).rejects.toThrow('ENOENT');
  });

  it('answers an image past its lifetime from its source where it cannot be let go', async () => {
    const now = Date.now();
    await kept(inputOf());
    vi.spyOn(Date, 'now').mockReturnValue(now + (IMAGE.maxAge + 1) * MS_PER_SECOND);
    const refused = Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' });
    vi.mocked(rm).mockRejectedValueOnce(refused);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Said, as the test reads.
    });

    await expect(hitOf(inputOf())).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('image cache entry could not be let go'),
    );
  });

  it('counts nothing a write let go while the directory was looked over (greptile)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
    const image = { ...IMAGE, bytes: new Uint8Array(700) };
    const first = inputOf({ params: { ...PARAMS, href: '/first.png' } });
    const second = inputOf({ params: { ...PARAMS, href: '/second.png' } });
    const third = inputOf({ params: { ...PARAMS, href: '/third.png' } });
    // Two images and their headers fit; three do not.
    configureImageCache({ directory, maxBytes: 2400 });
    await kept(first, image);
    await kept(second, image);
    const firstName = path.basename(fileOf(first));
    const secondName = path.basename(fileOf(second));
    // The hour's look lists the first image before the second, and is held on the second's size
    // once it has found the first: as a slow disk would hold it.
    const held = Promise.withResolvers<undefined>();
    const actual = await vi.importActual<typeof Fs>('node:fs/promises');
    vi.mocked(readdir).mockImplementationOnce((() =>
      Promise.resolve([firstName, secondName])) as unknown as typeof actual.readdir);
    vi.mocked(stat).mockImplementation((async (file: string) => {
      if (file.endsWith(secondName)) await held.promise;
      return await actual.stat(file);
    }) as unknown as typeof actual.stat);

    vi.advanceTimersByTime(60 * 60 * MS_PER_SECOND);
    await vi.waitFor(() => {
      expect(vi.mocked(stat)).toHaveBeenCalledWith(path.join(directory, secondName));
    });
    // A third image kept meanwhile, which lets the one used longest ago, the first, go.
    const slot = await slotOf(third);
    slot.keep?.(image);
    // What of the write runs before its turn has run: its file in place, and, out of turn, more.
    await sleep(100);
    held.resolve(undefined);
    await settled();
    await sleep(100);

    await expect(hitOf(second)).resolves.toBeDefined();
    await expect(hitOf(third)).resolves.toBeDefined();
    await expect(hitOf(first)).resolves.toBeUndefined();
  });

  it('keeps nothing a middleware had a say on, but answers what was kept', async () => {
    const after = inputOf({ middlewareRan: true });

    await expect(slotOf(after)).resolves.toStrictEqual({ hit: undefined, keep: undefined });

    await kept(inputOf());

    await expect(hitOf(after)).resolves.toBeDefined();
  });

  it('keeps nothing larger than the edge keeps, nor anything with no lifetime', async () => {
    const large = { ...IMAGE, bytes: new Uint8Array(8 * MIB + 1) };
    await kept(inputOf(), large);

    await expect(hitOf(inputOf())).resolves.toBeUndefined();

    await kept(inputOf(), { ...IMAGE, maxAge: 0 });

    await expect(hitOf(inputOf())).resolves.toBeUndefined();
  });

  it.each([MIB, 2 * MIB])(
    'skips an entry that cannot fit including its header (%i bytes)',
    async (size) => {
      configureImageCache({ directory, maxBytes: MIB });
      const small = { ...IMAGE, bytes: new Uint8Array(MIB / 4) };
      const first = inputOf({ params: { ...PARAMS, href: '/first.png' } });
      const second = inputOf({ params: { ...PARAMS, href: '/second.png' } });
      const big = inputOf();
      await kept(first, small);
      await kept(second, small);
      vi.mocked(rename).mockClear();
      await kept(big, { ...IMAGE, bytes: new Uint8Array(size) });

      expect(rename).not.toHaveBeenCalled();
      await expect(hitOf(big)).resolves.toBeUndefined();
      await expect(hitOf(first)).resolves.toBeDefined();
      await expect(hitOf(second)).resolves.toBeDefined();
    },
  );

  it('shares concurrent disk work and answers each request separately', async () => {
    const input = inputOf();
    vi.mocked(readFile).mockClear();
    vi.mocked(rename).mockClear();
    const slots = await Promise.all(Array.from({ length: 16 }, () => slotOf(input)));

    expect(readFile).toHaveBeenCalledTimes(1);

    for (const slot of slots) slot.keep?.({ ...IMAGE, bytes: new Uint8Array(IMAGE.bytes) });
    await settled();

    expect(rename).toHaveBeenCalledTimes(1);

    const forHead = inputOf({ request: asked({}, 'HEAD') });
    const conditional = inputOf({ request: asked({ 'if-none-match': IMAGE.etag }) });
    const [get, head, fresh] = await Promise.all([
      hitOf(input),
      hitOf(forHead),
      hitOf(conditional),
    ]);

    expect(readFile).toHaveBeenCalledTimes(2);
    await expect(get?.bytes()).resolves.toStrictEqual(IMAGE.bytes);
    expect(head?.body).toBeNull();
    expect(fresh?.status).toBe(HTTP_NOT_MODIFIED);
  });

  it('does not discard a changed image while the old one is being written', async () => {
    const slot = await slotOf(inputOf());
    vi.mocked(rename).mockClear();
    slot.keep?.(IMAGE);
    slot.keep?.({ ...IMAGE, bytes: new Uint8Array([4]) });
    await settled();

    expect(rename).toHaveBeenCalledTimes(2);

    const hit = await hitOf(inputOf());

    await expect(hit?.bytes()).resolves.toStrictEqual(new Uint8Array([4]));
  });

  it('lets the images used longest ago go once more is kept than is allowed', async () => {
    const image = { ...IMAGE, bytes: new Uint8Array(700) };
    const first = inputOf({ params: { ...PARAMS, href: '/first.png' } });
    const second = inputOf({ params: { ...PARAMS, href: '/second.png' } });
    const third = inputOf({ params: { ...PARAMS, href: '/third.png' } });
    // Two images and their headers fit; three do not.
    configureImageCache({ directory, maxBytes: 2400 });

    await kept(first, image);
    await kept(second, image);

    // Read since, so the second is the one used longest ago.
    await expect(hitOf(first)).resolves.toBeDefined();

    await kept(third, image);

    await expect(hitOf(first)).resolves.toBeDefined();
    await expect(hitOf(second)).resolves.toBeUndefined();
    await expect(hitOf(third)).resolves.toBeDefined();
  });

  it('looks the directory over again as another server sharing it writes to it (greptile)', async () => {
    const image = { ...IMAGE, bytes: new Uint8Array(700) };
    const allowed = 8000;
    configureImageCache({ directory, maxBytes: allowed });
    const own = [0, 1, 2, 3].map((index) =>
      inputOf({ params: { ...PARAMS, href: `/own-${String(index)}.png` } }),
    );
    await kept(own[0]!, image);
    // Another server sharing the directory: as many entries again as are allowed, of its own.
    const entry = await readFile(fileOf(own[0]!));
    for (let index = 0; index < 12; index += 1) {
      await writeFile(path.join(directory, `other-${String(index)}.img`), entry);
    }

    // This server writes on, past an eighth of what may be kept since it looked.
    for (const input of own.slice(1)) {
      await kept(input, image);
    }

    const names = await readdir(directory);
    const sizes = await Promise.all(
      names.map(async (name) => (await stat(path.join(directory, name))).size),
    );

    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(allowed);
    await expect(hitOf(own[3]!)).resolves.toBeDefined();
  });

  it('counts an image another server wrote again, larger, at its size now (Codex)', async () => {
    const allowed = 2200;
    configureImageCache({ directory, maxBytes: allowed });
    const small = inputOf({ params: { ...PARAMS, href: '/small.png' } });
    const later = inputOf({ params: { ...PARAMS, href: '/later.png' } });
    await kept(small, { ...IMAGE, bytes: new Uint8Array(100) });
    // Another server sharing the directory writes the same image again, larger: the same entry, its
    // header and then 1,300 bytes, written past this server's count.
    const entry = await readFile(fileOf(small));
    const headerEnd = HEADER_LENGTH_BYTES + entry.readUInt32BE(0);
    await writeFile(
      fileOf(small),
      Buffer.concat([entry.subarray(0, headerEnd), Buffer.alloc(1300)]),
    );

    // This server writes on, past an eighth of what may be kept, and looks the directory over.
    await kept(later, { ...IMAGE, bytes: new Uint8Array(900) });

    const names = await readdir(directory);
    const sizes = await Promise.all(
      names.map(async (name) => (await stat(path.join(directory, name))).size),
    );

    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(allowed);
  });

  it('looks the directory over once for the writes that come to the share at once (greptile)', async () => {
    const image = { ...IMAGE, bytes: new Uint8Array(900) };
    const first = inputOf({ params: { ...PARAMS, href: '/first.png' } });
    configureImageCache({ directory, maxBytes: 10 * MIB });
    await kept(first, image);
    const entryBytes = (await stat(fileOf(first))).size;
    // An eighth of what may be kept is one and a half entries: six writes, counted one after another,
    // come to it again and again — each counted while a look is pending sees it reached.
    configureImageCache({ directory, maxBytes: Math.floor(entryBytes * 1.5) * 8 });
    const slots = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((index) =>
        slotOf(inputOf({ params: { ...PARAMS, href: `/at-once-${String(index)}.png` } })),
      ),
    );
    // Each write reaches its rename only after the initial index has finished. Hold the next look
    // explicitly, and finish all six real renames before any write starts counting its image.
    const held = Promise.withResolvers<undefined>();
    const renamed = Promise.withResolvers<undefined>();
    const scanEntered = Promise.withResolvers<undefined>();
    const releaseScan = Promise.withResolvers<undefined>();
    const fs = await vi.importActual<typeof Fs>('node:fs/promises');
    let arrived = 0;
    let completed = 0;
    vi.mocked(rename).mockImplementation(async (from, to) => {
      arrived += 1;
      if (arrived === slots.length) {
        vi.mocked(readdir).mockClear();
        vi.mocked(readdir).mockImplementationOnce((async (file: string) => {
          scanEntered.resolve(undefined);
          await releaseScan.promise;
          return await fs.readdir(file);
        }) as unknown as typeof fs.readdir);
        held.resolve(undefined);
      }
      await held.promise;
      await fs.rename(from, to);
      completed += 1;
      if (completed === slots.length) renamed.resolve(undefined);
      await renamed.promise;
    });
    // Start the server's initial look; the rename gate above waits for it before measuring scans.
    await hitOf(first);
    await settled();

    for (const slot of slots) slot.keep?.(image);
    const written = settled();
    try {
      await scanEntered.promise;

      expect(completed).toBe(slots.length);
    } finally {
      releaseScan.resolve(undefined);
      await written;
      // Back to the file system's own, for what follows.
      vi.mocked(rename).mockReset();
    }

    // The writes past the share reuse the pending look: at most two looks for the six, rather than
    // scheduling a separate look whenever another write reaches the share.
    expect(vi.mocked(readdir).mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('counts an image read after a restart, before anything is written, as used (Codex, greptile)', async () => {
    const image = { ...IMAGE, bytes: new Uint8Array(700) };
    const older = inputOf({ params: { ...PARAMS, href: '/older.png' } });
    const newer = inputOf({ params: { ...PARAMS, href: '/newer.png' } });
    const latest = inputOf({ params: { ...PARAMS, href: '/latest.png' } });
    configureImageCache({ directory, maxBytes: 2400 });
    await kept(older, image);
    await sleep(20);
    await kept(newer, image);

    // A server started again on the same directory: the older image is read before anything is
    // written, then a third is kept, which leaves room for two. The read is dated by the process's
    // clock and the write by the file system's, and on Windows the first can be a tick of some 16 ms
    // behind the second: read at once, the older image can look read before the newer was written.
    configureImageCache({ directory, maxBytes: 2400 });
    await sleep(50);

    await expect(hitOf(older)).resolves.toBeDefined();

    await kept(latest, image);

    await expect(hitOf(older)).resolves.toBeDefined();
    await expect(hitOf(latest)).resolves.toBeDefined();
    await expect(hitOf(newer)).resolves.toBeUndefined();
  });

  it('reads a damaged entry as none', async () => {
    await writeFile(fileOf(inputOf()), new Uint8Array([0, 0, 0, 9, 1, 2]));

    await expect(hitOf(inputOf())).resolves.toBeUndefined();
  });

  it('lets go, as it starts, images past their lifetime and writes a stopped server left', async () => {
    const now = Date.now();
    const old = inputOf({ params: { ...PARAMS, href: '/old.png' } });
    await kept(old, { ...IMAGE, maxAge: 1 });
    const partial = path.join(directory, `${'0'.repeat(64)}.img.1.left.tmp`);
    await writeFile(partial, new Uint8Array([1]));
    const anHourAgo = (now - 2 * 60 * 60 * MS_PER_SECOND) / MS_PER_SECOND;
    await utimes(partial, anHourAgo, anHourAgo);
    vi.spyOn(Date, 'now').mockReturnValue(now + 2 * MS_PER_SECOND);

    // Another server, starting on the same directory, looks it over before it keeps anything.
    configureImageCache({ directory, maxBytes: 10 * MIB });
    await kept(inputOf());

    const left = path.basename(fileOf(inputOf()));

    await expect(readdir(directory)).resolves.toStrictEqual([left]);
  });

  describe('as an image is answered', () => {
    let png: Uint8Array;

    beforeEach(async () => {
      type Maker = (options: {
        readonly create: {
          readonly width: number;
          readonly height: number;
          readonly channels: 3;
          readonly background: string;
        };
      }) => { png(): { toBuffer(): Promise<Uint8Array> } };
      const make = loadSharp(PACKAGE_DIR) as unknown as Maker;
      const green = make({
        create: { width: 400, height: 400, channels: 3, background: '#00ff00' },
      });
      png = await green.png().toBuffer();
    });

    function sourceOf(bytes: Uint8Array, headers: HeadersInit): Response {
      return new Response(new Blob([new Uint8Array(bytes)]), { headers });
    }

    it('keeps what the answer made, and answers it again under the same headers', async () => {
      const slot = await slotOf(inputOf());
      const fresh = await sourceResponse({
        source: sourceOf(png, { 'cache-control': 'public, max-age=600', etag: '"source"' }),
        params: PARAMS,
        images: IMAGES,
        internal: true,
        request: asked(),
        keep: slot.keep,
      });
      const made = new Uint8Array(await fresh.arrayBuffer());
      await settled();

      const hit = await hitOf(inputOf());

      expect(hit).toBeDefined();

      for (const name of ['etag', 'cache-control', 'content-type', 'vary', 'content-disposition']) {
        expect(hit?.headers.get(name)).toBe(fresh.headers.get(name));
      }

      expect(fresh.headers.get('x-nextjs-cache')).toBe('MISS');
      expect(hit?.headers.get('x-nextjs-cache')).toBe('HIT');
      expect(new Uint8Array((await hit?.arrayBuffer()) ?? new ArrayBuffer(0))).toStrictEqual(made);
    });

    it('tags a source kept as it is by its bytes, where it carries no tag of its own', async () => {
      const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const params = { ...PARAMS, href: '/a.svg', isStatic: false };
      const images = { ...IMAGES, dangerouslyAllowSVG: true };
      const slot = await slotOf(inputOf({ params, images }));

      const fresh = await sourceResponse({
        source: sourceOf(svg, { 'cache-control': 'public, max-age=600' }),
        params,
        images,
        internal: true,
        request: asked(),
        keep: slot.keep,
      });
      await fresh.body?.cancel();
      await settled();
      const hit = await hitOf(inputOf({ params, images }));

      expect(fresh.headers.get('etag')).toMatch(/^"[\da-f]{64}"$/u);
      expect(hit?.headers.get('etag')).toBe(fresh.headers.get('etag'));
    });

    it('keeps a source standing in for a transformation that failed for that lifetime alone', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
        // The failure is said; the test reads what was kept.
      });
      const broken = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
      const slot = await slotOf(inputOf());

      const fresh = await sourceResponse({
        source: sourceOf(broken, { 'cache-control': 'public, max-age=31536000, immutable' }),
        params: PARAMS,
        images: IMAGES,
        internal: true,
        request: asked(),
        keep: slot.keep,
      });
      await fresh.body?.cancel();
      await settled();
      const hit = await hitOf(inputOf());

      expect(fresh.headers.get('cache-control')).toBe('public, max-age=60, must-revalidate');
      expect(hit?.headers.get('cache-control')).toBe(fresh.headers.get('cache-control'));
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('image transformation failed'),
      );
    });
  });
});
