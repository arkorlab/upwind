import type { Node, Program } from '@oxc-project/types';
import { parseAst } from 'rolldown/parseAst';

import { mayHoldDynamicLoad } from './dynamic-load-scan.ts';
import {
  chainedFrom,
  inGuardedBlock,
  rejectionHandlerOf,
  runsLater,
  usesIn,
  withRequire,
} from './dynamic-loads.ts';
import { FUNCTION_TYPES, isStatement, pushChildren, type Visit } from './load-visits.ts';
import { required, stringOf } from './native-ast.ts';

/**
 * What catches the failure of an operation that a Worker does not have: a `try` around it. Not one
 * whose `catch` throws whatever comes, `kerberos` the same error again and `@parcel/watcher` one that
 * says more: that is a failure too, for whoever loads the package. A failure nobody can tell the end
 * of counts as caught, since a build stops for one that is not.
 */

type Guard = 'ambiguous' | 'plain';

/** What ends a failure in a `try`: its `catch`, or its `finally`, by a `return` say. */
type End = 'catch' | 'finally';

const ANY_END: ReadonlySet<End> = new Set(['catch', 'finally']);
/**
 * For Node.js, where a guard stands for a choice between an addon and something else: what a
 * `finally` returns is the same whether the addon has loaded or not.
 */
const BY_CATCH: ReadonlySet<End> = new Set(['catch']);
/** For a promise that is returned: it rejects when the `try` is over. */
const BY_FINALLY: ReadonlySet<End> = new Set(['finally']);

const LOOPS: ReadonlySet<string> = new Set([
  'DoWhileStatement',
  'ForInStatement',
  'ForOfStatement',
  'ForStatement',
  'WhileStatement',
]);

function* visitsIn(root: Node, into: (node: Node) => boolean = () => true): Generator<Visit> {
  const pending: Visit[] = [{ node: root, up: undefined, key: undefined, statement: root }];
  for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
    yield visit;
    if (into(visit.node)) pushChildren(visit, pending);
  }
}

/** Whether `jump` goes to the end of `around` or to its next turn: what its label names, or the closest. */
function goesTo(
  jump: Extract<Node, { type: 'BreakStatement' | 'ContinueStatement' }>,
  around: Node,
): boolean {
  if (jump.label !== null)
    return around.type === 'LabeledStatement' && around.label.name === jump.label.name;
  const isSwitch = around.type === 'SwitchStatement' && jump.type === 'BreakStatement';
  return isSwitch || LOOPS.has(around.type);
}

/** Whether what is at `visit` goes on, with no error, outside of all that is walked. */
function leaves({ node, up }: Visit): boolean {
  if (node.type === 'ReturnStatement') return true;
  if (node.type !== 'BreakStatement' && node.type !== 'ContinueStatement') return false;
  for (let at = up; at !== undefined; at = at.up) {
    if (goesTo(node, at.node)) return false;
  }
  return true;
}

/** Whether `statement` may leave the block it is in with no error. A function in it leaves itself. */
function mayLeave(statement: Node): boolean {
  const visits = visitsIn(statement, ({ type }) => !FUNCTION_TYPES.has(type));
  for (const visit of visits) {
    if (leaves(visit)) return true;
  }
  return false;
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

/** Whether a failure in the part of a `try` at `visit` may end in that `try`, by one of `ends`. */
function mayEnd({ key, up }: Visit, ends: ReadonlySet<End>): boolean {
  if (up?.node.type !== 'TryStatement') return false;
  const { handler, finalizer } = up.node;
  const isCaught = key === 'block' && handler !== null && !alwaysThrows(handler.body);
  const isOverruled = key !== 'finalizer' && finalizer !== null && mayLeave(finalizer);
  return (isCaught && ends.has('catch')) || (isOverruled && ends.has('finally'));
}

function guardAround(visit: Visit, ends = ANY_END): Guard | undefined {
  if (ends.has('catch') && inGuardedBlock(visit)) return 'plain';
  for (let at = visit; at.up !== undefined; at = at.up) {
    if (runsLater(at.up, at.key)) break;
    if (mayEnd(at, ends)) return 'ambiguous';
  }
  return undefined;
}

/** Reuse the existing optional-operation proof for native capability classification. */
export function nativeOperationGuards(
  program: Program,
  target: 'node' | 'worker' = 'worker',
): ReadonlyMap<number, Guard> {
  const guarded = new Map<number, Guard>();
  const ends = target === 'node' ? BY_CATCH : ANY_END;
  for (const visit of visitsIn(program)) {
    const { type, start } = visit.node;
    if (type !== 'CallExpression' && type !== 'NewExpression') continue;
    const guard = guardAround(visit, ends);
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

/** Whether `handler`, handed a rejection, ends in an error whatever that is. */
function rejects(handler: Node): boolean {
  const isMadeThere =
    handler.type === 'ArrowFunctionExpression' || handler.type === 'FunctionExpression';
  return isMadeThere && handler.body !== null && alwaysThrows(handler.body);
}

/**
 * Whether a `return` hands out what `visit` makes, or what that is put in, with nothing awaited on the
 * way. Not out of a function that is called where it is made: what it returns may be awaited there.
 */
function isHandedOut(visit: Visit): boolean {
  let at = visit;
  while (at.up !== undefined && at.up.node.type !== 'AwaitExpression' && !isStatement(at.up.node))
    at = at.up;
  if (at.up?.node.type !== 'ReturnStatement') return false;
  while (at.up !== undefined && !FUNCTION_TYPES.has(at.up.node.type)) at = at.up;
  return at.up === undefined || runsLater(at.up, at.key);
}

/** Whether nothing catches the failure of the `import()` at `visit`, which is the rejection of a promise. */
function rejectsUncaught(visit: Visit): boolean {
  let last = visit;
  for (let at = chainedFrom(visit); at !== undefined; at = chainedFrom(at)) {
    const handler = rejectionHandlerOf(at.node);
    if (handler !== undefined && !rejects(handler)) return false;
    last = at;
  }
  return guardAround(last, isHandedOut(last) ? BY_FINALLY : ANY_END) === undefined;
}

/** Whether nothing catches the failure of the load at `visit`. */
function isUncaught(visit: Visit): boolean {
  return visit.node.type === 'ImportExpression'
    ? rejectsUncaught(visit)
    : guardAround(visit) === undefined;
}

/** The names of the modules that `program` loads with nothing to catch the failure of the load. */
export function uncaughtLoads(program: Program): string[] {
  const names: string[] = [];
  for (const visit of visitsIn(program)) {
    const name = moduleLoaded(visit.node);
    if (name !== undefined && isUncaught(visit)) names.push(name);
  }
  return names;
}

/** The loader itself, which is kept for loads elsewhere: what is around it there says nothing of them. */
const KEPT: ReadonlySet<string> = new Set(['Identifier', 'MemberExpression']);

/**
 * Whether a module fails at a load the bundler could not follow: one of them has nothing around it
 * that may catch its failure. `undefined` for a module with no such load.
 */
export function failsToLoad(file: string, code: string): boolean | undefined {
  const source = withRequire(code);
  if (!mayHoldDynamicLoad(source)) return undefined;
  const program = parseAst(source, { lang: 'js' }, file);
  const uses = new Set(usesIn(program).map(({ node }) => node));
  if (uses.size === 0) return undefined;
  for (const visit of visitsIn(program)) {
    if (uses.has(visit.node) && (KEPT.has(visit.node.type) || isUncaught(visit))) return true;
  }
  return false;
}
