import { isNode, listOf, type Node, childrenOf, scopeOpenedBy } from './lexical-scope.ts';

/**
 * What a module of a package asks for by a name that is in the text, in a way the bundler does not
 * follow: where a file beside it is (`require.resolve('./worker.js')`), and what an ES module loads
 * through a `require` it makes for itself (`createRequire(import.meta.url)('./Helvetica.cjs')`).
 *
 * The first is a load the audit refuses the whole build over. The second reaches the Function's own
 * `require`, which has the bundles' names to look in and no package's: `No such module
 * "bundle/node_modules/pdfkit/js/standard-fonts/Helvetica.cjs"`.
 */
export interface OwnLoad {
  /** `require` runs the file, and `resolve` only asks where it is. */
  readonly kind: 'require' | 'resolve';
  readonly specifier: string;
  readonly call: Node;
  /** What is called, to be replaced where the bundler can follow a plain `require` instead. */
  readonly callee: Node;
}

export interface OwnLoads {
  readonly loads: readonly OwnLoad[];
  /**
   * Each `require.resolve` that is only asked whether it is there, as `jsdom` asks before it calls it.
   * Its calls answered, it is the last of the loader left, and the audit takes it for a load.
   */
  readonly asked: readonly Node[];
}

/** The module's own place, as an ES module says it and as a CommonJS one does. */
const OWN_PLACE = /\bimport\s*\.\s*meta\b|\b__filename\b/u;
const MODULE = /^(?:node:)?module$/u;
const CREATE_REQUIRE = 'createRequire';

function nameOf(node: unknown): string | undefined {
  return isNode(node) && node.type === 'Identifier' ? (node['name'] as string) : undefined;
}

function stringOf(node: unknown): string | undefined {
  return isNode(node) && node.type === 'Literal' && typeof node['value'] === 'string'
    ? node['value']
    : undefined;
}

/** The property a plain member expression reads, `resolve` of `require.resolve`. */
function propertyOf(node: unknown): { readonly of: unknown; readonly name: string } | undefined {
  if (!isNode(node) || node.type !== 'MemberExpression' || node['computed'] === true) {
    return undefined;
  }
  const name = nameOf(node['property']);
  return name === undefined ? undefined : { of: node['object'], name };
}

/** The names a module calls `node:module`'s `createRequire` by. */
function makersIn(program: Node): ReadonlySet<string> {
  const imported = listOf(program, 'body')
    .filter((statement) => isNode(statement))
    .filter(
      ({ type, source }) => type === 'ImportDeclaration' && MODULE.test(stringOf(source) ?? ''),
    )
    .flatMap((statement) => listOf(statement, 'specifiers'))
    .filter((specifier) => isNode(specifier))
    .filter((specifier) => nameOf(specifier['imported']) === CREATE_REQUIRE)
    .map((specifier) => nameOf(specifier['local']) ?? CREATE_REQUIRE);
  return new Set([CREATE_REQUIRE, ...imported]);
}

/** Whether `node` makes a `require` that looks from the module's own place. */
function makesOwnRequire(node: unknown, code: string, makers: ReadonlySet<string>): boolean {
  if (!isNode(node) || node.type !== 'CallExpression') return false;
  const { callee } = node as Node & { readonly callee: unknown };
  const from = listOf(node, 'arguments')[0];
  return (
    (makers.has(nameOf(callee) ?? '') || propertyOf(callee)?.name === CREATE_REQUIRE) &&
    isNode(from) &&
    OWN_PLACE.test(code.slice(from.start, from.end))
  );
}

/** The names the top level gives a `require` of the module's own. */
function ownRequiresIn(program: Node, code: string, makers: ReadonlySet<string>): Set<string> {
  const names = listOf(program, 'body')
    .filter((statement) => isNode(statement))
    .filter(({ type }) => type === 'VariableDeclaration')
    .flatMap((statement) => listOf(statement, 'declarations'))
    .filter((declarator) => isNode(declarator))
    .filter((declarator) => makesOwnRequire(declarator['init'], code, makers))
    .map((declarator) => nameOf(declarator['id']));
  return new Set(names.filter((name) => name !== undefined));
}

/** What a module asks for by name (`OwnLoad`), in the order it is written. */
export function ownLoadsIn(program: Node, code: string): OwnLoads {
  const makers = makersIn(program);
  const own = ownRequiresIn(program, code, makers);
  const top = scopeOpenedBy(program)?.declared ?? new Set<string>();
  const loads: OwnLoad[] = [];
  const asked: Node[] = [];
  const isOwn = (name: string | undefined, hidden: ReadonlySet<string>): boolean =>
    name !== undefined && own.has(name) && !hidden.has(name);
  const isResolver = (node: unknown, hidden: ReadonlySet<string>): boolean => {
    const member = propertyOf(node);
    const name = nameOf(member?.of);
    return (
      member?.name === 'resolve' &&
      (isOwn(name, hidden) || (name === 'require' && !top.has('require') && !hidden.has('require')))
    );
  };
  const read = (call: Node, hidden: ReadonlySet<string>): void => {
    const specifier = stringOf(listOf(call, 'arguments')[0]);
    const { callee } = call as Node & { readonly callee: unknown };
    if (specifier === undefined || !isNode(callee)) return;
    if (isResolver(callee, hidden)) {
      loads.push({ kind: 'resolve', specifier, call, callee });
    } else if (isOwn(nameOf(callee), hidden) || makesOwnRequire(callee, code, makers)) {
      loads.push({ kind: 'require', specifier, call, callee });
    }
  };
  const walk = (value: unknown, hidden: ReadonlySet<string>): void => {
    if (Array.isArray(value)) {
      for (const each of value) walk(each, hidden);
      return;
    }
    if (!isNode(value)) return;
    const scope = value === program ? undefined : scopeOpenedBy(value);
    const inside = scope === undefined ? hidden : new Set([...hidden, ...scope.declared]);
    if (value.type === 'CallExpression') read(value, inside);
    const { test } = value;
    if (isNode(test) && isResolver(test, inside)) asked.push(test);
    for (const child of childrenOf(value)) walk(child, inside);
  };
  walk(program, new Set());
  return { loads, asked };
}
