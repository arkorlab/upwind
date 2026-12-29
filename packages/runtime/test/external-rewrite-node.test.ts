import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { brotliCompressSync, gzipSync } from 'node:zlib';

import { MIDDLEWARE_DONE_HEADER } from '@stayingupwind/core/paas';
import { describe, expect, it, vi } from 'vitest';

import { fetchRewrite } from '../src/node-rewrite-fetch.ts';
import { externalRewrite } from '../src/serve.ts';

// This suite uses native Node HTTP/fetch. No Next render or Worker-only bridge is invoked.
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));
vi.mock(import('../src/rewrite-fetch.ts'), () => import('../src/node-rewrite-fetch.ts'));

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (typeof address !== 'object' || address === null)
    throw new Error('The synthetic origin did not listen');
  return address.port;
}

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
    server.closeAllConnections();
  });
}

async function origin(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  response.setHeader('content-type', 'application/json');
  response.setHeader('set-cookie', ['one=1; Path=/', 'two=2; Path=/']);
  response.end(
    JSON.stringify({
      method: request.method,
      url: request.url,
      body: Buffer.concat(chunks).toString(),
      host: request.headers.host,
      platform: request.headers[MIDDLEWARE_DONE_HEADER],
      custom: request.headers['x-custom'],
      visitor: request.headers['x-forwarded-for'],
      // Cloudflare refuses a request that carries it, unless a Worker sent it.
      cloudflare: request.headers['cf-connecting-ip'],
    }),
  );
}

/** An origin that answers with no more than `first`, and never ends: only its client can. */
async function heldOrigin(first?: string): Promise<{
  readonly server: Server;
  readonly target: URL;
  readonly asked: Promise<undefined>;
  readonly left: Promise<undefined>;
}> {
  const asked = Promise.withResolvers<undefined>();
  const left = Promise.withResolvers<undefined>();
  const server = createServer((request, response) => {
    response.once('close', () => {
      left.resolve(undefined);
    });
    request.resume();
    if (first !== undefined) response.write(first);
    asked.resolve(undefined);
  });
  const target = new URL(`http://127.0.0.1:${await listen(server)}/target`);
  return { server, target, asked: asked.promise, left: left.promise };
}

