import type { Prerender, StaticFile } from '@stayingupwind/core/bundle';
import { assert, describe, expect, it, vi } from 'vitest';

import { afterRouting, staticFileResponse } from '../src/documents.ts';
import { type RoutedInput, staticResponse } from '../src/serve.ts';
import { hasBundleBlob, type Store } from '../src/store.ts';

vi.mock(import('../src/store.ts'), async (original) => {
  const store = await original();
  return { ...store, hasBundleBlob: vi.fn(() => false) };
});

// The prerender is answered as the build wrote it; nothing here reaches the Node bridge.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const PING = '/api/ping';

/** What a build writes for a route handler that answered `204` while it was prerendered. */
const noContent: Prerender = {
  id: PING,
  route: PING,
  pathname: PING,
  parentOutputId: PING,
  groupId: 1,
  initialStatus: 204,
  body: { sha256: 'e'.repeat(64), byteLength: 0, contentType: 'application/octet-stream' },
};

describe('staticResponse', () => {
  /** A `Response` refuses a body under such a status, the empty one the build wrote included. */
  it('answers a status no body goes with, with none', async () => {
    const store = { readBlob: () => new Uint8Array() } as unknown as Store;

    const response = staticResponse(store, noContent, 'application/octet-stream', 204);

    expect(response.status).toBe(204);
    await expect(response.text()).resolves.toBe('');
  });
});

/** A request for the file through a rewrite, with the host's blob reader where there is one. */
function input(method: string, blobs?: (sha256: string) => Promise<Uint8Array | undefined>) {
  const request = new Request('https://fixture.test/docs/_next/static/chunks/a.js', { method });
  return { request, blobs } as unknown as RoutedInput;
}

describe('staticFileResponse', () => {
  /** A file of the build a rewrite may land on, which the Function lists and does not carry. */
  const file: StaticFile = {
    pathname: '/_next/static/chunks/a.js',
    blob: { sha256: 'a'.repeat(64), byteLength: 3, contentType: 'text/javascript; charset=utf-8' },
    immutable: true,
  };
  const store = { tryReadBlob: vi.fn() } as unknown as Store;

  it('answers with the bytes the host keeps, under the caching the file was recorded with', async () => {
    const asked: string[] = [];
    const blobs = (sha256: string) => {
      asked.push(sha256);
      return Promise.resolve(new TextEncoder().encode('abc'));
    };

    const response = await staticFileResponse(input('GET', blobs), store, file, 200);

    expect(response?.status).toBe(200);
    await expect(response?.text()).resolves.toBe('abc');
    expect(response?.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(asked).toStrictEqual([file.blob.sha256]);
  });

  it('answers a HEAD with the headers alone, reading nothing', async () => {
    const blobs = vi.fn<(sha256: string) => Promise<Uint8Array | undefined>>();

    const response = await staticFileResponse(input('HEAD', blobs), store, file, 200);

    expect(response?.status).toBe(200);
    expect(response?.body).toBeNull();
    expect(response?.headers.get('accept-ranges')).toBe('bytes');
    expect(response?.headers.get('content-length')).toBe('3');
    expect(response?.headers.get('etag')).toBe(`"${file.blob.sha256}"`);
    expect(blobs).not.toHaveBeenCalled();
  });

  it('answers HEAD for a shipped file from its metadata without a host', async () => {
    const asked = input('HEAD');
    const local = { tryReadBlob: vi.fn() };
    vi.mocked(hasBundleBlob).mockReturnValueOnce(true);

    const response = await staticFileResponse(asked, local as unknown as Store, file, 200);

    expect(response?.status).toBe(200);
    expect(response?.body).toBeNull();
    expect(response?.headers.get('content-length')).toBe('3');
    expect(vi.mocked(hasBundleBlob)).toHaveBeenCalledExactlyOnceWith(file.blob.sha256);
    expect(local.tryReadBlob).not.toHaveBeenCalled();
  });

  it.each([
    ['if-none-match', `"${file.blob.sha256}"`, 304, null],
    ['if-match', '"old"', 412, null],
    ['range', 'bytes=3-', 416, 'bytes */3'],
  ] as const)(
    'answers %s %s with %i from the manifest alone',
    async (name, value, status, contentRange) => {
      const blobs = vi.fn();
      const asked = input('GET', blobs);
      asked.request.headers.set(name, value);
      const response = await staticFileResponse(asked, store, file, 200);

      expect(response?.status).toBe(status);
      expect(response?.body).toBeNull();
      expect(response?.headers.has('content-length')).toBe(false);
      expect(response?.headers.get('content-range')).toBe(contentRange);
      expect(blobs).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      range: 'bytes=0-1',
      body: 'ab',
      contentRange: 'bytes 0-1/3',
      hosted: 'abc',
      span: { start: 0, end: 1 },
    },
    {
      range: 'bytes=-1',
      body: 'c',
      contentRange: 'bytes 2-2/3',
      hosted: 'c',
      span: { start: 2, end: 2 },
    },
  ] as const)(
    'sends only the requested bytes for a rewrite with $range',
    async ({ range, body, contentRange, hosted, span }) => {
      const blobs = vi.fn(() => Promise.resolve(new TextEncoder().encode(hosted)));
      const asked = {
        ...input('GET', blobs),
        routingHeaders: new Headers({ 'content-length': '3' }),
      };
      asked.request.headers.set('range', range);
      const response = await staticFileResponse(asked, store, file, 200);
      assert.isDefined(response);
      response.headers.set('content-length', '3');
      const sent = afterRouting(asked, response);

      expect(sent.status).toBe(206);
      expect(sent.headers.get('content-range')).toBe(contentRange);
      expect(sent.headers.get('content-length')).toBe(String(body.length));
      await expect(sent.text()).resolves.toBe(body);
      expect(blobs).toHaveBeenCalledExactlyOnceWith(file.blob.sha256, 3, span);
    },
  );

  it('reads the shipped bytes locally, honoring If-Range and non-200 rewrites', async () => {
    const local = {
      tryReadBlob: () => new TextEncoder().encode('abc'),
    } as unknown as Store;
    const blobs = vi.fn();
    const asked = input('GET', blobs);
    asked.request.headers.set('range', 'bytes=1-');
    asked.request.headers.set('if-range', '"old"');
    const whole = await staticFileResponse(asked, local, file, 200);

    expect(whole?.status).toBe(200);
    await expect(whole?.text()).resolves.toBe('abc');

    asked.request.headers.set('if-range', `"${file.blob.sha256}"`);
    const part = await staticFileResponse(asked, local, file, 200);

    expect(part?.status).toBe(206);
    await expect(part?.text()).resolves.toBe('bc');

    const error = await staticFileResponse({ ...asked, rewriteStatus: 404 }, local, file, 200);

    expect(error?.status).toBe(404);
    await expect(error?.text()).resolves.toBe('abc');
    expect(blobs).not.toHaveBeenCalled();
  });

  it('has no answer where neither the Function nor a host has the file', async () => {
    await expect(staticFileResponse(input('GET'), store, file, 200)).resolves.toBeUndefined();
    await expect(staticFileResponse(input('HEAD'), store, file, 200)).resolves.toBeUndefined();
  });
});
