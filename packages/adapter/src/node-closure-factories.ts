import { isNode, listOf, type Node, type Scope, scopeOpenedBy } from './lexical-scope.ts';
import { hostPropertyName, nodeHostIdentifier as isIdentifier } from './node-closure-hosts.ts';
import { turbopackStrictWrapper } from './node-manifest-turbopack-strict-wrapper.ts';

const FACTORIES = new Set(['ArrowFunctionExpression', 'FunctionExpression']);
const FUNCTIONS = new Set([...FACTORIES, 'FunctionDeclaration']);
const NO_HOSTS: ReadonlySet<string> = new Set();

/** The Turbopack factories a program registers, as the closure proof tracks their context. */
export interface NodeClosureFactories {
  /** Each factory's context parameter name; null when its first parameter is no plain name. */
  readonly contexts: ReadonlyMap<Node, string | null>;
  /** Whether the chunk's own registration holds a part no exact chunk shape proves. */
  readonly unproved: boolean;
}
type Contexts = Map<Node, string | null>;
interface Frame {
  readonly scope: Scope;
  readonly hosts: ReadonlySet<string>;
}
interface Visit {
  readonly node: Node;
  readonly frames: readonly Frame[];
  /** Whether a function encloses the node. */
  readonly nested: boolean;
  /** The parameters of a function node that hold the chunk's own module: see `hostParameters`. */
  readonly hosts: ReadonlySet<string>;
  /** The call that invokes the nearest enclosing function in place, if it is invoked so. */
  readonly invoked: Node | undefined;
}

function exportTable(assignment: Node): Node | undefined {
  if (assignment.type !== 'AssignmentExpression' || assignment['operator'] !== '=')
    return undefined;
  const left = assignment['left'];
  const right = assignment['right'];
  // Rolldown may rename the CommonJS wrapper's module parameter. Its exports table and the
  // numeric-id/factory protocol remain the same; no ordinary geometry member identifies it.
  return isNode(left) &&
    left.type === 'MemberExpression' &&
    isIdentifier(left['object']) &&
    hostPropertyName(left) === 'exports' &&
    isNode(right) &&
    right.type === 'ArrayExpression'
    ? right
    : undefined;
}

function registerFactory(element: Node, contexts: Contexts): boolean {
  if (!FACTORIES.has(element.type)) return false;
  const context = listOf(element, 'params')[0];
  if (context !== undefined) contexts.set(element, isIdentifier(context) ? context.name : null);
  return true;
}

/** 16.4.3's nested array, or 16.5.0's `(()=>{"use strict";return[…]})()`: a table's strict part. */
function strictPart(element: Node): Node | undefined {
  if (element.type === 'ArrayExpression') return element;
  const part = turbopackStrictWrapper(element, true);
  return part?.type === 'ArrayExpression' ? part : undefined;
}

/**
 * Turbopack's Node runtime installs every function of a chunk's registration as a factory, after
 * those of a leading strict part. Each is tracked here. An element that is no literal ID, no
 * function and no exact leading strict part could hand the runtime a factory this proof never
 * read, so the registration stays unproved rather than skipping it.
 */
function registrationProved(table: Node, contexts: Contexts, nested: boolean): boolean {
  let proved = true;
  for (const [index, element] of listOf(table, 'elements').entries()) {
    if (!isNode(element)) {
      proved = false;
      continue;
    }
    if (element.type === 'Literal' || registerFactory(element, contexts)) continue;
    const part = index === 0 && !nested ? strictPart(element) : undefined;
    proved = part !== undefined && registrationProved(part, contexts, true) && proved;
  }
  return proved;
}

/** Any other exports table keeps the numeric-ID/factory reading, and is never refused. */
function scanOtherTable(table: Node, contexts: Contexts): void {
  let hasId = false;
  for (const [index, element] of listOf(table, 'elements').entries()) {
    if (!isNode(element)) {
      hasId = false;
      continue;
    }
    const part = index === 0 ? strictPart(element) : undefined;
    if (part !== undefined) scanOtherTable(part, contexts);
    else if (hasId) registerFactory(element, contexts);
    hasId = element.type === 'Literal' && typeof element['value'] === 'number';
  }
}

