import type { Node, Program } from '@oxc-project/types';
import { parseAst } from 'rolldown/parseAst';

import { mayHoldDynamicLoad } from './dynamic-load-scan.ts';
import {
  callOf,
  chainedFrom,
  inGuardedBlock,
  propertyName,
  rejectionHandlerOf,
  runsLater,
  usesIn,
  withRequire,
} from './dynamic-loads.ts';
import { FUNCTION_TYPES, pushChildren, type Visit } from './load-visits.ts';
import { identifier, required, stringOf } from './native-ast.ts';

/**
 * What catches the failure of an operation that a Worker does not have: a `try` around it. Not one
 * whose `catch` throws whatever comes, `kerberos` the same error again and `@parcel/watcher` one that
 * says more: that is a failure too, for whoever loads the package. That of an `import()` is caught
 * where its promise goes, by a handler or a `try` around the `await`, and `langsmith` loads `ws` by
 * one that TypeScript has written as `Promise.resolve().then(() => require('ws'))`. A failure nobody
 * can tell the end of counts as caught, since a build stops for one that is not.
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

/** The function of `Promise` that `node` calls, if it does. */
function promiseFunction(node: Node | null): string | undefined {
  if (node?.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return undefined;
  return identifier(node.callee.object, 'Promise') ? propertyName(node.callee) : undefined;
}

/** Whether `statement` ends in an error whichever way it goes, or in a promise that rejects with it. */
function alwaysThrows(statement: Node): boolean {
  if (statement.type === 'ThrowStatement') return true;
  if (statement.type === 'ReturnStatement') return promiseFunction(statement.argument) === 'reject';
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

function guardAround(visit: Visit, ends: ReadonlySet<End>): Guard | undefined {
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
  if (handler.type !== 'ArrowFunctionExpression' && handler.type !== 'FunctionExpression')
    return false;
  const { body } = handler;
  return body !== null && (alwaysThrows(body) || promiseFunction(body) === 'reject');
}

/** The parts of an expression that are its value, or in the list or object that is, each by its field. */
const VALUES: ReadonlySet<string> = new Set([
  'ArrayExpression.elements',
  'AssignmentExpression.right',
  'ConditionalExpression.alternate',
  'ConditionalExpression.consequent',
  'LogicalExpression.left',
  'LogicalExpression.right',
  'ObjectExpression.properties',
  'Property.value',
  'SpreadElement.argument',
]);

/** The functions of `Promise` that make one that rejects with what they are handed, or part of it. */
const ADOPTING: ReadonlySet<string | undefined> = new Set(['all', 'resolve']);

/** What has the promise at `visit` for its value, or makes a promise that rejects when that does. */
function holderOf(visit: Visit): Visit | undefined {
  const { up, key = '' } = visit;
  if (up === undefined) return undefined;
  const isValue = VALUES.has(`${up.node.type}.${key}`);
  const isAdopted = key === 'arguments' && ADOPTING.has(promiseFunction(up.node));
  return isValue || isAdopted ? up : chainedFrom(visit);
}

/**
 * Where nobody can tell what becomes of a promise: among the arguments of a call, and in what a
 * method is called on, a list say, whose `map` may give each one in it a handler.
 */
const LOST: ReadonlySet<string | undefined> = new Set(['arguments', 'object']);

/**
 * The last to hold the promise at `visit` in its statement. `undefined` where its rejection may have
 * been taken by then, by a handler say.
 */
function lastHolderOf(visit: Visit): Visit | undefined {
  let last = visit;
  for (let at = holderOf(last); at !== undefined; at = holderOf(last)) {
    const handler = rejectionHandlerOf(at.node);
    if (handler !== undefined && !rejects(handler)) return undefined;
    last = at;
  }
  return LOST.has(last.key) ? undefined : last;
}

/** Whether what is at `visit` is what a function returns. */
function isReturned({ up, key }: Visit): boolean {
  const isBody = up?.node.type === 'ArrowFunctionExpression' && key === 'body';
  return isBody || up?.node.type === 'ReturnStatement';
}

/** What a failure is where it has got to: an error, the rejection of the promise there, or either. */
type Failure = 'either' | 'error' | 'rejection';

/** What `call` fails with where the function at `fn` does, which it runs or is handed: that throws, or `isRejection`. */
function failureOf(call: Visit, fn: Visit, isRejection: boolean): Failure {
  if (isRejection || fn.key !== 'arguments') return 'rejection';
  // `map` has thrown by the time `filter` is called on its list, which no promise has.
  return call.key === 'object' && chainedFrom(call) === undefined ? 'error' : 'either';
}

/**
 * Whether nothing catches the `failure` at `visit`: no `try` around it, and nothing the promise is
 * handed to. That of a function goes on from the call that runs it where it is made, or may: `map`
 * throws what the function it is handed throws, and `then` makes a promise that rejects with it.
 */
function isUncaught(visit: Visit, failure: Failure): boolean {
  const from = failure === 'error' ? visit : lastHolderOf(visit);
  if (from === undefined) return false;
  const isOut = failure === 'rejection' && isReturned(from);
  for (let at = from; at.up !== undefined; at = at.up) {
    if (mayEnd(at, isOut ? BY_FINALLY : ANY_END)) return false;
    const fn = at.up;
    if (runsLater(fn, at.key) || (isOut && FUNCTION_TYPES.has(fn.node.type))) {
      const call = callOf(fn);
      const isRejection = isOut || ('async' in fn.node && fn.node.async);
      return call === undefined || isUncaught(call, failureOf(call, fn, isRejection));
    }
  }
  return true;
}

/** Whether nothing catches the failure of the load at `visit`: an `import()` makes a promise. */
function failsUncaught(visit: Visit): boolean {
  return isUncaught(visit, visit.node.type === 'ImportExpression' ? 'rejection' : 'error');
}

/** The names of the modules that `program` loads with nothing to catch the failure of the load. */
export function uncaughtLoads(program: Program): string[] {
  const names: string[] = [];
  for (const visit of visitsIn(program)) {
    const name = moduleLoaded(visit.node);
    if (name !== undefined && failsUncaught(visit)) names.push(name);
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
    if (uses.has(visit.node) && (KEPT.has(visit.node.type) || failsUncaught(visit))) return true;
  }
  return false;
}
