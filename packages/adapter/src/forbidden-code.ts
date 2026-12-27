import type { CallExpression, Node } from '@oxc-project/types';
import type { OutputChunk } from 'rolldown';
import { parseAst } from 'rolldown/parseAst';

import { isNode } from './load-visits.ts';

/** Code Workers do not run, by what gives it away in a bundle's source. */
interface ForbiddenCode {
  readonly pattern: RegExp;
  readonly what: string;
  /**
   * What a Function that has it goes without, where it runs all the same until a request gets there: a
   * package's own use of it is told of, rather than refused (`auditFunction`).
   */
  readonly runsWithout?: string;
}

/**
 * What must not survive in a bundled app: each is a Function that fails to start, or to serve what
 * gets there. The audit (`auditFunction`) looks for them in a bundle's source, and refuses one a module
 * of it uses, or tells of it where the Function runs without (`runsWithout`).
 */
export const FORBIDDEN_IN_APP: readonly ForbiddenCode[] = [
  {
    pattern: /require\(["'`](?:node:)?vm["'`]\)/u,
    what: 'a use of node:vm',
    runsWithout: 'node:vm',
  },
  { pattern: /runInNewContext/u, what: 'a use of node:vm', runsWithout: 'node:vm' },
  { pattern: /require\(["'`](?:require|import)-in-the-middle/u, what: 'a module-loader hook' },
  {
    pattern: /path\.resolve\(RUNTIME_ROOT,\s*chunkPath\)/u,
    what: 'a chunk loader that resolves paths',
  },
];

/** Whether `node` is `Reflect.get(…)`, which reads the property its second argument names. */
function readsByReflection(node: Node): node is CallExpression {
  return (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.object.type === 'Identifier' &&
    node.callee.object.name === 'Reflect' &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'get'
  );
}

/**
 * The string `node` reads a property by, as `vm['runInNewContext']` and `Reflect.get(vm, '…')` do: a
 * name, however it is spelled. A key worked out from strings is not one of them.
 */
function keyReadBy(node: Node): Node | undefined {
  let key: Node | undefined;
  if (node.type === 'MemberExpression' && node.computed) {
    key = node.property;
  } else if (readsByReflection(node)) {
    key = node.arguments[1];
  }
  const isString =
    key?.type === 'Literal' || (key?.type === 'TemplateLiteral' && key.expressions.length === 0);
  return isString ? key : undefined;
}

/**
 * Whether one of `positions` in the source `program` was parsed from is in a name the code spells,
 * rather than in a string that is only a value, a template's text, a regular expression or a comment.
 * Only what is around a position is walked, which is a path down the tree for each.
 */
function nameAt(program: Node, positions: readonly number[]): boolean {
  const around = ({ start, end }: Node): boolean =>
    positions.some((position) => start <= position && position < end);
  const pending: Node[] = [program];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const key = keyReadBy(node);
    if (node.type === 'Identifier' || (key !== undefined && around(key))) {
      return true;
    }
    for (const [field, value] of Object.entries(node)) {
      // A parent link, when the parser adds one, would lead back up.
      if (field !== 'parent') {
        const values: unknown[] = Array.isArray(value) ? value : [value];
        pending.push(...values.filter((child) => isNode(child)).filter((child) => around(child)));
      }
    }
  }
  return false;
}

/** Where `pattern` matches in `code`: the position each match starts at. */
function matchesOf(pattern: RegExp, code: string): number[] {
  // eslint-disable-next-line security/detect-non-literal-regexp -- one of the literals above, to find every match.
  return [...code.matchAll(new RegExp(pattern, 'gu'))].map((match) => match.index);
}

/**
 * The patterns of `FORBIDDEN_IN_APP` that the code of a module matches, as it was rendered into one
 * of `chunks`, each with the modules it matches in. A page is a module too, and what it says is in
 * the bundle as text: a site that documents `node:vm` has `runInNewContext` in its strings and runs
 * none of it. A module is parsed only where a pattern matches in it, which in most applications is
 * nowhere.
 */
export function forbiddenInChunks(chunks: readonly OutputChunk[]): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const chunk of chunks) {
    for (const [file, { code }] of Object.entries(chunk.modules)) {
      if (code === null) continue;
      for (const pattern of forbiddenIn(file, code)) {
        found.set(pattern, [...(found.get(pattern) ?? []), file]);
      }
    }
  }
  return found;
}

/** The same for one module: the patterns its code matches, as `forbidden` in the record names them. */
function forbiddenIn(file: string, code: string): string[] {
  const matched = FORBIDDEN_IN_APP.map(
    ({ pattern }) => [String(pattern), matchesOf(pattern, code)] as const,
  ).filter(([, positions]) => positions.length > 0);
  if (matched.length === 0) {
    return [];
  }
  const program = parseAst(code, { lang: 'js' }, file);
  return matched.filter(([, positions]) => nameAt(program, positions)).map(([pattern]) => pattern);
}
