import assert from 'node:assert/strict';

import { parseDeployRequest } from '../src/deploy/args.ts';
import { runDeploy } from '../src/deploy/command.ts';
import { takeCredentials } from '../src/deploy/credentials.ts';

const fixture = process.argv[2];
if (fixture === undefined)
  throw new Error('give the path to the installed next-static-assets fixture');

takeCredentials();
const command = parseDeployRequest([fixture, '--static-assets']);
assert.ok(command.answer === undefined);
const requests: string[] = [];
const OK = 200;
const NOT_FOUND = 404;
const paths = new Map<string, string>();
const assets = new Map<string, Blob>();

async function checkRouter(worker: Blob): Promise<void> {
  const source = Buffer.from(await worker.arrayBuffer()).toString('base64');
  const { default: router } = (await import(`data:text/javascript;base64,${source}`)) as {
    default: {
      fetch(
        request: Request,
        env: { ASSETS: { fetch(request: Request): Response } },
      ): Promise<Response>;
    };
  };
  const ASSETS = {
    fetch(request: Request) {
      const asset = assets.get(paths.get(new URL(request.url).pathname) ?? '');
      return asset ? new Response(asset) : new Response(null, { status: 404 });
    },
  };
  const get = (path: string, headers: HeadersInit = {}) =>
    router.fetch(new Request(new URL(path, 'https://test.invalid'), { headers }), { ASSETS });
  for (const path of ['/', '/about', '/posts/hello', '/posts/こんにちは', '/posts/hello world']) {
    const html = await get(path);
    assert.equal(html.status, OK, path);
    assert.match(await html.text(), /<h1>/u);
    for (const headers of [{ RSC: '1' }, { RSC: '1', 'Next-Router-Segment-Prefetch': '/_tree' }]) {
      const flight = await get(path, headers);
      assert.equal(flight.status, OK, path);
      assert.equal(flight.headers.get('content-type'), 'text/x-component');
      assert.ok((await flight.text()).length > 0);
    }
  }
  for (const path of [
    '/posts/missing',
    '/posts%2Fhello',
    '/posts%5Chello',
    '/__upwind_static/0/index.html',
  ]) {
    assert.equal((await get(path)).status, NOT_FOUND, path);
  }
  const names = [...paths.keys()];
  for (const suffix of ['.js', '.css']) {
    const path = names.find((name) => name.endsWith(suffix));
    assert.ok(path !== undefined);
    assert.equal((await get(path)).status, OK);
  }
  assert.equal((await (await get('/sample.txt')).text()).trim(), 'demo');
}

const outcome: { worker?: Blob } = {};
const CREATED = 201;
const reply = (result: unknown, status = 200) =>
  Response.json({ success: true, result }, { status });

const code = await runDeploy(
  command.options,
  { apiToken: 'mock-account', accountId: 'test' },
  {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const { pathname } = new URL(request.url);
      requests.push(`${request.method} ${pathname}`);
      if (pathname.endsWith('/workers/subdomain')) return reply({ subdomain: 'test' });
      if (pathname.endsWith('/script-settings')) {
        return Response.json(
          { success: false, errors: [{ code: 10_007, message: 'not found' }] },
          { status: 404 },
        );
      }
      if (pathname.endsWith('/assets-upload-session')) {
        const { manifest } = (await request.json()) as {
          readonly manifest: Record<string, { readonly hash: string }>;
        };
        assert.ok(manifest['/404.html']);
        assert.ok(manifest['/sample.txt']);
        assert.ok(Object.keys(manifest).some((name) => name.endsWith('.rsc')));
        for (const [name, { hash }] of Object.entries(manifest)) paths.set(name, hash);
        return reply({ jwt: 'mock-upload', buckets: [[...new Set(paths.values())]] });
      }
      if (pathname.endsWith('/assets/upload')) {
        assert.equal(request.headers.get('authorization'), 'Bearer mock-upload');
        const form = await request.formData();
        const hashes = new Set(paths.values());
        for (const hash of hashes) {
          const part = form.get(hash);
          assert.ok(part instanceof Blob);
          const bytes = Buffer.from(await part.text(), 'base64');
          assets.set(hash, new Blob([bytes], { type: part.type }));
        }
        return reply({ jwt: 'mock-complete' }, CREATED);
      }
      if (request.method === 'PUT') {
        const form = await request.formData();
        const part = form.get('metadata');
        assert.ok(part instanceof Blob);
        const metadata: unknown = JSON.parse(await part.text());
        assert.deepEqual(metadata, {
          main_module: 'worker.mjs',
          compatibility_date: '2026-12-20',
          tags: ['upwind-static-assets'],
          bindings: [{ name: 'ASSETS', type: 'assets' }],
          assets: {
            jwt: 'mock-complete',
            config: {
              html_handling: 'none',
              not_found_handling: '404-page',
              run_worker_first: ['/*', '!/_next/static/*'],
            },
          },
        });
        const worker = form.get('worker.mjs');
        assert.ok(worker instanceof Blob);
        outcome.worker = worker;
        return reply({});
      }
      if (pathname.endsWith('/subdomain')) return reply({});
      throw new Error(`unexpected request in mock deploy: ${pathname}`);
    },
  },
);
assert.equal(code, 0);
assert.ok(outcome.worker);
await checkRouter(outcome.worker);
assert.ok(requests.every((request) => !/\/storage\/|\/r2\//u.test(request)));
console.log('Verified Static Assets upload and activation without Cloudflare access.');
