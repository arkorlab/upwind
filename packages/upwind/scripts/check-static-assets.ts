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
const hashes = new Set<string>();
const outcome = { published: false };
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
        for (const { hash } of Object.values(manifest)) hashes.add(hash);
        return reply({ jwt: 'mock-upload', buckets: [[...hashes]] });
      }
      if (pathname.endsWith('/assets/upload')) {
        assert.equal(request.headers.get('authorization'), 'Bearer mock-upload');
        const form = await request.formData();
        for (const hash of hashes) assert.ok(form.has(hash));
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
        assert.ok(form.get('worker.mjs') instanceof Blob);
        outcome.published = true;
        return reply({});
      }
      if (pathname.endsWith('/subdomain')) return reply({});
      throw new Error(`unexpected request in mock deploy: ${pathname}`);
    },
  },
);
assert.equal(code, 0);
assert.ok(outcome.published);
assert.ok(requests.every((request) => !/\/storage\/|\/r2\//u.test(request)));
console.log('Verified Static Assets upload and activation without Cloudflare access.');
