import type { ImagesConfig } from '@stayingupwind/core/images';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BuildContext } from '../src/collect.ts';
import { imageEncoderField, warnOfImageOptions } from '../src/image-options.ts';

/** What a build makes of the image options `next.config` sets beside those of `images` it carries. */

type Experimental = BuildContext['config']['experimental'];

const IMAGES: ImagesConfig = {
  path: '/_next/image',
  basePath: '',
  sizes: [64],
  formats: ['image/webp'],
  minimumCacheTTL: 60,
  maximumRedirects: 3,
  maximumResponseBody: 50_000_000,
  remotePatterns: [],
  domains: [],
  localPatterns: [],
  dangerouslyAllowSVG: false,
  dangerouslyAllowLocalIP: false,
  contentSecurityPolicy: '',
  contentDispositionType: 'attachment',
};
const TWENTY_MIB = 20_971_520;

/** The configuration as Next.js 16.5.3 completes it, with `set` of the application's own. */
function configOf(set: Partial<Experimental> = {}): BuildContext['config'] {
  const experimental: Partial<Experimental> = {
    imgOptConcurrency: null,
    imgOptMaxInputPixels: 268_402_689,
    imgOptMozjpeg: true,
    imgOptOperationCache: null,
    imgOptSafeMode: { nextImage: false },
    imgOptSequentialRead: null,
    imgOptTimeoutInSeconds: 7,
    ...set,
  };
  return { experimental } as BuildContext['config'];
}

/** What the build says, one message after another. */
function said(...asked: Parameters<typeof warnOfImageOptions>): unknown[] {
  const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  warnOfImageOptions(...asked);
  const messages = warn.mock.calls.map(([message]) => message as unknown);
  warn.mockRestore();
  return messages;
}

describe('the options of the image encoder', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reach the native server where an application sets them, and only those', () => {
    const set = { imgOptConcurrency: 2, imgOptMozjpeg: false, imgOptTimeoutInSeconds: 20 };

    expect(imageEncoderField(configOf(set), IMAGES)).toStrictEqual({ imageEncoder: set });
    expect(imageEncoderField(configOf(), IMAGES)).toStrictEqual({});
    // An application with no optimizer to encode for.
    expect(imageEncoderField(configOf(set), undefined)).toStrictEqual({});
  });

  it('are none of a release that has none of them', () => {
    const older = { experimental: {} } as BuildContext['config'];

    expect(imageEncoderField(older, IMAGES)).toStrictEqual({});
    expect(said(older, IMAGES, 'workers')).toStrictEqual([]);
    expect(said(older, IMAGES, 'node')).toStrictEqual([]);
  });

  it('are said to have no effect on Cloudflare, by name, where an application sets them', () => {
    const set = { imgOptMaxInputPixels: 1000, imgOptTimeoutInSeconds: 20 };

    expect(said(configOf(set), IMAGES, 'workers')).toStrictEqual([
      expect.stringMatching(
        /experimental\.imgOptMaxInputPixels, experimental\.imgOptTimeoutInSeconds for sharp,.* On Cloudflare that has no effect\.$/u,
      ),
    ]);
    expect(said(configOf(), IMAGES, 'workers')).toStrictEqual([]);
    expect(said(configOf(set), undefined, 'workers')).toStrictEqual([]);
    expect(said(configOf(set), IMAGES, 'node')).toStrictEqual([]);
  });

  it('are said not to have the safe mode Next.js has, by the server that would decode by it', () => {
    const safe = configOf({ imgOptSafeMode: { nextImage: true } });

    expect(said(safe, IMAGES, 'node')).toStrictEqual([
      expect.stringMatching(/experimental\.imgOptSafeMode, .* with sharp\.$/u),
    ]);
    expect(said(safe, IMAGES, 'workers')).toStrictEqual([]);
  });
});

/** What the build says where a source may have this many bytes. */
function saidOf(maximumResponseBody: number, target: 'node' | 'workers'): unknown[] {
  return said(configOf(), { ...IMAGES, maximumResponseBody }, target);
}

describe('a source image larger than Cloudflare takes', () => {
  it('is said to be refused there, where an application asks for one', () => {
    expect(saidOf(TWENTY_MIB + 1, 'workers')).toStrictEqual([
      expect.stringMatching(/images\.maximumResponseBody to 20971521\..* at most 20 MiB,/u),
    ]);
    expect(saidOf(TWENTY_MIB, 'workers')).toStrictEqual([]);
    // What Next.js has where none is set asks for nothing.
    expect(saidOf(50_000_000, 'workers')).toStrictEqual([]);
    expect(saidOf(100_000_000, 'node')).toStrictEqual([]);
  });
});
