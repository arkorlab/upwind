import { once } from 'node:events';
import http, { type ClientRequest, type IncomingMessage } from 'node:http';
import https from 'node:https';
import { Socket } from 'node:net';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { installClientRequests } from '../../src/client-requests.ts';

/**
 * What `node:http` tells an application of a request it makes, on workerd, which makes it with the
 * global `fetch`: here the other server is that `fetch`.
 */

const URL_ASKED = 'http://api.test/v1';

interface Asked {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal: AbortSignal;
}

/** Answers each request with what `answer` makes, and tells what was asked. */
function serve(answer: (signal: AbortSignal) => Promise<Response> | Response): Asked[] {
  const asked: Asked[] = [];
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const request = new Request(...args);
    const { url, method, signal } = request;
    const headers = Object.fromEntries(request.headers);
    asked.push({ url, method, headers, body: await request.text(), signal });
    return answer(signal);
  });
  return asked;
}

/** Never answers, as a server that hangs: what gives the request up ends it. */
async function hanging(signal: AbortSignal): Promise<Response> {
  await once(signal, 'abort');
  throw new Error('The request was given up.');
}

async function answerTo(request: ClientRequest): Promise<IncomingMessage> {
  const [answer] = (await once(request, 'response')) as [IncomingMessage];
  return answer;
}

/** `request.abort()`, which Node.js deprecates and packages call. */
function abort(request: ClientRequest): void {
  const give: () => void = Reflect.get(request, 'abort');
  Reflect.apply(give, request, []);
}

/** Sends a request's body once it is given its socket, as Stripe's client does up to version 22. */
function sendOnceConnected(request: ClientRequest, body: string): void {
  request.once('socket', (socket) => {
    expect(socket.connecting).toBe(false);

    request.write(body);
    request.end();
  });
}

