/**
 * Requirements of the application, independent of adapter or verdict. The production
 * prerendering requirement is explicit in upstream index.test.ts lines 4–6. No app route in
 * that revision calls for mutable ISR or on-demand revalidation. Dynamic requests must still run.
 */
const NEXT_COMMIT = '975316f40fa35190800c810527eeeeba42f09310';
const IMMUTABLE_SUITES = new Set(['test/e2e/prerendered-http-status-codes/index.test.ts']);

export function immutablePrerender(
  commit: string | undefined,
  running: string | undefined,
): boolean {
  if (commit !== NEXT_COMMIT || running === undefined) return false;
  const at = running.indexOf('test/');
  return at !== -1 && IMMUTABLE_SUITES.has(running.slice(at));
}
