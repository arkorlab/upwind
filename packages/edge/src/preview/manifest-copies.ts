import { sha256Hex } from '@stayingupwind/core/artifact';
import { MAX_MANIFEST_BYTES, type ProjectManifest } from '@stayingupwind/core/manifest';
import { releaseStream } from '@stayingupwind/core/util';
import { decodeDocumentManifestBrotli } from '@stayingupwind/host/manifest-brotli';
import { kvBrotliManifestKey, kvManifestKey, r2ManifestKey } from '@stayingupwind/host/storage';

import type { EdgeBindings } from '../bindings.ts';
import { CacheBody, type RecordBytes } from '../cache/cache-body.ts';
import type { EdgeRuntime } from '../edge-runtime.ts';
import { logWarn } from '../observability/logger.ts';
import { readManifestCopy } from './blobs.ts';
import { boundedLookup, type HoldRefresh, type Lookup } from './storage.ts';

/** Each cold backend gets the same two seconds as an immutable blob or record read. */
const MANIFEST_READ_BUDGET_MS = 2000;
/** A slow cached copy must leave time for the authoritative bucket inside that same budget. */
const MANIFEST_COPY_BUDGET_MS = 1000;

/**
 * The copy of a manifest a deploy keeps in R2, for a read KV could not answer.
 *
 * The pointer and the manifest it names reach a colo's KV independently, so a colo can hold the
 * pointer first, and a colo's KV can fail. Either way the project would be handed to its Worker,
 * which answers its documents but carries none of its `_next/` files: the page would load, and its
 * scripts and styles would not. R2 has the copy — written before the KV entry, and consistent —
 * so the one read this costs falls on a cold isolate whose KV read already missed, and the
 * manifest is then held in memory like any other. Only a copy found changes the answer: otherwise
 * KV's stands, so a KV that could not be read is still reported as one.
 *
 * Read through the blob Worker (`blobs.ts`), whose cache keeps it by its id: a deployment's pointer
 * reaches every data center at once, and those whose KV has not caught up then ask its upper tier,
 * with the misses collapsed into one read of the bucket, rather than each crossing to it.
 */
async function durableManifest(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  manifestId: string,
  local?: LocalRead,
): Promise<Lookup<RecordBytes>> {
  let reading: CacheBody | undefined;
  return boundedLookup(
    'manifest-object',
    { manifestId },
    async (active) => {
      const needed = (): boolean => active() && local?.won !== true;
      // Its own digest check: the blob Worker's copy is only ever the bucket's bytes, or nothing.
      const cached = await readManifestCopy(
        runtime.blobWorker,
        manifestId,
        MANIFEST_COPY_BUDGET_MS,
      );
      if (!needed()) return;
      if (cached !== undefined) {
        return cached;
      }
      const object = await env.ARTIFACTS.get(r2ManifestKey(manifestId));
      if (object === null) {
        return;
      }
      if (!needed()) {
        releaseStream(object.body, 'manifest lookup no longer waiting');
        return;
      }
      // No manifest a deploy writes is larger than this (`oversizedManifest`): an object that is
      // is a store's fault, refused on the size it states before its body is read into memory.
      if (object.size > MAX_MANIFEST_BYTES) {
        releaseStream(object.body, 'a manifest object larger than any manifest');
        logWarn('manifest copy is larger than any manifest', { manifestId, bytes: object.size });
        return;
      }
      // Own the native reader so the same backend deadline can stop a partially read body.
      reading = new CacheBody();
      const pending = reading.open(new Response(object.body), object.size);
      if (pending === undefined) return;
      const bytes = reading.finish(await pending);
      return needed() && (await takenUnder(bytes, manifestId, 'r2')) ? bytes : undefined;
    },
    MANIFEST_READ_BUDGET_MS,
    () => reading?.stop(),
  );
}

/**
 * How long KV may hold a manifest lookup in this colo, for a read that may meet one still
 * propagating: validation's, whose manifest was written a moment before, and any under an id that
 * is no digest. KV caches a miss under the same TTL, so this only has to be short enough that a
 * propagation race resolves itself. KV's minimum is 30.
 */
