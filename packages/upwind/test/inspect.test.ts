import { once } from 'node:events';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

import { buildRecoveryHtml } from '@stayingupwind/host/splice';
import { BROWSER_NAVIGATION, type ServedStack } from '@stayingupwind/local';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { noteFailedBuild } from '../src/build/failed.ts';
import { answerOf, edgeAccountOf, refusalOfPath } from '../src/inspect/answer.ts';
import { parseInspectRequest } from '../src/inspect/args.ts';
import { runInspect } from '../src/inspect/command.ts';
import { send } from '../src/inspect/send.ts';
import { ownVersion } from '../src/manifest.ts';
import { bundleOf, deployableFunction, projectDir, writeBundle } from './deploy/bundle.ts';
import { projectWith } from './deploy/project.ts';

/**
 * `upwind inspect /path`: what it reads of an answer, what it asks, and what it never does — ask a
 * URL, follow a redirect, or send anything of the person running it.
 */

describe('what an answer says of how it was served', () => {
  it("reads the edge's decision, reason and source from the edge's own header", () => {
    expect(edgeAccountOf('shell;strategy=s1;src=kv;m=abc;policy=p')).toMatchObject({
      decision: 'shell',
      source: 'kv',
      reason: undefined,
    });
    expect(edgeAccountOf('passthrough;reason=dynamic;fn=app')).toMatchObject({
      decision: 'passthrough',
      reason: 'dynamic',
      source: undefined,
    });
  });

  it('says unknown where the edge says nothing, or names what this version does not', () => {
    expect(edgeAccountOf(null)).toMatchObject({ decision: 'unknown', source: undefined });
    expect(edgeAccountOf('something-new;src=x').meaning).toMatch(/^unknown/u);
  });

  it('does not read a prototype property as a known decision', () => {
    for (const decision of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(edgeAccountOf(decision)).toMatchObject({
        decision,
        meaning: 'unknown: a decision this version of upwind does not name',
      });
    }
  });

  it("never takes Next.js's cache HIT for the edge's", () => {
    const answer = answerOf({
      request: 'anonymous GET',
      status: 200,
      headers: new Headers({
        'x-nextjs-cache': 'HIT',
        'x-arkor-edge': 'passthrough;reason=dynamic',
      }),
      bytes: 0,
      document: undefined,
      headersMs: 1,
      totalMs: 2,
    });

    expect({
      next: answer.nextCache,
      edge: answer.edge.decision,
      src: answer.edge.source,
    }).toStrictEqual({ next: 'HIT', edge: 'passthrough', src: undefined });
    expect(
      answerOf({
        request: 'x',
        status: 200,
        headers: new Headers(),
        bytes: 0,
        document: undefined,
        headersMs: 0,
        totalMs: 0,
      }).nextCache,
    ).toBe('unknown');
  });

  it('takes a path of the build alone: no URL, no other host', () => {
    expect(refusalOfPath('/blog?page=2')).toBeUndefined();

    // `/\\example.com/` is another host to a URL parser, as `//example.com/` is.
    expect(new URL(String.raw`/\example.com/probe`, 'http://localhost:3000/').host).toBe(
      'example.com',
    );

    for (const asked of [
      'https://example.com/',
      '//example.com/',
      String.raw`/\example.com/probe`,
      String.raw`/blog\..\x`,
      'blog',
      '/with space',
      '',
    ]) {
      expect(refusalOfPath(asked)).toBeDefined();
    }
  });

  it('is asked with a path and, at most, a directory', () => {
    expect(parseInspectRequest(['/blog', 'site', '--json'])).toMatchObject({
      options: { path: '/blog', json: true },
    });
    expect(() => parseInspectRequest([])).toThrow(/Choose a path to inspect/u);
    expect(() => parseInspectRequest(['/a', 'b', 'c'])).toThrow(/at most one directory/u);
  });
});

/** What a server here was sent: the path asked, and the headers as they came. */
interface Received {
  readonly url: string;
  readonly headers: http.IncomingHttpHeaders;
}

/** The servers a test started, closed once it has ended (`closeServers`). */
const servers: http.Server[] = [];

async function closeServers(): Promise<void> {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }
}

/**
 * A server on this machine that answers as the test says and keeps what it was sent: what a stack
 * is sent, which a stubbed `fetch` never shows — `fetch` replaces some of what it is given on its
 * way out, `sec-fetch-mode` among it.
 */
