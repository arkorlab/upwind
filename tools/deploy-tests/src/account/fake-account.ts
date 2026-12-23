import http from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  type FakeCloudflare,
  fakeCloudflare,
} from '../../../../packages/upwind/test/deploy/fake-cloudflare.ts';
import { FAKE_URL_HEADER } from './fake-network.ts';

/**
 * A Cloudflare account on this machine, for the checks that have no other: the API held in memory
 * that `upwind deploy` is tested against, and what a run asks of an account beside it — a zone and
 * its routes, a Worker's static assets, and the emptying of a bucket.
 *
 * It takes one token and refuses every other, so a deployment that gets through it was made with
 * the relay's.
 */

export const FAKE_TOKEN = 'the-only-token-this-account-takes';
export const FAKE_ACCOUNT = 'a'.repeat(32);
export const FAKE_DOMAIN = 'deploy-tests.invalid';
const FAKE_ZONE = 'b'.repeat(32);
/** What the account is called in the API it is made of. */
const INNER_ACCOUNT = 'account-1';
const API = '/client/v4';
const API_URL = 'https://api.cloudflare.com/client/v4';
const LOCK = /^upwind--(.+)--deploy-lock$/u;

const NOT_FOUND = 404;
const UNAUTHORIZED = 401;

export interface FakeAccount {
  /** The API's address. */
  readonly api: string;
  /** What `fetch` is redirected to, for a site this account serves (`fake-network.ts`). */
  readonly origin: string;
  cloudflare: FakeCloudflare;
  readonly routes: Map<string, { readonly pattern: string; readonly script: string }>;
  /** Every request to the API that came with another token than the account's. */
  readonly unauthorized: string[];
  /** Called with a project's name as `upwind deploy` first locks it; what makes its agent run. */
  onProject?: (name: string) => Promise<void>;
  /** Empties a bucket whose objects are not in `cloudflare`. */
  emptyBucket?: (name: string) => Promise<void>;
  close(): Promise<void>;
}

function envelope(result: unknown): Response {
  return Response.json({ success: true, errors: [], messages: [], result });
}

function refusal(status: number, code: number): Response {
  return Response.json(
    { success: false, errors: [{ code, message: 'refused' }], messages: [], result: null },
    { status },
  );
}

