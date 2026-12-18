import { askPaths, type CheckResult, type DeployCheck } from '../deploy/path-checks.ts';

/**
 * The paths a deploy asks before it switches to a deployment (`deploy.checks`), asked of a preview
 * as a deploy judges them (`path-checks.ts`): a path fails where it is answered with a server error,
 * where the edge says it has no deployment to serve, where nothing answers it at all, or — written
 * with `expect` — where its status is not one it expects.
 */

/** How the paths are asked: through what, and until when. */
export interface CheckOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  /** Stops the asking: a path asked when it aborts, and those after it, are neither passed nor failed. */
  readonly signal?: AbortSignal | undefined;
}

/** How each path was answered at the site, in the order given; those the asking stopped before are left out. */
export function checkedPaths(
  site: URL,
  checks: readonly DeployCheck[],
  options: CheckOptions = {},
): Promise<CheckResult[]> {
  return askPaths(checks, { origin: site, fetch: options.fetchImpl, signal: options.signal });
}

/** Why each path fails at the site, in the order the paths are given; none where all answer. */
export async function failedChecks(
  site: URL,
  checks: readonly DeployCheck[],
  options: CheckOptions = {},
): Promise<string[]> {
  const results = await checkedPaths(site, checks, options);
  return results.flatMap((result) =>
    result.ok ? [] : [result.reason ?? `${result.path} failed`],
  );
}
