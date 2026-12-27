import { once } from 'node:events';
import { createServer, get, type Server } from 'node:http';
import { connect } from 'node:net';
import { setImmediate as tick, setTimeout as sleep } from 'node:timers/promises';

import { MIDDLEWARE_DONE_HEADER, RESUME_PRERENDER_HEADER } from '@stayingupwind/core/paas';
import { describe, expect, it } from 'vitest';

import { nativeOrigin, nativeRequest, writeNativeResponse } from '../src/native/http.ts';

/** Long enough for a body that is to fail to have failed. */
const FAILS_WITHIN_MS = 50;

async function listening(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no listener');
  return `http://127.0.0.1:${String(address.port)}`;
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) resolve();
      else reject(error);
    });
  });
}

/**
 * Write the answer `made` to a client that left before it was ready: the exceptions nobody caught
 * meanwhile.
 */
async function writtenLate(
  made: () => Response | Promise<Response>,
  compress: boolean,
): Promise<readonly unknown[]> {
  const asked = Promise.withResolvers<undefined>();
  const written = Promise.withResolvers<undefined>();
  const server = createServer((req, res) => {
    const answer = async (): Promise<void> => {
      const closed = once(res, 'close');
      asked.resolve(undefined);
      await closed;
      await writeNativeResponse(req, res, await made(), { compress });
      written.resolve(undefined);
    };
    void answer().catch((error: unknown) => {
      written.reject(error);
    });
  });
  const uncaught: unknown[] = [];
  const note = (error: unknown): void => {
    uncaught.push(error);
  };
  const url = await listening(server);
  process.on('uncaughtException', note);
  try {
    const client = get(url, { headers: { 'accept-encoding': 'gzip' } });
    client.once('error', () => {
      // The connection closed below.
    });
    await asked.promise;
    client.destroy();
    await written.promise;
    await sleep(FAILS_WITHIN_MS);
    return uncaught;
  } finally {
    process.off('uncaughtException', note);
    await close(server);
  }
}

