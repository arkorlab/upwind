import { isNode, listOf, type Node } from './lexical-scope.ts';
import { hostPropertyName, nodeHostIdentifier as isIdentifier } from './node-closure-hosts.ts';
import { turbopackStrictWrapper } from './node-manifest-turbopack-strict-wrapper.ts';

const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression']);

/** The Turbopack factories a program registers, as the closure proof tracks their context. */
export interface NodeClosureFactories {
  /** Each factory's context parameter name; null when its first parameter is no plain name. */
  readonly contexts: ReadonlyMap<Node, string | null>;
  /** Whether a registration outside every factory holds a part no exact chunk shape proves. */
  readonly unproved: boolean;
}
interface Found {
  readonly contexts: Map<Node, string | null>;
  readonly factories: Set<Node>;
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

function registerFactory(element: Node, found: Found): boolean {
  if (!FUNCTIONS.has(element.type)) return false;
  found.factories.add(element);
  const context = listOf(element, 'params')[0];
  if (context !== undefined)
    found.contexts.set(element, isIdentifier(context) ? context.name : null);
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
function registrationProved(table: Node, found: Found, nested: boolean): boolean {
  let proved = true;
  for (const [index, element] of listOf(table, 'elements').entries()) {
    if (!isNode(element)) {
      proved = false;
      continue;
    }
    if (element.type === 'Literal' || registerFactory(element, found)) continue;
    const part = index === 0 && !nested ? strictPart(element) : undefined;
    proved = part !== undefined && registrationProved(part, found, true) && proved;
  }
  return proved;
}

/** A module's own exports table inside a factory keeps the numeric-ID/factory reading. */
function scanModuleTable(table: Node, found: Found): void {
  let hasId = false;
  for (const [index, element] of listOf(table, 'elements').entries()) {
    if (!isNode(element)) {
      hasId = false;
      continue;
    }
    const part = index === 0 ? strictPart(element) : undefined;
    if (part !== undefined) scanModuleTable(part, found);
    else if (hasId) registerFactory(element, found);
    hasId = element.type === 'Literal' && typeof element['value'] === 'number';
  }
}

/** A registration an immediately invoked function states is the exact all-strict wrapper's. */
function wrapperProved(node: Node): boolean {
  const callee = node.type === 'CallExpression' ? node['callee'] : undefined;
  const body = isNode(callee) && FUNCTIONS.has(callee.type) ? callee['body'] : undefined;
  const stated = (isNode(body) ? listOf(body, 'body') : []).filter((statement) => {
    const expression = isNode(statement) ? statement['expression'] : undefined;
    return isNode(expression) && exportTable(expression) !== undefined;
  });
  if (stated.length === 0) return true;
  const statement = stated[0];
  return (
    stated.length === 1 &&
    isNode(statement) &&
    turbopackStrictWrapper(node, false) === statement['expression']
  );
}

function childNodes(node: Node): Node[] {
  return Object.entries(node).flatMap(([key, child]) => {
    if (key === 'parent') return [];
    const values: unknown[] = Array.isArray(child) ? child : [child];
    return values.filter((value) => isNode(value));
  });
}

/**
 * Reuse Turbopack's ID/factory table shape, rather than a property's spelling alone, wherever
 * Rolldown or an inspection wrapper places it. A table outside every factory is a registration
 * the runtime installs, in any of 16.4.3's to 16.5.0's forms; one inside a factory is the
 * module's own exports value.
 */
export function nodeClosureFactories(program: Node): NodeClosureFactories {
  const found: Found = { contexts: new Map(), factories: new Set() };
  let unproved = false;
  const pending: (readonly [Node, boolean])[] = [[program, false]];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [node, inside] = next;
    const table = exportTable(node);
    if (table !== undefined && inside) scanModuleTable(table, found);
    else if (table !== undefined) unproved = !registrationProved(table, found, false) || unproved;
    if (!inside && !wrapperProved(node)) unproved = true;
    const within = inside || found.factories.has(node);
    for (const child of childNodes(node)) pending.push([child, within]);
  }
  return { contexts: found.contexts, unproved };
}