const MANIFEST_KV_CACHE_TTL_SECONDS = 30;
/**
 * How long KV may hold a live read of a manifest under its digest in this colo, once the pointer
 * that names it has stood `MANIFEST_SETTLE_MS`. Such a manifest never changes. At 30 s, a long-tail
 * project's cold isolate paid the pointer's KV read and then the manifest's, in series, from KV's
 * upper tiers. A day, as the blob Worker keeps a manifest: a host that deletes a project's
 * manifests should wait at least that long after taking its pointer down.
 */
const DIGEST_MANIFEST_KV_CACHE_TTL_SECONDS = 86_400;
/**
 * How long a live read of a manifest waits on KV alone before the durable copy is asked beside it.
 * Cloudflare puts KV's cold reads at about 50 ms at p95 and 250 ms at p99 (changelog, 2025-08-22):
 * a read still out after 50 ms is in that tail, where the blob Worker's copy — its data center's
 * tier, or the upper one — answers a manifest any data center has read in a few milliseconds. Only
 * an isolate that holds no copy of the manifest reads it at all, so a warm request never waits on
 * this, and a read that is past the mark costs one more request.
 */
const MANIFEST_HEDGE_MS = 50;
export const SHA256_HEX = /^[\da-f]{64}$/u;

interface ManifestCandidate {
  /** Return bounded bytes for this digest, releasing outstanding I/O when the signal aborts. */
  read?(manifestId: string, signal: AbortSignal): Promise<RecordBytes | undefined> | undefined;
}
interface PrefetchedCandidate extends ManifestCandidate {
  /** The candidate passed digest, identity and memory admission and won the foreground race. */
  used?(): void;
}

/** An admitted request's optional copies of an immutable manifest. */
export interface ManifestCopy extends ManifestCandidate {
  /** A second candidate whose storage request the host started before the pointer was known. */
  prefetched?: PrefetchedCandidate;
  /** Confirm that the decoded local copy belongs to the deployment selected for this request. */
  accept?(manifest: ProjectManifest): boolean;
  /** Verified bytes from a regular store or the prefetched candidate were admitted to memory. */
  verified?(
    manifestId: string,
    bytes: RecordBytes,
    manifest: ProjectManifest,
  ): void | Promise<void>;
}

/**
 * Whether stored bytes may be taken for the manifest under the id they are stored under.
 *
 * The id a deploy names a manifest by is the SHA-256 of its canonical JSON (`computeManifestId`),
 * and what it stores in both places is that JSON (`serializeManifest`), written from a manifest its
 * schema had parsed: the same bytes, as they have been since manifests were first named by their
 * digest. Bytes that are not what such an id names are a store's fault, not the manifest's, and say
 * nothing — the other store is read — rather than going through the schema, which could take them
 * for a valid manifest of another deployment and hold it under this one's id. An id that is no
 * digest (only tests write one) vouches for nothing, and its bytes are read through the whole
 * schema.
 */
async function takenUnder(
  bytes: RecordBytes,
  manifestId: string,
  store: 'kv' | 'r2' | 'local',
): Promise<boolean> {
  if (
    !SHA256_HEX.test(manifestId) ||
    (await sha256Hex(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))) === manifestId
  ) {
    return true;
  }
  logWarn('manifest copy is not what its id names', { manifestId, store });
  return false;
}

/** KV's copy of a manifest; one that is not what its digest names is taken for none. */
async function kvManifest(
  env: EdgeBindings,
  manifestId: string,
  cacheTtl: number,
  read: Pick<CopyOptions, 'documentEncoding' | 'local'> & { readonly budgetMs?: number },
): Promise<Lookup<RecordBytes>> {
  // The digest is taken inside the lookup, as the durable copy's is: a check that cannot be made
  // is the store's failure, said as one, and never a rejection the race between the stores would
  // carry to the request (`readCopies`).
  return boundedLookup(
    'manifest',
    { manifestId },
    async (active) => {
      const brotli = read.documentEncoding === 'br';
      const key = brotli ? kvBrotliManifestKey(manifestId) : kvManifestKey(manifestId);
      const stored = await env.EDGE_STATE.get(key, {
        type: 'arrayBuffer',
        cacheTtl,
      });
      if (stored === null || !active() || read.local?.won === true) return;
      const bytes = brotli ? decodeDocumentManifestBrotli(new Uint8Array(stored)) : stored;
      return (await takenUnder(bytes, manifestId, 'kv')) ? bytes : undefined;
    },
    read.budgetMs ?? MANIFEST_READ_BUDGET_MS,
  );
}

