import { describe, expect, it } from 'vitest';

import { answerRequest, type StaticEnv } from '../../src/deploy/workers/static-site.ts';
import { HIDDEN_FILES, type StaticTable } from '../../src/deploy/workers/static-table.ts';

/**
 * A request for a part of a file, over assets that answer with parts. The asset serving this
 * repository can run answers every request with the whole file (`workers/static-site.test.ts`), so
 * what the Worker does with a part is asked of assets made here.
 */

const BYTES = 'the bytes of a file';
const FILE = 'aa';
const PAGE = 'bb';
const table: StaticTable = {
  answers: [
    { status: 200, headers: { 'content-type': 'audio/mpeg', 'cache-control': 'public' } },
    { status: 200, headers: { 'content-type': 'text/html', 'cache-control': 'private' } },
    { status: 404, headers: { 'content-type': 'text/html', 'cache-control': 'private' } },
  ],
  files: { '/a%20song.mp3': [0, FILE] },
  pages: { '/about': { document: [1, PAGE], payload: [1, PAGE], segments: {} } },
  notFound: [2, PAGE],
};

/** The first four bytes of any file, where a range is asked for; the whole of it where none is. */
function assets(asked: Request[], first?: () => Response): StaticEnv {
  const fetch: StaticEnv['ASSETS']['fetch'] = (input, init) => {
    const request = new Request(input, init);
    asked.push(request);
    const headers = { etag: '"e"', 'accept-ranges': 'bytes', 'x-served-by': 'assets' };
    if (!request.headers.has('range')) {
      return Promise.resolve(new Response(BYTES, { headers }));
    }
    const range = `bytes 0-3/${String(BYTES.length)}`;
    const part = { status: 206, headers: { ...headers, 'content-range': range } };
    return Promise.resolve(first?.() ?? new Response(BYTES.slice(0, 4), part));
  };
  return { ASSETS: { fetch } };
}

/** A request for the first four bytes of what is at a path. */
function askPart(target: string): Request {
  const headers = { range: 'bytes=0-3', 'if-range': '"e"' };
  return new Request(`https://shop-static.example${target}`, { headers });
}

describe('a part of a file', () => {
  it('is answered as one, with the headers of the file', async () => {
    const asked: Request[] = [];
    const response = await answerRequest(table, askPart('/a%20song.mp3'), assets(asked));

    expect(response.status).toBe(206);
    expect(Object.fromEntries(response.headers)).toStrictEqual({
      'accept-ranges': 'bytes',
      'cache-control': 'public',
      'content-range': 'bytes 0-3/19',
      'content-type': 'audio/mpeg',
      etag: '"e"',
    });
    await expect(response.text()).resolves.toBe('the ');
    expect(
      asked.map((request) => [new URL(request.url).pathname, ...request.headers]),
    ).toStrictEqual([[`${HIDDEN_FILES}${FILE}`, ['if-range', '"e"'], ['range', 'bytes=0-3']]]);
  });

  it('is refused as Cloudflare refuses one the file has not', async () => {
    const headers = { 'content-range': 'bytes */19' };
    const refused = (): Response => new Response(null, { status: 416, headers });
    const response = await answerRequest(table, askPart('/a%20song.mp3'), assets([], refused));

    expect(response.status).toBe(416);
    expect(response.headers.get('content-range')).toBe('bytes */19');
  });

  it('is asked of no page, which Next.js answers whole', async () => {
    const asked: Request[] = [];
    const env = assets(asked);
    const page = await answerRequest(table, askPart('/about'), env);
    const missing = await answerRequest(table, askPart('/missing'), env);

    expect([page.status, missing.status]).toStrictEqual([200, 404]);
    await expect(page.text()).resolves.toBe(BYTES);
    expect(asked.map((request) => request.headers.has('range'))).toStrictEqual([false, false]);
  });
});