describe('a request made with node:http', () => {
  beforeAll(() => {
    installClientRequests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['http', http, URL_ASKED],
    ['https', https, 'https://api.test/v1'],
  ])('is sent by a client that waits for its socket, over %s', async (_name, client, url) => {
    const asked = serve(() => new Response('created'));
    const request = client.request(url, { method: 'POST' });
    sendOnceConnected(request, 'email=a%40example.com');

    await expect(text(await answerTo(request))).resolves.toBe('created');
    expect(asked).toMatchObject([{ url, method: 'POST', body: 'email=a%40example.com' }]);
  });

  it('sends a body with headers given as lists, as node-fetch 2 gives them', async () => {
    const asked = serve(() => new Response('created'));
    const headers = { accept: ['*/*'], 'x-tag': ['a', 'b'] };
    const request = http.request(URL_ASKED, { method: 'POST', headers });
    request.write('{"model":"m"}');
    request.end();

    await expect(text(await answerTo(request))).resolves.toBe('created');
    expect(asked).toMatchObject([
      { body: '{"model":"m"}', headers: { accept: '*/*', 'x-tag': 'a, b' } },
    ]);
  });

  it.each(['100-continue', '100-Continue'])(
    'is told to go on where it asks before it sends its body, with %s',
    async (expected) => {
      const asked = serve(() => new Response('stored'));
      const request = http.request(URL_ASKED, { method: 'PUT', headers: { Expect: expected } });
      request.once('continue', () => {
        request.end('a file');
      });

      await expect(text(await answerTo(request))).resolves.toBe('stored');
      expect(asked).toMatchObject([{ method: 'PUT', body: 'a file' }]);
    },
  );

  it('is not told to go on where it asked nothing', async () => {
    serve(() => new Response('stored'));
    const request = http.request(URL_ASKED, { method: 'PUT' });
    const told = vi.fn<() => void>();
    request.on('continue', told);
    request.end('a file');
    await answerTo(request);

    expect(told).not.toHaveBeenCalled();
  });

  it("goes past Next.js's data cache, and leaves the application's `fetch` as it was", async () => {
    const application = vi.fn<typeof fetch>().mockResolvedValue(new Response('answered'));
    vi.stubGlobal('fetch', application);
    const request = http.get(URL_ASKED);

    await expect(text(await answerTo(request))).resolves.toBe('answered');
    expect(application).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ href: URL_ASKED }),
      expect.objectContaining({ next: { internal: true } }),
    );
    expect(globalThis.fetch).toBe(application);
  });

  it('has the socket its listeners are given, each once', async () => {
    serve(() => new Response('ok'));
    const request = http.get(URL_ASKED);
    const answer = answerTo(request);
    const listener = vi.fn<(socket: Socket) => void>();
    const early = vi.fn<(socket: Socket) => void>();
    const removed = vi.fn<(socket: Socket) => void>();
    request.on('socket', listener);
    request.prependOnceListener('socket', early);
    request.on('socket', removed);
    request.removeListener('socket', removed);
    const [socket] = (await once(request, 'socket')) as [Socket];
    // A listener that comes after the others is given it as well.
    const [late] = (await once(request, 'socket')) as [Socket];
    await answer;

    expect(request.socket).toBe(socket);
    expect(late).toBe(socket);
    expect(listener.mock.calls).toStrictEqual([[socket]]);
    expect(early.mock.calls).toStrictEqual([[socket]]);
    expect(removed).not.toHaveBeenCalled();
  });

  it('is given up when nothing comes within the time its socket is given', async () => {
    const asked = serve(hanging);
    const request = http.get(URL_ASKED);
    const timedOut = vi.fn<() => void>();
    request.on('socket', (socket) => {
      socket.setTimeout(20, timedOut);
      // As `follow-redirects` has it, which `axios` asks through.
      socket.on('timeout', () => socket.destroy());
    });

    await expect(answerTo(request)).rejects.toThrow('socket hang up');
    expect(timedOut).toHaveBeenCalledTimes(1);
    expect(asked[0]?.signal.aborted).toBe(true);
  });

  it('is given up with its socket, and gives a listener none from then on', async () => {
    const asked = serve(hanging);
    const request = http.get(URL_ASKED);
    const [socket] = (await once(request, 'socket')) as [Socket];
    await vi.waitUntil(() => asked.length > 0);
    socket.destroy(new Error('Enough of this.'));

    await expect(answerTo(request)).rejects.toThrow('Enough of this.');

    const listener = vi.fn<(socket: Socket) => void>();
    request.on('socket', listener);
    await sleep(1);

    expect(asked[0]?.signal.aborted).toBe(true);
    expect(listener).not.toHaveBeenCalled();
  });

  it('tells of the hang-up when it is aborted before an answer', async () => {
    const asked = serve(hanging);
    const request = http.get(URL_ASKED);
    const told: string[] = [];
    for (const name of ['abort', 'error', 'close']) {
      request.on(name, (error?: Error) => {
        told.push(error?.message ?? name);
      });
    }
    await vi.waitUntil(() => asked.length > 0);
    abort(request);
    abort(request);
    await vi.waitUntil(() => told.includes('close'));

    expect(told).toStrictEqual(['abort', 'socket hang up', 'close']);
    expect(asked[0]?.signal.aborted).toBe(true);
  });

  it('tells of none when it is aborted with its answer', async () => {
    serve(() => new Response('ok'));
    const request = http.get(URL_ASKED);
    const failed = vi.fn<(error: Error) => void>();
    const answer = await answerTo(request);
    // The answer has an error of its own, for whoever reads it.
    const cut = once(answer, 'aborted');
    answer.on('error', failed);
    request.on('close', () => {
      failed(new Error('closed'));
    });
    request.on('error', failed);
    abort(request);
    await cut;
    await sleep(1);

    expect(failed.mock.calls.map(([{ message }]) => message)).toStrictEqual(['closed', 'aborted']);
  });

  it('is answered with every header as Node.js hands it on', async () => {
    const first = 'a=1; Path=/; Expires=Wed, 21 Oct 2099 07:28:00 GMT';
    const second = 'b=2; Path=/';
    serve(() => {
      return new Response(null, {
        status: 302,
        headers: [
          ['Location', '/v2'],
          ['Set-Cookie', first],
          ['Set-Cookie', second],
        ],
      });
    });
    const request = http.get(URL_ASKED);
    const answer = await answerTo(request);

    expect(answer).toHaveProperty('req', request);
    expect(answer.socket).toBeInstanceOf(Socket);
    expect(answer.socket).toBe(request.socket);
    expect(answer.headers).toMatchObject({ location: '/v2', 'set-cookie': [first, second] });
    expect(answer.headersDistinct).toMatchObject({ 'set-cookie': [first, second] });
    expect(answer.rawHeaders).toStrictEqual([
      'location',
      '/v2',
      'set-cookie',
      first,
      'set-cookie',
      second,
    ]);
  });
});
