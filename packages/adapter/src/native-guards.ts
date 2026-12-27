import type { Node, Program } from '@oxc-project/types';
import { parseAst } from 'rolldown/parseAst';

import { mayHoldDynamicLoad } from './dynamic-load-scan.ts';
import {
  hasRejectionHandler,
  inGuardedBlock,
  runsLater,
  usesIn,
  withRequire,
} from './dynamic-loads.ts';
import { pushChildren, type Visit } from './load-visits.ts';
import { required, stringOf } from './native-ast.ts';

/** What catches the failure of an operation that a Worker does not have: a `try` around it. */

type Guard = 'ambiguous' | 'plain';

function guardAround(visit: Visit): Guard | undefined {
  if (inGuardedBlock(visit)) return 'plain';
  for (let at = visit; at.up !== undefined; at = at.up) {
    if (runsLater(at.up, at.key)) break;
    if (at.key === 'block' && at.up.node.type === 'TryStatement' && at.up.node.handler !== null)
      return 'ambiguous';
  }
  return undefined;
}

function* visitsIn(program: Program): Generator<Visit> {
  const pending: Visit[] = [{ node: program, up: undefined, key: undefined, statement: program }];
  for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
    yield visit;
    pushChildren(visit, pending);
  }
}

/** Reuse the existing optional-operation proof for native capability classification. */
export function nativeOperationGuards(program: Program): ReadonlyMap<number, Guard> {
  const guarded = new Map<number, Guard>();
  for (const visit of visitsIn(program)) {
    const { type, start } = visit.node;
    if (type !== 'CallExpression' && type !== 'NewExpression') continue;
    const guard = guardAround(visit);
    if (guard !== undefined) guarded.set(start, guard);
  }
  return guarded;
}

/** The module that `node` loads by its name. */
function moduleLoaded(node: Node): string | undefined {
  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- nothing else loads one, but a call of `require`
  switch (node.type) {
    case 'ExportAllDeclaration':
    case 'ImportDeclaration':
    case 'ImportExpression': {
      return stringOf(node.source);
    }
    case 'ExportNamedDeclaration': {
      return stringOf(node.source ?? undefined);
    }
    default: {
      return required(node);
    }
  }
}

/** The names of the modules that `program` loads with nothing to catch the failure of the load. */
export function uncaughtLoads(program: Program): string[] {
  const names: string[] = [];
  for (const visit of visitsIn(program)) {
    const name = moduleLoaded(visit.node);
    if (name === undefined || guardAround(visit) !== undefined) continue;
    const isHandled = visit.node.type === 'ImportExpression' && hasRejectionHandler(visit);
    if (!isHandled) names.push(name);
  }
  return names;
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
