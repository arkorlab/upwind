/** Native shell/copy operations can outlast their own lookup's deadline or the other source's hit.
 * Track only requests which admitted a cold tiered document read, without prolonging any operation.
 */
const pending = new WeakMap<ExecutionContext, Set<Promise<unknown>>>();

export function beginTieredBudget(ctx: ExecutionContext): void {
  if (!pending.has(ctx)) pending.set(ctx, new Set());
}

export function trackTieredCompetitor<T>(ctx: ExecutionContext, operation: Promise<T>): Promise<T> {
  const reads = pending.get(ctx);
  if (reads !== undefined) {
    reads.add(operation);
    const settled = () => {
      reads.delete(operation);
    };
    void operation.then(settled, settled);
  }
  return operation;
}

export function tieredCompetitors(ctx: ExecutionContext): Promise<unknown> | undefined {
  const reads = pending.get(ctx);
  if (reads !== undefined && reads.size > 0) return Promise.allSettled(reads);
  return undefined;
}
