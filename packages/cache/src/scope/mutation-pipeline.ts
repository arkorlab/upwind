import type { ScopeLimits } from '../env.ts';
import { nextLeaseExpiry } from './attempts.ts';
import {
  commitMutation,
  runMutationPreflight,
  type MutationResult,
  type ScopeMutationHost,
  type ScopeQueue,
} from './mutations.ts';
import {
  isRepairPending,
  isRepairPreparationRequired,
  isRepairStart,
  readRepairJob,
  nextRepairGarbageAt,
  type RepairPending,
  type RepairStart,
} from './repair-jobs.ts';
import { REPAIR_CONTINUE_MS, type RepairRunner } from './repair-runner.ts';
import { nextRetentionAt } from './retention-run.ts';
import { ownRecordsOf, type OwnRecords, type SettleDeps, type SettleRun } from './settle.ts';
import { readRevision, readScope } from './state.ts';
import type { Apply, TxInput } from './tx.ts';
import { nextRoomAt } from './wanted-room.ts';

export const LEASE_SWEEP_GRACE_MS = 1000;

export type OwnRun = Pick<OwnRecords, 'wanted' | 'carried'> &
  Pick<SettleDeps, 'timing'> & {
    readonly leaseClock?: true;
    readonly repairHeartbeat?: string;
  };

type PipelineValue<T> = T | RepairPending | RepairStart<T>;
export type MutationPlan<T> = (
  input: TxInput,
) => Apply<PipelineValue<T>> | Promise<Apply<PipelineValue<T>>>;

interface PipelineHost {
  readonly storage: DurableObjectStorage;
  readonly queue: ScopeQueue;
  readonly repairs: RepairRunner;
  readonly mutationHost: () => ScopeMutationHost;
  readonly limits: () => ScopeLimits;
  readonly tables: () => boolean;
  readonly committed: (tables: boolean) => void;
  readonly testHooks: () => boolean;
  readonly settling: () => Promise<void>;
  readonly settle: (own: OwnRecords | null, timing: SettleDeps['timing']) => SettleRun;
  readonly arm: (at: number) => Promise<void>;
  readonly armAnswered: (at: number, atOnce: boolean) => Promise<void>;
}

/** The write/settle pipeline may wait for a durable repair; serving reads do not use it. */
export class MutationPipeline {
  readonly #host: PipelineHost;

  constructor(host: PipelineHost) {
    this.#host = host;
  }

