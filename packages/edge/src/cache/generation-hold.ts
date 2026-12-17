import { type DecodedGenerationPack, kvGenerationKey } from '@stayingupwind/core/cache';
import type { RuntimeCacheSettings } from '@stayingupwind/host/delivery';

import { logWarn } from '../observability/logger.ts';
import type { EdgeContext } from '../strategies/context.ts';
import { transferInvalidations } from './condemned.ts';
import type { PrefetchedDocumentRecord } from './document-record-prefetch.ts';
import { type DocumentRecordSample, sampleDocumentRecord } from './document-record-sample.ts';
import type { PredictedCopy } from './generation-copy.ts';
import { readCurrentBehind } from './generation-current.ts';
import { readGeneration } from './generation-loader.ts';
import { lookAtScopeBehind } from './scope-signal.ts';
import type { TieredDocumentRead } from './tiered-document.ts';

/**
 * What an isolate holds of an entry's delivery record, and how it serves it: the front of every
 * read of a record.
 *
 * Within the hold (`runtimeCache.holdMs`) the record this isolate read answers as it is — or, for a
 * read asked to hold absences, KV's answer that there is none. Past it, it answers all the same,
 * however long ago it was read, as a pointer is (`PointerReader.get`): it is held again, so that
 * the requests arriving meanwhile do not each ask, and the entry is read behind the response by the
 * same read a request that holds nothing makes before its first byte (`readGeneration`) — the copy
 * and KV together, KV's answer weighed against the copy, no record put in place of a later one.
 * What that read brings answers the requests after it; a read that fails leaves the record held,
 * and asks again a hold later. The first byte is not held for KV. Only an isolate that holds
 * nothing of the entry reads before it: its first request for the page, or one after its memory
 * made room for others.
 *
 * What it costs is a request: a change — a regeneration, an invalidation, a record KV no longer
 * has — reaches an isolate one request later than it did, the one that found the hold over, and
 * any that arrive while its read is out. Not a record's freshness: what a record says of that is
 * judged when it is served (`decideGeneration`), so one that expired while it was held is
 * regenerated in the foreground, as it always was.
 *
 * A record whose serving asks for its regeneration — a 200 past its `revalidate`, regenerated
 * behind the response, or past its `expire`, regenerated in the foreground — is held for
 * `STALE_HOLD_MS` rather than the whole hold: the record that regeneration publishes is what the
 * requests after it should find, a second later rather than five. That is judged where a document
 * is served from the record (`readServedAgain`), not where the record is read: a document's record
 * is read ahead of the middleware, and a class shell's beside a member's own, so a request the
 * middleware answers itself or that goes to the Worker whole, or a member whose own record answers,
 * reads a record it neither serves nor asks to have regenerated. A record no request serves keeps
 * the whole hold however stale it is, and so does one whose serving asks for none — of another
 * status, which is handed on, or whose freshness cannot be told, or served to a `HEAD`.
 *
 * Where the Function answers in place of a record — past its `expire` or condemned by an at-once
 * invalidation, regenerated in the foreground, or invalidated with a window and handed on — the
 * authority is read as well, behind the response, for the record that replaces it: what the
 * regeneration publishes, followed once the runtime has accepted it (`followRegeneration`), or else
 * whatever later record it holds, a second apart at the most (`readReplacementBehind`). KV goes on
 * answering with the record replaced for its 30-second cache and the replacement's propagation, and
 * neither a condemned record nor an invalidated one is ever held (`condemned.ts`), so that each
 * request reads it again before its first byte: every request for the entry until KV shows the
 * replacement would be the Function's render rather than a shell first.
 *
 * A hold of zero holds nothing, and every request reads the record before its first byte: a
 * setting for measuring the read, not for serving.
 */

/**
 * How long a record whose serving asks for its regeneration is held at most: one second, or the
 * policy's hold where that is shorter. The read behind the response moves sooner; the first byte
 * waits for nothing more.
 */
const STALE_HOLD_MS = 1000;

/** `STALE_HOLD_MS`, or the policy's hold where that is shorter. */
function staleHoldOf(settings: RuntimeCacheSettings): number {
  return Math.min(settings.holdMs, STALE_HOLD_MS);
}

export interface GenerationKey {
  readonly scopeId: string;
  readonly entryId: string;
}