async function listening(
  answer: http.RequestListener,
): Promise<{ readonly origin: URL; readonly received: Received[] }> {
  const received: Received[] = [];
  const server = http.createServer((request, response) => {
    received.push({ url: request.url ?? '', headers: request.headers });
    answer(request, response);
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { origin: new URL(`http://127.0.0.1:${String(port)}/`), received };
}

/** The headers a request was sent with, but for the two `node:http` puts on every one. */
function sentWith(headers: http.IncomingHttpHeaders): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => name !== 'host' && name !== 'connection'),
  );
}

/** A project with a build, served by a stack that is a server here, answering as the test says. */
async function served(answer: http.RequestListener): Promise<{
  readonly dir: string;
  readonly received: Received[];
  readonly disposed: { count: number };
  readonly start: () => Promise<ServedStack>;
}> {
  const dir = projectDir();
  projectWith({ dir, adapterVersion: await ownVersion() });
  writeBundle(dir, bundleOf(deployableFunction(dir)));
  const { origin, received } = await listening(answer);
  const disposed = { count: 0 };
  const stack = {
    url: origin,
    deploymentId: 'dpl_inspected',
    dispose: () => {
      disposed.count += 1;
      return Promise.resolve();
    },
  } as unknown as ServedStack;
  return { dir, received, disposed, start: () => Promise.resolve(stack) };
}

/** What every page Next.js rendered holds. */
const SCRIPT = '<script src="/_next/static/a.js"></script>';

/** A page a part of which failed, as React marks it. */
function marked(digest: string): string {
  return `<!DOCTYPE html><html>${SCRIPT}<body><!--$!--><template data-dgst="${digest}"></template>${'x'.repeat(1000)}</body></html>\n`;
}

/** A redirect to another page of the same server: one followed would be asked of it. */
const redirected: http.RequestListener = (_request, response) => {
  response.writeHead(307, {
    location: '/sign-in',
    'x-nextjs-cache': 'HIT',
    'x-arkor-edge': 'passthrough;reason=middleware',
  });
  response.end('moved');
};

