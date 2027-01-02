import type * as Contract from '@stayingupwind/host/cache';
import { ENTRY_SUFFIX_LENGTH, MAX_ENTRY_SUFFIXES } from '@stayingupwind/host/cache';

import { entryFilter, MAX_INDEXED_ENTRIES } from '../entry-filter.ts';
import { detailOf } from '../logger.ts';
import {
  applyRecordArtifact,
  findAttempt,
  planStartAttempt,
  type UploadedArtifact,
} from './attempts.ts';
import * as recordAnswers from './commit-record.ts';
import { type CommitOutcome, planCommit } from './commit.ts';
import { type CarriedValue, checkFault, type TestFaults } from './io.ts';
import { LEASE_SWEEP_GRACE_MS, type MutationPipeline } from './mutation-pipeline.ts';
import type { RepairPending } from './repair-jobs.ts';
import type { SettleDeps } from './settle.ts';
import { isRefusal, type Refusal, requireActiveScope } from './state.ts';
import type { Apply, TxInput } from './tx.ts';

/** A single verified upload whose lease has not yet been granted. */
export interface FirstGet {
  readonly bytes: Uint8Array;
  readonly upload: UploadedArtifact;
  readonly commit: Omit<Contract.CommitRequest, 'fencingToken'>;
}

interface Host {
  readonly pipeline: MutationPipeline;
  readonly bucket: R2Bucket;
  readonly empty: Refusal;
  readonly arm: (at: number) => Promise<void>;
  readonly deps: () => SettleDeps;
  readonly faults: () => TestFaults;
}

type Grant = Extract<Contract.StartAttemptResponse, { kind: 'leased' }>;
type Answer = Awaited<ReturnType<typeof recordAnswers.withCurrentRecord>> & {
  committed?: CommitOutcome;
};

/** Keep only complete snapshots. A truncated index could hide an existing generation. */
function withPresence(sql: SqlStorage, grant: Grant, request: Contract.StartAttemptRequest): Grant {
  if (
    request.includeEntrySuffixes !== true ||
    request.reason !== 'miss' ||
    request.entry.kind !== 'app-route' ||
    request.replaces !== null
  )
    return grant;
  const scope = requireActiveScope(sql);
  if (isRefusal(scope) || scope.entry_count >= MAX_INDEXED_ENTRIES) return grant;
  // The primary key covers this bounded scan. Return one fixed-width string,
  // even across the Durable Object boundary. The last row is a sentinel in
  // case the count lags behind the index.
  const { total, suffixes } = sql
    .exec<{ total: number; suffixes: string | null }>(
      `SELECT count(*) AS total, group_concat(substr(entry_id, ?), '') AS suffixes
       FROM (SELECT entry_id FROM entries ORDER BY entry_id LIMIT ?)`,
      -ENTRY_SUFFIX_LENGTH,
      MAX_INDEXED_ENTRIES,
    )
    .one();
  if (
    suffixes === null ||
    total >= MAX_INDEXED_ENTRIES ||
    suffixes.length !== total * ENTRY_SUFFIX_LENGTH
  )
    return grant;
  return total < MAX_ENTRY_SUFFIXES
    ? { ...grant, packedEntrySuffixes: suffixes }
    : { ...grant, entryFilter: entryFilter(suffixes) };
}

/** The lease and the commit use the same mutation pipeline as any other regeneration.
 * For a small first GET the upload can be admitted within the lease transaction.
 */
export class Regeneration {
  readonly #host: Host;

  constructor(host: Host) {
    this.#host = host;
  }

  async #commitFirstGet(
    first: FirstGet,
    lease: Extract<Contract.StartAttemptResponse, { kind: 'leased' }>,
    now: number,
  ): Promise<CommitOutcome | undefined> {
    const { bytes, upload } = first;
    let written: R2Object | null;
    try {
      // A precondition miss may refer to an old object. Only a successful checked
      // write allows the projection to reuse these bytes instead of reading R2.
      checkFault(this.#host.faults, 'r2');
      written = await this.#host.bucket.put(upload.storageRef, bytes as BufferSource, {
        onlyIf: new Headers({ 'If-None-Match': '*' }),
        sha256: upload.sha256,
        httpMetadata: { contentType: upload.contentType },
      });
    } catch (error) {
      this.#host.deps().log.warn('first GET upload needs a retry', { detail: detailOf(error) });
      return undefined;
    }
    const route = { entryId: lease.entryId, storageRef: upload.storageRef };
    const result = await this.commit(
      lease.attemptId,
      { ...first.commit, fencingToken: lease.fencingToken },
      now,
      written === null ? undefined : { bytes, sha256: upload.sha256, route },
    );
    return isRefusal(result) ? undefined : result;
  }

  async start(
    request: Contract.StartAttemptRequest,
    now: number,
    first?: FirstGet,
  ): Promise<Answer> {
    const admission = { taken: false };
    const result = await this.#host.pipeline.run<Contract.StartAttemptResponse | Refusal>(
      now,
      async (tx) => {
        const start = await planStartAttempt(tx, request);
        if (first === undefined && request.includeEntrySuffixes !== true) return start;
        return () => {
          const lease = start();
          if (lease.kind !== 'leased') return lease;
          // A current generation must be judged at the caller before any replacement.
          // A repair reservation needs the ordinary upload and its create-once proof.
          if (first !== undefined && lease.current === null) {
            const recorded = applyRecordArtifact(tx, lease.attemptId, {
              ...first.upload,
              fencingToken: lease.fencingToken,
            });
            admission.taken =
              !isRefusal(recorded) &&
              recorded.storageRef === undefined &&
              recorded.replace !== true;
          }
          return withPresence(tx.sql, lease, request);
        };
      },
      { empty: this.#host.empty, atOnce: true },
      { leaseClock: true },
    );
    if (result.kind === 'leased') {
      await this.#host.arm(result.leaseExpiresAt + LEASE_SWEEP_GRACE_MS);
      if (first !== undefined && admission.taken) {
        const committed = await this.#commitFirstGet(first, result, now);
        if (committed !== undefined) return { ...result, committed };
      }
    }
    return recordAnswers.withCurrentRecord(result, request.replaces, this.#host.deps());
  }

  commit(
    attemptId: string,
    request: Contract.CommitRequest,
    now: number,
    carried?: CarriedValue,
  ): Promise<CommitOutcome | Refusal> {
    const deps = this.#host.deps();
    // A retired scope's commit is refused before its planning asks storage anything.
    const plan = async (tx: TxInput): Promise<Apply<CommitOutcome | Refusal | RepairPending>> => {
      const scope = requireActiveScope(tx.sql);
      return isRefusal(scope)
        ? () => scope
        : planCommit(
            Object.assign(tx, { prepareRepair: () => this.#host.pipeline.prepare() }),
            attemptId,
            request,
            deps.blobs,
          );
    };
    const { sql } = deps;
    const entryOf = (): string | undefined => findAttempt(sql, attemptId)?.entry_id;
    const wanted = recordAnswers.wantedRecords(entryOf);
    const committed = this.#host.pipeline.run<CommitOutcome | Refusal>(
      now,
      plan,
      { empty: this.#host.empty },
      {
        wanted,
        carried,
        leaseClock: true,
      },
    );
    return recordAnswers.answerCommit(committed, wanted, entryOf, deps);
  }
}
