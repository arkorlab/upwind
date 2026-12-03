import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import worker from '../src/blob/worker.ts';

describe('blob Worker', () => {
  it('serves the requested bytes regardless of the range unit casing', async () => {
    const hash = 'a'.repeat(64);
    await env.ARTIFACTS.put(`blobs/${hash}`, 'body', {
      httpMetadata: { contentType: 'text/plain' },
    });

    const response = await worker.fetch(
      new Request(`https://blob.example/${hash}`, { headers: { range: 'Bytes=0-1' } }),
      env,
    );

    expect([response.status, await response.text()]).toStrictEqual([206, 'bo']);
    expect(response.headers.get('content-range')).toBe('bytes 0-1/4');
  });
});