describe('an inspection', () => {
  let printed: string[];
  let errors: string[];

  beforeEach(() => {
    printed = [];
    errors = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      errors.push(text);
    });
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await closeServers();
  });

  it('asks the path twice of the build here, each with what it names and nothing else, and follows no redirect', async () => {
    vi.stubEnv('COOKIE', 'session=secret');
    const { dir, received, disposed, start } = await served(redirected);

    await expect(
      runInspect({ path: '/account', projectDir: dir, envFiles: [], json: false }, { start }),
    ).resolves.toBe(0);

    expect(received.map(({ url }) => url)).toStrictEqual(['/account', '/account']);
    // Exactly these, as the server got them: nothing of the user's, and nothing `fetch` would have
    // put in — an `accept-language` or an `accept-encoding` the request did not name.
    expect(received.map(({ headers }) => sentWith(headers))).toStrictEqual([
      { accept: '*/*', 'user-agent': 'upwind-inspect/1.0' },
      {
        ...BROWSER_NAVIGATION,
        'sec-fetch-dest': 'document',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-site': 'none',
        'sec-fetch-user': '?1',
      },
    ]);
    // What `fetch` sends as `cors`, whatever it is given — and the edge passes a request on for.
    expect(received[1]?.headers['sec-fetch-mode']).toBe('navigate');

    const said = printed.join('\n');

    expect(
      [
        /your local build dpl_inspected handled \/account/u,
        /anonymous GET: 307/u,
        /A HIT in x-nextjs-cache means Next.js used its cache/u,
        /browser navigation GET: 307/u,
        /Next\.js cache \(x-nextjs-cache\): HIT/u,
        /Upwind edge: passthrough — handed the request to the Function/u,
        /edge reason: middleware/u,
        /edge cache source: unknown/u,
        /location: \/sign-in \(not followed\)/u,
      ].filter((pattern) => !pattern.test(said)),
    ).toStrictEqual([]);
    expect(disposed.count).toBe(1);
  });

  it('reads each answer to its last byte, and says how long that took', async () => {
    // The body begins with the headers and ends this long after them.
    const lateMs = 200;
    const { dir, start } = await served((_request, response) => {
      response.writeHead(200, { 'content-type': 'video/mp4' });
      response.flushHeaders();
      setTimeout(() => {
        response.end(Buffer.alloc(16 * 1024 * 1024));
      }, lateMs);
    });

    await expect(
      runInspect({ path: '/video.mp4', projectDir: dir, envFiles: [], json: false }, { start }),
    ).resolves.toBe(0);

    const times = [
      ...printed.join('\n').matchAll(/time: \d+ ms to the headers, (\d+) ms to the last byte/gu),
    ].map(([, totalMs]) => Number(totalMs));

    expect(times).toHaveLength(2);
    // Each is timed from before it was asked, so to its last byte it took no less than the body's
    // wait — but for a millisecond of rounding, and one of a timer that fires a little early.
    expect(times.filter((totalMs) => totalMs < lateMs - 2)).toStrictEqual([]);
  });

  it('prints what an answer says with its control characters escaped', async () => {
    // OSC 52, which sets a terminal's clipboard, in its 8-bit form: a header can carry that one,
    // where the escape that begins the 7-bit form is refused by Node's parser.
    const { dir, start } = await served((_request, response) => {
      response.writeHead(307, { location: 'https://elsewhere.example/\u{9D}52;c;aGk=\u{9C}' });
      response.end();
    });

    await expect(
      runInspect({ path: '/', projectDir: dir, envFiles: [], json: false }, { start }),
    ).resolves.toBe(0);

    const said = printed.join('\n');

    expect(said).toContain(String.raw`elsewhere.example/\u009d52;c;aGk=\u009c`);
    expect(said).not.toMatch(/[\u{9C}\u{9D}]/u);
  });

  it('says why an answer did not come, and exits 1', async () => {
    const { dir, disposed, start } = await served((request) => {
      request.socket.destroy();
    });

    await expect(
      runInspect({ path: '/', projectDir: dir, envFiles: [], json: false }, { start }),
    ).resolves.toBe(1);
    expect(printed.join('\n')).toMatch(/^anonymous GET: not answered: socket hang up$/mu);
    expect(disposed.count).toBe(1);
  });

  it('calls no answer a success whose page did not work, whatever its status', async () => {
    const page = (body: string): http.RequestListener => {
      return (_request, response) => {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(body);
      };
    };
    const status = (code: number): http.RequestListener => {
      return (_request, response) => {
        response.writeHead(code, { 'content-type': 'text/html' });
        response.end('<html></html>');
      };
    };
    const cases: readonly (readonly [http.RequestListener, number, RegExp])[] = [
      [page('<!DOCTYPE html><html><body></body></html>'), 0, /^anonymous GET: 200$/mu],
      // A fragment a route answers with has no end to miss.
      [page('<p>part</p>'), 0, /^anonymous GET: 200$/mu],
      [
        page(`<!DOCTYPE html><html>${SCRIPT}<body><p>half`),
        1,
        /200, incomplete page — the document does not end/u,
      ],
      // HTML lets a file of `public/` leave its end tags out, and Next.js did not render it.
      [page('<!doctype html><html><title>Help</title><p>Help'), 0, /^anonymous GET: 200$/mu],
      // Longer than a chunk, so that the mark is met wherever a chunk happens to cut it.
      [
        page(`<!DOCTYPE html><html><body>${'x'.repeat(65_530)}${buildRecoveryHtml()}`),
        1,
        /200, incomplete page — the page began from its stored shell/u,
      ],
      [
        (_request, response) => {
          response.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
          response.end(gzipSync(marked('2873')));
        },
        1,
        /200, incomplete page — a part of the page failed/u,
      ],
      [
        (_request, response) => {
          response.writeHead(204, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
          response.end();
        },
        0,
        /^anonymous GET: 204$/mu,
      ],
      [
        (_request, response) => {
          response.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
          response.end();
        },
        1,
        /^anonymous GET: not answered: unexpected end of file$/mu,
      ],
      [
        (_request, response) => {
          response.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
          response.end(gzipSync(marked('2873')).subarray(0, 60));
        },
        1,
        /^anonymous GET: not answered: unexpected end of file$/mu,
      ],
      [page(marked('2873')), 1, /200, incomplete page — a part of the page failed/u],
      [page(marked('BAILOUT_TO_CLIENT_SIDE_RENDERING')), 0, /^anonymous GET: 200$/mu],
      [
        page(`<html>${SCRIPT}<script nonce="n">$RX("B:0","22")</script></html>`),
        1,
        /a part of the page failed/u,
      ],
      // The same text on a page that shows it.
      [page(`<html>${SCRIPT}<pre>$RX("B:0","22")</pre></html>`), 0, /^anonymous GET: 200$/mu],
      [status(500), 1, /500, server error/u],
      [status(404), 0, /404, page not found in this build/u],
      [status(401), 0, /401, access denied. We couldn't see the page without signing in/u],
    ];
    for (const [answer, exit, says] of cases) {
      printed = [];
      const { dir, start } = await served(answer);

      await expect(
        runInspect({ path: '/', projectDir: dir, envFiles: [], json: false }, { start }),
      ).resolves.toBe(exit);
      expect(printed.join('\n')).toMatch(says);
    }
  });

  it('asks nothing of a build a later one failed over', async () => {
    const { dir, received, start } = await served(redirected);
    await noteFailedBuild(dir);

    await expect(
      runInspect({ path: '/', projectDir: dir, envFiles: [], json: false }, { start }),
    ).resolves.toBe(1);
    expect(received).toStrictEqual([]);
    expect(errors.join('\n')).toMatch(/a later `upwind build` failed/u);
  });

  it('refuses a URL before it starts anything', async () => {
    const { dir, received, start } = await served(redirected);
    const starting = vi.fn(start);

    await expect(
      runInspect(
        { path: 'https://example.com/', projectDir: dir, envFiles: [], json: false },
        { start: starting },
      ),
    ).resolves.toBe(1);
    expect(starting).not.toHaveBeenCalled();
    expect(received).toStrictEqual([]);
    expect(errors.join('\n')).toMatch(/Use a local path starting with a single slash/u);
  });
});