/** A token of an upload session: the shape wrangler reads, and the Worker it is for. */
function sessionToken(script: string): string {
  const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part({ exp: 4_102_444_800, script })}.x`;
}

function scriptOfSession(token: string): string {
  const [, claims = ''] = token.split('.');
  return (JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')) as { script: string })
    .script;
}

/** A Worker's static assets: the files an upload named, and those uploaded, by their hash. */
interface Assets {
  readonly paths: Map<string, string>;
  readonly files: Map<string, Buffer>;
}

export async function fakeAccount(): Promise<FakeAccount> {
  const routes: FakeAccount['routes'] = new Map();
  const assets = new Map<string, Assets>();
  let nextRoute = 0;

  const assetsOf = (script: string): Assets => {
    const known = assets.get(script) ?? { paths: new Map(), files: new Map() };
    assets.set(script, known);
    return known;
  };

  async function zone(request: Request, rest: string, url: URL): Promise<Response> {
    if (rest === '') {
      return url.searchParams.get('name') === FAKE_DOMAIN
        ? envelope([{ id: FAKE_ZONE, name: FAKE_DOMAIN, account: { id: FAKE_ACCOUNT } }])
        : envelope([]);
    }
    const id = new RegExp(`^/${FAKE_ZONE}/workers/routes(?:/([^/]+))?$`, 'u').exec(rest);
    if (id === null) {
      return refusal(NOT_FOUND, 7003);
    }
    if (request.method === 'GET') {
      return envelope([...routes].map(([key, route]) => ({ id: key, ...route })));
    }
    if (request.method === 'DELETE') {
      return routes.delete(id[1] ?? '') ? envelope({}) : refusal(NOT_FOUND, 10_009);
    }
    const { pattern, script } = (await request.json()) as { pattern: string; script: string };
    nextRoute += 1;
    const key = `route-${String(nextRoute)}`;
    routes.set(key, { pattern, script });
    return envelope({ id: key });
  }

  /** What the API in memory does not answer; nothing where it does. */
  async function beside(request: Request, path: string): Promise<Response | undefined> {
    const { method } = request;
    const { scripts, buckets } = account.cloudflare;
    const script = /^\/workers\/(?:scripts|workers)\/([^/]+)(?:\/(.+))?$/u.exec(path);
    const name = script?.[1] ?? '';
    if (path === '/workers/assets/upload') {
      const token = (request.headers.get('authorization') ?? '').replace('Bearer ', '');
      const { files } = assetsOf(scriptOfSession(token));
      for (const [hash, part] of await request.formData()) {
        const text = typeof part === 'string' ? part : await part.text();
        files.set(hash, Buffer.from(text, 'base64'));
      }
      return envelope({ jwt: token });
    }
    if (script?.[2] === 'assets-upload-session') {
      const { manifest } = (await request.json()) as {
        manifest: Record<string, { readonly hash: string }>;
      };
      const { paths } = assetsOf(name);
      const hashes = Object.entries(manifest).map(([file, { hash }]) => {
        paths.set(file, hash);
        return hash;
      });
      return envelope({ jwt: sessionToken(name), buckets: [hashes] });
    }
    if (method === 'GET' && script?.[2] === 'settings') {
      return scripts.has(name) ? envelope({ bindings: [] }) : refusal(NOT_FOUND, 10_007);
    }
    if (method === 'GET' && path === `/workers/workers/${name}`) {
      const found = scripts.get(name);
      return found === undefined
        ? refusal(NOT_FOUND, 10_007)
        : envelope({ id: name, name, subdomain: found.subdomain });
    }
    const emptied = /^\/r2\/buckets\/([^/]+)\/jobs$/u.exec(path)?.[1];
    if (method === 'POST' && emptied !== undefined) {
      if (!buckets.has(emptied)) {
        return refusal(NOT_FOUND, 10_006);
      }
      buckets.get(emptied)?.clear();
      await account.emptyBucket?.(emptied);
      return envelope({ id: 'job-1' });
    }
    if (method === 'GET' && path === '/r2/buckets') {
      return envelope({ buckets: [...buckets.keys()].map((bucket) => ({ name: bucket })) });
    }
    return undefined;
  }

  async function api(request: Request, url: URL): Promise<Response> {
    const path = url.pathname.slice(API.length);
    const session = path.endsWith('/workers/assets/upload');
    if (!session && request.headers.get('authorization') !== `Bearer ${FAKE_TOKEN}`) {
      account.unauthorized.push(`${request.method} ${path}`);
      return refusal(UNAUTHORIZED, 10_000);
    }
    if (path === '/zones' || path.startsWith('/zones/')) {
      return zone(request, path.slice('/zones'.length), url);
    }
    const own = `/accounts/${FAKE_ACCOUNT}`;
    if (!path.startsWith(`${own}/`)) {
      return refusal(NOT_FOUND, 7003);
    }
    const rest = path.slice(own.length);
    const answered = await beside(request, rest);
    if (answered !== undefined) {
      return answered;
    }
    const body = request.method === 'GET' ? undefined : await request.arrayBuffer();
    if (rest === '/r2/buckets' && body !== undefined) {
      const { name } = JSON.parse(new TextDecoder().decode(body)) as { readonly name: string };
      const project = LOCK.exec(name)?.[1];
      if (project !== undefined) {
        await account.onProject?.(project);
      }
    }
    return account.cloudflare.fetch(`${API_URL}/accounts/${INNER_ACCOUNT}${rest}${url.search}`, {
      method: request.method,
      headers: request.headers,
      ...(body !== undefined && body.byteLength > 0 && { body }),
    });
  }

  /** A site: a Worker by its name on `workers.dev`, or by the route of a hostname. */
  async function site(request: Request, asked: URL): Promise<Response> {
    const host = asked.hostname;
    const route = [...routes.values()].find(({ pattern }) => pattern === `${host}/*`);
    if (route === undefined) {
      const body = request.method === 'GET' ? undefined : await request.arrayBuffer();
      return account.cloudflare.fetch(asked.href, {
        method: request.method,
        headers: request.headers,
        ...(body !== undefined && { body }),
      });
    }
    const own = assets.get(route.script);
    const file = own?.files.get(own.paths.get(asked.pathname) ?? '');
    if (file !== undefined) {
      return new Response(new Uint8Array(file));
    }
    asked.hostname = `${route.script}.example.workers.dev`;
    return account.cloudflare.fetch(asked.href, { headers: request.headers });
  }

  const server = http.createServer((incoming, outgoing) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming as AsyncIterable<Buffer>) {
        chunks.push(chunk);
      }
      const url = new URL(incoming.url ?? '/', 'http://fake.invalid');
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === 'string' && !['host', 'connection', 'content-length'].includes(name)) {
          headers.set(name, value);
        }
      }
      const elsewhere = headers.get(FAKE_URL_HEADER);
      headers.delete(FAKE_URL_HEADER);
      const method = incoming.method ?? 'GET';
      const request = new Request(url, {
        method,
        headers,
        ...(!['GET', 'HEAD'].includes(method) && { body: new Uint8Array(Buffer.concat(chunks)) }),
      });
      let response: Response;
      try {
        response = await (elsewhere === null
          ? api(request, url)
          : site(request, new URL(elsewhere)));
      } catch (error) {
        response = new Response(String(error), { status: 500 });
      }
      outgoing.writeHead(response.status, {
        'content-type': response.headers.get('content-type') ?? 'application/octet-stream',
      });
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const account: FakeAccount = {
    api: `${origin}${API}`,
    origin,
    cloudflare: fakeCloudflare({ accountId: INNER_ACCOUNT }),
    routes,
    unauthorized: [],
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return account;
}

/** What is on the account, by name: nothing at all once everything of a run is deleted. */
export function heldBy({ cloudflare, routes }: FakeAccount): string[] {
  return [
    ...[...routes.values()].map(({ pattern }) => pattern),
    ...cloudflare.scripts.keys(),
    ...[...cloudflare.kv.values()].map(({ title }) => title),
    ...cloudflare.buckets.keys(),
  ];
}