/** What the two stores answered: `kv` is left out only when the durable copy won the race. */
interface StoredCopies {
  readonly kv: Lookup<RecordBytes> | undefined;
  /** Left out when it was not asked: KV had the manifest before the mark. */
  readonly durable: Lookup<RecordBytes> | undefined;
}

/** Request-owned. A completed local hit leaves only the regular reads already in flight. */
export interface LocalRead {
  readonly admit: (bytes: RecordBytes) => Lookup<ProjectManifest>;
  readonly copy: ManifestCopy;
  readonly manifestId: string;
  won: boolean;
}

const PAST_THE_MARK = Symbol('past the mark');

/** A mark `ms` from now that the caller clears once it has what it waited for. */
function markAfter(ms: number): {
  readonly passed: Promise<typeof PAST_THE_MARK>;
  readonly clear: () => void;
} {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const passed = new Promise<typeof PAST_THE_MARK>((resolve) => {
    timer = setTimeout(() => {
      resolve(PAST_THE_MARK);
    }, ms);
  });
  return {
    passed,
    clear: () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    },
  };
}

/** A read's end, whatever it came to: neither store's read rejects. */
async function ended(read: Promise<unknown>): Promise<void> {
  await read;
}

/** A store's answer, said to be that store's, for the race between them. */
async function answerFrom<F extends 'kv' | 'durable', T extends RecordBytes>(
  from: F,
  read: Promise<Lookup<T>>,
): Promise<{ readonly from: F; readonly answer: Lookup<T> }> {
  return { from, answer: await read };
}

function kvCacheTtl(manifestId: string, { live, settled }: CopyOptions): number {
  return live && settled && SHA256_HEX.test(manifestId)
    ? DIGEST_MANIFEST_KV_CACHE_TTL_SECONDS
    : MANIFEST_KV_CACHE_TTL_SECONDS;
}

/**
 * KV's copy, and the durable one when KV has none or is slow.
 *
 * A live read gives KV `MANIFEST_HEDGE_MS` alone. Past that, the durable copy is asked beside it,
 * and the first answer with the manifest's bytes is taken: the other runs on, kept past the
 * request's end where the caller says how (`ManifestOptions.keep`), and nothing waits for it.
 * Either store answering without the manifest leaves the other's answer to decide. Validation asks
 * KV and waits, then the durable copy when KV has none, as it always did: what it proves is the
 * stored manifest, and it makes a handful of requests.
 */
async function readStoredCopies(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  manifestId: string,
  read: CopyOptions,
): Promise<StoredCopies> {
  const { live } = read;
  const cacheTtl = kvCacheTtl(manifestId, read);
  const compressed = read.documentEncoding === 'br';
  const kvDeadline = compressed ? Date.now() + MANIFEST_READ_BUDGET_MS : 0;
  const primary = kvManifest(env, manifestId, cacheTtl, read);
  const mark = live ? markAfter(MANIFEST_HEDGE_MS) : undefined;
  const early = await (mark === undefined ? primary : Promise.race([primary, mark.passed]));
  mark?.clear();
  if (read.local?.won === true) {
    return { kv: await primary, durable: undefined };
  }
  if (early !== PAST_THE_MARK && early.kind === 'found') {
    return { kv: early, durable: undefined };
  }
  const durable = durableManifest(env, runtime, manifestId, read.local);
  if (!compressed && early !== PAST_THE_MARK) return { kv: early, durable: await durable };
  let durableWon = false;
  // The raw view and its sidecar propagate separately. Only a confirmed sidecar failure
  // warrants the extra KV read; it races the durable copy inside KV's original deadline.
  async function rawAfterSidecarMiss(): Promise<Lookup<RecordBytes>> {
    const sidecar = await primary;
    if (durableWon || sidecar.kind === 'found' || read.local?.won === true) return sidecar;
    const budgetMs = kvDeadline - Date.now();
    if (budgetMs <= 0) return sidecar;
    const raw = await kvManifest(env, manifestId, cacheTtl, {
      documentEncoding: undefined,
      local: read.local,
      budgetMs,
    });
    return raw.kind === 'missing' ? sidecar : raw;
  }
  const kv = compressed ? rawAfterSidecarMiss() : primary;
  const first = await Promise.race([answerFrom('kv', kv), answerFrom('durable', durable)]);
  if (first.answer.kind === 'found') {
    durableWon = first.from === 'durable';
    read.keep?.(ended(first.from === 'kv' ? durable : kv));
    return first.from === 'kv'
      ? { kv: first.answer, durable: undefined }
      : { kv: undefined, durable: first.answer };
  }
  const [fromKv, fromDurable] = await Promise.all([kv, durable]);
  return { kv: fromKv, durable: fromDurable };
}

