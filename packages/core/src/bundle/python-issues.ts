import { isNodeContainerFunction } from './function-contract.ts';
import type { DeploymentBundle } from './schema.ts';

/**
 * What makes a bundle's Python routes ones a host can deliver: each an app route of the first app
 * Function, which forwards it, and each answered by an entry of `functions.python` — no entry
 * without a route, and none beside app Functions that run in a container of their own.
 */
export function pythonIssues(bundle: DeploymentBundle): string[] {
  const issues: string[] = [];
  const routes = new Set<string>();
  for (const entry of bundle.entrypoints) {
    if (entry.runtime !== 'python') continue;
    routes.add(entry.pathname);
    if (entry.kind !== 'app-route' || entry.function !== undefined) {
      issues.push(`${entry.id} is a Python route, which is an app route of the first app Function`);
    }
  }
  const { python } = bundle.functions;
  const entries = Object.keys(python?.entries ?? {});
  if ((python === undefined) !== (routes.size === 0)) {
    issues.push('a bundle carries Python routes and `functions.python` together or neither');
  }
  if (
    python !== undefined &&
    (entries.length !== routes.size || entries.some((pathname) => !routes.has(pathname)))
  ) {
    issues.push('`functions.python.entries` names each Python route, and nothing else');
  }
  const app = [bundle.functions.app, ...Object.values(bundle.functions.split ?? {})];
  if (python !== undefined && app.some((spec) => isNodeContainerFunction(spec))) {
    issues.push('Python Functions cannot be used with native Functions');
  }
  return issues;
}
