import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  decodeGenerationPack,
  kvGenerationKey,
  policyFromCacheControl,
  r2BlobKey,
} from '@stayingupwind/core/cache';
import { createId, decodeUtf8, encodeUtf8 } from '@stayingupwind/core/util';
import { MAX_ENTRY_SUFFIXES, MAX_FIRST_GET_BYTES, signCacheToken } from '@stayingupwind/host/cache';
import type { AttemptOutcome, AttemptRequest, FetchLike } from '@stayingupwind/runtime/cache-host';
import { createExecutionContext, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { assert, describe, expect, it, vi } from 'vitest';

import { cacheHostFor } from '../src/function/cache-host.ts';
import { createGatewayApp } from '../src/gateway/app.ts';
import { scopeStub } from '../src/scope/stub.ts';
import { STANDALONE_AUTHORITY } from '../src/standalone/host.ts';

async function setup() {
  const scopeId = createId('dpl');
  const stub = scopeStub(env, scopeId);
  await stub.seedScope(
    {
      scope: {
        scopeId,
        organizationId: 'owner',
        projectId: 'site',
        environmentId: 'production',
        deploymentId: scopeId,
        keySchemaVersion: 1,
        buildId: 'build',
      },
    },
    Date.now(),
  );
  const app = createGatewayApp(STANDALONE_AUTHORITY);
  const token = await signCacheToken(
    env.CACHE_TOKEN_KEY ?? '',
    scopeId,
    STANDALONE_AUTHORITY.naming,
  );
  const send = vi.fn<FetchLike>((request) =>
    Promise.resolve(app.fetch(request, env, createExecutionContext())),
  );
  const createHost = cacheHostFor({
    copyCache: 'first-get',
    copyKeyOrigin: 'https://copies.invalid',
  });
  const binding = createHost({
    env: {
      NEXT_DEPLOYMENT_ID: scopeId,
      ARKOR_CACHE_TOKEN: token,
      ARKOR_CACHE_GATEWAY_URL: 'https://cache.invalid',
      ARKOR_CACHE_READ_GATEWAY_URL: 'https://read.invalid',
    },
    fetchImpl: send,
  });
  if (binding === undefined) throw new Error('Missing Function cache host');
  return { scopeId, host: binding.host, send, stub };
}

const entry = { kind: 'app-route', route: '/daily/[id]', pathname: '/daily/monday' } as const;
const miss = { entry, reason: 'miss', replaces: null } as const;

async function firstGet(text: string): Promise<NonNullable<AttemptRequest['firstGet']>> {
  const body = encodeUtf8(text);
  const contentType = 'text/plain';
  const headers = { 'content-type': contentType };
  const artifact = {
    role: 'route-body' as const,
    sha256: await sha256Hex(body),
    byteLength: body.byteLength,
    contentType,
  };
  return {
    body,
    commit: {
      observedTagRevision: 0,
      heldTagRevisions: {},
      generation: {
        reason: 'miss',
        cacheTimestamp: Date.now(),
        producedAt: Date.now(),
        policy: policyFromCacheControl({ revalidate: 60, expire: 600 }),
        status: 200,
        headers,
        tags: [{ kind: 'next-explicit', value: 'shared' }],
        outputs: [
          {
            representationKey: 'route-body',
            pathname: entry.pathname,
            status: 200,
            headers,
            compute: 'static',
            response: 'complete',
            htmlSize: null,
            artifacts: [artifact],
          },
        ],
      },
    },
  };
}

function grantOf(answer: AttemptOutcome) {
  if (answer.kind !== 'leased') throw new Error('no lease');
  return answer;
}

function published(answer: AttemptOutcome) {
  const lease = grantOf(answer);
  if (lease.completed?.kind !== 'published') throw new Error('GET did not publish');
  return { ...lease, completed: lease.completed };
}

async function stored(scopeId: string, entryId: string) {
  const record = await env.CACHE_STATE.get(kvGenerationKey(scopeId, entryId), 'arrayBuffer');
  if (record === null) throw new Error('missing GET record');
  const decoded = decodeGenerationPack(new Uint8Array(record));
  if (decoded.kind !== 'ok') throw new Error('invalid GET record');
  return decodeUtf8(decoded.pack.html);
}

async function storedArtifact(scopeId: string, body: Uint8Array) {
  const key = r2BlobKey(scopeId, await sha256Hex(body));
  return env.ARTIFACTS.get(key);
}

describe('a small unbuilt GET on the cache gateway', () => {
  it('publishes with one authenticated request and retains the winner on a later cold miss', async () => {
    const { scopeId, host, send } = await setup();
    const first = await firstGet('winner');
    const lease = published(await host.startAttempt({ ...miss, firstGet: first }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(lease.completed.record).toBeDefined();
    await expect(stored(scopeId, lease.entryId)).resolves.toBe('winner');
    const object = await storedArtifact(scopeId, first.body);
    await expect(object?.text()).resolves.toBe('winner');
    const later = await firstGet('another response');
    const next = await host.startAttempt({ ...miss, firstGet: later });
    expect(next.current?.generationId).toBe(lease.completed.generationId);
    expect(next).not.toHaveProperty('completed');
    await expect(storedArtifact(scopeId, later.body)).resolves.toBeNull();
  });

  it('reuses an existing verified object without rewriting it for the first GET', async () => {
    const { host, scopeId } = await setup();
    const first = await firstGet('same content');
    const digest = await sha256Hex(first.body);
    const key = r2BlobKey(scopeId, digest);
    const previous = await env.ARTIFACTS.put(key, 'same content', {
      sha256: digest,
      httpMetadata: { contentType: 'text/plain' },
    });
    const grant = published(await host.startAttempt({ ...miss, firstGet: first }));
    await expect(stored(scopeId, grant.entryId)).resolves.toBe('same content');
    expect((await env.ARTIFACTS.head(key))?.version).toBe(previous.version);
  });

  it('states the exact JSON byte length of a small grant for multi-byte content', async () => {
    const { host, send } = await setup();
    const original = send.getMockImplementation();
    assert.isDefined(original);
    const sizes: { length: number; count: number }[] = [];
    send.mockImplementation(async (request) => {
      const response = await original(request);
      const bytes = await response.clone().arrayBuffer();
      sizes.push({
        length: Number(response.headers.get('content-length')),
        count: bytes.byteLength,
      });
      return response;
    });
    const first = await firstGet('Wednesday 水曜');
    const grant = published(await host.startAttempt({ ...miss, firstGet: first }));
    expect(grant.completed.record).toBeDefined();
    expect(sizes).toHaveLength(1);
    expect(sizes[0]?.length).toBe(sizes[0]?.count);
    expect(sizes[0]?.count).toBeLessThan(16_384);
  });

  it.each([
    { count: 300, complete: true },
    { count: MAX_ENTRY_SUFFIXES - 1, complete: true },
    { count: MAX_ENTRY_SUFFIXES + 1, complete: true },
    { count: 900, complete: true },
    { count: 2046, complete: true },
    { count: 2047, complete: false },
    { count: 2049, complete: false },
  ])(
    'skips KV only for a complete index on the same lease ($count entries)',
    async ({ count, complete }) => {
      const { host, stub, send } = await setup();
      // Populate the covering index without making hundreds of separate lease requests.
      const ids = Array.from({ length: count }, (_, n) => n.toString(36).padStart(3, '0'));
      await runInDurableObject(stub, (_, state) => {
        const { sql } = state.storage;
        sql.exec(
          `INSERT INTO entries (entry_id, kind, cache_key_digest, key_descriptor,
           created_at, created_revision, revision, record_revision, kv_revision,
           publication, regeneration, failed_count, updated_at, fencing_max, seq_max)
         SELECT 'ent_' || value, 'app-route', value, '{}',
           ?, 1, 1, 1, 1, 'none', 'idle', 0, ?, 0, 0 FROM json_each(?)`,
          Date.now(),
          Date.now(),
          JSON.stringify(ids),
        );
        // With a stale low count only the sentinel row can detect a truncated scan.
        sql.exec('UPDATE scope SET entry_count = entry_count + ?', complete ? ids.length : 1);
      });
      const grant = grantOf(await host.startAttempt(miss));
      expect(send).toHaveBeenCalledTimes(1);
      expect(host.absentFromScope?.(grant.entryId, 5000)).toBe(false);
      expect(ids.some((id) => host.absentFromScope?.(`existing-${id}`, 5000) === true)).toBe(false);
      // A collision can add a KV read. It can never hide an existing entry.
      const fresh = Array.from(
        { length: 100 },
        (_, index) => `new-w${String(index).padStart(2, '0')}`,
      );
      const skipped = fresh.filter((id) => host.absentFromScope?.(id, 5000) === true);
      expect(skipped.length).toBeGreaterThanOrEqual(complete ? 76 : 0);
      expect(skipped.length).toBeLessThanOrEqual(complete ? fresh.length : 0);
      expect(skipped.some((id) => host.absentFromScope?.(id, 5000) === true)).toBe(false);
    },
  );

  it('reports an absent suffix only once and never reports the grant itself as absent', async () => {
    const { host } = await setup();
    const grant = grantOf(await host.startAttempt(miss));
    const known = grant.entryId;
    const other = known.slice(0, -1) + (known.endsWith('z') ? 'a' : 'z');
    expect(host.absentFromScope?.(known, 5000)).toBe(false);
    expect(host.absentFromScope?.(other, 5000)).toBe(true);
    expect(host.absentFromScope?.(other, 5000)).toBe(false);
  });

  it('leaves a live lease with its holder and writes no competing bytes', async () => {
    const { scopeId, host } = await setup();
    const first = await host.startAttempt(miss);
    const later = await firstGet('later');
    await expect(host.startAttempt({ ...miss, firstGet: later })).resolves.toMatchObject({
      kind: 'busy',
      attemptId: first.attemptId,
    });
    await expect(storedArtifact(scopeId, later.body)).resolves.toBeNull();
  });

  it('cannot publish a render that missed an invalidation before its lease', async () => {
    const { scopeId, host } = await setup();
    const first = await firstGet('before the mark');
    await host.invalidate({ tags: ['shared'], api: 'updateTag' });
    const lease = grantOf(await host.startAttempt({ ...miss, firstGet: first }));
    expect(lease.completed).toMatchObject({ kind: 'refused', reason: 'stale-dependencies' });
    const key = kvGenerationKey(scopeId, lease.entryId);
    await expect(env.CACHE_STATE.get(key)).resolves.toBeNull();
  });

  it('checks the digest and size before taking a lease', async () => {
    const { host } = await setup();
    const first = await firstGet('good');
    await expect(
      host.startAttempt({ ...miss, firstGet: { ...first, body: encodeUtf8('oops') } }),
    ).rejects.toMatchObject({ code: 'artifact_mismatch' });
    const oversized = await firstGet('a'.repeat(MAX_FIRST_GET_BYTES + 1));
    await expect(host.startAttempt({ ...miss, firstGet: oversized })).rejects.toMatchObject({
      code: 'invalid_request',
    });
    await expect(host.startAttempt({ ...miss, firstGet: first })).resolves.toMatchObject({
      kind: 'leased',
      completed: { kind: 'published' },
    });
  });
  it.each(['older gateway', 'large metadata'])(
    'can still upload and commit through an ordinary lease for %s',
    async (mode) => {
      const { host, scopeId, send } = await setup();
      const first = await firstGet('small');
      const { commit } = first;
      const original = send.getMockImplementation();
      assert.isDefined(original);
      send.mockImplementationOnce(async (request) => {
        const observed = await request.json<Record<string, unknown>>();
        expect(Object.hasOwn(observed, 'firstGet')).toBe(mode === 'older gateway');
        return original(
          new Request(request.url, {
            method: 'POST',
            headers: request.headers,
            body: JSON.stringify(miss),
          }),
        );
      });
      const fields =
        mode === 'older gateway'
          ? commit
          : {
              ...commit,
              generation: {
                ...commit.generation,
                headers: { 'x-many': 'あ'.repeat(6000) },
              },
            };
      const lease = grantOf(
        await host.startAttempt({ ...miss, firstGet: { ...first, commit: fields } }),
      );
      expect(lease.completed).toBeUndefined();
      const { attemptId, fencingToken } = lease;
      await host.uploadArtifact({
        attemptId,
        fencingToken,
        role: 'route-body',
        contentType: 'text/plain',
        bytes: first.body,
      });
      const answer = await host.commit(attemptId, { ...commit, fencingToken });
      expect(answer.kind).toBe('published');
      await expect(stored(scopeId, lease.entryId)).resolves.toBe('small');
      expect(send).toHaveBeenCalledTimes(3);
    },
  );

  it('leaves refreshes on the ordinary lease and commit path', async () => {
    const { host } = await setup();
    const first = await firstGet('fresh');
    await expect(
      host.startAttempt({ ...miss, reason: 'manual', firstGet: first }),
    ).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(
      host.startAttempt({ ...miss, replaces: 'previous', firstGet: first }),
    ).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(host.startAttempt({ ...miss, firstGet: first })).resolves.toMatchObject({
      kind: 'leased',
      completed: { kind: 'published' },
    });
  });
});
