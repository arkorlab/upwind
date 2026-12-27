import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';

import { run } from './command.ts';
import type { FixtureCoverage } from './coverage.ts';
import { functionWorker } from './function-worker.ts';
import { workerApp } from './worker-function.ts';

const ADAPTER = fileURLToPath(new URL('../../../packages/adapter/dist/index.js', import.meta.url));
const ROUTE = '/api/ssh';
const TIMEOUT_MS = 30_000;
/** What an install script compiles, where one runs and there is a compiler for it. */
const ADDONS = [
  'node_modules/ssh2/lib/protocol/crypto/build/Release/sshcrypto.node',
  'node_modules/cpu-features/build/Release/cpufeatures.node',
];

/** As much of ssh2 as the server below is written with: the package publishes no types. */
interface Ssh2 {
  readonly Server: new (
    options: { readonly hostKeys: readonly string[] },
    onConnection: (connection: EventEmitter) => void,
  ) => {
    address(): AddressInfo;
    close(): void;
    listen(port: number, host: string, callback: () => void): void;
  };
  readonly utils: { generateKeyPairSync(type: 'ed25519'): { readonly private: string } };
}
interface Authentication {
  readonly method: string;
  readonly password?: string;
  accept(): void;
  reject(methodsLeft: readonly string[]): void;
}
interface Channel {
  end(output: string): void;
  exit(code: number): void;
}

/** ssh2's own server on this machine, which answers a command with its name, while `check` runs. */
async function withSshServer(
  { Server, utils }: Ssh2,
  check: (account: Readonly<Record<string, unknown>>) => Promise<void>,
): Promise<void> {
  const password = crypto.randomUUID();
  const hostKeys = [utils.generateKeyPairSync('ed25519').private];
  const server = new Server({ hostKeys }, (connection) => {
    connection.on('error', () => {
      // A client that went away: what it was asked for says so.
    });
    connection.on('authentication', (asked: Authentication) => {
      if (asked.method === 'password' && asked.password === password) asked.accept();
      else asked.reject(['password']);
    });
    connection.on('session', (accept: () => EventEmitter) => {
      accept().on('exec', (start: () => Channel, _: unknown, asked: { command: string }) => {
        const channel = start();
        channel.exit(0);
        channel.end(`ran ${asked.command}`);
      });
    });
  });
  const listening: PromiseWithResolvers<void> = Promise.withResolvers();
  server.listen(0, '127.0.0.1', listening.resolve);
  await listening.promise;
  try {
    await check({
      host: '127.0.0.1',
      port: server.address().port,
      username: 'upwind',
      password,
      command: 'uptime',
    });
  } finally {
    server.close();
  }
}

/** The project built for Node.js, and its server while `check` asks it. */
async function onNode(app: string, check: (origin: string) => Promise<void>): Promise<void> {
  const next = path.join(app, 'node_modules/next/dist/bin/next');
  await run(process.execPath, [next, 'build'], app, {
    env: { NEXT_ADAPTER_PATH: ADAPTER, UPWIND_BUILD_TARGET: 'node' },
  });
  const server = spawn(process.execPath, [path.join(app, '.arkor/node/server.mjs')], {
    cwd: app,
    env: {
      ...process.env,
      PORT: '0',
      UPWIND_NODE_CACHE_DIR: path.join(app, '.node-cache'),
      UPWIND_NODE_HOSTNAME: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: TIMEOUT_MS,
  });
  try {
    const lines = createInterface({ input: server.stdout });
    let origin: string | undefined;
    for await (const line of lines) {
      origin = /http:\/\/127\.0\.0\.1:\d+/u.exec(line)?.[0];
      if (origin !== undefined) break;
    }
    assert.ok(origin !== undefined, 'The Node.js server ended before it said where it listens');
    await check(origin);
  } finally {
    server.kill();
  }
}

/**
 * A command over SSH, from the Function in workerd to ssh2's own server. The Turbopack build is of an
 * install that compiled ssh2's addons, and the Webpack one of an install that compiled neither; ssh2
 * has an addon in neither Function. The first is built for Node.js as well, where ssh2 has it.
 */
export async function ssh2Holds(
  bundle: DeploymentBundle,
  _dependencies: unknown,
  out: string,
  bundler?: FixtureCoverage['bundler'],
): Promise<string[]> {
  const app = path.dirname(out);
  const compiled = ADDONS.filter((file) => existsSync(path.join(app, file)));
  assert.deepEqual(compiled, bundler === 'webpack' ? [] : ADDONS, 'The addons the install has');

  const ssh2 = createRequire(path.join(app, 'package.json'))('ssh2') as Ssh2;
  const { Miniflare } = await import('miniflare');
  await withSshServer(ssh2, async (account) => {
    // Each request has a time limit of its own: a whole build runs between the two.
    const asking = () => {
      return {
        method: 'POST',
        body: JSON.stringify(account),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      };
    };
    const runtime = new Miniflare({
      workers: [await functionWorker('ssh2', workerApp(bundle), out)],
    });
    try {
      const response = await runtime.dispatchFetch(`https://ssh2.test${ROUTE}`, asking());
      assert.deepEqual(await response.json(), { output: 'ran uptime', addon: false });
    } finally {
      await runtime.dispose();
    }
    if (bundler === 'webpack') return;
    await onNode(app, async (origin) => {
      const response = await fetch(`${origin}${ROUTE}`, asking());
      assert.deepEqual(await response.json(), { output: 'ran uptime', addon: true });
    });
  });
  return [];
}
