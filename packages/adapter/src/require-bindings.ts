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

/** The scope the identifier at `visit` binds its name in; `undefined` where it binds nothing. */
function scopeBoundIn(visit: Visit): Node | undefined {
  const { up, key } = wholePattern(visit);
  if (up?.up === undefined) {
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
 * The innermost of `scopes` that what is at `visit` stands in. What a `switch` compares its cases
 * with does not stand in the scope of what they declare: it is read before that scope begins.
 */
function scopeAround(visit: Visit, scopes: ReadonlySet<Node>): Node | undefined {
  let at: Visit | undefined = visit;
  let through: Visit['key'];
  while (at !== undefined && (through === 'discriminant' || !scopes.has(at.node))) {
    through = at.key;
    at = at.up;
  }
  return at?.node;
}

/** What the name at `visit` is given there, as it is bound or later: `undefined` for nothing. */
function givenAt({ node, up }: Visit): Node | null | undefined {
  if (up?.node.type === 'VariableDeclarator') {
    return up.node.id === node ? up.node.init : undefined;
  }
  if (up?.node.type === 'AssignmentPattern' || up?.node.type === 'AssignmentExpression') {
    return up.node.left === node ? up.node.right : undefined;
  }
  return undefined;
}

/**
 * Whether `value` is a loader of the module's making: `createRequire` is in it, which Rolldown
 * writes by its own name whatever an import calls it, or a function is handed `import.meta.url`, as
 * one kept under another name is. Not where only a function in it would make one.
 */
function makesLoader(value: Node): boolean {
  const pending: Visit[] = [{ node: value, up: undefined, key: undefined, statement: value }];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const { node } = at;
    if (
      node.type === 'MetaProperty' ||
      (node.type === 'Identifier' && /createRequire/iu.test(node.name))
    ) {
      return true;
    }
    if (!FUNCTION_TYPES.has(node.type)) {
      pushChildren(at, pending);
    }
  }
  return false;
}

/**
 * Whether the name is the module's own value where it stands at a visit, given every place in the
 * module it is `named`: in a scope that binds it, but for one that ever gives it a loader. The
 * bundler follows neither what such a loader loads nor what it is asked for by a written-out name.
 */
export function ownNames(named: readonly Visit[]): (visit: Visit) => boolean {
  const scopes = new Set<Node>();
  for (const visit of named) {
    const scope = scopeBoundIn(visit);
    if (scope !== undefined) {
      scopes.add(scope);
    }
  }
  const loaders = new Set<Node | undefined>();
  for (const visit of named) {
    const given = givenAt(visit);
    if (given !== undefined && given !== null && makesLoader(given)) {
      loaders.add(scopeAround(visit, scopes));
    }
  }
  return (visit) => {
    const scope = scopeAround(visit, scopes);
    return scope !== undefined && !loaders.has(scope);
  };
}
