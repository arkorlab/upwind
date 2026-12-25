import type { AppFunctions } from './app-functions.ts';
import type { BuiltFunction } from './function.ts';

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

/** Said once a build is written, and each thing once: what its app Functions may not do. */
export function reportNotices(built: AppFunctions<unknown>['built']): void {
  const notices = new Set(
    built.flatMap(({ built: one }) => ('notices' in one ? (one.notices ?? []) : [])),
  );
  for (const notice of notices) console.warn(notice);
}