describe('native public boundary', () => {
  it('strips control and untrusted forwarding headers while preserving the public URL', async () => {
    const server = createServer((req, res) => {
      const request = nativeRequest(req, res, nativeOrigin('https://public.example'));
      res.end(JSON.stringify({ url: request.url, headers: Object.fromEntries(request.headers) }));
    });
    const url = await listening(server);
    try {
      const result = await new Promise<{ url: string; headers: Record<string, string> }>(
        (resolve, reject) => {
          const client = get(
            `${url}//other.example/path`,
            {
              headers: {
                [MIDDLEWARE_DONE_HEADER]: '1',
                [RESUME_PRERENDER_HEADER]: 'secret',
                'x-forwarded-host': 'attacker.example',
                'x-forwarded-proto': 'https',
                forwarded: 'host=attacker.example',
                connection: 'x-private',
                'x-private': 'discard',
                cookie: 'session=actual',
                'x-middleware-set-cookie': 'session=spoofed',
                'x-middleware-override-headers': 'cookie',
                'x-middleware-request-cookie': 'session=spoofed-again',
                'x-middleware-prefetch': '1',
                'x-nextjs-data': '1',
                'x-invoke-path': '/private',
                rsc: '1',
                'next-action': 'public-action',
              },
            },
            (response) => {
              const chunks: Buffer[] = [];
              response.on('data', (chunk: Buffer) => {
                chunks.push(chunk);
              });
              response.once('end', () => {
                resolve(
                  JSON.parse(Buffer.concat(chunks).toString()) as {
                    url: string;
                    headers: Record<string, string>;
                  },
                );
              });
              response.once('error', reject);
            },
          );
          client.once('error', reject);
        },
      );

      expect(result.url).toBe('https://public.example//other.example/path');
      expect(result.headers).toStrictEqual({
        host: 'public.example',
        'x-forwarded-host': 'public.example',
        'x-forwarded-proto': 'https',
        cookie: 'session=actual',
        'x-middleware-prefetch': '1',
        rsc: '1',
        'next-action': 'public-action',
      });
    } finally {
      await close(server);
    }
  });

  /** HTTP/1.0 allows a request without a `Host`, which many a load balancer's health check is. */
  it.each([
    ['HTTP/1.0 request without one', 'GET /health HTTP/1.0'],
    ['request with an empty one', 'GET /health HTTP/1.1\r\nConnection: close\r\nHost:'],
  ])('takes a %s for its own address, as next start does', async (_which, head) => {
    const server = createServer((req, res) => {
      const { url, headers } = nativeRequest(req, res);
      res.end(`${url} ${String(headers.get('host'))} ${String(headers.get('x-forwarded-host'))}`);
    });
    const { port } = new URL(await listening(server));
    try {
      const client = connect(Number(port), '127.0.0.1');
      client.write(`${head}\r\n\r\n`);
      const answer = Buffer.concat(await client.toArray()).toString();

      expect(answer).toContain(
        `http://localhost:${port}/health localhost:${port} localhost:${port}`,
      );
    } finally {
      await close(server);
    }
  });

  describe('the address it gives the application of a visitor', () => {
    const LOOPBACK = '127.0.0.1';

    /** What the application reads under each name, of a request `headers` were sent with. */
    async function addressRead(
      headers: Record<string, string>,
      given: { origin?: string; knownVisitor?: string } = {},
    ): Promise<(string | null)[]> {
      const origin = given.origin === undefined ? undefined : nativeOrigin(given.origin);
      const server = createServer((req, res) => {
        const request = nativeRequest(req, res, origin, given.knownVisitor);
        const names = ['x-forwarded-for', 'cf-connecting-ip', 'x-real-ip'];
        res.end(JSON.stringify(names.map((name) => request.headers.get(name))));
      });
      try {
        const response = await fetch(await listening(server), { headers });
        return (await response.json()) as (string | null)[];
      } finally {
        await close(server);
      }
    }

    it.each([{ origin: undefined }, { origin: 'http://public.example' }])(
      'is where the connection came from (public origin: $origin)',
      async ({ origin }) => {
        await expect(
          addressRead({}, origin === undefined ? {} : { origin }),
        ).resolves.toStrictEqual([LOOPBACK, null, null]);
      },
    );

    /** The connection is a proxy's: its address is no visitor's, nor is what a client can write. */
    it.each([
      'forwarded',
      'via',
      'x-forwarded-for',
      'x-forwarded-host',
      'x-forwarded-proto',
      'x-real-ip',
      'cf-connecting-ip',
    ])('is none where the request came with %s', async (name) => {
      await expect(addressRead({ [name]: '203.0.113.7' })).resolves.toStrictEqual([
        null,
        null,
        null,
      ]);
    });

    it('is none where the public origin is one only a proxy can serve', async () => {
      await expect(addressRead({}, { origin: 'https://public.example' })).resolves.toStrictEqual([
        null,
        null,
        null,
      ]);
    });

    it('is the one the server knows, on a request it makes of itself for a visitor', async () => {
      const headers = { 'x-forwarded-for': '203.0.113.7', 'x-forwarded-host': 'tenant.example' };

      await expect(addressRead(headers, { knownVisitor: '203.0.113.7' })).resolves.toStrictEqual([
        '203.0.113.7',
        null,
        null,
      ]);
    });

    it('is an IPv4 address as such where the server listens on IPv6 as well', async () => {
      const server = createServer((req, res) => {
        Object.defineProperty(req.socket, 'remoteAddress', { value: `::ffff:${LOOPBACK}` });
        res.end(nativeRequest(req, res).headers.get('x-forwarded-for'));
      });
      try {
        const response = await fetch(await listening(server));

        await expect(response.text()).resolves.toBe(LOOPBACK);
      } finally {
        await close(server);
      }
    });

    /** The way a proxy tells an application who asks: nothing of another name is taken off. */
    it('leaves alone what a proxy writes under a name of its own', async () => {
      const server = createServer((req, res) => {
        res.end(nativeRequest(req, res).headers.get('x-client-ip'));
      });
      try {
        const response = await fetch(await listening(server), {
          headers: { 'x-client-ip': '203.0.113.7' },
        });

        await expect(response.text()).resolves.toBe('203.0.113.7');
      } finally {
        await close(server);
      }
    });
  });

  /**
   * Next.js forwards a Server Action to the handler that holds it by fetching the public origin
   * (`createForwardedActionResponse`), so the forwarded request comes in here like any other, and
   * its mark must reach the handler.
   */
  it('hands on the mark of a Server Action Next.js forwards, and no internal header', async () => {
    const server = createServer((req, res) => {
      const request = nativeRequest(req, res, nativeOrigin('https://public.example'));
      res.end(JSON.stringify(Object.fromEntries(request.headers)));
    });
    const url = await listening(server);
    try {
      const response = await fetch(new URL('/delayed-action/node', url), {
        method: 'POST',
        headers: {
          'next-action': '7f00',
          'x-action-forwarded': '1',
          'x-matched-path': '/forged',
          'x-now-route-matches': 'forged',
          'x-invocation-id': 'forged',
          'x-next-revalidated-tags': 'forged',
        },
        body: '[]',
      });
      const headers = (await response.json()) as Record<string, string>;

      expect({
        action: headers['next-action'],
        forwarded: headers['x-action-forwarded'],
        // Of the `x-` headers sent, only the mark is left; the server writes its own `x-forwarded-*`.
        sent: Object.keys(headers).filter(
          (name) => name.startsWith('x-') && !name.startsWith('x-forwarded-'),
        ),
      }).toStrictEqual({ action: '7f00', forwarded: '1', sent: ['x-action-forwarded'] });
    } finally {
      await close(server);
    }
  });

  /** Only Next.js's two on-demand revalidation headers are taken off of the `x-prerender-` ones. */
  it('hands on an application header that only begins as a revalidation header does', async () => {
    const server = createServer((req, res) => {
      const request = nativeRequest(req, res, nativeOrigin('https://public.example'));
      res.end(JSON.stringify(Object.fromEntries(request.headers)));
    });
    const url = await listening(server);
    try {
      const response = await fetch(new URL('/partial', url), {
        headers: {
          'x-prerender-methods-value': 'read',
          'x-prerender-revalidate': 'forged',
          'x-prerender-revalidate-if-generated': '1',
        },
      });
      const headers = (await response.json()) as Record<string, string>;

      expect(Object.keys(headers).filter((name) => name.startsWith('x-prerender-'))).toStrictEqual([
        'x-prerender-methods-value',
      ]);
      expect(headers['x-prerender-methods-value']).toBe('read');
    } finally {
      await close(server);
    }
  });

  it('streams the first chunk before deferred work is released and keeps duplicate cookies', async () => {
    const deferred = Promise.withResolvers<undefined>();
    const server = createServer((req, res) => {
      const headers = new Headers({
        'content-type': 'text/plain',
        'x-arkor-invalidated-tags': 'private-tag',
        'x-arkor-windowed-tags': 'private-stale-tag',
        'x-arkor-windowed-revision': '7',
        'x-next-cache-tags': 'private-cache-tag',
        'cdn-cache-control': 'public, max-age=60',
      });
      headers.append('set-cookie', 'first=1');
      headers.append('set-cookie', 'second=2');
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('shell'));
          // The response is deliberately held after the initial shell.
          const finish = async (): Promise<void> => {
            await deferred.promise;
            controller.enqueue(new TextEncoder().encode('dynamic'));
            controller.close();
          };
          void finish().catch((error: unknown) => {
            controller.error(error);
          });
        },
      });
      void writeNativeResponse(req, res, new Response(body, { headers })).catch(
        (error: unknown) => {
          res.destroy(error instanceof Error ? error : undefined);
        },
      );
    });
    const url = await listening(server);
    try {
      const response = await fetch(url);

      expect(response.headers.getSetCookie()).toStrictEqual(['first=1', 'second=2']);
      // Nor what the Function said it invalidated, at once or with a window: no edge reads it here.
      expect(
        ['x-arkor-invalidated-tags', 'x-arkor-windowed-tags', 'x-arkor-windowed-revision'].filter(
          (name) => response.headers.has(name),
        ),
      ).toStrictEqual([]);
      expect(response.headers.has('x-next-cache-tags')).toBe(false);
      expect(response.headers.get('cdn-cache-control')).toBe('public, max-age=60');

      const reader = response.body?.getReader();

      expect(new TextDecoder().decode((await reader?.read())?.value)).toBe('shell');

      deferred.resolve(undefined);

      expect(new TextDecoder().decode((await reader?.read())?.value)).toBe('dynamic');
      expect((await reader?.read())?.done).toBe(true);
    } finally {
      deferred.resolve(undefined);
      await close(server);
    }
  });

  it('does not treat a normally completed upload as request cancellation', async () => {
    const server = createServer((req, res) => {
      const request = nativeRequest(req, res);
      const answer = async (): Promise<void> => {
        const body = await request.text();
        await tick();
        await writeNativeResponse(
          req,
          res,
          Response.json({ body, aborted: request.signal.aborted }),
        );
      };
      void answer().catch((error: unknown) => {
        res.destroy(error instanceof Error ? error : undefined);
      });
    });
    const url = await listening(server);
    try {
      const response = await fetch(url, { method: 'POST', body: 'upload' });

      await expect(response.json()).resolves.toStrictEqual({ body: 'upload', aborted: false });
    } finally {
      await close(server);
    }
  });

  it.each([
    ['never settles', () => Promise.withResolvers<undefined>().promise],
    ['is refused', () => Promise.reject(new Error('cannot be cancelled'))],
  ])('answers HEAD where cancelling the body it leaves unsent %s', async (_how, cancel) => {
    const asked: unknown[] = [];
    const failed: unknown[] = [];
    const server = createServer((req, res) => {
      const body = new ReadableStream<Uint8Array>({
        cancel(reason) {
          asked.push(reason);
          return cancel();
        },
      });
      const response = new Response(body, { headers: { 'x-answered': 'yes' } });
      void writeNativeResponse(req, res, response).catch((error: unknown) => {
        failed.push(error);
        res.destroy(error instanceof Error ? error : undefined);
      });
    });
    const url = await listening(server);
    try {
      const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) });

      expect(response.headers.get('x-answered')).toBe('yes');
      await expect(response.text()).resolves.toBe('');
      expect(asked).toHaveLength(1);
      expect(failed).toStrictEqual([]);
    } finally {
      await close(server);
    }
  });

  /** `café` as an Edge route or a `headers()` rule names it, and as the loopback client reads it. */
  it.each([
    ['text', 'café'],
    ['the bytes a handler’s own server sent', Buffer.from('café').toString('latin1')],
  ])('sends a header value that is %s in UTF-8, encoded once', async (_what, value) => {
    const server = createServer((req, res) => {
      const headers = new Headers({ 'content-disposition': `attachment; filename="${value}.txt"` });
      headers.append('set-cookie', `name=${value}`);
      const answer = new Response('body', { headers });
      void writeNativeResponse(req, res, answer, { compress: true }).catch(() => res.destroy());
    });
    const { port } = new URL(await listening(server));
    try {
      const client = connect(Number(port), '127.0.0.1');
      client.write('GET / HTTP/1.1\r\nHost: app.test\r\nConnection: close\r\n\r\n');
      const answer = Buffer.concat(await client.toArray()).toString('utf8');

      expect(answer).toContain('content-disposition: attachment; filename="café.txt"\r\n');
      expect(answer).toContain('set-cookie: name=café\r\n');
      expect(answer).toContain('body');
    } finally {
      await close(server);
    }
  });

  /**
   * `pipeline` refuses a destination already closed before it listens to the body it was to read, and
   * a body that then fails is an `error` nobody hears, which ends the process.
   */
  describe('an answer whose client left before it was ready', () => {
    it.each([false, true])('lets go of its body (compressed: %s)', async (compress) => {
      const reasons: unknown[] = [];
      const made = (): Response => {
        const body = new ReadableStream<Uint8Array>({
          cancel(reason) {
            reasons.push(reason);
          },
        });
        return new Response(body, { headers: { 'content-type': 'text/plain' } });
      };

      await expect(writtenLate(made, compress)).resolves.toStrictEqual([]);
      expect(reasons).toStrictEqual(['client disconnected']);
    });

    // An answer that is another origin's, as an external rewrite's is and a middleware's may be.
    it.each([false, true])(
      'outlives a body that Fetch fails to decode (compressed: %s)',
      async (compress) => {
        const origin = createServer((_req, res) => {
          res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
          res.end('not what the header says');
        });
        const url = await listening(origin);
        try {
          await expect(writtenLate(() => fetch(url), compress)).resolves.toStrictEqual([]);
        } finally {
          await close(origin);
        }
      },
    );
  });

  it('returns the representation bytes without automatic decompression', async () => {
    const bytes = Uint8Array.from([0x1f, 0x8b, 0x08, 0]);
    const server = createServer((req, res) => {
      void writeNativeResponse(
        req,
        res,
        new Response(bytes, { headers: { 'content-encoding': 'gzip', 'content-length': '4' } }),
      ).catch((error: unknown) => {
        res.destroy(error instanceof Error ? error : undefined);
      });
    });
    const url = await listening(server);
    try {
      const received = await new Promise<Buffer>((resolve, reject) => {
        const client = get(url, (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
          });
          response.once('end', () => {
            resolve(Buffer.concat(chunks));
          });
          response.once('error', reject);
        });
        client.once('error', reject);
      });

      expect([...received]).toStrictEqual([...bytes]);
    } finally {
      await close(server);
    }
  });
});
