import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { sha256HexOfText } from '@stayingupwind/core/artifact';
import { describe, expect, it } from 'vitest';

import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { uploadStaticAssets } from '../../src/deploy/cloudflare/static-assets.ts';

const reply = (result: unknown) => Response.json({ success: true, result });
async function attempt(buckets: string[][], finish: boolean, contents = 'hello') {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'upwind-static-upload-'));
  try {
    const file = path.join(dir, 'about.html');
    await writeFile(file, contents);
    const requests: Request[] = [];
    const mocked: typeof fetch = (input, init) => {
      const req = new Request(input, init);
      requests.push(req);
      if (req.url.endsWith('assets-upload-session'))
        return Promise.resolve(reply({ jwt: 'session', buckets }));
      if (req.url.includes('/assets/upload?'))
        return Promise.resolve(reply(finish ? { jwt: 'completion' } : {}));
      return Promise.resolve(reply({}));
    };
    try {
      await uploadStaticAssets({
        scope: {
          accountId: 'test',
          client: createCloudflareClient({ apiToken: 'account', fetch: mocked }),
        },
        name: 'sample-static',
        files: [
          {
            pathname: '/about.html',
            file,
            bytes: 5,
            hash: 'abc123',
            sha256: await sha256HexOfText('hello'),
            contentType: 'text/html',
          },
        ],
        worker: new TextEncoder().encode('export default {}'),
        uploadClient: (apiToken) => createCloudflareClient({ apiToken, fetch: mocked }),
      });
      return { requests, error: undefined };
    } catch (error) {
      return { requests, error };
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('static assets upload', () => {
  it('batches pending assets and publishes with the completion token', async () => {
    const { requests, error } = await attempt([['abc123']], true);

    expect(error).toBeUndefined();
    expect(requests.map((r) => r.method)).toStrictEqual(['POST', 'POST', 'PUT']);
    expect(requests[1]?.headers.get('authorization')).toBe('Bearer session');
    expect(requests[2]?.headers.get('authorization')).toBe('Bearer account');

    const upload = await requests[1]?.formData();
    const published = await requests[2]?.formData();
    const metadata = published?.get('metadata') as File;

    await expect((upload?.get('abc123') as File).text()).resolves.toBe('aGVsbG8=');
    expect(JSON.parse(await metadata.text())).toMatchObject({
      assets: { jwt: 'completion' },
      bindings: [{ name: 'ASSETS', type: 'assets' }],
    });
  });

  it('can attach an asset set Cloudflare already has', async () => {
    const { requests, error } = await attempt([], true);

    expect(error).toBeUndefined();
    expect(requests.map((r) => r.method)).toStrictEqual(['POST', 'PUT']);
  });

  it('does not publish an incomplete asset set', async () => {
    const { requests, error } = await attempt([['abc123']], false);

    expect(error).toStrictEqual(new Error('Cloudflare did not complete the Static Assets upload'));
    expect(requests.map((r) => r.method)).toStrictEqual(['POST', 'POST']);
  });

  it('refuses an unknown asset before uploading', async () => {
    const { requests, error } = await attempt([['unknown']], true);

    expect(error).toStrictEqual(
      new Error('Cloudflare requested an asset that is not in the local package'),
    );
    expect(requests.map((r) => r.method)).toStrictEqual(['POST']);
  });

  it('refuses a changed file even when its length stayed the same', async () => {
    const { requests, error } = await attempt([['abc123']], true, 'other');

    expect(error).toStrictEqual(new Error('Static Assets file changed: /about.html'));
    expect(requests.map((request) => request.method)).toStrictEqual(['POST']);
  });
});
