/**
 * Money is a whole number of micro-dollars (USD 1 = 1,000,000), so that sums are exact. A price is
 * micro-dollars per hour.
 */
export const USD = 1_000_000;
export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

/** What to reserve for a time: rounded up, so that a reservation is never short of its usage. */
export function costCeil(ratePerHour: number, ms: number): number {
  // BigInt, because a month at a large machine's price is past 2^53 before the division.
  return Number((BigInt(ratePerHour) * BigInt(ms) + BigInt(HOUR - 1)) / BigInt(HOUR));
}

/** What to charge for a time: rounded down, for the same reason. */
export function costFloor(ratePerHour: number, ms: number): number {
  return Number((BigInt(ratePerHour) * BigInt(ms)) / BigInt(HOUR));
}

export interface Interval {
  start: number;
  end: number;
}

/** The calendar months, in UTC, that an interval touches, each with the milliseconds in it. */
export function splitByMonth({ start, end }: Interval): Map<string, number> {
  const months = new Map<string, number>();
  let from = start;
  while (from < end) {
    const date = new Date(from);
    const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    months.set(monthOf(from), Math.min(end, next) - from);
    from = next;
  }
  return months;
}

export function monthOf(time: number): string {
  return new Date(time).toISOString().slice(0, 7);
}

/** Overlapping and repeated intervals merged, so that no moment is counted twice. */
export function union(intervals: readonly Interval[]): Interval[] {
  const merged: Interval[] = [];
  for (const { start, end } of intervals.toSorted((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      merged.push({ start, end });
    }
  }
  return merged;
}