/** A record this isolate holds, when its hold began, and what it weighs in memory. */
export interface HeldGeneration {
  readonly pack: DecodedGenerationPack;
  /**
   * When this isolate read it, or held it again: a request that finds the hold over serves it and
   * holds it again while the entry is read behind the response (`generation-hold.ts`).
   */
  readonly readAt: number;
  readonly bytes: number;
  /** Set only after authority bytes pass identity, digest, revision and invalidation fences. */
  readonly authorityConfirmedAt?: number | undefined;
}

export interface LoadOptions {
  readonly tiered?: TieredDocumentRead | undefined;
  readonly prefetch?: PrefetchedDocumentRecord | undefined;
  readonly localCopy?: Promise<PredictedCopy> | undefined;
  /** Owned by a sampled foreground document read. */
  readonly documentSample?: DocumentRecordSample | undefined;
  /**
   * Hold a record's absence for the hold as well as its presence. For an entry that may have no
   * record at all — a member's own, beside the class shell's — asking KV on every request would
   * find it absent on every request; held, the absence is asked about once per hold, as a record
   * is.
   */
  readonly holdAbsence?: boolean | undefined;
}

/** The entry, and the KV key its record is kept under. */
interface RecordName {
  readonly key: GenerationKey;
  readonly recordKey: string;
}

/** A read in flight, and what it is for. */
export interface Read extends RecordName {
  readonly options: LoadOptions;
  /** The loader supplies policy context for bounded negative-KV recovery. */
  readonly settings?: RuntimeCacheSettings;
  readonly startedAt: number;
  /** The data center's copies are read and kept beside KV. */
  readonly copies: boolean;
  /**
   * The revision of the record in this isolate's memory when the read began: the one a request
   * served past its hold, for the read behind that response (`generation-hold.ts`); the last one
   * read, under a hold of zero; none, for a read that found nothing held.
   */
  readonly heldRevision: number | undefined;
  /**
   * The record this isolate held when the read began. Each read that puts one in place decodes it
   * anew, so a record held since under another pack is one another read put there, however close
   * in time the two reads were; a hold renewed meanwhile keeps its pack, and is no read
   * (`forgetSeen`).
   */
  readonly heldAtStart: HeldGeneration | undefined;
  /** The record this read put in place itself, if it put one: the data center's copy, say. */
  readonly adopted: { held: HeldGeneration | undefined };
}

type GenerationSource = 'memory' | 'cache-api' | 'kv' | 'tiered-cache';

export type GenerationLoad =
  | {
      readonly kind: 'generation';
      readonly pack: DecodedGenerationPack;
      readonly source: GenerationSource;
      /**
       * The record's size as KV returned it, for a load that read it there: what serving it is
       * reported to the host's observer as (`EdgeObserver.recordServed`), which a host may meter.
       * None for one this isolate held, nor for one this data center's copy answered with.
       */
      readonly readBytes?: number | undefined;
      /**
       * The load waited on KV's answer, whatever its bytes are: a record this isolate held, served
       * because KV answered with an earlier one, comes from memory, but only once KV had answered.
       * A record KV's own answer brought says so by its `source`.
       */
      readonly afterKv?: boolean | undefined;
      readonly lookupMs: number;
    }
  /** KV holds no record: the entry was never seeded, or the scope is gone. */
  | { readonly kind: 'none'; readonly lookupMs: number }
  /** A record that cannot be read as one; it is never taken for a generation. */
  | {
      readonly kind: 'unusable';
      readonly reason: 'corrupt' | 'unsupported' | 'superseded';
      readonly lookupMs: number;
    }
  /**
   * KV threw, and this data center had no copy to answer with. The record this isolate last read,
   * if any, is offered for what it is worth.
   */
  | {
      readonly kind: 'unavailable';
      readonly detail: string;
      readonly held: DecodedGenerationPack | undefined;
      readonly lookupMs: number;
    };

/**
 * Read the entry behind the response, for the requests after this one. Never rejects: a read that
 * fails leaves what this isolate holds as it is, held again, so the next try is a hold later.
 */
