import { isNodeContainerFunction } from '@stayingupwind/core/bundle';

import type { AppFunctions } from './app-functions.ts';
import { mib } from './dependencies.ts';
import type { BuiltFunction } from './function.ts';
import { weighs } from './split.ts';

/** What went into each Function, by its name, and the plan where the routes were split. */
export function dependencyRecord(
  functions: AppFunctions<unknown>,
  middleware: BuiltFunction | undefined,
): Record<string, unknown> {
  return {
    ...Object.fromEntries(functions.built.map((each) => [each.name, each.built.dependencies])),
    ...(middleware !== undefined && { middleware: middleware.dependencies }),
    ...(functions.plan !== undefined && { plan: functions.plan }),
  };
}

/** Said once a split build is written: which Functions, and what each came to, one to a line. */
export function reportSplit(built: AppFunctions<unknown>['built']): void {
  if (built.length < 2) {
    return;
  }
  const each = built.map(({ name, built: one }) => {
    if (isNodeContainerFunction(one.spec))
      return `${name}: Node Container, ${mib(one.spec.artifact.byteLength)} artifact`;
    const { bytes, codeBytes } = weighs(one as BuiltFunction);
    return `${name}: ${mib(bytes)}, ${mib(codeBytes)} of it code`;
  });
  console.log(
    [
      `@stayingupwind/adapter: the routes are split across ${String(built.length)} app Functions`,
      ...each,
    ].join('\n  '),
  );
}
