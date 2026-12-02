import assert from 'node:assert/strict';
import { get, type IncomingMessage } from 'node:http';
import { connect } from 'node:net';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';

import { type DeploymentBundle, PRIMARY_FUNCTION } from '@stayingupwind/core/bundle';
import { functionFor } from '@stayingupwind/core/manifest';

import { logLines } from './failure-log.ts';
import { functionWorker } from './function-worker.ts';
import { verifyGoMultipart } from './go-routes-multipart.ts';
import { withNativeGoApp } from './go-routes-native.ts';
import { workerSpec } from './worker-function.ts';

const OK = 200;
const ACCEPTED = 202;
const NO_CONTENT = 204;
const METHOD_NOT_ALLOWED = 405;
const NOT_FOUND = 404;
const TIMEOUT_MS = 15_000;
const LOG_POLL_MS = 25;
const CANCEL_TIMEOUT_MS = 5000;
const MAX_BYTE = 255;
const PAYLOAD = Uint8Array.of(0, MAX_BYTE, 1, 2);
const PLAIN = '/api/plain';
const COOKIES = ['first=1; Path=/', 'second=2; Path=/'];
const PREFIX = '/site';

function request(origin: URL, pathname: string, init?: RequestInit): Promise<Response> {
  return fetch(new URL(PREFIX + pathname, origin), {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
  });
}

/** Node's HTTP client leaves the wire encoding intact. Decoding exactly once must recover the text. */
async function verifyGzip(origin: URL, pathname: string): Promise<void> {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(
      new URL(PREFIX + pathname, origin),
      {
        headers: { 'accept-encoding': 'gzip' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      resolve,
    ).once('error', reject);
  });
  assert.equal(response.statusCode, OK, pathname);
  assert.equal(response.headers['content-encoding'], 'gzip', pathname);
  const compressed = await buffer(response);
  assert.equal(gunzipSync(compressed).toString(), 'first\nlast\n', pathname);
}

