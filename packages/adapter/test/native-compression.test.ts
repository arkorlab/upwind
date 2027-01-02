import { once } from 'node:events';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  request as httpRequest,
  type Server,
} from 'node:http';
import { createGunzip, gunzipSync, inflateSync } from 'node:zlib';

import { afterEach, describe, expect, it } from 'vitest';

import { compressField } from '../src/native/compress-field.ts';
import { compressible, negotiatedCoding } from '../src/native/compression.ts';
import { type NativeResponseOptions, writeNativeResponse } from '../src/native/http.ts';

const KIB = 1024;
const LARGE = 'x'.repeat(2 * KIB);
const SMALL = 'x'.repeat(100);
const COMPRESS: NativeResponseOptions = { compress: true };

interface Received {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly bytes: Buffer;
}

const servers: Server[] = [];

/** A server that answers every request with what `answer` makes, through the native boundary. */
async function serving(
  answer: () => Response,
  options: NativeResponseOptions = COMPRESS,
): Promise<string> {
  const server = createServer((req, res) => {
    void writeNativeResponse(req, res, answer(), options).catch((error: unknown) => {
      res.destroy(error instanceof Error ? error : undefined);
    });
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no listener');
  return `http://127.0.0.1:${String(address.port)}`;
}

/** A raw request: Node.js's client decodes nothing, so the headers and bytes are the wire's. */
async function responseTo(
  url: string,
  init: { headers?: Record<string, string>; method?: string } = {},
): Promise<IncomingMessage> {
  const client = httpRequest(url, { headers: init.headers ?? {}, method: init.method ?? 'GET' });
  client.end();
  const [response] = (await once(client, 'response')) as [IncomingMessage];
  return response;
}

async function received(
  url: string,
  init: { headers?: Record<string, string>; method?: string } = {},
): Promise<Received> {
  const response = await responseTo(url, init);
  const chunks: Buffer[] = [];
  for await (const chunk of response) chunks.push(chunk as Buffer);
  return {
    status: response.statusCode ?? 0,
    headers: response.headers,
    bytes: Buffer.concat(chunks),
  };
}

function text(body: string, headers: Record<string, string> = {}, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain', ...headers } });
}

/** A body of unknown length, as a route handler's or a streamed render's. */
function streamed(body: string, headers: Record<string, string> = {}): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'content-type': 'text/plain', ...headers } });
}

const GZIP = { 'accept-encoding': 'gzip' };

describe('compressible types', () => {
  it.each([
    'text/html; charset=utf-8',
    'text/x-component',
    'TEXT/PLAIN',
    'application/json',
    'application/javascript; charset=utf-8',
    'image/svg+xml',
    'application/manifest+json',
    'font/ttf',
    'image/x-icon',
  ])('takes %j, as the compression middleware does', (type) => {
    expect(compressible(type)).toBe(true);
  });

  it.each([
    '',
    'image/png',
    'image/webp',
    'application/octet-stream',
    'font/woff2',
    'application/zip',
  ])('leaves %j, as the compression middleware does', (type) => {
    expect(compressible(type)).toBe(false);
  });
});

describe('negotiation of Accept-Encoding', () => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['gzip', 'gzip'],
    ['gzip, deflate, br, zstd', 'gzip'],
    ['br', undefined],
    ['identity', undefined],
    ['*', 'gzip'],
    ['*;q=0', undefined],
    ['gzip;q=0', undefined],
    ['GZIP', 'gzip'],
    ['deflate', 'deflate'],
    // `gzip` wins over a preferred `deflate` wherever it is taken at all.
    ['deflate, gzip;q=0.5', 'gzip'],
    ['deflate, gzip;q=0', 'deflate'],
    // …unless `identity` is preferred to it.
    ['deflate, gzip;q=0.1, identity;q=0.5', undefined],
    ['gzip;q=0.5, identity', undefined],
    ['gzip;q=0.5, deflate;q=0.8', 'gzip'],
  ] as const)('reads %j as %j', (header, coding) => {
    expect(negotiatedCoding(header)).toBe(coding);
  });
});

describe('the compress field of the native manifest', () => {
  it('records only compress: false', () => {
    expect(compressField({ compress: false })).toStrictEqual({ compress: false });
    expect(compressField({ compress: true })).toStrictEqual({});
  });
});