  async #startDeferred<T>(
    committed: MutationResult<PipelineValue<T>>,
    deferred: RepairStart<T>,
    now: number,
    clock: (() => number) | undefined,
  ): Promise<MutationResult<PipelineValue<T>>> {
    await this.prepare();
    await deferred.prepare?.();
    const input = this.input(clock?.() ?? now);
    const start: Apply<T | RepairPending> = Object.assign(() => deferred.start(input), {
      preflight:
        deferred.preflight === undefined
          ? undefined
          : () => {
              deferred.preflight?.(input);
            },
    });
    runMutationPreflight(this.#host.storage, start);
    const value = this.#host.storage.transactionSync(start);
    return {
      ...committed,
      value,
      own:
        readRevision(input.sql) >= input.revision ? ownRecordsOf(input.sql, input.revision) : null,
    };
  }

  input(now: number): TxInput {
    const host = this.#host.mutationHost();
    return {
      sql: host.storage.sql,
      scopeId: host.scopeId,
      buildId: host.buildId,
      packSchemaVersion: host.packSchemaVersion,
      repairNamespace: host.repairNamespace,
      limits: host.limits,
      now,
      revision: readRevision(host.storage.sql) + 1,
      history: host.history,
    };
  }

  async run<T>(
    now: number,
    plan: MutationPlan<T>,
    answers: { readonly atOnce?: boolean } & ({ readonly empty: T } | { readonly seed: T }),
    { wanted, timing, carried, leaseClock, repairHeartbeat }: OwnRun = {},
  ): Promise<T> {
    const clock = leaseClock === true && !this.#host.testHooks() ? Date.now : undefined;
    let result: MutationResult<T>;
    for (;;) {
      const attempted = await this.#host.queue.run(async () => {
        const host = this.#host.mutationHost();
        const job = host.tables ? readRepairJob(this.#host.storage.sql) : undefined;
        // A healthy heartbeat cannot change generation outputs/canonical locations. Keep other
        // live render leases alive while writers wait; the accepted committing attempt is pinned.
        if (
          job !== undefined &&
          (repairHeartbeat === undefined || job.attemptId === repairHeartbeat)
        ) {
          return { blockedBy: job.id } as const;
        }
        let committed: MutationResult<PipelineValue<T>>;
        try {
          committed = await commitMutation(
            { ...host, ...(clock !== undefined && { clock }) },
            now,
            job === undefined
              ? plan
              : (input) => plan(Object.assign(input, { deferExpiredLease: true as const })),
            answers,
          );
        } catch (error) {
          if (!isRepairPreparationRequired<T>(error)) throw error;
          committed = { value: error.preparation, own: null, tables: this.#host.tables() };
        }
        this.#host.committed(committed.tables);
        if (isRepairStart<T>(committed.value)) {
          committed = await this.#startDeferred(committed, committed.value, now, clock);
        }
        // A bypassed healthy heartbeat owns no record. Avoid starting a history/tag settle
        // during the job; the already-armed continuation keeps maintenance scheduled.
        return job !== undefined && committed.own === null
          ? { ...committed, own: undefined }
          : committed;
      });
      if ('blockedBy' in attempted) {
        await this.#host.repairs.wait(attempted.blockedBy);
        continue;
      }
      if (isRepairPending(attempted.value)) {
        const completed = await this.#host.repairs.wait<T>(attempted.value.jobId);
        result = { ...completed, tables: true };
      } else {
        result = attempted as MutationResult<T>;
      }
      break;
    }
    timing?.lap('commit');
    if (result.own === undefined) return result.value;
    const own = result.own === null ? null : { ...result.own, wanted, carried };
    const run = this.#host.settle(own, timing);
    if (answers.atOnce === true) run.answerNow();
    await run.answered;
    timing?.lap('settle');
    // Armed before the answer, not after it: what the run still does once the change is answered —
    // what the host's history owes for it — is owed to this alarm, or to an earlier one, should the
    // object be reset before the run is over. Erasure may have come between: what is gone is not
    // asked for. An answer read from its own transaction is not taken back for it (`#armOrLog`).
    // Sooner than retention where the change found the scope full, or left it so.
    const { sql } = this.#host.storage;
    if (this.#host.tables() && readScope(sql) !== undefined) {
      const { retentionIntervalMs } = this.#host.limits();
      const at = Math.min(now + retentionIntervalMs, nextRoomAt(sql, now) ?? Infinity);
      await this.#host.armAnswered(at, answers.atOnce === true);
    }
    timing?.lap('alarm');
    return result.value;
  }

  /** Rare repair preparation only: no new reads, awaits or alarm I/O on healthy writes. */
  async prepare(): Promise<void> {
    // Earlier mutations schedule their settles after releasing the writer queue. Drain the
    // complete chain before acceptance so a seed's repairable kv_revision stays stable.
    for (;;) {
      const settling = this.#host.settling();
      await Promise.allSettled([settling]);
      if (settling === this.#host.settling()) break;
    }
    // Arm before the transaction persists the job: a reset at any later instruction is resumable.
    await this.#host.arm(Date.now() + REPAIR_CONTINUE_MS);
  }

  /** Non-publication mutations share the same barrier and release the queue before waiting. */
  async unblocked<T>(body: () => T | Promise<T>): Promise<T> {
    for (;;) {
      const result = await this.#host.queue.run(async () => {
        const host = this.#host.mutationHost();
        const job = host.tables ? readRepairJob(host.storage.sql) : undefined;
        return job === undefined ? { value: await body() } : { blockedBy: job.id };
      });
      if ('blockedBy' in result) {
        await this.#host.repairs.wait(result.blockedBy);
      } else {
        return result.value;
      }
    }
  }

  locked<T>(empty: T, body: () => T): Promise<T> {
    return this.unblocked(() =>
      this.#host.tables() ? this.#host.storage.transactionSync(body) : empty,
    );
  }

  /** One alarm is shared by repairs, leases, durable metadata cleanup, retention and a full scope. */
  async rearm(now: number): Promise<void> {
    const host = this.#host.mutationHost();
    const sql = host.storage.sql;
    const scope = host.tables ? readScope(sql) : undefined;
    if (scope === undefined) return;
    const job = readRepairJob(sql);
    if (job !== undefined) {
      await this.#host.arm(Math.max(Date.now() + REPAIR_CONTINUE_MS, job.retryAt ?? 0));
      return;
    }
    const garbageAt = nextRepairGarbageAt(sql);
    if (garbageAt !== undefined) await this.#host.arm(Math.max(now, garbageAt));
    const lease = nextLeaseExpiry(sql);
    if (lease !== undefined) await this.#host.arm(Math.max(now, lease) + LEASE_SWEEP_GRACE_MS);
    await this.#host.arm(
      Math.min(
        nextRetentionAt(sql, now, host.limits.retentionIntervalMs),
        nextRoomAt(sql, now) ?? Infinity,
      ),
    );
  }
}
