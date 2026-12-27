/** Exact Node loaders reviewed for the fixed Next.js initialization profiles. */
export type GuardedNodeVersion =
  | '24.22.1'
  | '24.22.3'
  | '24.24.0'
  | '26.13.0'
  | '26.13.1'
  | '26.15.0'
  | '26.15.1';

export function isGuardedNodeVersion(value: unknown): value is GuardedNodeVersion {
  return (
    value === '24.22.1' ||
    value === '24.22.3' ||
    value === '24.24.0' ||
    value === '26.13.0' ||
    value === '26.13.1' ||
    value === '26.15.0' ||
    value === '26.15.1'
  );
}