describe('a request as `upwind inspect` sends it', () => {
  afterEach(closeServers);

  it('has its headers as `fetch` would: each name once, its values joined', async () => {
    const { origin } = await listening((_request, response) => {
      response.setHeader('server-timing', ['edge;dur=1', 'app;dur=2']);
      response.end();
    });

    const sent = await send(origin, {}, 5000);

    expect(sent.status).toBe(200);
    expect(sent.headers.get('server-timing')).toBe('edge;dur=1, app;dur=2');
  });

  it('reads an answer with as many headers as Cloudflare sends a visitor', async () => {
    const cookies = Array.from({ length: 20 }, (_none, at) => `c${at}=${'v'.repeat(4000)}`);
    const { origin } = await listening((_request, response) => {
      response.setHeader('set-cookie', cookies);
      response.end('signed in');
    });

    const sent = await send(origin, {}, 5000);

    expect(sent.status).toBe(200);
    expect(sent.headers.getSetCookie()).toStrictEqual(cookies);
    expect(sent.bytes).toBe(9);
  });

  it('is let go of at its deadline, whether its answer had begun or not', async () => {
    const closed: Promise<unknown>[] = [];
    const { origin } = await listening((request, response) => {
      closed.push(
        new Promise((resolve) => {
          request.socket.once('close', resolve);
        }),
      );
      if (request.url === '/begun') {
        response.writeHead(200);
        response.write('the first of it');
      }
    });

    for (const path of ['/unanswered', '/begun']) {
      await expect(send(new URL(path, origin), {}, 100)).rejects.toMatchObject({
        name: 'TimeoutError',
        message:
          path === '/begun'
            ? 'timed out after 100 ms reading the response body'
            : 'timed out after 100 ms waiting for response headers',
      });
    }
    // Let go of: the server sees each connection end, rather than held open.
    await Promise.all(closed);

    expect(closed).toHaveLength(2);
  });

  it('fails where the connection closes with no answer, rather than waiting on', async () => {
    // A switch of protocols it did not ask for: `node:http` closes such a connection, and says
    // nothing of it but that it closed.
    const server = net.createServer((socket) => {
      socket.once('data', () => {
        socket.end(
          'HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: upgrade\r\n\r\n',
        );
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const url = new URL(`http://127.0.0.1:${String(port)}/`);

    try {
      // A deadline far past the test's own: only an answer that does not wait for it passes.
      await expect(send(url, {}, 60_000)).rejects.toThrow('the connection closed with no answer');
    } finally {
      server.close();
    }
  });
});
