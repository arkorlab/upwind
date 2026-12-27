import { EDGE_DEBUG_HEADER } from '@stayingupwind/core/request';
import { describe, expect, it } from 'vitest';

import { checkedPaths, failedChecks } from '../../src/preview/checks.ts';

const SITE = new URL('http://localhost:3000/');

/** A site answering each path as the map says, and failing a path it does not name. */
function site(answers: ReadonlyMap<string, () => Response>): typeof fetch {
  return (input) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    const answer = answers.get(pathname);
    return answer === undefined
      ? Promise.reject(new Error('connection refused'))
      : Promise.resolve(answer());
  };
}

describe('the paths a deploy asks, asked of a preview', () => {
  it('pass where each is answered short of a server error', async () => {
    const fetchImpl = site(
      new Map([
        ['/', () => new Response('home')],
        ['/gone', () => new Response('missing', { status: 404 })],
        ['/moved', () => new Response(null, { status: 308, headers: { location: '/' } })],
      ]),
    );

    await expect(
      failedChecks(SITE, ['/', '/gone', '/moved'], { fetchImpl }),
    ).resolves.toStrictEqual([]);
  });

  it('are asked of the site alone, whatever host a path goes on to name', async () => {
    const asked: string[] = [];
    const fetchImpl: typeof fetch = (input) => {
      asked.push(input instanceof Request ? input.url : String(input));
      return Promise.resolve(new Response('home'));
    };
    await failedChecks(SITE, [String.raw`/\other.example/x`, '//other.example/x', '/a?b=c'], {
      fetchImpl,
    });

    expect(asked).toStrictEqual([
      'http://localhost:3000//other.example/x',
      'http://localhost:3000//other.example/x',
      'http://localhost:3000/a?b=c',
    ]);
  });

  it('stop being asked once stopped, failing none for it', async () => {
    const stop = new AbortController();
    const asked: string[] = [];
    // The stop arrives while the first path is asked, which it aborts.
    const fetchImpl: typeof fetch = (input, init) => {
      asked.push(new URL(input instanceof Request ? input.url : String(input)).pathname);
      const { promise, reject } = Promise.withResolvers<Response>();
      init?.signal?.addEventListener('abort', () => {
        reject(new Error('aborted'));
      });
      stop.abort();
      return promise;
    };

    await expect(
      failedChecks(SITE, ['/held', '/after'], { fetchImpl, signal: stop.signal }),
    ).resolves.toStrictEqual([]);
    expect(asked).toStrictEqual(['/held']);
  });

  it('fail on a server error, on no deployment, and where nothing answers', async () => {
    const fetchImpl = site(
      new Map([
        ['/broken', () => new Response('error', { status: 502 })],
        [
          '/empty',
          () => {
            return new Response('none', {
              headers: { [EDGE_DEBUG_HEADER]: 'mode=edge; reason=no-pointer' },
            });
          },
        ],
      ]),
    );

    await expect(
      failedChecks(SITE, ['/broken', '/empty', '/unreached'], { fetchImpl }),
    ).resolves.toStrictEqual([
      '/broken was answered with 502',
      '/empty was answered with no deployment',
      '/unreached was not answered: connection refused',
    ]);
  });

  it('hold a path written with `expect` to its statuses, as a deploy would', async () => {
    const fetchImpl = site(
      new Map([
        ['/account', () => new Response('', { status: 307, headers: { location: '/sign-in' } })],
        ['/api/private', () => new Response('', { status: 401 })],
        ['/checkout', () => new Response('missing', { status: 404 })],
      ]),
    );

    await expect(
      checkedPaths(
        SITE,
        [
          '/checkout',
          { path: '/checkout', expect: [200] },
          { path: '/account', expect: [307] },
          { path: '/api/private', expect: [401] },
        ],
        { fetchImpl },
      ),
    ).resolves.toStrictEqual([
      { path: '/checkout', expect: undefined, status: 404, ok: true, reason: undefined },
      {
        path: '/checkout',
        expect: [200],
        status: 404,
        ok: false,
        reason: '/checkout was answered with 404, and deploy.checks expects 200',
      },
      { path: '/account', expect: [307], status: 307, ok: true, reason: undefined },
      { path: '/api/private', expect: [401], status: 401, ok: true, reason: undefined },
    ]);
  });
});
