import type { Node } from '@oxc-project/types';

import { FUNCTION_TYPES, pushChildren, type Visit } from './load-visits.ts';

/**
 * The scopes in which a module binds a name itself: by a parameter, a declaration, an import, or
 * the name a `catch` gives its error.
 *
 * Under one that binds `require`, the name is the module's own value and not the loader. A CommonJS
 * chunk holds none: Rolldown keeps the name for the loader and renames the binding. In an ES module
 * chunk the loader is `__require` and the binding keeps its name, so a package with a parameter
 * called that — `postgres`, from 4.2.0, takes a list under it and splits it — would be refused for
 * a load it does not make.
 */

/** The field through which each part of a pattern binds a name; what a default reads binds none. */
const PATTERN_FIELDS: ReadonlyMap<string, string> = new Map([
  ['ArrayPattern', 'elements'],
  ['AssignmentPattern', 'left'],
  ['ObjectPattern', 'properties'],
  ['Property', 'value'],
  ['RestElement', 'argument'],
]);

/** Each field that binds a name, and whether for its own node alone or for the block around it. */
const BINDING_FIELDS: ReadonlyMap<string, 'around' | 'itself'> = new Map([
  ['ArrowFunctionExpression.params', 'itself'],
  ['CatchClause.param', 'itself'],
  ['ClassDeclaration.id', 'around'],
  ['ClassExpression.id', 'itself'],
  ['FunctionDeclaration.id', 'around'],
  ['FunctionDeclaration.params', 'itself'],
  ['FunctionExpression.id', 'itself'],
  ['FunctionExpression.params', 'itself'],
  ['ImportDefaultSpecifier.local', 'around'],
  ['ImportNamespaceSpecifier.local', 'around'],
  ['ImportSpecifier.local', 'around'],
  ['VariableDeclarator.id', 'around'],
]);

const BLOCK_TYPES: ReadonlySet<string> = new Set([
  'BlockStatement',
  'ForInStatement',
  'ForOfStatement',
  'ForStatement',
  'Program',
  'StaticBlock',
  'SwitchStatement',
]);

/** `visit`, or the whole of the pattern it is what a part of binds. */
function wholePattern(visit: Visit): Visit {
  let at = visit;
  while (at.up !== undefined && PATTERN_FIELDS.get(at.up.node.type) === at.key) {
    at = at.up;
  }
  return at;
}

/** Whether a `var` anywhere in `visit` is in force in all of it, and no further out. */
function holdsVariables({ node, up, key }: Visit): boolean {
  return (
    up === undefined ||
    node.type === 'StaticBlock' ||
    (key === 'body' && FUNCTION_TYPES.has(up.node.type))
  );
}

function nearest(visit: Visit, holds: (candidate: Visit) => boolean): Node {
  let at = visit;
  while (at.up !== undefined && !holds(at)) {
    at = at.up;
  }
  return at.node;
}

/** Whether working `value` out calls anything; not what a function it makes calls later. */
function calls(value: Node): boolean {
  const pending: Visit[] = [{ node: value, up: undefined, key: undefined, statement: value }];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (at.node.type === 'CallExpression') {
      return true;
    }
    if (!FUNCTION_TYPES.has(at.node.type)) {
      pushChildren(at, pending);
    }
  }
  return false;
}

/**
 * Whether the name at `visit` may be given a loader where it is bound: `createRequire` makes one,
 * by whatever name a module imports it, and a variable bound to nothing is given its value later.
 */
function mayHoldLoader({ up }: Visit): boolean {
  if (up?.node.type === 'AssignmentPattern') {
    return calls(up.node.right);
  }
  // The variable of a loop over a list has no value of its own, and gets each of the list's.
  if (up?.node.type !== 'VariableDeclarator' || up.up?.key === 'left') {
    return false;
  }
  return up.node.init === null || calls(up.node.init);
}

/**
 * The scope the identifier at `visit` binds its name in; `undefined` where it binds nothing, or
 * may bind a loader (`mayHoldLoader`).
 */
export function scopeBoundIn(visit: Visit): Node | undefined {
  const { up, key } = wholePattern(visit);
  if (up?.up === undefined || mayHoldLoader(visit)) {
    return undefined;
  }
  const scope = BINDING_FIELDS.get(`${up.node.type}.${String(key)}`);
  if (scope !== 'around') {
    return scope === undefined ? undefined : up.node;
  }
  const declaration = up.up.node;
  const isVar = declaration.type === 'VariableDeclaration' && declaration.kind === 'var';
  return nearest(up.up, isVar ? holdsVariables : ({ node }) => BLOCK_TYPES.has(node.type));
}

/**
 * Whether what is at `visit` stands in one of `scopes`. What a `switch` compares its cases with does
 * not stand in the scope of what they declare: it is read before that scope begins.
 */
export function isWithin(visit: Visit, scopes: ReadonlySet<Node>): boolean {
  let at: Visit | undefined = visit;
  let through: Visit['key'];
  while (at !== undefined && (through === 'discriminant' || !scopes.has(at.node))) {
    through = at.key;
    at = at.up;
  }
  return at !== undefined;
}
