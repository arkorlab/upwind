import type { DeploymentBundle } from '@stayingupwind/core/bundle';

import type { AppFunctions } from './app-functions.ts';
import type { BuiltFunction } from './function.ts';
import type { PythonBuild } from './python-build.ts';

/**
 * The bundle's Functions: the first app Function, the middleware's, the rest of a split, and what
 * answers the Python Functions' routes.
 */
export function bundleFunctions(
  built: AppFunctions<unknown>['built'],
  middleware: BuiltFunction | undefined,
  python: PythonBuild | undefined,
): DeploymentBundle['functions'] {
  const [first, ...rest] = built;
  if (first === undefined) {
    throw new Error('@stayingupwind/adapter: the build made no app Function');
  }
  return {
    app: first.built.spec,
    ...(middleware !== undefined && { middleware: middleware.spec }),
    ...(rest.length > 0 && {
      split: Object.fromEntries(rest.map((each) => [each.name, each.built.spec])),
    }),
    ...(python !== undefined && { python: python.spec }),
  };
}
