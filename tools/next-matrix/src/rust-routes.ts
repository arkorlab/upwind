import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { glob, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import type { DeploymentBundle, FunctionSpec } from '@stayingupwind/core/bundle';

import { withNextServer } from './next-server.ts';
import { cancellationLogged, disconnectAfterFlush } from './stream-cancellation.ts';
import { workerSpec } from './worker-function.ts';

const TIMEOUT_MS = 60_000;
const POLL_MS = 100;
const OK = 200;
const NO_CONTENT = 204;
const NOT_FOUND = 404;
const METHOD_NOT_ALLOWED = 405;
const MAX_BYTE = 255;
const RUST_ROUTES = 4;
const PLAIN = '/api/plain';
const binary = Uint8Array.of(0, MAX_BYTE, 1, 2);

function request(origin: URL, pathname: string, init?: RequestInit): Promise<Response> {
  return fetch(new URL(`/site${pathname}`, origin), {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
  });
}

/** Exercise the same method dispatch, streams and Next.js routing through each entry point. */
async function verify(origin: URL): Promise<void> {
  for (const pathname of [PLAIN, '/api/js']) {
    const response = await request(origin, pathname);
    assert.equal(response.status, OK, pathname);
    assert.equal(await response.text(), 'hello', pathname);
  }

  // Request method and headers survive both direct and rewritten dispatch.
  const route = '/api/items/abc';
  const alias = '/alias/a%2Fb?tag=x';
  const rewritten = await request(origin, alias);
  assert.equal(rewritten.status, OK);
  assert.equal(await rewritten.text(), 'a/b');
  const url = new URL(String(rewritten.headers.get('x-request-url')));
  assert.equal(url.searchParams.get('tag'), 'x');
  for (const target of [route, alias]) {
    const response = await request(origin, target, {
      method: 'POST',
      body: binary,
      headers: { 'x-rust-test': 'received' },
    });
    assert.equal(response.status, OK);
    assert.equal(response.headers.get('x-rust-test'), 'received');
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), binary);
  }
  for (const method of ['DELETE', 'HEAD', 'OPTIONS', 'PATCH', 'PUT']) {
    const response = await request(origin, route, { method });
    assert.equal(response.status, OK, method);
    assert.equal(response.headers.get('x-method'), method);
    assert.equal(await response.text(), '');
  }
  // The fixture suspends each GET before reading its request and its route parameters.
  await Promise.all(
    ['first', 'second'].map(async (id) => {
      const incoming = await request(origin, `/api/items/${id}`, {
        headers: { 'x-request-id': id },
      });
      assert.equal(incoming.headers.get('x-request-id'), id);
      assert.equal(await incoming.text(), id);
    }),
  );
  const head = await request(origin, PLAIN, { method: 'HEAD' });
  assert.equal(head.status, OK);
  assert.equal(await head.text(), '');
  const options = await request(origin, PLAIN, { method: 'OPTIONS' });
  assert.equal(options.status, NO_CONTENT);
  assert.equal(options.headers.get('allow'), 'GET, HEAD, OPTIONS');
  const refused = await request(origin, PLAIN, { method: 'PUT' });
  assert.equal(refused.status, METHOD_NOT_ALLOWED);
  await refused.body?.cancel();

  assert.deepEqual(await (await request(origin, '/api/files')).json(), {});
  assert.deepEqual(await (await request(origin, '/api/files/a%2Fb/c')).json(), {
    parts: ['a/b', 'c'],
  });

  const stream = await request(origin, '/api/stream', {
    headers: { 'accept-encoding': 'identity' },
  });
  assert.equal(stream.status, OK);
  assert.equal(await stream.text(), 'first\nlast\n');
  // The cancellation variant stays open, so its first bytes can arrive only if the body streams.
  await disconnectAfterFlush(origin);
}

async function waitForBody(origin: URL, pathname: string, expected: string): Promise<void> {
  const until = Date.now() + TIMEOUT_MS;
  while ((await (await request(origin, pathname)).text()) !== expected) {
    assert.ok(Date.now() < until, `next dev did not serve the changed Rust handler at ${pathname}`);
    await delay(POLL_MS);
  }
}

