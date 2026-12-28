import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  type FakeCloudflare,
  fakeCloudflare,
} from '../../../../packages/upwind/test/deploy/fake-cloudflare.ts';
import { FAKE_URL_HEADER, PREVIEW_HOST } from './fake-network.ts';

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
/** How long an entry of a cache waits for the Worker that is to write it. */
const PREVIEW_MS = 60_000;

function envelope(result: unknown): Response {
  return Response.json({ success: true, errors: [], messages: [], result });
}

function refusal(status: number, code: number): Response {
  return Response.json(
    { success: false, errors: [{ code, message: 'refused' }], messages: [], result: null },
    { status },
  );
}

function tokenPart(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** A token of an upload session: the shape wrangler reads, and the Worker it is for. */
function sessionToken(script: string): string {
  return `${tokenPart({ alg: 'none' })}.${tokenPart({ exp: 4_102_444_800, script })}.x`;
}

function scriptOfSession(token: string): string {
  const [, claims = ''] = token.split('.', 2);
  return (JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')) as { script: string })
    .script;
}

/** A Worker's static assets: the files an upload named, and those uploaded, by their hash. */
interface Assets {
  readonly paths: Map<string, string>;
  readonly files: Map<string, Buffer>;
}

/** A Worker's part of the API: its name, and what of it is asked. */
const WORKER = /^\/workers\/(scripts|workers)\/([^/]+)(?:\/(.+))?$/u;
const SCRIPT = /^\/workers\/scripts\/([^/]+)$/u;
const BUCKET_JOB = /^\/r2\/buckets\/([^/]+)\/jobs$/u;
const ZONE_ROUTES = /^\/zones\/b{32}\/workers\/routes(?:\/([^/]+))?$/u;
/** Hop by hop, or this server's own. */
const NOT_PASSED: ReadonlySet<string> = new Set(['connection', 'content-length', 'host']);

export class FakeAccount {
  readonly #assets = new Map<string, Assets>();
  readonly #server: http.Server;
  /** The first remote preview, which the entries of a cache wait for. */
  readonly #previewed = Promise.withResolvers<{ readonly bucket: string }>();
  cloudflare: FakeCloudflare = fakeCloudflare({ accountId: INNER_ACCOUNT });
  readonly routes = new Map<string, { readonly pattern: string; readonly script: string }>();
  /** The pattern of every route there ever was. */
  readonly routed: string[] = [];
  /** The size of every Worker there ever was, by its name, as the upload of it had it. */
  readonly uploaded = new Map<string, number>();
  /** Every request to the API that came with another token than the account's. */
  readonly unauthorized: string[] = [];
  /** The metadata of each Worker uploaded as a remote preview. */
  readonly previews: unknown[] = [];
  /** How many entries of a cache were written through one. */
  populated = 0;
  /** Awaited before a request to the API is done, by its method and path. */
  onRequest?: (request: string) => Promise<void>;
  /** Whether what was asked for is done, and its answer never sent. */
  losesAnswerTo?: (request: string) => boolean;
  /** Called with a project's name as `upwind deploy` first locks it; what makes its agent run. */
  onProject?: (name: string) => Promise<void>;
  /** Empties a bucket whose objects are not in `cloudflare`. */
  emptyBucket?: (name: string) => Promise<void>;

  constructor() {
    this.#server = http.createServer((incoming, outgoing) => {
      // eslint-disable-next-line @typescript-eslint/no-floating-promises -- it answers what fails in it.
      this.#handle(incoming, outgoing);
    });
  }

  async #handle(incoming: http.IncomingMessage, outgoing: http.ServerResponse): Promise<void> {
    const body = await buffer(incoming);
    const url = new URL(incoming.url ?? '/', 'http://fake.invalid');
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (typeof value === 'string' && !NOT_PASSED.has(name)) {
        headers.set(name, value);
      }
    }
    const elsewhere = headers.get(FAKE_URL_HEADER);
    headers.delete(FAKE_URL_HEADER);
    const { method = 'GET' } = incoming;
    const request = new Request(url, {
      method,
      headers,
      ...(!['GET', 'HEAD'].includes(method) && { body: new Uint8Array(body) }),
    });
    const asked = `${method} ${url.pathname.slice(API.length)}`;
    let response: Response;
    try {
      await this.onRequest?.(asked);
      response = await (elsewhere === null
        ? this.#api(request, url)
        : this.#site(request, new URL(elsewhere)));
    } catch (error) {
      console.error('the account in memory:', error);
      response = new Response('the account in memory failed', { status: 500 });
    }
    if (this.losesAnswerTo?.(asked) === true) {
      incoming.socket.destroy();
      return;
    }
    outgoing.writeHead(response.status, {
      'content-type': response.headers.get('content-type') ?? 'application/octet-stream',
    });
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  }

  async #api(request: Request, url: URL): Promise<Response> {
    const path = url.pathname.slice(API.length);
    const own = `/accounts/${FAKE_ACCOUNT}`;
    // Its files are uploaded with the session's token, which is no token of the account's.
    if (path.startsWith(`${own}/workers/assets/upload`)) {
      return this.#uploadAssets(request, path.slice(`${own}/workers/assets/upload`.length));
    }
    if (request.headers.get('authorization') !== `Bearer ${FAKE_TOKEN}`) {
      this.unauthorized.push(`${request.method} ${path}`);
      return refusal(401, 10_000);
    }
    if (path === '/zones' || path.startsWith('/zones/')) {
      return this.#zone(request, path, url);
    }
    if (!path.startsWith(`${own}/`)) {
      return refusal(404, 7003);
    }
    const rest = path.slice(own.length);
    if (rest.endsWith('/edge-preview')) {
      return this.#preview(request);
    }
    return (await this.#beside(request, rest)) ?? this.#inner(request, rest, url.search);
  }

  /** What the API in memory answers. */
  async #inner(request: Request, rest: string, search: string): Promise<Response> {
    const body = request.method === 'GET' ? undefined : await request.arrayBuffer();
    if (rest === '/r2/buckets' && body !== undefined) {
      const { name } = JSON.parse(new TextDecoder().decode(body)) as { readonly name: string };
      const project = LOCK.exec(name)?.[1];
      if (project !== undefined) {
        await this.onProject?.(project);
      }
    }
    const script = SCRIPT.exec(rest)?.[1];
    if (script !== undefined && body !== undefined && request.method === 'PUT') {
      this.uploaded.set(script, body.byteLength);
    }
    return this.cloudflare.fetch(`${API_URL}/accounts/${INNER_ACCOUNT}${rest}${search}`, {
      method: request.method,
      headers: request.headers,
      ...(body !== undefined && body.byteLength > 0 && { body }),
    });
  }

  async #zone(request: Request, path: string, url: URL): Promise<Response> {
    if (path === '/zones') {
      const isIts = url.searchParams.get('name') === FAKE_DOMAIN;
      const zone = { id: FAKE_ZONE, name: FAKE_DOMAIN, account: { id: FAKE_ACCOUNT } };
      return envelope(isIts ? [zone] : []);
    }
    const found = ZONE_ROUTES.exec(path);
    if (found === null) {
      return refusal(404, 7003);
    }
    if (request.method === 'GET') {
      return envelope([...this.routes].map(([key, route]) => ({ id: key, ...route })));
    }
    if (request.method === 'DELETE') {
      return this.routes.delete(found[1] ?? '') ? envelope({}) : refusal(404, 10_009);
    }
    const route = (await request.json()) as { readonly pattern: string; readonly script: string };
    this.routed.push(route.pattern);
    const id = `route-${String(this.routed.length)}`;
    this.routes.set(id, route);
    return envelope({ id });
  }

  /** What the API in memory does not answer; nothing where it does. */
  async #beside(request: Request, path: string): Promise<Response | undefined> {
    const { method } = request;
    const [, kind, name = '', what] = WORKER.exec(path) ?? [];
    if (what === 'assets-upload-session') {
      return this.#session(name, request);
    }
    const script = this.cloudflare.scripts.get(name);
    if (method === 'GET' && kind === 'scripts' && what === 'settings') {
      return script === undefined ? refusal(404, 10_007) : envelope({ bindings: [] });
    }
    if (method === 'GET' && kind === 'workers' && what === undefined) {
      return script === undefined
        ? refusal(404, 10_007)
        : envelope({ id: name, name, subdomain: script.subdomain });
    }
    const emptied = BUCKET_JOB.exec(path)?.[1];
    if (method === 'POST' && emptied !== undefined) {
      return this.#empty(emptied);
    }
    if (method === 'GET' && path === '/r2/buckets') {
      const names = [...this.cloudflare.buckets.keys()];
      return envelope({ buckets: names.map((bucket) => ({ name: bucket })) });
    }
    return undefined;
  }

  /** A Worker run without being deployed, which here is only ever the one that fills a bucket. */
  async #preview(request: Request): Promise<Response> {
    if (request.method === 'GET') {
      return envelope({ token: 'session', exchange_url: `https://${PREVIEW_HOST}/exchange` });
    }
    const form = await request.formData();
    const metadata = JSON.parse(await (form.get('metadata') as File).text()) as {
      readonly bindings: readonly { readonly bucket_name?: string }[];
    };
    this.previews.push(metadata);
    this.#previewed.resolve({ bucket: metadata.bindings[0]?.bucket_name ?? '' });
    return envelope({ preview_token: 'preview' });
  }

  /** An entry sent to that Worker, written as it would be: once the Worker is there. */
  async #populate(request: Request): Promise<Response> {
    const late = sleep(PREVIEW_MS, undefined, { ref: false });
    const preview = await Promise.race([this.#previewed.promise, late]);
    const bucket = this.cloudflare.buckets.get(preview?.bucket ?? '');
    if (bucket === undefined) {
      return Response.json({ success: false, error: 'no Worker, or no bucket' }, { status: 400 });
    }
    const key = request.headers.get('x-opennext-cache-key') ?? '';
    const bytes = new Uint8Array(await request.arrayBuffer());
    bucket.set(key, { bytes, contentType: 'application/octet-stream' });
    this.populated += 1;
    return Response.json({ success: true });
  }

  async #empty(name: string): Promise<Response> {
    const bucket = this.cloudflare.buckets.get(name);
    if (bucket === undefined) {
      return refusal(404, 10_006);
    }
    bucket.clear();
    await this.emptyBucket?.(name);
    return envelope({ id: 'job-1' });
  }

  #assetsOf(script: string): Assets {
    const known = this.#assets.get(script) ?? { paths: new Map(), files: new Map() };
    this.#assets.set(script, known);
    return known;
  }

  async #session(script: string, request: Request): Promise<Response> {
    const { manifest } = (await request.json()) as {
      readonly manifest: Readonly<Record<string, { readonly hash: string }>>;
    };
    const { paths } = this.#assetsOf(script);
    for (const [file, { hash }] of Object.entries(manifest)) {
      paths.set(file, hash);
    }
    const hashes = Object.values(manifest).map(({ hash }) => hash);
    return envelope({ jwt: sessionToken(script), buckets: [hashes] });
  }

  /** Files in a form, base64 each, or the bytes of the one the path names. */
  async #uploadAssets(request: Request, path: string): Promise<Response> {
    const token = (request.headers.get('authorization') ?? '').replace('Bearer ', '');
    const { files } = this.#assetsOf(scriptOfSession(token));
    if (path !== '') {
      files.set(path.slice(1), Buffer.from(await request.arrayBuffer()));
      return envelope({ jwt: token });
    }
    const form = await request.formData();
    for (const [hash, part] of form) {
      files.set(hash, Buffer.from(typeof part === 'string' ? part : await part.text(), 'base64'));
    }
    return envelope({ jwt: token });
  }

  #routeOf(host: string): { readonly script: string } | undefined {
    for (const route of this.routes.values()) {
      if (route.pattern === `${host}/*`) {
        return route;
      }
    }
    return undefined;
  }

  /** A site: a Worker by its name on `workers.dev`, or by the route of a hostname. */
  async #site(request: Request, asked: URL): Promise<Response> {
    if (asked.hostname === PREVIEW_HOST) {
      return this.#populate(request);
    }
    const route = this.#routeOf(asked.hostname);
    if (route === undefined) {
      const body = request.method === 'GET' ? undefined : await request.arrayBuffer();
      return this.cloudflare.fetch(asked.href, {
        method: request.method,
        headers: request.headers,
        ...(body !== undefined && { body }),
      });
    }
    const own = this.#assets.get(route.script);
    const file = own?.files.get(own.paths.get(asked.pathname) ?? '');
    if (file !== undefined) {
      return new Response(new Uint8Array(file));
    }
    asked.hostname = `${route.script}.example.workers.dev`;
    return this.cloudflare.fetch(asked.href, { headers: request.headers });
  }

  /** What `fetch` is redirected to, for a site this account serves (`fake-network.ts`). */
  get origin(): string {
    return `http://127.0.0.1:${String((this.#server.address() as AddressInfo).port)}`;
  }

  /** The API's address. */
  get api(): string {
    return `${this.origin}${API}`;
  }

  async listen(): Promise<this> {
    this.#server.listen(0, '127.0.0.1');
    await once(this.#server, 'listening');
    return this;
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    this.#server.close();
    await once(this.#server, 'close');
  }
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
