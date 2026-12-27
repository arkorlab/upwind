import { once } from 'node:events';
import { createServer, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGAIN_MS,
  announcer,
  createDeployFetch,
  delivered,
  deployFetch,
  type DeployFetchOptions,
  GONE_MS,
  UndeliveredError,
} from '../../src/deploy/deploy-fetch.ts';

const CREDENTIAL = { authorization: 'Bearer token' };
/** More than a connection takes of a request whose server does not read it, on any system. */
const LARGE = new Uint8Array(64 * 1024 * 1024);

const servers = new Set<Server>();

/** A server of the test's own, and where it is. */
async function served(listener: RequestListener): Promise<{ server: Server; origin: string }> {
  const server = createServer(listener);
  servers.add(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${String(port)}` };
}

function close(server: Server): void {
  server.closeAllConnections();
  server.close();
}

const unread: RequestListener = () => {
  // Neither read nor answered.
};

/** An attempt that fails with each of these in turn, then answers, or fails with the last for good. */
function attempts(failures: readonly Error[], { forever = false, takingMs = 0 } = {}) {
  let count = 0;
  let ms = 0;
  return {
    count: () => count,
    ms: () => ms,
    attempt: (): Promise<Response> => {
      const failure = failures[forever ? Math.min(count, failures.length - 1) : count];
      count += 1;
      ms += takingMs;
      return failure === undefined
        ? Promise.resolve(new Response('here'))
        : Promise.reject(failure);
    },
    patience: {
      sleep: (waited: number): Promise<void> => {
        ms += waited;
        return Promise.resolve();
      },
      now: () => ms,
    },
  };
}

function put(
  origin: string,
  body: BodyInit,
  { signal, ...times }: DeployFetchOptions & { readonly signal?: AbortSignal } = {},
): Promise<Response> {
  return createDeployFetch(times)(origin, {
    method: 'PUT',
    headers: CREDENTIAL,
    body,
    signal: signal ?? null,
  });
}

describe("a deploy's requests", () => {
  afterEach(() => {
    for (const server of servers) close(server);
    servers.clear();
    vi.restoreAllMocks();
  });

  it('are sent whole, as `fetch` would send them, and answered with what the server says', async () => {
    const asked = Promise.withResolvers<{ message: IncomingMessage; body: Buffer }>();
    const { origin } = await served((message, answer) => {
      const chunks: Buffer[] = [];
      message.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });
      message.on('end', () => {
        asked.resolve({ message, body: Buffer.concat(chunks) });
        answer.writeHead(201, 'Made', { 'set-cookie': ['a=1', 'b=2'] }).end('made');
      });
    });
    const form = new FormData();
    form.set('note', 'a deploy');
    form.set('app.cjs', new File([LARGE.subarray(0, 300_000)], 'app.cjs', { type: 'text/js' }));

    const response = await deployFetch(`${origin}/scripts/app?tag=1`, {
      method: 'PUT',
      headers: { ...CREDENTIAL, 'x-tag': 'one' },
      body: form,
    });

    const { message, body } = await asked.promise;

    expect([message.method, message.url, message.httpVersion]).toStrictEqual([
      'PUT',
      '/scripts/app?tag=1',
      '1.1',
    ]);
    expect(message.headers).toMatchObject({
      ...CREDENTIAL,
      'x-tag': 'one',
      'content-length': String(body.length),
    });

    const { 'content-type': type = '' } = message.headers;
    const sent = await new Response(new Uint8Array(body), {
      headers: { 'content-type': type },
    }).formData();

    expect(sent.get('note')).toBe('a deploy');
    expect(sent.get('app.cjs')).toMatchObject({ name: 'app.cjs', type: 'text/js', size: 300_000 });
    expect([response.status, response.statusText]).toStrictEqual([201, 'Made']);
    expect(response.headers.getSetCookie()).toStrictEqual(['a=1', 'b=2']);
    await expect(response.text()).resolves.toBe('made');
  });

  it.each(['GET', 'DELETE', 'POST'])('may carry nothing, as a %s does', async (method) => {
    const { origin } = await served((request, response) => {
      response.writeHead(204, { 'x-asked': `${request.method ?? ''} ${request.url ?? ''}` }).end();
    });

    const response = await deployFetch(`${origin}/x`, { method, headers: CREDENTIAL });

    expect(response.status).toBe(204);
    expect(response.headers.get('x-asked')).toBe(`${method} /x`);
    expect(response.body).toBeNull();
  });

  it('share a connection one after another, and none with one that got no answer', async () => {
    let connections = 0;
    const givingUp = new AbortController();
    const { server, origin } = await served((request, response) => {
      if (request.url === '/dead') givingUp.abort();
      else response.end('here');
    });
    server.on('connection', () => {
      connections += 1;
    });
    const ask = async (path: string, signal: AbortSignal | null = null): Promise<string> => {
      const response = await deployFetch(`${origin}${path}`, { headers: CREDENTIAL, signal });
      return response.text();
    };

    await expect(ask('/a')).resolves.toBe('here');
    await expect(ask('/b')).resolves.toBe('here');
    expect(connections).toBe(1);

    await expect(ask('/dead', givingUp.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(ask('/c')).resolves.toBe('here');
    expect(connections).toBe(2);
  });

  it('are answered where they are refused before they are read', async () => {
    const { origin } = await served((_, response) => {
      response.writeHead(413).end('more than is taken');
    });

    const response = await put(origin, LARGE);

    expect(response.status).toBe(413);
    await expect(response.text()).resolves.toBe('more than is taken');
  });

  it('are refused by a status alone, where what goes with it breaks off', async () => {
    const { origin } = await served((request, response) => {
      response.writeHead(Number(request.url?.slice(1)), { 'content-length': 100 });
      response.write('{', () => request.socket.destroy());
    });
    const ask = (status: number): Promise<Response> =>
      deployFetch(`${origin}/${String(status)}`, { headers: CREDENTIAL });

    const refused = await ask(429);

    expect(refused.status).toBe(429);
    await expect(refused.text()).resolves.toBe('');
    await expect(ask(200)).rejects.toMatchObject({ code: 'ECONNRESET' });
    await expect(ask(503)).rejects.toMatchObject({ code: 'ECONNRESET' });
  });

  it('say how far they are until they are answered, where they are large', async () => {
    const said = vi.spyOn(console, 'log').mockImplementation(() => {
      // Read below.
    });
    const { origin } = await served((request, response) => {
      request.resume().once('end', () => {
        setTimeout(() => response.end(), 100);
      });
    });

    await put(origin, LARGE.subarray(0, 200_000), { sayingMs: 30 });

    expect(said).not.toHaveBeenCalled();

    await put(origin, LARGE.subarray(0, 6_000_000), { sayingMs: 30 });

    expect(said).toHaveBeenLastCalledWith(`upwind: sent 6.0 of 6.0 MB to ${new URL(origin).host}`);

    const { length } = said.mock.calls;
    await new Promise((resolve) => {
      setTimeout(resolve, 60);
    });

    expect(said).toHaveBeenCalledTimes(length);
  });

  it('follow a redirect only where they carry no credential: those ask the site', async () => {
    const { origin } = await served((request, response) => {
      if (request.url === '/old') response.writeHead(307, { location: '/new' }).end();
      else response.end('the new page');
    });

    const visitor = await deployFetch(`${origin}/old`);
    const own = await deployFetch(`${origin}/old`, { headers: CREDENTIAL });

    await expect(visitor.text()).resolves.toBe('the new page');
    expect([own.status, own.headers.get('location')]).toStrictEqual([307, '/new']);
  });
});

describe('a request that fails', () => {
  afterEach(() => {
    for (const server of servers) close(server);
    servers.clear();
  });

  it('was not made where its server stopped taking it, however far it got', async () => {
    const { origin } = await served(unread);

    const failed = put(origin, LARGE, { sendingMs: 500 });

    await expect(failed).rejects.toBeInstanceOf(UndeliveredError);
    await expect(failed).rejects.toThrow(
      /^the connection to 127\.0\.0\.1:\d+ broke off after \d+\.\d of 67\.1 MB: nothing could be sent for 0\.5 s$/u,
    );
  });

  it('was not made where the connection broke off on the way', async () => {
    const { origin } = await served((request) => {
      request.once('data', () => request.socket.destroy());
    });

    const failed = put(origin, LARGE);

    await expect(failed).rejects.toBeInstanceOf(UndeliveredError);
    await expect(failed).rejects.toThrow(/broke off after \d+\.\d of 67\.1 MB: \w/u);
  });

  it('was not made where its deadline passed on the way', async () => {
    const { origin } = await served(unread);

    await expect(put(origin, LARGE, { signal: AbortSignal.timeout(50) })).rejects.toMatchObject({
      name: 'UndeliveredError',
      cause: { name: 'TimeoutError' },
    });
  });

  it.each(['GET', 'PUT'])(
    'was not made where nothing takes the connection of a %s',
    async (method) => {
      const { server, origin } = await served(unread);
      close(server);

      const failed = deployFetch(origin, {
        method,
        headers: CREDENTIAL,
        body: method === 'PUT' ? 'bytes' : null,
      });

      await expect(failed).rejects.toBeInstanceOf(UndeliveredError);
      await expect(failed).rejects.toThrow(/^127\.0\.0\.1:\d+ could not be reached: \w/u);
    },
  );

  it('may have been made where all of it was sent, and no answer came', async () => {
    const { origin } = await served(unread);

    const failed = put(origin, 'bytes', { answeringMs: 100 });

    await expect(failed).rejects.toThrow('there was no answer for 0.1 s');
    await expect(failed).rejects.not.toBeInstanceOf(UndeliveredError);
  });

  it('may have been made where all of it was read, and the connection closed', async () => {
    const { origin } = await served((request) => {
      request.resume().once('end', () => request.socket.destroy());
    });

    await expect(put(origin, 'bytes')).rejects.toMatchObject({ name: 'Error', code: 'ECONNRESET' });
  });
});

describe('a request that is not delivered', () => {
  const GONE = new UndeliveredError('example.com could not be reached: getaddrinfo ENOTFOUND');
  const CUT = new UndeliveredError('the connection to example.com broke off after 1.2 of 3.4 MB');

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is made again until it is, and what it goes on failing with is said once', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Read below.
    });
    const { attempt, patience, count, ms } = attempts([GONE, GONE, GONE, CUT]);

    const response = await delivered(attempt, patience);

    await expect(response.text()).resolves.toBe('here');
    expect(count()).toBe(5);
    expect(ms()).toBe(4 * AGAIN_MS);
    expect(warned.mock.calls).toStrictEqual([
      [`upwind: ${GONE.message}; trying again`],
      [`upwind: ${CUT.message}; trying again`],
    ]);
  });

  it('is said for the first alone of those that break off together', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Read below.
    });
    const again = announcer(() => 0);

    await Promise.all(
      [CUT, GONE, CUT].map(async (failure) => {
        const { attempt, patience } = attempts([failure]);
        await delivered(attempt, { ...patience, again });
      }),
    );

    expect(warned.mock.calls).toStrictEqual([[`upwind: ${CUT.message}; trying again`]]);
  });

  it('is given up once a network has been gone for two minutes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // Said once, as above.
    });
    const { attempt, patience, count, ms } = attempts([GONE], { forever: true });

    await expect(delivered(attempt, patience)).rejects.toBe(GONE);
    expect(ms()).toBe(GONE_MS);
    expect(count()).toBe(GONE_MS / AGAIN_MS + 1);
  });

  it('has five attempts at least, where each is under way for minutes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // Said as above.
    });
    const { attempt, patience, count } = attempts([CUT], { forever: true, takingMs: GONE_MS });

    await expect(delivered(attempt, patience)).rejects.toBe(CUT);
    expect(count()).toBe(5);
  });

  it('is not made again where it may have been made', async () => {
    const lost = new Error('there was no answer for 150 s');
    const { attempt, patience, count } = attempts([lost]);

    await expect(delivered(attempt, patience)).rejects.toBe(lost);
    expect(count()).toBe(1);
  });
});
