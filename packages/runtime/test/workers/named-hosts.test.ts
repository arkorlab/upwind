import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { installNamedHosts, isLookedUp } from '../../src/named-hosts.ts';

/** What a name server says of `_mongodb._tcp.cluster0.example.net`, with a dot at each name's end. */
const ANSWERS: Readonly<Record<string, readonly string[]>> = {
  AAAA: ['2001:DB8:0:0:0:0:0:1'],
  SRV: ['0 5 27017 node1.example.net.', '0 5 27017 node2.example.net.', '0 0 0 .'],
  TXT: ['"authSource=admin&replicaSet=set."'],
};

const TYPES: Readonly<Record<string, number>> = { AAAA: 28, SRV: 33, TXT: 16 };

const SERVICE = '_mongodb._tcp.cluster0.example.net';

describe('the servers a client looks up', () => {
  type Records = Promise<readonly unknown[]>;

  beforeAll(() => {
    // Where workerd sends the application's lookups.
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const { searchParams } = new URL(new Request(input).url);
      const type = searchParams.get('type') ?? '';
      const name = searchParams.get('name');
      return Promise.resolve(
        Response.json({
          Status: 0,
          Question: [{ name, type: TYPES[type] }],
          Answer: ANSWERS[type]?.map((data) => ({ name, type: TYPES[type], TTL: 60, data })),
        }),
      );
    });
    installNamedHosts();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it.each<[string, () => Records]>([
    ['resolveSrv()', () => promisify(dns.resolveSrv)(SERVICE)],
    ["resolve(…, 'SRV')", () => promisify(dns.resolve)(SERVICE, 'SRV')],
    ['promises.resolveSrv()', () => dns.promises.resolveSrv(SERVICE)],
    ["promises.resolve(…, 'SRV')", () => dns.promises.resolve(SERVICE, 'SRV')],
    ['resolveSrv() of `node:dns/promises`', () => dnsPromises.resolveSrv(SERVICE)],
    [
      'resolveSrv() of a resolver',
      () => {
        const resolver = new dns.Resolver();
        return promisify(resolver.resolveSrv.bind(resolver))(SERVICE);
      },
    ],
    [
      'resolveSrv() of a resolver of `node:dns/promises`',
      () => new dnsPromises.Resolver().resolveSrv(SERVICE),
    ],
  ])('are named as Node.js names them: %s', async (_way, records) => {
    await expect(records()).resolves.toStrictEqual([
      { name: 'node1.example.net', port: 27_017, priority: 0, weight: 5 },
      { name: 'node2.example.net', port: 27_017, priority: 0, weight: 5 },
      { name: '', port: 0, priority: 0, weight: 0 },
    ]);
  });

  it('leave every other record as it is', async () => {
    await expect(dns.promises.resolve(SERVICE, 'TXT')).resolves.toStrictEqual([
      ['authSource=admin&replicaSet=set.'],
    ]);
    await expect(promisify(dns.resolve)(SERVICE, 'TXT')).resolves.toStrictEqual([
      ['authSource=admin&replicaSet=set.'],
    ]);
  });

  it('are known by their addresses, however one is written', async () => {
    await dns.promises.resolve6('node2.example.net');

    expect(isLookedUp('node2.example.net', '2001:db8::1')).toBe(true);
    expect(isLookedUp('node2.example.net', '2001:db8::2')).toBe(false);
    expect(isLookedUp('node3.example.net', '2001:db8::1')).toBe(false);
  });
});
