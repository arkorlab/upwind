import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type Pipeline,
  type RunningApplication,
  startApplication,
  wait,
} from './database-application.ts';
import { type OtherServer, startOtherServer } from './other-server.ts';

/**
 * undici's clients in an application, each made once at module scope as one written for Node.js has
 * them, asking another server from workerd: what they answer is what they answer on Node.js.
 */

const APPLICATION = `
import { subscribe } from 'node:diagnostics_channel';
import { Readable } from 'node:stream';
import undici from 'undici';

const { Agent, Client, FormData, Pool, fetch, request } = undici;
const url = (path) => __OTHER_URL__ + path;

const pool = new Pool(__OTHER_URL__, { connections: 1 });
const agent = new Agent({ headersTimeout: 100, bodyTimeout: 100 });
// Whoever measures the application, for whom undici asks each socket where it leads.
subscribe('undici:websocket:open', () => {});
// It opens its connections itself, or looks the servers up, and goes to none of those here.
const no = (name) => new Error('not to ' + name);
const guarded = new Pool(__OTHER_URL__, {
  connect: ({ hostname }, callback) => callback(no(hostname)),
});
const screened = new Agent({
  connect: { lookup: (name, _options, callback) => callback(no(name)) },
});
// It takes one certificate and no other.
const pinned = new Agent({
  connect: { checkServerIdentity: (_name, { fingerprint256 }) => fingerprint256 && undefined },
});

/** Workers ask a name server of Cloudflare's with \`fetch\`: no server here is where this one says. */
const NOBODY = '127.0.0.8';
const { fetch: ask } = globalThis;
globalThis.fetch = (asked, options) => {
  const { hostname, searchParams } = new URL(asked.url ?? asked);
  if (hostname !== 'cloudflare-dns.com') return ask(asked, options);
  const name = searchParams.get('name');
  return Response.json({
    Status: 0,
    Question: [{ name, type: 1 }],
    ...(searchParams.get('type') === 'A' && {
      Answer: [{ name, type: 1, TTL: 60, data: NOBODY }],
    }),
  });
};

/** What a promise fails with. */
const failure = async (promise) => {
  try {
    return { answered: await promise };
  } catch (error) {
    const { code = null, message, name } = error;
    return { code, message, name };
  }
};
const told = ({ code, name }) => ({ code, name });
const asked = async (answer) => (await (await answer).body.json()).url;
const sent = async (body, headers = {}) => {
  const answer = await request(url('/echo'), { method: 'POST', body, headers });
  return (await answer.body.json()).body;
};
async function* failing() {
  yield 'a part';
  await new Promise((resolve) => setTimeout(resolve, 20));
  throw new Error('no more of it');
}

const routes = {
  // The origin left out, as text, and as a URL, which Elasticsearch's client has it as.
  '/pool': () =>
    Promise.all(
      [undefined, __OTHER_URL__, new URL(__OTHER_URL__)].map((origin, n) =>
        asked(pool.request({ origin, path: '/echo?n=' + n, method: 'GET' })),
      ),
    ),
  '/headers': async () => {
    const { headers, body } = await request(url('/echo'), { headers: { 'x-asked': 'this' } });
    return { cookies: headers['set-cookie'], asked: (await body.json()).asked };
  },
  '/bodies': () =>
    Promise.all([sent('text'), sent(Buffer.from('bytes')), sent(Readable.from(['a', 'str', 'eam']))]),
  '/form': async () => {
    const body = new FormData();
    body.set('field', 'value');
    const answer = await fetch(url('/echo'), { method: 'POST', body });
    return (await answer.json()).body.split('\\r\\n').filter((line) => !line.startsWith('--'));
  },
  '/length': () =>
    Promise.all(
      [
        [Readable.from(['too', 'short']), 9],
        [Readable.from(['too', 'long']), 4],
        ['neither', 3],
      ].map(async ([body, length]) => told(await failure(sent(body, { 'content-length': length })))),
    ),
  '/failing': async () => (await failure(sent(Readable.from(failing())))).message,
  '/never': async () => told(await failure(request(url('/never'), { dispatcher: agent }))),
  '/stops': async () => {
    const { body } = await request(url('/stops'), { dispatcher: agent });
    return told(await failure(body.text()));
  },
  '/broken': async () => {
    const { body } = await request(url('/broken'));
    return told(await failure(body.text()));
  },
  '/closed': async () => {
    const client = new Client(__OTHER_URL__);
    const answer = asked(client.request({ path: '/echo', method: 'GET' }));
    await client.close();
    const late = await failure(client.request({ path: '/echo', method: 'GET' }));
    return { answer: await answer, late: late.name };
  },
  '/fetch': async () => {
    const answer = await fetch(url('/parts'));
    return { length: (await answer.text()).length, status: answer.status };
  },
  '/fetch-redirect': async () => {
    const answer = await fetch(url('/redirect'));
    return { redirected: answer.redirected, url: (await answer.json()).url };
  },
  '/fetch-broken': async () => (await failure((await fetch(url('/broken'))).text())).message,
  '/fetch-aborted': async () => {
    const controller = new AbortController();
    const answer = await fetch(url('/stops'), { signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    return (await failure(answer.text())).name;
  },
  '/guarded': async () =>
    (await failure(guarded.request({ path: '/echo', method: 'GET' }))).message,
  '/screened': async () =>
    (await failure(request('http://screened.test/', { dispatcher: screened }))).message,
  '/pinned': async () =>
    (await failure(request('https://pinned.test/', { dispatcher: pinned }))).message,
  '/web-socket': () =>
    new Promise((resolve, reject) => {
      const socket = new undici.WebSocket(url('/').replace('http', 'ws'));
      const heard = [];
      socket.onmessage = ({ data }) => {
        heard.push(data);
        socket.send(heard.length === 1 ? 'this' : 'close');
      };
      socket.onclose = ({ code, reason, wasClean }) => resolve({ heard, code, reason, wasClean });
      socket.onerror = ({ error }) => reject(error);
    }),
  '/interceptors': async () => {
    const { dns, redirect, retry } = undici.interceptors;
    const dispatcher = new Agent().compose(
      redirect({ maxRedirections: 1 }),
      retry({ minTimeout: 5 }),
      dns(),
    );
    const named = url('/redirect').replace('127.0.0.1', 'localhost');
    const { statusCode } = await request(url('/flaky'), { dispatcher });
    return { url: await asked(request(named, { dispatcher })), statusCode };
  },
  // The server is asked by its name, and another address is one that was not meant.
  '/elsewhere': async () => {
    const lookup = (_origin, _options, callback) =>
      callback(null, [{ address: '127.0.0.9', family: 4, ttl: 1000 }]);
    const dispatcher = new Agent().compose(undici.interceptors.dns({ lookup }));
    const named = url('/echo').replace('127.0.0.1', 'localhost');
    return Object.keys(await failure(asked(request(named, { dispatcher }))));
  },
};

export const route = (pathname) => routes[pathname]();
`;