/** A TCP reset after a flush is an unambiguous disconnect. A FIN can be a client half-close. */
async function disconnectAfterFlush(origin: URL): Promise<void> {
  const socket = connect({
    host: origin.hostname,
    port: Number(origin.port),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  socket.write(
    `GET ${PREFIX}/api/stream?cancel=1 HTTP/1.1\r\nHost: ${origin.host}\r\nAccept-Encoding: identity\r\n\r\n`,
  );
  socket.setEncoding('utf8');
  let received = '';
  try {
    for await (const chunk of socket) {
      received += String(chunk);
      if (!received.includes('first\n')) continue;
      assert.match(received, /^HTTP\/1\.1 200 /u);
      assert.ok(!received.includes('cancellation timeout'));
      socket.resetAndDestroy();
      return;
    }
    assert.fail('Go stream ended before its first flush');
  } finally {
    socket.destroy();
  }
}

function item(id: string, pathname: string, query: string, origin: URL) {
  const uri = pathname + (query === '' ? '' : `?${query}`);
  return {
    id,
    path: pathname,
    query,
    proxy: 'visited',
    url: uri,
    uri,
    host: origin.host,
    scheme: '',
    urlHost: '',
  };
}

/** Exercise the native handler's path matching and parameter normalization. */
async function verifyParameterPaths(origin: URL): Promise<void> {
  const pathname = '/api/items/AbC';
  const matched = await request(origin, pathname);
  assert.equal(matched.status, OK);
  assert.deepEqual(await matched.json(), item('AbC', PREFIX + pathname, '', origin));
  const markedPath = '/api/items/_NEXTSEP_Name';
  const marked = await request(origin, markedPath);
  assert.equal(marked.status, OK);
  assert.deepEqual(await marked.json(), item('Name', PREFIX + markedPath, '', origin));
  const unmatched = await request(origin, '/API/ITEMS/AbC');
  assert.equal(unmatched.status, NOT_FOUND);
  await unmatched.body?.cancel();
}

/** Run the same assertions against the Next.js router (native executable) and the emitted Worker. */
async function verify(origin: URL): Promise<void> {
  await verifyGoMultipart(new URL(`${PREFIX}/api/upload/`, origin));
  await verifyParameterPaths(origin);
  for (const pathname of [PLAIN, '/api/js']) {
    const plain = await request(origin, pathname);
    assert.equal(plain.status, OK, pathname);
    assert.equal(await plain.text(), 'hello', pathname);
  }
  const rewritten = await request(origin, '/alias/a%2Fb?tag=x');
  assert.equal(rewritten.status, OK);
  assert.deepEqual(
    await rewritten.json(),
    item('a/b', '/site/api/items/a%2Fb', 'tag=x&via=rewrite', origin),
  );
  // A mutation landing on the Go owner after a rewrite must carry both its body and the proxy's headers.
  const mutation = await request(origin, '/alias/abc?tag=x', { method: 'POST', body: PAYLOAD });
  assert.equal(mutation.status, ACCEPTED);
  assert.equal(mutation.headers.get('x-go-proxy'), 'visited');
  assert.equal(mutation.headers.get('x-target'), '/site/api/items/abc?tag=x&via=rewrite');
  assert.deepEqual(new Uint8Array(await mutation.arrayBuffer()), PAYLOAD);
  const files = await request(origin, '/api/files/a%2Fb/c', {
    headers: { 'x-matched-path': PLAIN },
  });
  assert.equal(files.status, OK);
  assert.deepEqual(await files.json(), ['a/b', 'c']);
  const optional = await request(origin, '/api/optional');
  assert.equal(optional.status, OK);
  assert.equal(optional.headers.get('content-type'), 'application/json');
  assert.equal(await optional.json(), null);
  const present = await request(origin, '/api/optional/a/b');
  assert.deepEqual(await present.json(), ['a', 'b']);

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
    const response = await request(origin, '/api/items/id', {
      method,
      ...(method !== 'HEAD' && { body: PAYLOAD }),
    });
    assert.equal(response.status, ACCEPTED, method);
    assert.equal(response.headers.get('x-method'), method);
    assert.deepEqual(response.headers.getSetCookie(), COOKIES);
    assert.deepEqual(
      new Uint8Array(await response.arrayBuffer()),
      method === 'HEAD' ? new Uint8Array() : PAYLOAD,
    );
  }
  const head = await request(origin, PLAIN, { method: 'HEAD' });
  assert.equal(head.status, OK);
  assert.equal(await head.text(), '');
  const options = await request(origin, PLAIN, { method: 'OPTIONS' });
  assert.equal(options.status, NO_CONTENT);
  assert.equal(options.headers.get('allow'), 'GET, HEAD, OPTIONS');
  const refused = await request(origin, PLAIN, { method: 'PATCH' });
  assert.equal(refused.status, METHOD_NOT_ALLOWED);
  // As in native Next.js, automatic OPTIONS returns Allow and 405 does not.
  assert.equal(refused.headers.get('allow'), null);
  await refused.arrayBuffer();

  // Two overlapping requests must keep both their body and their dynamic path parameters.
  await Promise.all(
    ['first', 'second'].map(async (id) => {
      const [params, echo] = await Promise.all([
        request(origin, `/api/items/${id}`),
        request(origin, `/api/items/${id}`, { method: 'POST', body: id }),
      ]);
      assert.deepEqual(await params.json(), item(id, `/site/api/items/${id}`, '', origin));
      assert.equal(await echo.text(), id);
    }),
  );

  // Avoid transport compression coalescing the two native Go flushes.
  const headers = { 'accept-encoding': 'identity' };
  await verifyGzip(origin, '/api/encoded');
  await verifyGzip(origin, '/coded-rewrite');
  const stream = await request(origin, '/api/stream?headers', { headers });
  assert.equal(stream.headers.get('x-flush-state'), 'before first write');
  assert.equal(await stream.text(), 'first\nlast\n');
  // This handler flushes once, then waits for cancellation. A buffered bridge cannot return this chunk.
  await disconnectAfterFlush(origin);
  assert.equal(await (await request(origin, PLAIN)).text(), 'hello');
}

// Node fetch exposes wire bytes as Latin-1 code units; workerd exposes UTF-8 text to the handler.
async function verifyHeaderBytes(origin: URL): Promise<void> {
  const expected = Buffer.from('café雪');
  const wire = expected.toString('latin1');
  const response = await request(origin, '/api/items/headers', {
    method: 'POST',
    headers: { 'x-wire-text': wire },
  });
  assert.equal(response.status, OK);
  assert.equal(response.headers.get('x-go-text'), wire);
  assert.deepEqual(response.headers.getSetCookie(), COOKIES);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
}

export async function singleGoRoutesHold(
  bundle: DeploymentBundle,
  _dependencies: unknown,
  out: string,
): Promise<string[]> {
  assert.equal(bundle.functions.split, undefined);
  await withNativeGoApp(path.dirname(out), verify);
  const { Miniflare } = await import('miniflare');
  const log = logLines();
  const runtime = new Miniflare({
    handleStructuredLogs: log.handleStructuredLogs,
    workers: [
      {
        ...(await functionWorker('go-routes', bundle.functions.app, out)),
        dev: { unsafeDirectSockets: [{ host: '127.0.0.1', port: 0 }] },
      },
    ],
  });
  try {
    const origin = await runtime.unsafeGetDirectURL('go-routes');
    await verify(origin);
    await verifyHeaderBytes(origin);
    await cancellationLogged(log.lines);
    return [];
  } finally {
    await runtime.dispose();
  }
}

async function cancellationLogged(lines: readonly string[]): Promise<void> {
  const until = Date.now() + CANCEL_TIMEOUT_MS;
  while (lines.every((line) => !line.includes('go-stream-observed-cancellation'))) {
    assert.ok(Date.now() < until, 'Go did not observe cancellation of the response stream');
    await delay(LOG_POLL_MS);
  }
}

/** Serve the split deployment through the real edge and its application service bindings. */
export async function goRoutesHold(
  bundle: DeploymentBundle,
  _dependencies: unknown,
  out: string,
): Promise<string[]> {
  const owners = new Set(
    bundle.entrypoints.filter((entry) => entry.runtime === 'go').map((entry) => entry.function),
  );
  assert.equal(owners.size, 1);
  const [owner] = owners;
  assert.ok(owner !== undefined, 'Go routes must belong to a separate Function');
  const go = bundle.functions.split?.[owner];
  assert.ok(go);
  assert.ok(workerSpec(go).modules.some((module) => module.type === 'wasm'));
  assert.ok(workerSpec(bundle.functions.app).modules.every((module) => module.type !== 'wasm'));
  const js = bundle.entrypoints.find((entry) => entry.pathname === '/site/api/js');
  assert.ok(js);
  assert.equal(js.function, undefined);
  await withNativeGoApp(path.dirname(out), verify);
  const { startStack } = await import('@stayingupwind/local');
  const lines: string[] = [];
  const stack = await startStack({
    bundleDir: out,
    log: (line) => {
      lines.push(line);
    },
  });
  try {
    // The edge cannot predict the Go destination of this mutation. The first Worker routes it,
    // then returns 421 with the body and the proxy result for the Go owner to consume.
    const alias = new URL('/site/alias/abc?tag=x', stack.url);
    assert.equal(
      functionFor(stack.manifest, alias, new Headers(), 'POST') ?? PRIMARY_FUNCTION,
      PRIMARY_FUNCTION,
    );
    await verify(stack.url);
    await verifyHeaderBytes(stack.url);
    const probe = new URL(`/function/${PRIMARY_FUNCTION}`, stack.backstage);
    probe.searchParams.set('path', '/site/api/plain');
    const handedOff = await fetch(probe, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    assert.equal(
      handedOff.headers.get('x-arkor-edge')?.split(';').includes(`fn=${PRIMARY_FUNCTION}`),
      true,
    );
    assert.equal(await handedOff.text(), 'hello');
    await cancellationLogged(lines);
    return [];
  } finally {
    await stack.dispose();
  }
}