/**
 * Whether a name is the chunk's own CommonJS module, the only object whose `exports` the Turbopack
 * runtime installs: an unshadowed `module`, a host parameter (`hostParameters`), or a declared
 * alias of either. A module factory's own `module` or `e` parameter, Turbopack's or Webpack's, is
 * another object.
 */
function chunkModule(value: unknown, frames: readonly Frame[], seen = new Set<unknown>()): boolean {
  if (!isIdentifier(value) || seen.has(value)) return false;
  seen.add(value);
  for (let at = frames.length - 1; at >= 0; at -= 1) {
    const frame = frames[at];
    if (frame?.scope.declared.has(value.name) !== true) continue;
    if (frame.hosts.has(value.name)) return true;
    const binding = frame.scope.bindings.get(value.name);
    return (
      binding?.type === 'VariableDeclarator' &&
      chunkModule(binding['init'], frames.slice(0, at + 1), seen)
    );
  }
  return value.name === 'module';
}

/**
 * A CommonJS wrapper is a function inside no other function that is a call's argument or a whole
 * statement: Rolldown's `__commonJSMin(((exports, module) => {…}))`, or an inspection wrapper.
 * Any of its parameters may hold the chunk's own module. So does a parameter of a function invoked
 * in place with the chunk's module as its argument.
 */
function hostParameters(
  fn: Node,
  parent: Visit,
  key: string,
  frames: readonly Frame[],
): ReadonlySet<string> {
  const { node } = parent;
  const callee = key === 'callee' && node.type === 'CallExpression';
  const wrapper =
    !parent.nested &&
    ((key === 'arguments' && node.type === 'CallExpression') ||
      node.type === 'ExpressionStatement');
  if (!wrapper && !callee) return NO_HOSTS;
  const args = listOf(node, 'arguments');
  const names = listOf(fn, 'params').flatMap((param, index) =>
    isIdentifier(param) && (wrapper || chunkModule(args[index], frames)) ? [param.name] : [],
  );
  return new Set(names);
}

function childVisits(visit: Visit, frames: readonly Frame[]): Visit[] {
  const { node } = visit;
  return Object.entries(node).flatMap(([key, child]) => {
    if (key === 'parent') return [];
    const values: unknown[] = Array.isArray(child) ? child : [child];
    return values
      .filter((value) => isNode(value))
      .map((value) => {
        if (!FUNCTIONS.has(value.type)) return { ...visit, node: value, frames, hosts: NO_HOSTS };
        const invoked = key === 'callee' && node.type === 'CallExpression' ? node : undefined;
        const hosts = hostParameters(value, visit, key, frames);
        return { node: value, frames, nested: true, hosts, invoked };
      });
  });
}

function framesOf(visit: Visit): readonly Frame[] {
  const scope = scopeOpenedBy(visit.node);
  return scope === undefined ? visit.frames : [...visit.frames, { scope, hosts: visit.hosts }];
}

/**
 * Read every exports table wherever Rolldown, a wrapper or a module factory places it. Only an
 * array written to the chunk's own module is a registration the runtime installs, in any of
 * 16.4.3's to 16.5.0's forms, so only it is read strictly; inside a function invoked in place, it
 * must be the exact all-strict wrapper's one statement. Webpack's and Turbopack's module factories
 * write their own `module` parameter, so their exports keep the older reading.
 */
export function nodeClosureFactories(program: Node): NodeClosureFactories {
  const contexts: Contexts = new Map();
  let unproved = false;
  const root: Visit = {
    node: program,
    frames: [],
    nested: false,
    hosts: NO_HOSTS,
    invoked: undefined,
  };
  const pending = [root];
  for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
    const { node, invoked } = visit;
    const frames = framesOf(visit);
    const table = exportTable(node);
    const target = isNode(node['left']) ? node['left']['object'] : undefined;
    if (table !== undefined && chunkModule(target, frames))
      unproved =
        !registrationProved(table, contexts, false) ||
        (invoked !== undefined && turbopackStrictWrapper(invoked, false) !== node) ||
        unproved;
    else if (table !== undefined) scanOtherTable(table, contexts);
    for (const child of childVisits(visit, frames)) pending.push(child);
  }
  return { contexts, unproved };
}
