import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { sha256HexOfText } from '@stayingupwind/core/artifact';
import { describe, expect, it } from 'vitest';

import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import {
  staticSiteForm,
  tableModule,
  uploadStaticFiles,
} from '../../src/deploy/cloudflare/static-assets.ts';
import { COMPATIBILITY_DATE } from '../../src/deploy/uploads.ts';
import type { StaticTable } from '../../src/deploy/workers/static-table.ts';
import { metadataOf, textPart } from './workers/static-site.ts';

const reply = (result: unknown) => Response.json({ success: true, result });

interface Attempt {
  readonly requests: readonly Request[];
  readonly completion: string | undefined;
  readonly error: unknown;
}

async function attempt(buckets: string[][], finish: boolean, contents = 'hello'): Promise<Attempt> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'upwind-static-upload-'));
  const requests: Request[] = [];
  const mocked: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    if (request.url.endsWith('assets-upload-session')) {
      return Promise.resolve(reply({ jwt: 'session', buckets }));
    }
    return Promise.resolve(reply(finish ? { jwt: 'completion' } : {}));
  };
  try {
    const file = path.join(dir, 'about.html');
    await writeFile(file, contents);
    const completion = await uploadStaticFiles({
      scope: {
        accountId: 'test',
        client: createCloudflareClient({ apiToken: 'account', fetch: mocked }),
      },
      name: 'sample-static',
      files: [
        {
          pathname: '/写真 1.html',
          file,
          bytes: 5,
          hash: 'abc123',
          sha256: await sha256HexOfText('hello'),
          contentType: 'text/html',
        },
      ],
      uploadClient: (apiToken) => createCloudflareClient({ apiToken, fetch: mocked }),
    });
    return { requests, completion, error: undefined };
  } catch (error) {
    return { requests, completion: undefined, error };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('the files of a static site', () => {
  it('are named as they are on disk, and sent where Cloudflare has not got them', async () => {
    const { requests, completion, error } = await attempt([['abc123']], true);

    expect(error).toBeUndefined();
    expect(completion).toBe('completion');
    expect(requests.map((request) => request.method)).toStrictEqual(['POST', 'POST']);
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer account');
    await expect(requests[0]?.json()).resolves.toStrictEqual({
      manifest: { '/写真 1.html': { hash: 'abc123', size: 5 } },
    });
    // The session's own token: it is good for its files alone.
    expect(requests[1]?.headers.get('authorization')).toBe('Bearer session');

    const sent = (await requests[1]?.formData())?.get('abc123') as File;

    expect(sent.type).toBe('text/html');
    await expect(sent.text()).resolves.toBe('aGVsbG8=');
  });

  it('are not sent where Cloudflare has every one', async () => {
    const { requests, completion } = await attempt([], true);

    expect(completion).toBe('session');
    expect(requests).toHaveLength(1);
  });

  it('are no set to publish until Cloudflare says they are', async () => {
    const { error } = await attempt([['abc123']], false);

    expect(error).toStrictEqual(new Error('Cloudflare did not complete the Static Assets upload'));
  });

  it('are none that the build has not', async () => {
    const { requests, error } = await attempt([['unknown']], true);

    expect(error).toStrictEqual(
      new Error('Cloudflare requested an asset that is not in the local package'),
    );
    expect(requests).toHaveLength(1);
  });

  it('are refused where one changed since the build, even at the same length', async () => {
    const { requests, error } = await attempt([['abc123']], true, 'other');

    expect(error).toStrictEqual(new Error('Static Assets file changed: /写真 1.html'));
    expect(requests).toHaveLength(1);
  });
});

describe('the upload that publishes a static site', () => {
  const table: StaticTable = {
    answers: [{ status: 200, headers: { 'content-type': 'text/html' } }],
    files: {},
    // A name an object of its own has, a quote, and a line break a script may not hold.
    pages: {
      '/__proto__': { document: [0, 'a'], payload: [0, 'b'], segments: { '/_tree': [0, 'c'] } },
      '/"\u{2028}': { document: [0, 'd'], payload: [0, 'e'], segments: {} },
    },
    notFound: [0, 'f'],
  };

  /** The upload of a site: the first of its Worker, or a later one. */
  function formOf(first: boolean): FormData {
    return staticSiteForm({
      script: 'export default {};',
      table,
      headers: '/_next/static/*\n  Cache-Control: immutable\n',
      completion: 'completion',
      first,
    });
  }

  it('is the Worker, its table and its files, with the settings of every other Worker', async () => {
    const form = formOf(true);

    await expect(metadataOf(form)).resolves.toStrictEqual({
      main_module: 'index.mjs',
      compatibility_date: COMPATIBILITY_DATE,
      tags: ['upwind-static-assets'],
      bindings: [{ name: 'ASSETS', type: 'assets' }],
      assets: {
        jwt: 'completion',
        config: {
          html_handling: 'none',
          not_found_handling: 'none',
          run_worker_first: ['/__upwind_static/*'],
          _headers: '/_next/static/*\n  Cache-Control: immutable\n',
        },
      },
    });
    await expect(textPart(form, 'index.mjs')).resolves.toBe('export default {};');
    await expect(textPart(form, 'static-table.mjs')).resolves.toBe(tableModule(table));
  });

  it('is tagged where it is the first of the Worker, whose tag every later version leaves', async () => {
    await expect(metadataOf(formOf(true))).resolves.toHaveProperty('tags');
    await expect(metadataOf(formOf(false))).resolves.not.toHaveProperty('tags');
  });

  it('holds a table that reads back as it was written', async () => {
    const source = Buffer.from(tableModule(table)).toString('base64');
    const loaded = (await import(`data:text/javascript;base64,${source}`)) as {
      readonly table: StaticTable;
    };

    expect(JSON.stringify(loaded.table)).toBe(JSON.stringify(table));
    expect(Object.hasOwn(loaded.table.pages, '/__proto__')).toBe(true);
  });
});
