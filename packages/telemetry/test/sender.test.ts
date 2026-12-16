import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import { batchUrl, sendDetached } from '../src/posthog.ts';

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

describe('sendDetached', () => {
  it('posts the body from a process of its own, without NODE_OPTIONS', async () => {
    const server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    sendDetached(batchUrl(`http://127.0.0.1:${String(port)}/`), '{"batch":[]}', {
      ...process.env,
      // A project's loader that would fail the sender if it were passed on.
      NODE_OPTIONS: '--import ./does-not-exist.mjs',
    });
    const [request, response] = (await once(server, 'request')) as [
      IncomingMessage,
      ServerResponse,
    ];
    const body = await bodyOf(request);
    response.end('{}');
    server.close();

    expect({ path: request.url, type: request.headers['content-type'], body }).toStrictEqual({
      path: '/batch/',
      type: 'application/json',
      body: '{"batch":[]}',
    });
  });
});
