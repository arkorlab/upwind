/** Summaries of measured numbers. */

export interface Summary {
  readonly n: number;
  readonly min: number;
  readonly median: number;
  readonly p90: number;
  /** Null under 20 samples, and `p99` under 100: there is no such tail in fewer. */
  readonly p95: number | null;
  readonly p99: number | null;
  readonly max: number;
  readonly mean: number;
  readonly deviation: number;
}

/** By linear interpolation between the two nearest of the sorted values. */
export function quantile(sorted: readonly number[], at: number): number {
  const position = (sorted.length - 1) * at;
  const low = sorted[Math.floor(position)] ?? Number.NaN;
  const high = sorted[Math.ceil(position)] ?? Number.NaN;
  return low + (high - low) * (position - Math.floor(position));
}

export function summarize(values: readonly number[]): Summary | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mean = values.reduce((sum, each) => sum + each, 0) / values.length;
  const variance =
    values.reduce((sum, each) => sum + (each - mean) ** 2, 0) / Math.max(1, values.length - 1);
  const rounded = (value: number): number => +value.toFixed(1);
  return {
    n: values.length,
    min: rounded(quantile(sorted, 0)),
    median: rounded(quantile(sorted, 0.5)),
    p90: rounded(quantile(sorted, 0.9)),
    p95: values.length < 20 ? null : rounded(quantile(sorted, 0.95)),
    p99: values.length < 100 ? null : rounded(quantile(sorted, 0.99)),
    max: rounded(quantile(sorted, 1)),
    mean: rounded(mean),
    deviation: rounded(Math.sqrt(variance)),
  };
}

/** Jain's index: 1 where every value is the same, and 1/n where one of them has everything. */
export function fairness(values: readonly number[]): number | null {
  const squares = values.reduce((sum, each) => sum + each ** 2, 0);
  if (squares === 0) return null;
  return +(values.reduce((sum, each) => sum + each, 0) ** 2 / (values.length * squares)).toFixed(3);
}