/** Begin with only JavaScript, add the first Rust routes, then edit one without restarting. */
async function verifyDev(project: string, bundler?: 'webpack'): Promise<void> {
  const adapter = path.join(
    fileURLToPath(new URL('../../..', import.meta.url)),
    'packages/adapter/dist/index.js',
  );
  const routes = path.join(project, 'app/(handlers)');
  const parked = path.join(project, 'parked-handlers');
  const generated = glob('**/route.upwind-rust.js', { cwd: routes });
  for await (const file of generated) {
    await rm(path.join(routes, file));
  }
  await rename(routes, parked);
  try {
    const args = bundler === 'webpack' ? (['dev', '--webpack'] as const) : (['dev'] as const);
    await withNextServer(project, args, { NEXT_ADAPTER_PATH: adapter }, async (origin) => {
      assert.equal(await (await request(origin, '/api/js')).text(), 'hello');
      const missing = await request(origin, PLAIN);
      assert.equal(missing.status, NOT_FOUND);
      await missing.body?.cancel();
      await rename(parked, routes);
      // Each route becomes visible when its own Rust compilation finishes.
      await Promise.all([
        waitForBody(origin, PLAIN, 'hello'),
        waitForBody(origin, '/api/items/ready', 'ready'),
        waitForBody(origin, '/api/files', '{}'),
        waitForBody(origin, '/api/stream', 'first\nlast\n'),
      ]);
      await verify(origin);
      const source = path.join(routes, 'api/plain/route.rs');
      const previous = await readFile(source, 'utf8');
      await writeFile(source, previous.replace('"hello"', '"edited"'));
      try {
        await waitForBody(origin, PLAIN, 'edited');
      } finally {
        await writeFile(source, previous);
      }
    });
  } finally {
    if (existsSync(parked)) await rename(parked, routes);
  }
}

async function verifyStack(out: string): Promise<void> {
  const { startStack } = await import('@stayingupwind/local');
  const lines: string[] = [];
  const stack = await startStack({
    bundleDir: out,
    log: (line) => {
      lines.push(line);
    },
  });
  try {
    await verify(stack.url);
    await cancellationLogged(lines, 'rust-stream-observed-cancellation');
  } finally {
    await stack.dispose();
  }
}

/** Check every shipped chunk for a surviving filesystem loader or request-time Wasm compiler. */
async function verifyWasmModules(spec: FunctionSpec, out: string): Promise<void> {
  const { modules } = workerSpec(spec);
  assert.ok(modules.some((module) => module.type === 'wasm'));
  for (const module of modules) {
    assert.ok(!module.name.endsWith('.wasm.bin'), module.name);
    if (module.type !== 'commonjs' && module.type !== 'esm') continue;
    const code = await readFile(path.join(out, 'blobs', module.blob.sha256), 'utf8');
    assert.doesNotMatch(code, /WebAssembly\.(?:compile|instantiate)Streaming\(/u, module.name);
    assert.doesNotMatch(code, /__UPWIND_PRECOMPILED_RUST_WASM__|upwind-rust-wasm\//u, module.name);
  }
}

export async function rustRoutesHold(
  bundle: DeploymentBundle,
  _dependencies: unknown,
  out: string,
  bundler?: 'webpack',
): Promise<string[]> {
  const rust = bundle.entrypoints.filter((entry) => entry.sourceLanguage === 'rust');
  assert.equal(rust.length, RUST_ROUTES);
  assert.equal(new Set(rust.map((entry) => entry.function)).size, 1);
  const owner = rust[0]?.function;
  assert.ok(owner !== undefined);
  const sibling = bundle.functions.split?.[owner];
  assert.ok(sibling);
  await verifyWasmModules(sibling, out);
  assert.ok(workerSpec(bundle.functions.app).modules.every((module) => module.type !== 'wasm'));
  const js = bundle.entrypoints.find((entry) => entry.pathname === '/site/api/js');
  assert.ok(js);
  assert.equal(js.function, undefined);
  await verifyStack(out);
  await verifyDev(path.dirname(out), bundler);
  return [];
}

export async function singleRustRoutesHold(
  bundle: DeploymentBundle,
  _dependencies: unknown,
  out: string,
): Promise<string[]> {
  assert.equal(bundle.functions.split, undefined);
  await verifyWasmModules(bundle.functions.app, out);
  await verifyStack(out);
  return [];
}