describe('native response compression', () => {
  afterEach(async () => {
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });

  it('gzips a streamed answer of any size, without Content-Length, varying on Accept-Encoding', async () => {
    for (const body of [LARGE, SMALL]) {
      const url = await serving(() => streamed(body, { vary: 'rsc' }));
      const answer = await received(url, { headers: GZIP });

      expect(answer.headers['content-encoding']).toBe('gzip');
      expect(answer.headers['content-length']).toBeUndefined();
      expect(answer.headers.vary).toBe('rsc, Accept-Encoding');
      expect(gunzipSync(answer.bytes).toString()).toBe(body);
    }
  });

  it('still sends a complete GET through the compressor when gzip is negotiated', async () => {
    const url = await serving(() => text(SMALL), { compress: true, isBufferedGet: () => true });
    const answer = await received(url, { headers: GZIP });
    expect(answer.headers['content-encoding']).toBe('gzip');
    expect(answer.headers['content-length']).toBeUndefined();
    expect(gunzipSync(answer.bytes).toString()).toBe(SMALL);
  });

  it('gzips an answer of a known length from 1 KiB, and leaves a shorter one as it is', async () => {
    const large = await received(await serving(() => text(LARGE, { 'content-length': '2048' })), {
      headers: GZIP,
    });

    expect(large.headers['content-encoding']).toBe('gzip');
    expect(large.headers['content-length']).toBeUndefined();
    expect(gunzipSync(large.bytes).toString()).toBe(LARGE);

    const small = await received(await serving(() => text(SMALL, { 'content-length': '100' })), {
      headers: GZIP,
    });

    expect(small.headers['content-encoding']).toBeUndefined();
    expect(small.headers['content-length']).toBe('100');
    expect(small.headers.vary).toBe('Accept-Encoding');
    expect(small.bytes.toString()).toBe(SMALL);
  });

  it('sends identity to a client that does not take gzip or deflate, still varying', async () => {
    const url = await serving(() => text(LARGE, { 'content-length': '2048' }));
    for (const headers of [{}, { 'accept-encoding': 'identity' }, { 'accept-encoding': 'br' }]) {
      const answer = await received(url, { headers });

      expect(answer.headers['content-encoding']).toBeUndefined();
      expect(answer.headers['content-length']).toBe('2048');
      expect(answer.headers.vary).toBe('Accept-Encoding');
      expect(answer.bytes.toString()).toBe(LARGE);
    }
  });

  it('deflates for a client that takes deflate and not gzip', async () => {
    const answer = await received(await serving(() => streamed(LARGE)), {
      headers: { 'accept-encoding': 'deflate' },
    });

    expect(answer.headers['content-encoding']).toBe('deflate');
    expect(inflateSync(answer.bytes).toString()).toBe(LARGE);
  });

  it('compresses nothing, and varies on nothing, under compress: false', async () => {
    const answer = await received(await serving(() => streamed(LARGE), {}), { headers: GZIP });

    expect(answer.headers['content-encoding']).toBeUndefined();
    expect(answer.headers.vary).toBeUndefined();
    expect(answer.bytes.toString()).toBe(LARGE);
  });

  it('leaves an answer already encoded as it is', async () => {
    const encoded = Buffer.from(LARGE).toString('base64');
    const answer = await received(
      await serving(() => text(encoded, { 'content-encoding': 'br' })),
      { headers: GZIP },
    );

    expect(answer.headers['content-encoding']).toBe('br');
    expect(answer.headers.vary).toBe('Accept-Encoding');
    expect(answer.bytes.toString()).toBe(encoded);
  });

  it('leaves a no-transform answer and an incompressible type as they are, not varying', async () => {
    for (const headers of [
      { 'cache-control': 'public, no-transform' },
      // A directive's name is case-insensitive (RFC 9111 §5.2).
      { 'cache-control': 'private, No-Transform' },
      { 'content-type': 'image/png' },
    ]) {
      const answer = await received(await serving(() => streamed(LARGE, headers)), {
        headers: GZIP,
      });

      expect(answer.headers['content-encoding']).toBeUndefined();
      expect(answer.headers.vary).toBeUndefined();
      expect(answer.bytes.toString()).toBe(LARGE);
    }
  });

  it('keeps a HEAD answer and a partial one as they are, varying', async () => {
    const head = await received(await serving(() => text(LARGE, { 'content-length': '2048' })), {
      headers: GZIP,
      method: 'HEAD',
    });

    expect(head.headers['content-encoding']).toBeUndefined();
    expect(head.headers['content-length']).toBe('2048');
    expect(head.headers.vary).toBe('Accept-Encoding');

    const slice = LARGE.slice(0, 1500);
    const partial = await received(
      await serving(() =>
        text(slice, { 'content-length': '1500', 'content-range': 'bytes 0-1499/2048' }, 206),
      ),
      { headers: GZIP },
    );

    expect(partial.status).toBe(206);
    expect(partial.headers['content-encoding']).toBeUndefined();
    expect(partial.headers['content-length']).toBe('1500');
    expect(partial.bytes.toString()).toBe(slice);
  });

  it('flushes each chunk of a streamed answer as it is read', async () => {
    const deferred = Promise.withResolvers<undefined>();
    const url = await serving(() => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('<html>shell'));
          // The rest is held until the client has decoded the shell.
          const finish = async (): Promise<void> => {
            await deferred.promise;
            controller.enqueue(new TextEncoder().encode('dynamic</html>'));
            controller.close();
          };
          void finish().catch((error: unknown) => {
            controller.error(error);
          });
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    });
    try {
      const response = await responseTo(url, { headers: GZIP });

      expect(response.headers['content-encoding']).toBe('gzip');

      const decoded = response.pipe(createGunzip())[Symbol.asyncIterator]();
      const first = await decoded.next();

      expect(String(first.value)).toBe('<html>shell');

      deferred.resolve(undefined);
      const rest: Buffer[] = [];
      for (let next = await decoded.next(); next.done !== true; next = await decoded.next())
        rest.push(next.value as Buffer);

      expect(Buffer.concat(rest).toString()).toBe('dynamic</html>');
    } finally {
      deferred.resolve(undefined);
    }
  });
});
