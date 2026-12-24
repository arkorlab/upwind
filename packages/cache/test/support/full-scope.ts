import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  buildGenerationIdFor,
  decodeGenerationPack,
  deriveEntry,
  kvGenerationKey,
  policyFromCacheControl,
  r2BlobKey,
} from '@stayingupwind/core/cache';
import { createId, decodeUtf8, encodeUtf8 } from '@stayingupwind/core/util';
import { commitRequestSchema, type SeedEntriesInput } from '@stayingupwind/host/cache';
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { vi } from 'vitest';

import * as vars from '../../src/env.ts';
import { dataUploadKey } from '../../src/scope/data-uploads.ts';
import { isRefusal } from '../../src/scope/state.ts';
import { scopeStub } from '../../src/scope/stub.ts';

const HTML = 'text/html; charset=utf-8';
const ONE_HOUR = 3600;

interface Made {
  /** When Next.js says the page or the value was made: now, where it is left out. */
  readonly made?: number;
  readonly tag?: string;
}

interface Render extends Made {
  readonly expire?: number;
}

function pageOf(pathname: string) {
  return { kind: 'app-page' as const, route: pathname, pathname };
}

function htmlOutput<Artifact extends { readonly byteLength: number }>(
  pathname: string,
  artifact: Artifact,
) {
  return {
    representationKey: 'html',
    pathname,
    status: 200,
    headers: {},
    compute: 'static' as const,
    response: 'complete' as const,
    htmlSize: artifact.byteLength,
    artifacts: [artifact],
  };
}

async function htmlArtifact(html: string) {
  const bytes = encodeUtf8(html);
  const sha256 = await sha256Hex(bytes);
  return {
    bytes,
    artifact: {
      role: 'html' as const,
      sha256,
      byteLength: bytes.byteLength,
      contentType: HTML,
      encoding: 'identity' as const,
    },
  };
}

/** What a scope counts, beside what it has rows of. */
interface Held extends Record<string, SqlStorageValue> {
  readonly entries: number;
  readonly bytes: number;
  readonly rows: number;
  readonly blobs: number;
  /** Keys written down for storage to delete. */
  readonly waiting: number;
}

/** What a render or a write comes to is `published`, or the code it was refused with. */
export interface FullScope {
  readonly scopeId: string;
  readonly stub: ReturnType<typeof scopeStub>;
  /** Lease a page and end the attempt as failed, or leave the lease standing. */
  readonly begin: (pathname: string, end?: 'failed') => Promise<string>;
  /** An immediate invalidation: nothing made under the tag before it is served again. */
  readonly expireTag: (value: string) => Promise<void>;
  readonly held: () => Promise<Held>;
  /** Whether the scope has the value a fetch cache's key was written with. */
  readonly kept: (key: string) => Promise<boolean>;
  /** One render of a page as the runtime keeps it: the lease, the upload, the commit. */
  readonly render: (pathname: string, html: string, options?: Render) => Promise<string>;
  /** A page of the build's, as a deploy seeds it; `group` is what a host says of its prerender. */
  readonly seedPage: (pathname: string, group?: string | null) => Promise<void>;
  /** The page an edge would serve from KV, where there is a record of it. */
  readonly served: (pathname: string) => Promise<string | undefined>;
  readonly sql: <T>(body: (storage: SqlStorage) => T) => Promise<T>;
  /** Whether storage has the blob of a page's html still. */
  readonly stored: (html: string) => Promise<boolean>;
  /** The object's alarm, brought to `at`, and everything it does settled. */
  readonly tick: (at?: number) => Promise<void>;
  /** One write of the fetch cache, its value uploaded first as the gateway uploads it. */
  readonly write: (key: string, value: string, options?: Made) => Promise<string>;
}

/**
 * A scope whose object holds no more than `ceilings` allow it, worked by the calls its gateway
 * makes, and seen where an edge sees it: in the records KV holds.
 */
