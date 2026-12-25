import http from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Miniflare } from 'miniflare';
import { describe, expect, it, vi } from 'vitest';

import { type LocalWorker, runWorkers } from '../src/miniflare.ts';

/**
 * The socket Miniflare opens for itself beside those a stack asks for: any process of the machine
 * reaches it, and Miniflare hands a request there to the Worker a header names, and answers a path
 * of its own with the objects of any bucket.
 */

const instances = vi.hoisted(() => [] as Miniflare[]);

vi.mock(import('miniflare'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    Miniflare: class extends actual.Miniflare {
      constructor(...options: ConstructorParameters<typeof actual.Miniflare>) {
        super(...options);
        instances.push(this);
      }
    },
  };
});

const START_MS = 60_000;
const ROUTE_OVERRIDE = 'MF-Route-Override';
const BUCKET_PATH = '/cdn-cgi/local/r2/public/files/kept';

function worker(name: string, contents: string, rest: Partial<LocalWorker> = {}): LocalWorker {
  return {
    name,
    compatibilityDate: '2026-09-15',
    modules: [{ type: 'ESModule', name: 'index.mjs', contents }],
    ...rest,
  };
}

const SITE = worker(
  'site',
  `export default {
    async fetch(request, env) {
      const url = new URL(request.url);
      if (url.pathname === '/bound') return env.INNER.fetch(request);
      if (url.pathname === '/named') return env.NAMED.fetch(request);
      if (url.pathname === '/out') return fetch(url.searchParams.get('to'));
      if (url.pathname === '/put') await env.FILES.put('kept', 'an object');
      return new Response('the site');
    }
  };`,
  {
    services: { INNER: 'inner', NAMED: { name: 'inner', entrypoint: 'Named' } },
    r2Buckets: { FILES: 'files' },
    socket: {},
  },
);
const INNER = worker(
  'inner',
  `import { WorkerEntrypoint } from 'cloudflare:workers';
  export class Named extends WorkerEntrypoint {
    async fetch() {
      const object = await this.env.SAME.get('kept');
      return new Response('by an entrypoint: ' + await object.text());
    }
  }
  export default { fetch() { return new Response('the inner one'); } };`,
  { r2Buckets: { SAME: 'files' } },
);

/** What a server of the machine's was sent as `CF-Worker` by the one request made of it. */
async function saidZone(asked: (url: URL) => Promise<unknown>): Promise<string | undefined> {
  const server = http.createServer((_request, response) => {
    response.end();
  });
  const received = new Promise<string | undefined>((resolve) => {
    server.once('request', (request: http.IncomingMessage) => {
      const zone = request.headers['cf-worker'];
      resolve(typeof zone === 'string' ? zone : undefined);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const { port } = server.address() as AddressInfo;
    await asked(new URL(`http://127.0.0.1:${String(port)}/`));
    return await received;
  } finally {
    server.close();
  }
}

describe('the socket Miniflare opens for itself', () => {
  it(
    'reaches the site, and no other Worker or bucket by the name the stack gives it',
    async () => {
      const running = await runWorkers([SITE, INNER], () => {
        // Nothing these Workers log is read here.
      });
      try {
        const site = await running.url('site');
        const entry = await instances.at(-1)?.ready;
        const textAt = async (url: URL, headers?: Record<string, string>): Promise<string> => {
          const response = await fetch(url, headers === undefined ? {} : { headers });
          return response.text();
        };

        const plain = await textAt(new URL('/put', entry));
        const named = await Promise.all(
          ['inner', 'site'].map((name) => textAt(new URL('/', entry), { [ROUTE_OVERRIDE]: name })),
        );
        const object = await fetch(new URL(BUCKET_PATH, entry));

        expect(entry?.port).not.toBe(site.port);
        expect(plain).toBe('the site');
        expect(named).toStrictEqual(['No entrypoint worker found', 'No entrypoint worker found']);
        expect(object.status).toBe(404);
        // As the stack binds them, each still reaches the other, and both the one bucket.
        await expect(textAt(new URL('/bound', site))).resolves.toBe('the inner one');
        await expect(textAt(new URL('/named', site))).resolves.toBe('by an entrypoint: an object');
      } finally {
        await running.dispose();
      }
    },
    START_MS,
  );

  it(
    'is given away by nothing a Worker fetches: the zone it names is the one of its own name',
    async () => {
      const running = await runWorkers([SITE, INNER], () => {
        // Nothing these Workers log is read here.
      });
      try {
        const site = await running.url('site');
        const zone = await saidZone((url) =>
          fetch(new URL(`/out?to=${encodeURIComponent(url.href)}`, site)),
        );

        expect(zone).toBe('site.example.com');
      } finally {
        await running.dispose();
      }
    },
    START_MS,
  );
});
