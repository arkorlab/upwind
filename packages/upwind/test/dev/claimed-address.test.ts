import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import { dropClaimedAddress } from '../../src/dev/claimed-address.ts';

describe('the address a request to `upwind dev` claims', () => {
  /** Next.js writes the connection's own in `x-forwarded-for`, but only where a request names none. */
  it('is not there for Next.js to find, under any name an application reads one', async () => {
    const seen: IncomingHttpHeaders[] = [];
    const server = createServer((request, response) => {
      dropClaimedAddress(request);
      seen.push(request.headers);
      response.end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}`, {
        headers: {
          'cf-connecting-ip': '203.0.113.7',
          'x-forwarded-for': '203.0.113.7',
          'x-real-ip': '203.0.113.7',
          // A tunnel or a proxy in front says the host with it, which Server Actions are judged by.
          'x-forwarded-host': 'tunnel.example',
        },
      });
      await response.arrayBuffer();
    } finally {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    }

    expect(JSON.stringify(seen)).not.toContain('203.0.113.7');
    expect(seen).toMatchObject([{ 'x-forwarded-host': 'tunnel.example' }]);
  });
});