interface Release {
  readonly copy: string;
  readonly pipeline: Pipeline;
}

const RELEASES: readonly Release[] = [
  { copy: 'undici-6', pipeline: 'app bundle' },
  { copy: 'undici-7', pipeline: 'app bundle' },
  { copy: 'undici', pipeline: 'app bundle' },
  { copy: 'undici', pipeline: 'linked modules' },
];

const PARTS_LENGTH = 100_000;

describe('undici on workerd', () => {
  const running = new Map<Release, RunningApplication>();
  let server: OtherServer;

  beforeAll(async () => {
    server = await startOtherServer();
    await Promise.all(
      RELEASES.map(async (release) => {
        const { copy, pipeline } = release;
        const application = await startApplication(pipeline, {
          source: APPLICATION,
          drivers: { undici: copy },
          servers: { __OTHER_URL__: server.url },
        });
        running.set(release, application);
      }),
    );
  });

  afterAll(async () => {
    await Promise.all([...running.values()].map(async (application) => application.close()));
    await server.close();
  });

  async function answerOf(release: Release, path: string): Promise<unknown> {
    const answer = await running.get(release)?.get(path);
    return answer?.body;
  }

  describe.each(RELEASES)('$copy, $pipeline', (release) => {
    it('serves every request from a pool made at module scope, many at once', async () => {
      const urls = ['/echo?n=0', '/echo?n=1', '/echo?n=2'];

      await expect(answerOf(release, '/pool')).resolves.toStrictEqual(urls);
      await expect(
        Promise.all(Array.from({ length: 5 }, async () => answerOf(release, '/pool'))),
      ).resolves.toStrictEqual(Array.from({ length: 5 }, () => urls));
    });

    it('sends headers and bodies, and tells of the headers of the answer', async () => {
      await expect(answerOf(release, '/headers')).resolves.toStrictEqual({
        cookies: ['a=1', 'b=2'],
        asked: 'this',
      });
      await expect(answerOf(release, '/bodies')).resolves.toStrictEqual([
        'text',
        'bytes',
        'astream',
      ]);
      await expect(answerOf(release, '/form')).resolves.toStrictEqual([
        'Content-Disposition: form-data; name="field"',
        '',
        'value',
        '',
      ]);
    });

    it('sends no body of another length than the application has said', async () => {
      const mismatch = {
        code: 'UND_ERR_REQ_CONTENT_LENGTH_MISMATCH',
        name: 'RequestContentLengthMismatchError',
      };

      await expect(answerOf(release, '/length')).resolves.toStrictEqual([
        mismatch,
        mismatch,
        mismatch,
      ]);
    });

    it('gives a request up whose body fails, which the server does not take for whole', async () => {
      const abandoned = server.abandoned.length;

      await expect(answerOf(release, '/failing')).resolves.toBe('no more of it');

      await wait(() => server.abandoned.length > abandoned, 'the request to break off');
    });

    it('waits for an answer as long as it is told to', async () => {
      await expect(answerOf(release, '/never')).resolves.toStrictEqual({
        code: 'UND_ERR_HEADERS_TIMEOUT',
        name: 'HeadersTimeoutError',
      });
      await expect(answerOf(release, '/stops')).resolves.toStrictEqual({
        code: 'UND_ERR_BODY_TIMEOUT',
        name: 'BodyTimeoutError',
      });
      await expect(answerOf(release, '/broken')).resolves.toStrictEqual({
        code: 'UND_ERR_SOCKET',
        name: 'SocketError',
      });
    });

    it('closes a client once what it was asked is answered', async () => {
      await expect(answerOf(release, '/closed')).resolves.toStrictEqual({
        answer: '/echo',
        late: 'ClientDestroyedError',
      });
    });

    it('answers its own fetch, in as many parts as the body comes in', async () => {
      await expect(answerOf(release, '/fetch')).resolves.toStrictEqual({
        length: PARTS_LENGTH,
        status: 200,
      });
      await expect(answerOf(release, '/fetch-redirect')).resolves.toStrictEqual({
        redirected: true,
        url: '/echo?redirected',
      });
      await expect(answerOf(release, '/fetch-broken')).resolves.toBe('terminated');
      await expect(answerOf(release, '/fetch-aborted')).resolves.toBe('AbortError');
    });

    it('asks over the connections an application makes itself, where it makes one', async () => {
      await expect(answerOf(release, '/guarded')).resolves.toBe('not to 127.0.0.1');
      await expect(answerOf(release, '/guarded')).resolves.toBe('not to 127.0.0.1');
    });

    it('asks no server but the one an application finds itself, or knows by its certificate', async () => {
      await expect(answerOf(release, '/screened')).resolves.toBe('not to screened.test');
      await expect(answerOf(release, '/pinned')).resolves.toBe(
        'The options.checkServerIdentity option is not implemented',
      );
      await expect(answerOf(release, '/elsewhere')).resolves.toStrictEqual([
        'code',
        'message',
        'name',
      ]);
    });

    it('opens a WebSocket', async () => {
      await expect(answerOf(release, '/web-socket')).resolves.toStrictEqual({
        heard: ['hello whoever', 'you said this'],
        code: 4001,
        reason: 'as asked',
        wasClean: true,
      });
    });

    it('asks through interceptors', async () => {
      await expect(answerOf(release, '/interceptors')).resolves.toStrictEqual({
        url: '/echo?redirected',
        statusCode: 200,
      });
    });
  });
});