describe('external rewrites over real Node HTTP', () => {
  it.each([
    { method: 'GET', body: undefined, expectedBody: '' },
    { method: 'POST', body: 'streamed request body', expectedBody: 'streamed request body' },
  ])(
    'forwards $method without buffering or losing its streamed body',
    async ({ method, body, expectedBody }) => {
      let calls = 0;
      const server = createServer((request, response) => {
        calls += 1;
        // eslint-disable-next-line unicorn/prefer-await -- node:http owns this response, independently of the caller.
        origin(request, response).catch(() => {
          response.destroy();
        });
      });
      const port = await listen(server);
      try {
        const target = new URL(`http://127.0.0.1:${port}/target?q=1`);
        const request = new Request('https://incoming.example/source', {
          method,
          ...(body !== undefined && { body }),
          headers: {
            host: 'incoming.example',
            [MIDDLEWARE_DONE_HEADER]: '1',
            'x-custom': 'kept',
            'x-forwarded-for': '203.0.113.7',
            'cf-connecting-ip': '203.0.113.7',
          },
        });
        const response = await externalRewrite(request, target);

        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toStrictEqual({
          method,
          url: '/target?q=1',
          body: expectedBody,
          host: target.host,
          custom: 'kept',
          visitor: '203.0.113.7',
        });
        expect(response.headers.getSetCookie()).toStrictEqual(['one=1; Path=/', 'two=2; Path=/']);
        expect(calls).toBe(1);
      } finally {
        await close(server);
      }
    },
  );

  it.each([
    { encoding: 'gzip', compress: gzipSync },
    { encoding: 'br', compress: brotliCompressSync },
  ])(
    'forwards native-fetch decoded $encoding with correct headers and one instrumented fetch',
    async ({ encoding, compress }) => {
      const encoded = compress('decoded rewrite response');
      let calls = 0;
      const server = createServer((_request, response) => {
        calls += 1;
        response.writeHead(200, {
          'content-encoding': encoding,
          'content-length': String(encoded.byteLength),
          'set-cookie': ['one=1; Path=/', 'two=2; Path=/'],
          'x-origin': 'kept',
        });
        response.end(encoded);
      });
      const port = await listen(server);
      const instrumented = vi.spyOn(globalThis, 'fetch');
      try {
        const response = await externalRewrite(
          new Request('https://incoming.example/compressed'),
          new URL(`http://127.0.0.1:${port}/compressed`),
        );

        expect({
          status: response.status,
          encoding: response.headers.get('content-encoding'),
          length: response.headers.get('content-length'),
          origin: response.headers.get('x-origin'),
          cookies: response.headers.getSetCookie(),
        }).toStrictEqual({
          status: 200,
          encoding: null,
          length: null,
          origin: 'kept',
          cookies: ['one=1; Path=/', 'two=2; Path=/'],
        });
        await expect(response.text()).resolves.toBe('decoded rewrite response');
        expect(instrumented).toHaveBeenCalledTimes(1);
        expect(calls).toBe(1);
      } finally {
        instrumented.mockRestore();
        await close(server);
      }
    },
  );

  // Left to run, it kept the origin working for nobody, and its answer had nowhere to go.
  describe('a client that leaves', () => {
    // A mutation's as well, as `next start` ends the request it proxies.
    it.each([{ method: 'GET' }, { method: 'POST', body: 'uploaded' }])(
      'ends the $method it had an origin asked',
      async (init) => {
        const held = await heldOrigin();
        const client = new AbortController();
        try {
          const answer = externalRewrite(
            new Request('https://incoming.example/source', { ...init, signal: client.signal }),
            held.target,
          );
          await held.asked;
          client.abort(new Error('client disconnected'));

          await expect(held.left).resolves.toBeUndefined();
          // Nobody is there to read it, and nothing is said to have failed.
          expect((await answer).status).toBe(502);
        } finally {
          await close(held.server);
        }
      },
    );

    it('ends the answer it was being sent', async () => {
      const held = await heldOrigin('the first of it');
      const client = new AbortController();
      const gone = new Error('client disconnected');
      try {
        const answer = await externalRewrite(
          new Request('https://incoming.example/source', { signal: client.signal }),
          held.target,
        );
        const reader = answer.body?.getReader();

        expect(new TextDecoder().decode((await reader?.read())?.value)).toBe('the first of it');

        client.abort(gone);

        await expect(reader?.read()).rejects.toBe(gone);
        await expect(held.left).resolves.toBeUndefined();
      } finally {
        await close(held.server);
      }
    });
  });

  it('requests an identity byte range and preserves its offsets and bytes', async () => {
    let encoding: string | undefined;
    const server = createServer((request, response) => {
      encoding = request.headers['accept-encoding'];
      response.writeHead(206, { 'content-range': 'bytes 2-4/9', 'content-length': '3' });
      response.end('234');
    });
    const port = await listen(server);
    const request = new Request('https://incoming.example/range', {
      headers: { range: 'bytes=2-4', 'accept-encoding': 'gzip, br' },
    });
    try {
      const response = await externalRewrite(request, new URL(`http://127.0.0.1:${port}/range`));

      const codings = new Set(encoding?.split(',').map((value) => value.trim()));

      expect(codings).toStrictEqual(new Set(['identity']));
      expect(request.headers.get('accept-encoding')).toBe('gzip, br');
      expect({
        status: response.status,
        range: response.headers.get('content-range'),
      }).toStrictEqual({
        status: 206,
        range: 'bytes 2-4/9',
      });
      await expect(response.text()).resolves.toBe('234');
    } finally {
      await close(server);
    }
  });

  it('refuses an origin that compresses a partial response despite the identity request', async () => {
    const encoded = gzipSync('decoded partial response');
    let encoding: string | undefined;
    const server = createServer((request, response) => {
      encoding = request.headers['accept-encoding'];
      response.writeHead(206, {
        'content-encoding': 'gzip',
        'content-length': String(encoded.byteLength),
        'content-range': `bytes 0-${encoded.byteLength - 1}/${encoded.byteLength}`,
      });
      response.end(encoded);
    });
    const port = await listen(server);
    try {
      const response = await externalRewrite(
        new Request('https://incoming.example/range', { headers: { range: 'bytes=0-20' } }),
        new URL(`http://127.0.0.1:${port}/range`),
      );

      const codings = new Set(encoding?.split(',').map((value) => value.trim()));

      expect(codings).toStrictEqual(new Set(['identity']));
      expect(response.status).toBe(502);
      expect(response.headers.has('content-range')).toBe(false);
      await expect(response.text()).resolves.toBe('rewrite target unavailable');
    } finally {
      await close(server);
    }
  });

  it('preserves native fetch redirect metadata through normalization and clones', async () => {
    const encoded = gzipSync('redirected decoded response');
    const server = createServer((request, response) => {
      if (request.url === '/redirect') {
        response.writeHead(302, { location: '/final' });
        response.end();
        return;
      }
      response.writeHead(200, {
        'content-encoding': 'gzip',
        'content-length': String(encoded.byteLength),
      });
      response.end(encoded);
    });
    const port = await listen(server);
    try {
      const response = await fetchRewrite(new URL(`http://127.0.0.1:${port}/redirect`), {
        redirect: 'follow',
      });
      const clone = response.clone();
      for (const value of [response, clone]) {
        expect({ url: value.url, redirected: value.redirected, type: value.type }).toStrictEqual({
          url: `http://127.0.0.1:${port}/final`,
          redirected: true,
          type: 'basic',
        });
      }

      await expect(Promise.all([response.text(), clone.text()])).resolves.toStrictEqual([
        'redirected decoded response',
        'redirected decoded response',
      ]);
    } finally {
      await close(server);
    }
  });
});