export async function fullScope(ceilings: Partial<vars.ScopeLimits>): Promise<FullScope> {
  const limits = { ...vars.limitsOf(vars.parseVars({})), ...ceilings };
  vi.spyOn(vars, 'limitsOf').mockReturnValue(limits);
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

  async function seedPage(pathname: string, group: string | null = '1'): Promise<void> {
    const { bytes, artifact } = await htmlArtifact(`the build's ${pathname}`);
    const storageRef = `build/${scopeId}/${artifact.sha256}`;
    await env.ARTIFACTS.put(storageRef, bytes as BufferSource);
    const { entryId } = await deriveEntry(scopeId, pageOf(pathname));
    const now = Date.now();
    const input: SeedEntriesInput = {
      scopeId,
      batchIndex: 0,
      entries: [
        {
          descriptor: pageOf(pathname),
          groupInstanceId: group,
          generation: {
            generationId: await buildGenerationIdFor(scopeId, entryId),
            cacheTimestamp: now,
            producedAt: now,
            policy: policyFromCacheControl({ revalidate: 60, expire: ONE_HOUR }),
            status: 200,
            headers: { 'content-type': HTML },
            tags: [],
            dependencyCoverage: 'complete',
            outputs: [htmlOutput(pathname, { ...artifact, storageRef })],
          },
        },
      ],
    };
    await stub.seedEntries(input, now);
  }

  async function render(pathname: string, html: string, options: Render = {}): Promise<string> {
    const now = Date.now();
    const lease = await stub.startAttempt({ entry: pageOf(pathname), reason: 'miss' }, now);
    if (isRefusal(lease)) return lease.code;
    if (lease.kind !== 'leased') return lease.kind;
    const { attemptId, fencingToken, dependencyRevision } = lease;
    const { bytes, artifact } = await htmlArtifact(html);
    const storageRef = r2BlobKey(scopeId, artifact.sha256);
    const recorded = await stub.recordArtifact(
      attemptId,
      { ...artifact, storageRef, fencingToken },
      now,
    );
    if (isRefusal(recorded)) {
      await stub.fail(attemptId, { fencingToken, outcome: 'skipped' }, now);
      return recorded.code;
    }
    await env.ARTIFACTS.put(storageRef, bytes as BufferSource);
    const made = options.made ?? now;
    const committed = await stub.commit(
      attemptId,
      commitRequestSchema.parse({
        fencingToken,
        observedTagRevision: dependencyRevision,
        generation: {
          cacheTimestamp: made,
          producedAt: made,
          policy: policyFromCacheControl({ revalidate: 1, expire: options.expire ?? ONE_HOUR }),
          status: 200,
          headers: { 'content-type': HTML },
          tags: options.tag === undefined ? [] : [{ kind: 'next-explicit', value: options.tag }],
          outputs: [htmlOutput(pathname, artifact)],
          dependencies: [],
          dependencyCoverage: 'complete',
        },
      }),
      now,
    );
    return isRefusal(committed) ? committed.code : committed.kind;
  }

  async function begin(pathname: string, end?: 'failed'): Promise<string> {
    const lease = await stub.startAttempt({ entry: pageOf(pathname), reason: 'stale' }, Date.now());
    if (isRefusal(lease)) return lease.code;
    if (end !== undefined && lease.kind === 'leased') {
      const { attemptId, fencingToken } = lease;
      await stub.fail(attemptId, { fencingToken, outcome: end }, Date.now());
    }
    return lease.kind;
  }

  async function write(key: string, value: string, options: Made = {}): Promise<string> {
    const now = Date.now();
    const bytes = encodeUtf8(value);
    const sha256 = await sha256Hex(bytes);
    const storageRef = dataUploadKey(scopeId, sha256, now);
    await env.ARTIFACTS.put(storageRef, bytes as BufferSource);
    const written = await stub.setData(
      {
        key,
        value: { sha256, byteLength: bytes.byteLength, contentType: 'text/plain', storageRef },
        entry: {
          kind: 'data:fetch',
          tags: options.tag === undefined ? [] : [options.tag],
          stale: 0,
          timestamp: options.made ?? now,
          expire: ONE_HOUR,
          revalidate: 1,
          dependencyCoverage: 'complete',
        },
      },
      now,
    );
    return isRefusal(written) ? written.code : 'published';
  }

  async function expireTag(value: string): Promise<void> {
    await stub.invalidate({ tags: [{ value }], cause: { source: 'control' } }, Date.now());
  }

  async function kept(key: string): Promise<boolean> {
    const { entryId } = await deriveEntry(scopeId, { kind: 'data:fetch', key });
    return (await stub.resolve(entryId)).current !== null;
  }

  async function served(pathname: string): Promise<string | undefined> {
    const { entryId } = await deriveEntry(scopeId, pageOf(pathname));
    const record = await env.CACHE_STATE.get(kvGenerationKey(scopeId, entryId), 'arrayBuffer');
    if (record === null) return undefined;
    const decoded = decodeGenerationPack(new Uint8Array(record));
    return decoded.kind === 'ok' ? decodeUtf8(decoded.pack.html) : decoded.kind;
  }

  function sql<T>(body: (storage: SqlStorage) => T): Promise<T> {
    return runInDurableObject(stub, (_instance, state) => body(state.storage.sql));
  }

  function held(): Promise<Held> {
    return sql((storage) => {
      return storage
        .exec<Held>(
          `SELECT entry_count AS entries, body_bytes AS bytes,
             (SELECT COUNT(*) FROM entries) AS rows,
             (SELECT COALESCE(SUM(byte_length), 0) FROM artifacts WHERE owned = 1) AS blobs,
             (SELECT COUNT(*) FROM pending_deletions) AS waiting
           FROM scope`,
        )
        .one();
    });
  }

  async function stored(html: string): Promise<boolean> {
    const { artifact } = await htmlArtifact(html);
    return (await env.ARTIFACTS.head(r2BlobKey(scopeId, artifact.sha256))) !== null;
  }

  async function tick(at = Date.now()): Promise<void> {
    await stub.tick(at);
  }

  return {
    scopeId,
    stub,
    begin,
    expireTag,
    held,
    kept,
    render,
    seedPage,
    served,
    sql,
    stored,
    tick,
    write,
  };
}
