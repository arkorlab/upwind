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
import { FUNCTION_TYPES, pushChildren, type Visit } from './load-visits.ts';
import { required, stringOf } from './native-ast.ts';

/**
 * What catches the failure of an operation that a Worker does not have: a `try` around it. Not one
 * whose `catch` throws whatever comes, `kerberos` the same error again and `@parcel/watcher` one that
 * says more: that is a failure too, for whoever loads the package.
 */

type Guard = 'ambiguous' | 'plain';

/** The statements that leave a block with no error. */
const WAYS_OUT: ReadonlySet<string> = new Set([
  'BreakStatement',
  'ContinueStatement',
  'ReturnStatement',
]);

function* visitsIn(root: Node, into: (node: Node) => boolean = () => true): Generator<Visit> {
  const pending: Visit[] = [{ node: root, up: undefined, key: undefined, statement: root }];
  for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
    yield visit;
    if (into(visit.node)) pushChildren(visit, pending);
  }
}

/** Whether `statement` may leave the block it is in with no error. A function in it leaves itself. */
function mayLeave(statement: Node): boolean {
  const visits = [...visitsIn(statement, ({ type }) => !FUNCTION_TYPES.has(type))];
  return visits.some(({ node }) => WAYS_OUT.has(node.type));
}

/** Whether `statement` ends in an error whichever way it goes. */
function alwaysThrows(statement: Node): boolean {
  if (statement.type === 'ThrowStatement') return true;
  if (statement.type === 'IfStatement') {
    const { consequent, alternate } = statement;
    return alternate !== null && alwaysThrows(consequent) && alwaysThrows(alternate);
  }
  if (statement.type !== 'BlockStatement') return false;
  const thrown = statement.body.findIndex((each) => alwaysThrows(each));
  return thrown !== -1 && statement.body.slice(0, thrown).every((each) => !mayLeave(each));
}

/**
 * Whether `node` is a `try` a failure in its block may end in: its `catch` does not throw whatever
 * comes, or its `finally` returns, which is the end of any error.
 */
function mayCatch(node: Node): boolean {
  if (node.type !== 'TryStatement') return false;
  const { handler, finalizer } = node;
  const isHandled = handler !== null && !alwaysThrows(handler.body);
  return isHandled || (finalizer !== null && mayLeave(finalizer));
}

function guardAround(visit: Visit): Guard | undefined {
  if (inGuardedBlock(visit)) return 'plain';
  for (let at = visit; at.up !== undefined; at = at.up) {
    if (runsLater(at.up, at.key)) break;
    if (at.key === 'block' && mayCatch(at.up.node)) return 'ambiguous';
  }
  return undefined;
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
 * Whether a module fails at a load the bundler could not follow: one of them has nothing around it
 * that may catch its failure. `undefined` for a module with no such load.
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
