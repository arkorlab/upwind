import { type CompiledRule, compiledRules, patternOf } from '../request/compiled-patterns.ts';
import { conditionReadingOf, conditionsHold } from '../request/conditions.ts';
import { rulePathname, rulePathnamesOf } from '../request/locale-routing.ts';
import { testWithin } from '../request/pattern-budget.ts';
import type { ProjectManifest, ReservedRoute } from './schema.ts';

/**
 * The rules that claim a path, and what says which path the router matches them on, and how it reads
 * their conditions.
 */
export type ReservedRules = Pick<
  ProjectManifest,
  'localeRouting' | 'reservedRoutes' | 'routesAsWritten'
>;

const NO_RULES: readonly ReservedRoute[] = [];

/**
 * Whether a redirect or a rewrite from `next.config` claims a pathname before the edge could:
 * before the dynamic routes, or — `beforeFilesOnly` — before the filesystem, which is what a
 * shipped file's path has to clear.
 *
 * Taken on the rules alone, so a host can ask the same question of a build it is
 * about to publish as the edge asks of the manifest it publishes: a document the edge will not
 * serve from storage must not be validated as though it would.
 */
export function pathIsReserved(
  reserved: ReservedRules,
  url: URL,
  headers: Headers,
  beforeFilesOnly: boolean,
): boolean {
  return firstReservedRule(reserved, url, headers, beforeFilesOnly) !== undefined;
}

/**
 * Keep the first match in routing order, including rules with no placement information. Each is
 * matched on the path the router matches it on, which with `i18n` is not the one asked for
 * (`rulePathnamesOf`).
 */
export function firstReservedRule(
  reserved: ReservedRules,
  url: URL,
  headers: Headers,
  beforeFilesOnly: boolean,
): CompiledRule<ReservedRoute> | undefined {
  const pathnames = rulePathnamesOf(reserved.localeRouting, url);
  const reading = conditionReadingOf(reserved);
  return compiledRules(reserved.reservedRoutes ?? NO_RULES, 'i').find((compiled) => {
    const { rule } = compiled;
    return (
      (!beforeFilesOnly || rule.beforeFiles === true) &&
      testWithin(patternOf(compiled), rulePathname(rule, pathnames)) &&
      conditionsHold(rule, url, headers, reading)
    );
  });
}
