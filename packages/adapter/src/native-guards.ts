import type { Node, Program } from '@oxc-project/types';
import { parseAst } from 'rolldown/parseAst';

import { mayHoldDynamicLoad } from './dynamic-load-scan.ts';
import {
  PROMISE_METHODS,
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

/** Whether a statement is a `throw`. */
function isThrow({ type }: Node): boolean {
  return type === 'ThrowStatement';
}

/** Whether `statement` ends by one that `fails`, whichever way it goes. */
function alwaysFails(statement: Node, fails: (each: Node) => boolean = isThrow): boolean {
  if (fails(statement)) return true;
  if (statement.type === 'IfStatement') {
    const { consequent, alternate } = statement;
    return alternate !== null && alwaysFails(consequent, fails) && alwaysFails(alternate, fails);
  }
  if (statement.type !== 'BlockStatement') return false;
  const failing = statement.body.findIndex((each) => alwaysFails(each, fails));
  return failing !== -1 && statement.body.slice(0, failing).every((each) => !mayLeave(each));
}

/** Whether a failure in the part of a `try` at `visit` may end in that `try`, by one of `ends`. */
function mayEnd({ key, up }: Visit, ends: ReadonlySet<End>): boolean {
  if (up?.node.type !== 'TryStatement') return false;
  const { handler, finalizer } = up.node;
  const isCaught = key === 'block' && handler !== null && !alwaysFails(handler.body);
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

/** The function of `Promise` that `node` calls, if it does. */
function promiseFunction(node: Node | null | undefined): string | undefined {
  if (node?.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return undefined;
  return identifier(node.callee.object, 'Promise') ? propertyName(node.callee) : undefined;
}

/** Whether a promise's handler fails by `statement`: a `throw`, or the `return` of one that rejects. */
function isFailure(statement: Node): boolean {
  if (statement.type !== 'ReturnStatement') return isThrow(statement);
  return promiseFunction(statement.argument) === 'reject';
}

/** Whether `handler`, handed a rejection, fails whatever that is. */
function rejects(handler: Node): boolean {
  if (handler.type !== 'ArrowFunctionExpression' && handler.type !== 'FunctionExpression')
    return false;
  const { body } = handler;
  return body !== null && (alwaysFails(body, isFailure) || promiseFunction(body) === 'reject');
}

/** Where `visit` is: the type of what it is in, and by which field. */
function placeOf({ up, key }: Visit): string {
  return `${up?.node.type}.${key}`;
}

/**
 * The places in an expression that give it its value, or fail it: `promisify(load)()` rejects with
 * what `load` throws.
 */
const VALUES: ReadonlySet<string> = new Set([
  'AssignmentExpression.right',
  'CallExpression.callee',
  'ConditionalExpression.alternate',
  'ConditionalExpression.consequent',
  'LogicalExpression.left',
  'LogicalExpression.right',
]);

/** The functions of `Promise` that make one which rejects when what they are handed does. */
const ADOPTING: ReadonlySet<string | undefined> = new Set(['all', 'resolve']);

/** What has the promise at `visit` for its value, or makes one that rejects when that does. */
function holderOf(visit: Visit): Visit | undefined {
  const { up, key } = visit;
  if (up === undefined) return undefined;
  if (key === 'elements')
    return up.key === 'arguments' && promiseFunction(up.up?.node) === 'all' ? up.up : undefined;
  if (key === 'arguments') return ADOPTING.has(promiseFunction(up.node)) ? up : undefined;
  return VALUES.has(placeOf(visit)) ? up : chainedFrom(visit);
}

/**
 * What holds the promise at `visit` in its statement, one after the other from there on. Nothing
 * where a handler has taken its rejection by the end.
 */
function holdersOf(visit: Visit): Visit[] {
  const holders = [visit];
  for (let at = holderOf(visit); at !== undefined; at = holderOf(at)) {
    const handler = rejectionHandlerOf(at.node);
    if (handler !== undefined && !rejects(handler)) return [];
    holders.push(at);
  }
  return holders;
}

/** What becomes of a promise in the places that tell. Nobody can tell in any other. */
const FATES: ReadonlyMap<string, 'awaited' | 'dropped' | 'returned'> = new Map([
  ['ArrowFunctionExpression.body', 'returned'],
  ['AwaitExpression.argument', 'awaited'],
  ['ExpressionStatement.expression', 'dropped'],
  ['ReturnStatement.argument', 'returned'],
  // One ahead of the last, which is the value of them all.
  ['SequenceExpression.expressions', 'dropped'],
  ['UnaryExpression.argument', 'dropped'],
  // What TypeScript writes for an `await`, in the function that it hands to `__awaiter`.
  ['YieldExpression.argument', 'awaited'],
]);

/** Whether `call` makes a promise that rejects with what a function it is handed throws. */
function makesPromise(call: Node): boolean {
  if (call.type === 'NewExpression') return identifier(call.callee, 'Promise');
  return call.type === 'CallExpression' && PROMISE_METHODS.has(propertyName(call.callee) ?? '');
}

/** Whether a call of `fn` throws nothing: it makes a promise, or what is yet to be asked for a value. */
function failsLater(fn: Node): boolean {
  const isAsync = 'async' in fn && fn.async;
  return isAsync || ('generator' in fn && fn.generator);
}

/** How a function fails: it throws an error, returns a promise that rejects, or does one of the two. */
type Failure = 'either' | 'error' | 'rejection';

/** Whether nothing catches the `failure` at `visit`, which ends the function around it. */
function escapes(visit: Visit, failure: Failure): boolean {
  const ends = failure === 'rejection' ? BY_FINALLY : ANY_END;
  for (let at = visit; at.up !== undefined; at = at.up) {
    if (mayEnd(at, ends)) return false;
    const fn = at.up;
    if (runsLater(fn, at.key) || (failure !== 'error' && FUNCTION_TYPES.has(fn.node.type))) {
      const call = callOf(fn);
      // One that is kept fails for whoever calls it.
      if (call === undefined) return true;
      const throws = failure !== 'rejection' && !failsLater(fn.node) && !makesPromise(call.node);
      return isUncaught(call, throws);
    }
  }
  return true;
}

/**
 * Whether nothing catches what fails at `visit`: a promise that rejects or, as it `mayThrow`, a call
 * that is handed a function which throws. `map` throws what that throws, `retry` makes a promise,
 * and what `once` makes fails for whoever calls it.
 */
function isUncaught(visit: Visit, mayThrow: boolean): boolean {
  const holders = holdersOf(visit);
  const last = holders.at(-1);
  if (last === undefined) return false;
  const fate = FATES.get(placeOf(last));
  if (fate === 'returned') return escapes(last, mayThrow ? 'either' : 'rejection');
  if (mayThrow || fate === 'awaited') return last.key !== 'arguments' && escapes(last, 'error');
  // Nobody can tell what becomes of a promise that is kept, or handed to a function.
  return fate === 'dropped' && holders.every(({ node }) => node.type !== 'AssignmentExpression');
}

/** Whether nothing catches the failure of the load at `visit`: an `import()` makes a promise. */
function failsUncaught(visit: Visit): boolean {
  return visit.node.type === 'ImportExpression'
    ? isUncaught(visit, false)
    : escapes(visit, 'error');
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
