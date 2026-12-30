import { execFile } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { RELAY_ENV } from '../../src/account/client.ts';

describe('the CLI connection to the relay', () => {
  it('keeps a request alive while the relay waits longer than the global agent allows', async () => {
    const server = http.createServer((_request, response) => {
      setTimeout(() => response.end('served'), 150);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    // In a child, as in the workflow: the preload replaces the process's HTTPS client.
    const script = `
    import http from 'node:http'
    import https from 'node:https'
    import { once } from 'node:events'
    https.request = () => { throw new Error('a call escaped the relay') }
    http.globalAgent.options.timeout = 30
    await import('../../src/account/through-relay.ts')
    const request = https.request(new URL('https://api.cloudflare.com/client/v4/test'), { method: 'GET', timeout: 10 })
    request.on('timeout', () => request.destroy(new Error('timed out')))
    request.end(() => request.setTimeout(10))
    const [response] = await once(request, 'response')
    for await (const bytes of response) process.stdout.write(bytes)
  `;
    try {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        ['--input-type=module', '-e', script],
        {
          cwd: import.meta.dirname,
          env: { ...process.env, [RELAY_ENV]: `http://127.0.0.1:${String(port)}` },
        },
      );

      expect(stdout).toBe('served');
    } finally {
      server.close();
    }
  });
});