/** Only an admitted local hit can beat the regular result, including a regular failure. */
async function withLocalCopy(
  stored: Promise<StoredCopies>,
  local: LocalRead,
  keep: HoldRefresh | undefined,
): Promise<StoredCopies | { readonly local: ProjectManifest }> {
  const { copy, manifestId } = local;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(MANIFEST_READ_BUDGET_MS)]);
  const hit = Promise.withResolvers<{ bytes: RecordBytes; source: PrefetchedCandidate }>();
  async function candidate(source: PrefetchedCandidate): Promise<void> {
    const result = await boundedLookup(
      'local-manifest',
      { manifestId },
      async (active) => {
        const bytes = await source.read?.(manifestId, signal);
        if (
          bytes === undefined ||
          !active() ||
          signal.aborted ||
          bytes.byteLength > MAX_MANIFEST_BYTES
        )
          return;
        return (await takenUnder(bytes, manifestId, 'local')) ? bytes : undefined;
      },
      MANIFEST_READ_BUDGET_MS,
    );
    if (!signal.aborted && result.kind === 'found') hit.resolve({ bytes: result.value, source });
  }
  const reads: Promise<void>[] = [];
  if (copy.read !== undefined) reads.push(candidate(copy));
  if (copy.prefetched !== undefined) reads.push(candidate(copy.prefetched));
  // A miss or an invalid hint cannot settle the race. The regular stores can always finish it,
  // even on failure, without waiting for either optional candidate.
  try {
    const first = await Promise.race([stored, hit.promise]);
    if ('kv' in first) return first;
    const admitted = local.admit(first.bytes);
    if (admitted.kind !== 'found') {
      controller.abort();
      return await stored;
    }
    local.won = true;
    keep?.(ended(stored));
    // A prefetched win can replace an outdated data-center copy with the verified document.
    if (first.source === copy.prefetched && copy.verified !== undefined) {
      const writing = rememberCopy(copy, manifestId, first.bytes, admitted.value);
      keep?.(writing);
    }
    try {
      first.source.used?.();
    } catch {
      // An observer cannot change which verified manifest is served.
    }
    return { local: admitted.value };
  } finally {
    controller.abort();
    keep?.(ended(Promise.allSettled(reads)));
  }
}

/** A host's local cache write cannot fail the manifest read that supplied it. */
export async function rememberCopy(
  copy: ManifestCopy,
  manifestId: string,
  bytes: RecordBytes,
  manifest: ProjectManifest,
): Promise<void> {
  try {
    await copy.verified?.(manifestId, bytes, manifest);
  } catch (error) {
    logWarn('could not retain a local manifest copy', {
      manifestId,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

interface CopyOptions {
  readonly documentEncoding: 'br' | undefined;
  readonly live: boolean;
  readonly settled: boolean;
  readonly keep: HoldRefresh | undefined;
  readonly local: LocalRead | undefined;
}

/** Start the regular stores first. A request that supplies a local copy races it immediately. */
export function readCopies(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  manifestId: string,
  read: CopyOptions,
): Promise<StoredCopies | { readonly local: ProjectManifest }> {
  const stored = readStoredCopies(env, runtime, manifestId, read);
  return read.local === undefined ? stored : withLocalCopy(stored, read.local, read.keep);
}
