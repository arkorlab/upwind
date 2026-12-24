import { sha256Hex } from '@stayingupwind/core/artifact';
import { r2BlobKey } from '@stayingupwind/core/cache';
import { createId, encodeUtf8 } from '@stayingupwind/core/util';
import { signCacheToken } from '@stayingupwind/host/cache';
import { createExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Gateway } from '../src/function/gateway.ts';
import { createGatewayApp } from '../src/gateway/app.ts';
import { scopeStub } from '../src/scope/stub.ts';
import { STANDALONE_AUTHORITY } from '../src/standalone/host.ts';

/**
 * Bytes that several regenerations upload at once: the same payload of two pages, under the one key
 * their content names. R2 takes one write of a key a second and refuses the others, where the
 * storage these tests run on takes each.
 */

const BYTES = encodeUtf8('0:{"P":null}');
const REFUSED = 'put: Reduce your concurrent request rate for the same object. (10058)';

async function scopeForTest() {
  const scopeId = createId('dpl');
  const scope = {
    scopeId,
    organizationId: 'owner',
    projectId: 'site',
    environmentId: 'production',
    deploymentId: scopeId,
    keySchemaVersion: 1,
    buildId: 'build',
  } as const;
  await scopeStub(env, scopeId).seedScope({ scope }, Date.now());
  const app = createGatewayApp(STANDALONE_AUTHORITY);
  const gateway = new Gateway({
    scopeId,
    token: await signCacheToken(env.CACHE_TOKEN_KEY ?? '', scopeId, STANDALONE_AUTHORITY.naming),
    gatewayUrl: 'https://cache.invalid',
    naming: { copyCache: 'same-key-copies', copyKeyOrigin: 'https://copies.invalid' },
    fetchImpl: (request) => Promise.resolve(app.fetch(request, env, createExecutionContext())),
  });
  /** Render `pathname`, and upload the payload it shares with the others. */
  const upload = async (pathname: string) => {
    const lease = await gateway.startAttempt({
      entry: { kind: 'app-page', route: '/[slug]', pathname },
      reason: 'miss',
    });
    if (lease.kind !== 'leased') throw new Error(`${pathname} is rendered by another`);
    const { attemptId, fencingToken } = lease;
    const contentType = 'text/x-component';
    return gateway.uploadArtifact({
      attemptId,
      fencingToken,
      role: 'rsc',
      contentType,
      bytes: BYTES,
    });
  };
  return { upload, key: r2BlobKey(scopeId, await sha256Hex(BYTES)) };
}

async function storedAt(key: string): Promise<Uint8Array | undefined> {
  const object = await env.ARTIFACTS.get(key);
  return object === null ? undefined : new Uint8Array(await object.arrayBuffer());
}

describe('bytes uploaded for two regenerations within one second', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('are stored by the first, and enough for the second', async () => {
    const { upload, key } = await scopeForTest();
    await upload('/first');
    // The second asked whether they were stored just before they were.
    vi.spyOn(env.ARTIFACTS, 'head').mockResolvedValueOnce(null);
    const put = vi.spyOn(env.ARTIFACTS, 'put').mockRejectedValue(new Error(REFUSED));

    await expect(upload('/second')).resolves.toMatchObject({ byteLength: BYTES.byteLength });

    expect(put).toHaveBeenCalledTimes(1);

    await expect(storedAt(key)).resolves.toStrictEqual(BYTES);
  });

  it('are stored a second later by the one refused, where the other left nothing', async () => {
    const { upload, key } = await scopeForTest();
    const put = vi.spyOn(env.ARTIFACTS, 'put').mockRejectedValueOnce(new Error(REFUSED));

    await expect(upload('/first')).resolves.toMatchObject({ byteLength: BYTES.byteLength });

    expect(put).toHaveBeenCalledTimes(2);

    await expect(storedAt(key)).resolves.toStrictEqual(BYTES);
  });

  it('are not written again where storage failed for another reason', async () => {
    const { upload, key } = await scopeForTest();
    const put = vi
      .spyOn(env.ARTIFACTS, 'put')
      .mockRejectedValueOnce(new Error('put: We encountered an internal error. (10001)'));

    await expect(upload('/first')).rejects.toMatchObject({ status: 500 });

    expect(put).toHaveBeenCalledTimes(1);

    await expect(storedAt(key)).resolves.toBeUndefined();
  });
});
