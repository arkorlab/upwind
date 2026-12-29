import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';

import { freePort } from './free-port.ts';
import { withNativeGoApp } from './go-routes-native.ts';
import { workerSpec } from './worker-function.ts';

const OK = 200;
const MULTIPLE_CHOICES = 300;
const TEMPORARY_REDIRECT = 307;
const BAD_REQUEST = 400;
const TEAPOT = 418;
const TIMEOUT_MS = 15_000;
const STARTUP_POLL_MS = 25;
const FORWARDED = 'x-go-proxy';
const VISITED = 'visited';
const COOKIE_GATE = '/cookie-gate';

function request(origin: URL, pathname: string, init?: RequestInit): Promise<Response> {
  return fetch(new URL(`/site${pathname}`, origin), {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
  });
}

async function choiceResponse(origin: URL) {
  const response = await request(origin, '/probe/choices', {
    headers: { 'x-run': 'yes' },
    redirect: 'manual',
  });
  return {
    status: response.status,
    location: new URL(response.headers.get('location') ?? '', origin).pathname,
    body: await response.text(),
  };
}

// Next's standalone Adapter API executable returns terminal 300 bodies. next start has
// an extra middleware transport that discards them, so use the executable as the oracle.
async function nativeChoices(project: string) {
  const executable = await readFile(path.join(project, '.next/go-proxy-executable.txt'), 'utf8');
  const port = await freePort();
  const origin = new URL(`http://127.0.0.1:${String(port)}`);
  const server = spawn(executable, [], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'inherit',
  });
  const closed = once(server, 'close');
  try {
    await once(server, 'spawn');
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    for (;;) {
      try {
        return await choiceResponse(origin);
      } catch (error) {
        if (!(error instanceof TypeError) || server.exitCode !== null || server.signalCode !== null)
          throw error;
        await setTimeout(STARTUP_POLL_MS, undefined, { signal: timeout });
      }
    }
  } finally {
    server.kill();
    await closed;
  }
}

async function actionsHold(origin: URL, conditional: boolean): Promise<void> {
  const headers = { 'x-run': 'yes' };
  const direct = await request(origin, '/probe/direct', { headers });
  assert.equal(direct.status, TEAPOT);
  assert.equal(await direct.text(), 'from Go');
  const redirect = await request(origin, '/probe/redirect', { headers, redirect: 'manual' });
  assert.equal(redirect.status, TEMPORARY_REDIRECT);
  assert.equal(new URL(redirect.headers.get('location') ?? '', origin).pathname, '/site/inspect');
  await redirect.body?.cancel();

  const next = await request(origin, '/probe/next', { headers });
  assert.equal(next.status, OK);
  assert.equal(next.headers.get(FORWARDED), VISITED);
  assert.deepEqual(next.headers.getSetCookie(), [
    'first=one; Path=/; HttpOnly',
    'second=two; Path=/',
  ]);
  assert.deepEqual(await next.json(), {
    parts: ['probe', 'next'],
    body: '',
    proxyBody: null,
    rewritten: null,
  });

  // Reading a mutation in Go must leave a second copy available for the JS rewrite destination.
  const body = 'body via Go';
  const rewritten = await request(origin, '/probe/rewrite', { headers, method: 'POST', body });
  assert.equal(rewritten.status, OK);
  assert.deepEqual(await rewritten.json(), {
    parts: ['inspect'],
    body,
    proxyBody: body,
    rewritten: 'yes',
  });

  const noHeader = await request(origin, '/probe/direct');
  assert.equal(noHeader.status, conditional ? OK : TEAPOT);
  assert.equal(noHeader.headers.get(FORWARDED), conditional ? null : VISITED);
  await noHeader.body?.cancel();
  const outside = await request(origin, '/go');
  assert.equal(outside.headers.get(FORWARDED), null);
  assert.equal(await outside.text(), 'from route.go');

  if (!conditional) return;
  const hit = await request(origin, COOKIE_GATE, { headers: { cookie: 'gate=one' } });
  assert.equal(hit.headers.get(FORWARDED), VISITED);
  await hit.body?.cancel();
  // Other cookies hold commas, as lists and JSON do. The Go route has the same guard.
  const listed = { headers: { cookie: 'recent=1,2; gate=one' } };
  const beside = await request(origin, COOKIE_GATE, listed);
  assert.equal(beside.headers.get(FORWARDED), VISITED);
  await beside.body?.cancel();
  assert.equal(await (await request(origin, '/go', listed)).text(), 'from route.go');
  const ambiguous = await request(origin, COOKIE_GATE, {
    headers: { cookie: 'gate=one; gate=two' },
  });
  assert.equal(ambiguous.status, BAD_REQUEST);
  await ambiguous.body?.cancel();
}

async function goProxyHolds(
  bundle: DeploymentBundle,
  out: string,
  conditional: boolean,
): Promise<string[]> {
  assert.equal(bundle.middleware?.runtime, 'go');
  const middleware = bundle.functions.middleware;
  assert.ok(middleware);
  assert.equal(
    workerSpec(middleware).modules.some(({ type }) => type === 'wasm'),
    !conditional,
  );
  const guest = bundle.functions.goProxy;
  assert.equal(guest !== undefined, conditional);
  if (guest !== undefined) assert.ok(guest.modules.some(({ type }) => type === 'wasm'));

  await withNativeGoApp(path.dirname(out), (origin) => actionsHold(origin, conditional));
  const { startStack } = await import('@stayingupwind/local');
  const stack = await startStack({ bundleDir: out });
  try {
    await actionsHold(stack.url, conditional);
    const expected = await nativeChoices(path.dirname(out));
    assert.deepEqual(expected, {
      status: MULTIPLE_CHOICES,
      location: '/site/inspect',
      body: 'HTML or JSON',
    });
    assert.deepEqual(await choiceResponse(stack.url), expected);
    if (conditional) {
      // Next's native PORT adapter validates Go routes even when their path skips the proxy.
      const route = await request(stack.url, '/go', { headers: { cookie: 'gate=one; gate=two' } });
      assert.equal(route.status, BAD_REQUEST);
      await route.body?.cancel();
    }
    return [];
  } finally {
    await stack.dispose();
  }
}

export function conditionalGoProxyHolds(
  bundle: DeploymentBundle,
  _dependencies: unknown,
  out: string,
): Promise<string[]> {
  return goProxyHolds(bundle, out, true);
}

export function pathGoProxyHolds(
  bundle: DeploymentBundle,
  _dependencies: unknown,
  out: string,
): Promise<string[]> {
  return goProxyHolds(bundle, out, false);
}
