import assert from 'node:assert/strict';

/* eslint-disable @typescript-eslint/require-await -- async fixture callbacks stand in for provider I/O. */
import { describe, it } from 'vitest';

import { createCloudflareClient } from '../../../src/deploy/cloudflare/client.ts';
import { putScript } from '../../../src/deploy/cloudflare/workers.ts';

const script = '/accounts/fixture-account/workers/scripts/fixture-owner';

function envelope(result: unknown): Response {
  return Response.json({ success: true, errors: [], messages: [], result });
}

function fakeTransport() {
  const calls: string[] = [];
  let ownerExists = false;
  const client = createCloudflareClient({
    baseUrl: 'https://fixture.invalid',
    apiToken: 'fixture-token-not-a-credential',
    fetch: async (_url, init) => {
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method === 'PUT' && !ownerExists) {
        ownerExists = true;
        throw new Error('fixture: provider committed, response lost');
      }
      return envelope({ ownerExists });
    },
    sleep: () => Promise.resolve(),
    random: () => 0,
  });
  return { client, calls };
}

describe('owner transport review', () => {
  it('current generic putScript retries a committed request after response loss', async () => {
    const { client, calls } = fakeTransport();
    await putScript({ client, accountId: 'fixture-account' }, 'fixture-owner', new FormData());
    assert.deepEqual(calls, ['PUT', 'PUT']);
  });

  it('a nonrepeatable write leaves a single PUT and allows independent readback', async () => {
    const { client, calls } = fakeTransport();
    await assert.rejects(
      client.request('PUT', script, { body: new FormData(), repeatable: false }),
      /response lost/u,
    );
    const answer = await client.request<{ ownerExists: boolean }>('GET', script);
    assert.equal(answer.result.ownerExists, true);
    assert.deepEqual(calls, ['PUT', 'GET']);
  });
});
