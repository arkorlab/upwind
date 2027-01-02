import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import { keepAliveTimeoutOf, listeningOn, renderOrigin } from '../src/native/listening.ts';

/** A server listening as the native server listens: on the port asked for, on the given address. */
async function listened(
  port: number,
  hostname: string,
): Promise<{ server: Server; address: AddressInfo }> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, hostname, () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no address');
  return { server, address };
}

async function closed(server: Server): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

describe('the native server once it listens', () => {
  it('writes the port the system picked for port 0 back to PORT, as next start does', async () => {
    const env: Record<string, string | undefined> = { PORT: '0' };
    const { server, address } = await listened(0, '127.0.0.1');
    try {
      const url = listeningOn(address, env);

      expect(address.port).toBeGreaterThan(0);
      expect(env['PORT']).toBe(String(address.port));
      expect(url).toBe(`http://127.0.0.1:${String(address.port)}`);
    } finally {
      await closed(server);
    }
  });

  it('prefers the configured public origin for renders and otherwise uses the bound port', () => {
    const address = { address: '0.0.0.0', family: 'IPv4', port: 43_321 };
    expect(renderOrigin(address, new URL('https://example.test:8443'))).toBe(
      'https://example.test:8443',
    );
    expect(renderOrigin(address)).toBe('http://127.0.0.1:43321');
    expect(renderOrigin({ address: '::', family: 'IPv6', port: 80 })).toBe('http://[::1]');
  });

  it('keeps a port asked for by number, and brackets an IPv6 address', () => {
    const env: Record<string, string | undefined> = { PORT: '3000' };

    expect(listeningOn({ address: '::1', family: 'IPv6', port: 3000 }, env)).toBe(
      'http://[::1]:3000',
    );
    expect(env['PORT']).toBe('3000');
  });

  /** Next.js's Server Actions ask it for the page an action redirects to (`__NEXT_PRIVATE_ORIGIN`). */
  it.each([
    { address: '0.0.0.0', family: 'IPv4', origin: 'http://127.0.0.1:3000' },
    { address: '::', family: 'IPv6', origin: 'http://[::1]:3000' },
    { address: '10.0.0.5', family: 'IPv4', origin: 'http://10.0.0.5:3000' },
    // As a URL says its origin, which the runtime knows its own requests by (`own-requests.ts`).
    { address: '0.0.0.0', family: 'IPv4', port: 80, origin: 'http://127.0.0.1' },
  ])(
    'has Next.js reach it at $origin, not at the Host a client sends',
    ({ origin, port = 3000, ...bound }) => {
      const env: Record<string, string | undefined> = {};
      listeningOn({ ...bound, port }, env);

      expect(env['__NEXT_PRIVATE_ORIGIN']).toBe(origin);
    },
  );

  it('leaves Next.js the public origin where the server was given one', () => {
    const env: Record<string, string | undefined> = {};
    listeningOn(
      { address: '0.0.0.0', family: 'IPv4', port: 3000 },
      env,
      new URL('https://app.example'),
    );

    expect(env).not.toHaveProperty('__NEXT_PRIVATE_ORIGIN');
  });
});

/** `UPWIND_NODE_KEEP_ALIVE_TIMEOUT`, which `upwind start --keepAliveTimeout` sets. */
describe('the native server’s keep-alive timeout', () => {
  it('leaves Node.js’s default where none is set', () => {
    expect(keepAliveTimeoutOf(undefined)).toBeUndefined();
    expect(keepAliveTimeoutOf('')).toBeUndefined();
  });

  it.each([
    ['1', 1],
    ['65000', 65_000],
    ['2147482647', 2_147_482_647],
  ])('takes %s ms', (value, timeout) => {
    expect(keepAliveTimeoutOf(value)).toBe(timeout);
  });

  /** Node.js adds a second to it, and a timer past 2147483647 ms is clamped. */
  it.each(['0', '-1', '1.5', '1e3', ' 65000', '2147482648', '2147483647', 'NaN'])(
    'refuses %j',
    (value) => {
      expect(() => keepAliveTimeoutOf(value)).toThrow('UPWIND_NODE_KEEP_ALIVE_TIMEOUT');
    },
  );
});
