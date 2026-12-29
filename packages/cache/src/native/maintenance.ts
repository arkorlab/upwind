import type { ScopeLimits } from '../env.ts';
import { expireLeases } from '../scope/attempts.ts';
import { listDataUploads, uploadSweepDue } from '../scope/data-uploads.ts';
import type { MutationPipeline } from '../scope/mutation-pipeline.ts';
import type { ScopeQueue } from '../scope/mutations.ts';
import { collectRepairGarbage, readRepairJob } from '../scope/repair-jobs.ts';
import type { RepairRunner } from '../scope/repair-runner.ts';
import {
  letGoOfRetired,
  retentionDue,
  roomDue,
  runRetention,
  runRoom,
} from '../scope/retention-run.ts';
import type { SettleDeps } from '../scope/settle.ts';
import { readScope } from '../scope/state.ts';
import { wantRoom } from '../scope/wanted-room.ts';

interface NativeMaintenance extends SettleDeps {
  readonly storage: DurableObjectStorage;
  readonly queue: ScopeQueue;
  readonly repairs: RepairRunner;
  readonly pipeline: MutationPipeline;
  readonly limits: ScopeLimits;
  readonly settle: () => Promise<void>;
  readonly arm: (at: number) => Promise<void>;
}

/** Bounded shared maintenance passes; an active repair always keeps its next tick. */
export async function maintainNativeCache(host: NativeMaintenance): Promise<void> {
  await host.storage.deleteAlarm();
  const now = Date.now();
  if (await host.repairs.advance(now)) return;
  const garbageMore = host.transaction(() => collectRepairGarbage(host.sql, now));
  if (garbageMore) await host.arm(Date.now() + 1);
  await host.queue.run(() => {
    if (readRepairJob(host.sql) !== undefined) return;
    host.transaction(() => expireLeases(host.pipeline.input(now)));
  });
  if (readRepairJob(host.sql) !== undefined) {
    await host.pipeline.rearm(now);
    return;
  }
  await host.settle();
  // The share shrinks as others fill the disk, and no write of the cache's own says so.
  const scope = readScope(host.sql);
  const bytes = (scope?.body_bytes ?? 0) - host.limits.bodyBytesPerScope;
  const entries = (scope?.entry_count ?? 0) > host.limits.entriesPerScope;
  if (entries || bytes > 0) {
    host.transaction(() => {
      wantRoom(host.sql, { bytes: Math.max(0, bytes), entries });
    });
  }
  const due = retentionDue(host.sql, now, false, host.limits.retentionIntervalMs);
  if (due || roomDue(host.sql, now)) {
    const lists = due && uploadSweepDue(host.sql, now);
    const page = lists ? await listDataUploads(host) : undefined;
    await host.queue.run(async () => {
      // A repair can begin while the listing is in flight. A later tick must advance it,
      // so this tick must leave rather than wait on the publication barrier.
      if (readRepairJob(host.sql) !== undefined) return;
      if (due) await runRetention(host, now, page);
      if (roomDue(host.sql, now)) await runRoom(host, now);
    });
    if (readRepairJob(host.sql) !== undefined) {
      await host.pipeline.rearm(now);
      return;
    }
    await host.settle();
    await letGoOfRetired(host, host.queue);
  }
  await host.pipeline.rearm(Date.now());
}
