import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { sha256HexOfText } from '@stayingupwind/core/artifact';
import { describe, expect, it } from 'vitest';

import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import {
  deleteStaticSite,
  staticSiteVersion,
  tableModule,
  uploadStaticFiles,
} from '../../src/deploy/cloudflare/static-assets.ts';
import { COMPATIBILITY_DATE } from '../../src/deploy/uploads.ts';
import type { StaticTable } from '../../src/deploy/workers/static-table.ts';
import { moduleText } from './workers/static-site.ts';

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

  it('are asked about again where Cloudflare gave no answer', async () => {
    let asked = 0;
    const client = createCloudflareClient({
      apiToken: 'account',
      sleep: () => Promise.resolve(),
      fetch: () => {
        asked += 1;
        return Promise.resolve(
          asked === 1 ? new Response('', { status: 502 }) : reply({ jwt: 'session', buckets: [] }),
        );
      },
    });
    const file = { pathname: '/a', file: '', bytes: 1, hash: 'a', sha256: '', contentType: '' };

    await expect(
      uploadStaticFiles({ scope: { accountId: 'test', client }, name: 'site', files: [file] }),
    ).resolves.toBe('session');
    expect(asked).toBe(2);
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

/** What becomes of a delete Cloudflare answers with a 404 of this code. */
function deleted(code: number): Promise<void> {
  const answer = { success: false, errors: [{ code, message: 'not found' }] };
  const client = createCloudflareClient({
    apiToken: 'account',
    fetch: () => Promise.resolve(Response.json(answer, { status: 404 })),
  });
  return deleteStaticSite({ accountId: 'test', client }, 'worker-1');
}

describe('the end of a static site', () => {
  it('is there already where Cloudflare has no such Worker, and nowhere else', async () => {
    await expect(deleted(10_007)).resolves.toBeUndefined();
    await expect(deleted(7003)).rejects.toThrow(/7003|not found/u);
  });
});

describe('the version that publishes a static site', () => {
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

  it('is the Worker, its table and its files, with the settings of every other Worker', () => {
    const headers = '/_next/static/*\n  Cache-Control: immutable\n';
    // Two bytes a letter, and three: what a module says is UTF-8 before it is base64.
    const script = 'export default { é: "写真" };';
    const version = staticSiteVersion({ script, table, headers, completion: 'completion' });
    const { modules, ...settings } = version;

    expect(settings).toStrictEqual({
      annotations: { 'workers/message': 'upwind deploy --static-assets' },
      main_module: 'index.mjs',
      compatibility_date: COMPATIBILITY_DATE,
      bindings: [{ name: 'ASSETS', type: 'assets' }],
      assets: {
        jwt: 'completion',
        config: {
          html_handling: 'none',
          not_found_handling: 'none',
          run_worker_first: ['/__upwind_static/*'],
        },
      },
    });
    expect(modules.map((module) => [module.name, module.content_type])).toStrictEqual([
      ['index.mjs', 'application/javascript+module'],
      ['static-table.mjs', 'application/javascript+module'],
      ['_headers', 'text/plain'],
    ]);
    expect(moduleText(version, 'index.mjs')).toBe(script);
    expect(moduleText(version, 'static-table.mjs')).toBe(tableModule(table));
    expect(moduleText(version, '_headers')).toBe(headers);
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
