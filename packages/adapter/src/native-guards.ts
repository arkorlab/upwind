import type { Program } from '@oxc-project/types';
import { parseAst } from 'rolldown/parseAst';

import { mayHoldDynamicLoad } from './dynamic-load-scan.ts';
import { inGuardedBlock, runsLater, usesIn, withRequire } from './dynamic-loads.ts';
import { pushChildren, type Visit } from './load-visits.ts';

/** What catches the failure of an operation that a Worker does not have: a `try` around it. */

function nativeGuard(visit: Visit): 'plain' | 'ambiguous' | undefined {
  if (visit.node.type !== 'CallExpression' && visit.node.type !== 'NewExpression') return undefined;
  if (inGuardedBlock(visit)) return 'plain';
  for (let at = visit; at.up !== undefined; at = at.up) {
    if (runsLater(at.up, at.key)) break;
    if (at.key === 'block' && at.up.node.type === 'TryStatement' && at.up.node.handler !== null)
      return 'ambiguous';
  }
  return undefined;
}

/** Reuse the existing optional-operation proof for native capability classification. */
export function nativeOperationGuards(
  program: Program,
): ReadonlyMap<number, 'plain' | 'ambiguous'> {
  const guarded = new Map<number, 'plain' | 'ambiguous'>();
  const pending: Visit[] = [{ node: program, up: undefined, key: undefined, statement: program }];
  for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
    const guard = nativeGuard(visit);
    if (guard !== undefined) guarded.set(visit.node.start, guard);
    pushChildren(visit, pending);
  }
  return guarded;
}

/**
 * Whether a module fails at a load the bundler could not follow: one of them has no `try` around it,
 * whatever the `catch` of one that has does. `undefined` for a module with no such load.
 */
export function failsToLoad(file: string, code: string): boolean | undefined {
  const source = withRequire(code);
  if (!mayHoldDynamicLoad(source)) return undefined;
  const program = parseAst(source, { lang: 'js' }, file);
  const uses = usesIn(program);
  if (uses.length === 0) return undefined;
  const guards = nativeOperationGuards(program);
  return uses.some(({ node }) => !guards.has(node.start));
}