async function refresh(
  edge: EdgeContext,
  key: GenerationKey,
  settings: RuntimeCacheSettings,
  options: LoadOptions,
): Promise<void> {
  try {
    await readGeneration(edge, key, settings, options);
  } catch (error) {
    logWarn('delivery record refresh failed', {
      key: kvGenerationKey(key.scopeId, key.entryId),
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * When this isolate found KV without the entry's record, for a read asked to hold absences:
 * `undefined` where none is held, or where the one held no longer stands, which is let go.
 */
function heldAbsence(
  edge: EdgeContext,
  key: GenerationKey,
  recordKey: string,
  options: LoadOptions,
): number | undefined {
  const { memory } = edge.runtime;
  // An absence is held as a record is, however long ago it was found — `peek` answers past the
  // memory's own TTL, which is not the hold — and asked about again past the hold the same way.
  const absentAt =
    options.holdAbsence === true ? memory.absentRecords.peek(recordKey)?.value : undefined;
  if (absentAt === undefined) {
    return undefined;
  }
  // Nor one found before the scope's latest at-once invalidation, or while KV may still have
  // answered with what it held before it (`absencesHeldFrom`): the record it said KV had none of may
  // be there now, and be one the invalidation reached. Absences carry no tags, so every one of the
  // scope goes, and the entry is read as one held nothing of.
  const heldFrom = memory.invalidations.absencesHeldFrom(key.scopeId);
  if (heldFrom !== undefined && absentAt < heldFrom) {
    memory.absentRecords.delete(recordKey);
    return undefined;
  }
  return absentAt;
}

/**
 * What this isolate holds of the entry, answering without a read before the first byte: the
 * record, or — asked to hold absences — that KV had none. Past the hold it is held again before
 * the entry is read behind the response, so one read goes out per hold however many requests
 * arrive while it is out. `undefined` for an entry this isolate holds nothing of, whose record is
 * read before the first byte.
 */
export function heldGeneration(
  edge: EdgeContext,
  key: GenerationKey,
  settings: RuntimeCacheSettings,
  options: LoadOptions = {},
): GenerationLoad | undefined {
  lookAtScopeBehind(edge, key.scopeId);
  transferInvalidations(edge.runtime.memory, edge.app?.deploymentId, key.scopeId);
  if (settings.holdMs === 0) {
    return undefined;
  }
  const { memory } = edge.runtime;
  const now = edge.runtime.now();
  const recordKey = kvGenerationKey(key.scopeId, key.entryId);
  const held = memory.generations.get(recordKey);
  if (held !== undefined) {
    if (now - held.readAt >= settings.holdMs) {
      memory.generations.set(recordKey, { ...held, readAt: now }, held.bytes);
      edge.ctx.waitUntil(refresh(edge, key, settings, options));
    }
    return { kind: 'generation', pack: held.pack, source: 'memory', lookupMs: 0 };
  }
  const absentAt = heldAbsence(edge, key, recordKey, options);
  if (absentAt === undefined) {
    return undefined;
  }
  if (now - absentAt >= settings.holdMs) {
    memory.absentRecords.set(recordKey, now);
    edge.ctx.waitUntil(refresh(edge, key, settings, options));
  }
  return { kind: 'none', lookupMs: 0 };
}

/**
 * A document is served from `pack` asking for its regeneration: once this isolate has held it
 * `STALE_HOLD_MS`, it is held again, and its entry — the one its header names — read behind the
 * response, as one past the whole hold is (`heldGeneration`), with the `options` it was read with.
 * Asked once the request is known to serve the record — a document certain to go out from it
 * (`onServed`), or the foreground regeneration that replaces it (`cache/document.ts`) — and not by
 * what reads it. Nothing where this isolate no longer holds that record — one a read put in place
 * since, or none — nor under a hold of zero, which holds nothing. Served stale (`servedStale`), the
 * authority is read for it as well, a second on (`readCurrentBehind`): not by the request that asked
 * for its regeneration, which the authority is read for once the runtime has begun it
 * (`followRegeneration`). Nor for a foreground regeneration, read for here in KV alone: the
 * authority is read for it once the runtime has answered it, whether this isolate holds the record
 * or not (`followRegeneration`, `readReplacementBehind`).
 */
export function readServedAgain(
  edge: EdgeContext,
  pack: DecodedGenerationPack,
  settings: RuntimeCacheSettings,
  options: LoadOptions & { readonly servedStale?: boolean } = {},
): void {
  if (settings.holdMs === 0) {
    return;
  }
  const { memory } = edge.runtime;
  const key = { scopeId: pack.header.scopeId, entryId: pack.header.entryId };
  const recordKey = kvGenerationKey(key.scopeId, key.entryId);
  const held = memory.generations.get(recordKey);
  const now = edge.runtime.now();
  if (held?.pack === pack) {
    const cadenceMs = staleHoldOf(settings);
    if (options.servedStale === true) readCurrentBehind(edge, pack, settings, cadenceMs);
    if (now - held.readAt >= cadenceMs) {
      memory.generations.set(recordKey, { ...held, readAt: now }, held.bytes);
      edge.ctx.waitUntil(refresh(edge, key, settings, options));
    }
  }
}

/**
 * The Function answers a request in place of `pack`, which the edge will not serve, and nothing
 * follows what it publishes: a record past its expiry or condemned whose foreground regeneration
 * the runtime did not accept — another render of the entry under way, a later record already the
 * authority's, no answer at all — or one invalidated with a window, which the Function serves stale
 * and regenerates (`decideGeneration`). The authority is read behind the response for the record
 * that replaces it, as for a record served stale, once per `STALE_HOLD_MS` at the most
 * (`readCurrentBehind`): whether this isolate holds `pack` or not — a condemned record, or one
 * invalidated, never is. Adopted through the loader's own checks, a later record is served by the
 * next request, rather than every request being the Function's until KV shows it here.
 *
 * The read asks for a record later than `pack`'s revision. Until one written after the
 * invalidation exists, the authority may answer each time with one before it, invalidated as well,
 * which is answered and not held (`adoptDecoded`): asked again a cadence on, and no more often,
 * within the isolate's two background slots — as a partial fallback's invalidated completion is
 * read on its own cadence (`partial-fallback.ts`).
 */
export function readReplacementBehind(
  edge: EdgeContext,
  pack: DecodedGenerationPack,
  settings: RuntimeCacheSettings,
): void {
  readCurrentBehind(edge, pack, settings, staleHoldOf(settings));
}

/**
 * What the entry's next document would be served from, judged without moving it: the record this
 * isolate holds, however long ago it was read, or else one read now. Nothing is read behind it.
 *
 * A segment prefetch is answered from the build only while the page is the build's. A refresh it
 * set off behind itself could adopt a record rendered since, while the prefetch is still being
 * answered, and the navigation after it would then land on a document its parts did not describe.
 * Judged on what is held, the prefetch agrees with the next document, which is served from that
 * same record first and reads behind its own response. A part answered from a record that asks
 * for its regeneration is read again only once it is answered, as that document is
 * (`readServedAgain`).
 *
 * Asked to hold absences — a member's own record — an absence held answers within the hold, as it
 * answers the member's next document, which is the class shell's then. Past the hold the entry is
 * read now, its absence held again if KV still has none: an absence has no freshness of its own to
 * be judged by later, as a record does, and one judged as held for good would hand the member's
 * parts to the Function in an isolate asked for none of its documents however long ago its record
 * was made. It is held again before the read goes out, as `heldGeneration` holds it, so that the
 * parts arriving while the read is out answer as held rather than each reading the entry: one read
 * per hold. No read is shared between requests, which each wait on their own.
 */
export async function generationAsHeld(
  edge: EdgeContext,
  key: GenerationKey,
  settings: RuntimeCacheSettings,
  options: LoadOptions = {},
): Promise<GenerationLoad> {
  lookAtScopeBehind(edge, key.scopeId);
  if (settings.holdMs !== 0) {
    const recordKey = kvGenerationKey(key.scopeId, key.entryId);
    const held = edge.runtime.memory.generations.get(recordKey);
    if (held !== undefined) {
      return { kind: 'generation', pack: held.pack, source: 'memory', lookupMs: 0 };
    }
    const absentAt = heldAbsence(edge, key, recordKey, options);
    if (absentAt !== undefined) {
      const now = edge.runtime.now();
      if (now - absentAt < settings.holdMs) {
        return { kind: 'none', lookupMs: 0 };
      }
      edge.runtime.memory.absentRecords.set(recordKey, now);
    }
  }
  return readGeneration(edge, key, settings, options);
}

/** The entry's record: what this isolate holds of it, or else a read before the first byte. */
export async function loadGeneration(
  edge: EdgeContext,
  key: GenerationKey,
  settings: RuntimeCacheSettings,
  options: LoadOptions & { readonly mainDocument?: boolean } = {},
): Promise<GenerationLoad> {
  const startedAt = edge.runtime.now();
  const held = heldGeneration(edge, key, settings, options);
  if (held !== undefined) {
    return { ...held, lookupMs: edge.runtime.now() - startedAt };
  }
  // A shell-less member's lookup decides whether the edge or the Function answers, even
  // on a miss. Start its sample after both hold checks so background refreshes inherit none.
  if (options.mainDocument === true) {
    const sample = sampleDocumentRecord(edge, key);
    if (sample !== undefined) {
      const load = readGeneration(edge, key, settings, { ...options, documentSample: sample });
      sample.routed('selected');
      sample.observe(load);
      return load;
    }
  }
  return readGeneration(edge, key, settings, options);
}
