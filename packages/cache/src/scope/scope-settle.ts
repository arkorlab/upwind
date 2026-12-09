import { detailOf, type Logger } from '../logger.ts';
import { countSettleFailures, settleRetryMs } from './settle-retry.ts';
import {
  finishSettle,
  type OwnRecords,
  projectPending,
  type ProjectionOutcome,
  publishPending,
  type SettleDeps,
  type SettleOutcome,
} from './settle.ts';
import type { Timing } from './timing.ts';

export interface ScopeSettleHost {
  readonly tables: () => boolean;
  readonly deps: () => SettleDeps;
  readonly log: Logger;
  readonly projectStarted: () => void;
  readonly historyStarted: () => void;
  readonly historyWaiting: () => boolean;
}

/** This callback alone owns the projection's carried values and requested record bytes. */
export function scopeProjection(
  host: ScopeSettleHost,
  from: OwnRecords | null | undefined,
  timing: Timing | undefined,
): () => Promise<ProjectionOutcome> {
  return async () => {
    host.projectStarted();
    timing?.lap('settle-wait');
    if (!host.tables()) return { early: true, failed: false, continued: false };
    try {
      return await projectPending({ ...host.deps(), timing }, from);
    } catch (error) {
      host.log.error('settle projection failed', { detail: detailOf(error) });
      return {
        early: false,
        failed: true,
        continued: false,
        ...(from?.controlTags.projected === false && { controlTagsFailed: true }),
      };
    }
  };
}

async function historyOutcome(
  host: ScopeSettleHost,
  deps: SettleDeps,
  projection: ProjectionOutcome,
  timing: Timing | undefined,
): Promise<SettleOutcome> {
  try {
    return await publishPending(
      { ...deps, timing, othersWaiting: host.historyWaiting },
      projection,
    );
  } catch (error) {
    host.log.error('settle history failed', { detail: detailOf(error) });
    return {
      pending: true,
      failed: true,
      continued: false,
      ...(projection.controlTagsFailed === true && { controlTagsFailed: true }),
    };
  }
}

/**
 * What a settle leaves for the next one: how many have failed in a row, and — when work is still
 * owed — the alarm that comes back for it (`settleRetryMs`): at once for the rest of a rewrite a
 * run cut at its slice while making progress, which is no failure however many of its records
 * did fail, and after a backoff otherwise.
 *
 * The count is bookkeeping, and a failure to write it is logged and let go: the next settle
 * counts again. The alarm is not. Owed work that nothing is armed to come back for waits for
 * whatever change arrives next, which may be none; so a failure to arm it goes to the caller —
 * the change whose settle owed the work, and the one party that can try again — or, for the
 * alarm's own settle, to the runtime, which retries a failed alarm. A change answered before its
 * run was over — any whose delivery and tag records went out, since what the host's history owes
 * follows the answer, and any that owed no such record (`AT_ONCE`) — has gone by then: the
 * failure is logged, and what is owed waits for the next change's run to arm the alarm, or for
 * the one armed before that change was answered (`MutationPipeline.run`).
 */
async function armSettleRetry(deps: SettleDeps, outcome: SettleOutcome): Promise<void> {
  const failures = countSettleFailures(deps.sql, deps.log, outcome);
  if (outcome.failed || outcome.pending) {
    await deps.continueSoon(settleRetryMs(outcome, failures));
  }
}

/** A separate factory keeps queued history from capturing projection-only byte owners. */
export function scopeCompletion(
  host: ScopeSettleHost,
  ended: ((outcome: SettleOutcome) => void) | undefined,
  timing: Timing | undefined,
): (projection: ProjectionOutcome) => Promise<void> {
  return async (projection) => {
    host.historyStarted();
    let outcome: SettleOutcome;
    if (host.tables()) {
      const deps = host.deps();
      outcome = await historyOutcome(host, deps, projection, timing);
      await finishSettle(outcome, undefined, (settled) => armSettleRetry(deps, settled));
    } else {
      outcome = { pending: false, failed: false, continued: false };
    }
    ended?.(outcome);
  };
}
