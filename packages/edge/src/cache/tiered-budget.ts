/** Native shell/copy operations can outlast their own lookup's deadline or the other source's hit.
 * Track only requests which admitted a cold tiered document read, without prolonging any operation.
 */
interface Pending {
  readonly competitors: Set<Promise<unknown>>;
  readonly cleanup: Set<Promise<unknown>>;
}
const pending = new WeakMap<ExecutionContext, Pending>();

export function beginTieredBudget(ctx: ExecutionContext): void {
  if (!pending.has(ctx)) pending.set(ctx, { competitors: new Set(), cleanup: new Set() });
}

function track<T>(reads: Set<Promise<unknown>> | undefined, operation: Promise<T>): Promise<T> {
  if (reads !== undefined) {
    reads.add(operation);
    const settled = () => {
      reads.delete(operation);
    };
    void operation.then(settled).catch(settled);
  }
  return operation;
}

export function trackTieredCompetitor<T>(ctx: ExecutionContext, operation: Promise<T>): Promise<T> {
  return track(pending.get(ctx)?.competitors, operation);
}

/** KV and proof must be concurrent in the foreground, but they occupy capacity for a background fill. */
export function trackTieredCleanup<T>(ctx: ExecutionContext, operation: Promise<T>): Promise<T> {
  return track(pending.get(ctx)?.cleanup, operation);
}

export function tieredCompetitors(ctx: ExecutionContext): Promise<unknown> | undefined {
  const reads = pending.get(ctx)?.competitors;
  if (reads !== undefined && reads.size > 0) return Promise.allSettled(reads);
  return undefined;
}

/** Recheck after settlement: a completed lookup may have started a copy write or a second confirmation. */
export async function waitForTieredFillRoom(
  ctx: ExecutionContext,
  signal: AbortSignal,
): Promise<void> {
  const reads = pending.get(ctx);
  if (reads === undefined) return;
  while (!signal.aborted && (reads.competitors.size > 0 || reads.cleanup.size > 0)) {
    await Promise.allSettled(reads.competitors.size > 0 ? reads.competitors : reads.cleanup);
  }
}
