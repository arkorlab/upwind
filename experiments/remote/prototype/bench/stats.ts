/** Nearest-rank percentiles. p99 is left out under 100 samples, where it would only be the maximum. */
export function summary(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const round = (value: number | undefined) =>
    value === undefined ? undefined : Math.round(value * 10) / 10;
  const rank = (p: number) => round(sorted[Math.max(0, Math.ceil(p * n) - 1)]);
  const mean = sorted.reduce((a, b) => a + b, 0) / (n || 1);
  return {
    n,
    p50: rank(0.5),
    p90: rank(0.9),
    p95: rank(0.95),
    ...(n >= 100 && { p99: rank(0.99) }),
    min: round(sorted[0]),
    max: round(sorted.at(-1)),
    mean: round(n ? mean : undefined),
    sd: round(n ? Math.sqrt(sorted.reduce((sum, v) => sum + (v - mean) ** 2, 0) / n) : undefined),
  };
}
